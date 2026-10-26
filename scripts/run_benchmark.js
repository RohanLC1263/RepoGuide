#!/usr/bin/env node
/*
 * Runs the frozen RepoGuide benchmark (eval_data/benchmark/manifest.json) once against the CURRENT
 * build in out/, and retains everything needed to adjudicate and to diff a future build against it.
 *
 * Nothing under src/ is changed. The runner works in its own process:
 *  - it installs the eval CLI's vscode shim (by loading out/evaluation/cli.js with --help);
 *  - it wraps global fetch, so every POST to Ollama's /api/chat made while a question is running is
 *    recorded verbatim (model, messages, options): the prompt the model actually received, not a
 *    rebuilt one;
 *  - it wraps QueryPipelineHarness.runQuestion only to know which question is running;
 *  - it then calls the same MiniEvalRunner the eval CLI uses (fresh --prepare index per repo).
 *
 * Usage:
 *   node scripts/run_benchmark.js --clones <dir with one clone per manifest cloneDir, at the pinned SHA>
 *        --out <compact artifact dir> --full <full-copy dir> [--model qwen2.5-coder:7b] [--only <key,...>]
 *        [--manifest <path>]  (default eval_data/benchmark/manifest.json; another manifest is for smoke tests)
 *
 * Output per question: <out>/<repoKey>/<qid>/
 *   prompts.json.gz   every /api/chat body sent during the question (synthesis call flagged)
 *   packet.json.gz    the evidence packet
 *   packed.json       what the packer kept (ids, file:lines, type, score, chars, truncated), from the
 *                     production packer over the stored packet, plus whether it reproduces the captured
 *                     synthesis prompt byte for byte
 *   draft.txt         the draft before the gate
 *   gate.json         outcome, every CheckOutcome, unsupported claims, diagnostics, confidence badge
 *   final.txt         the text the user saw
 * Plus <out>/<repoKey>/run_meta.json, and in <full>: the full run JSON and all captured bodies, gzipped.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const root = path.resolve(__dirname, '..');

function arg(name, fallback) {
    const i = process.argv.indexOf(name);
    return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const clonesDir = arg('--clones');
const outDir = arg('--out');
const fullDir = arg('--full');
const model = arg('--model', 'qwen2.5-coder:7b');
const only = arg('--only', '');
const manifestPath = path.resolve(arg('--manifest', path.join(root, 'eval_data/benchmark/manifest.json')));
if (!clonesDir || !outDir || !fullDir) {
    console.error('usage: run_benchmark.js --clones <dir> --out <dir> --full <dir> [--model m] [--only keys]');
    process.exit(2);
}
process.env.REPOGUIDE_INFERENCE_MODEL = model;

// Install the eval CLI's vscode shim without running an eval: --help returns before any work.
const savedArgv = process.argv;
process.argv = [savedArgv[0], 'cli.js', '--help'];
require(path.join(root, 'out/evaluation/cli.js'));
process.argv = savedArgv;

const gz = (file, obj) => fs.writeFileSync(file, zlib.gzipSync(Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj))));
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

let currentQid = null;
const captured = new Map();
const realFetch = globalThis.fetch;
globalThis.fetch = async function capturingFetch(url, init) {
    const u = String(url && url.url ? url.url : url);
    if (currentQid && u.endsWith('/api/chat') && init && typeof init.body === 'string') {
        try {
            const body = JSON.parse(init.body);
            const list = captured.get(currentQid) || [];
            list.push({ at: new Date().toISOString(), model: body.model, options: body.options, messages: body.messages });
            captured.set(currentQid, list);
        } catch { /* not JSON: not a chat body we need */ }
    }
    return realFetch.apply(this, arguments);
};

async function main() {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const { QueryPipelineHarness } = require(path.join(root, 'out/evaluation/queryPipelineHarness.js'));
    const { MiniEvalRunner } = require(path.join(root, 'out/evaluation/miniEvalRunner.js'));
    const ep = require(path.join(root, 'out/prompts/evidencePrompt.js'));

    const originalRunQuestion = QueryPipelineHarness.prototype.runQuestion;
    QueryPipelineHarness.prototype.runQuestion = async function (question, ...rest) {
        currentQid = question.id;
        try { return await originalRunQuestion.call(this, question, ...rest); } finally { currentQid = null; }
    };

    fs.mkdirSync(outDir, { recursive: true });
    fs.mkdirSync(fullDir, { recursive: true });
    const keys = only ? only.split(',') : manifest.repos.map(r => r.key);
    for (const repo of manifest.repos.filter(r => keys.includes(r.key))) {
        const repoPath = path.join(clonesDir, repo.cloneDir);
        const evalOut = path.join(fullDir, `${repo.key}_eval`);
        const startedAt = new Date().toISOString();
        // The harness validator requires `expectedFlow` for type `flow`. The frozen question file is
        // left byte-identical; the harness gets a derived copy where `flow` becomes `explanation`.
        // That type only selects heuristic scorers; routing depends on `snippet`, which no question has.
        const frozen = JSON.parse(fs.readFileSync(path.resolve(root, repo.questionsFile), 'utf8'));
        const remapped = [];
        for (const q of frozen.questions) {
            if (q.type === 'flow' && !q.expectedFlow) { q.type = 'explanation'; remapped.push(q.id); }
            if (q.snippet) { throw new Error(`${q.id} has a snippet; it would be routed to explainSelection`); }
        }
        const harnessQuestions = path.join(fullDir, `${repo.key}_questions_harness.json`);
        fs.writeFileSync(harnessQuestions, JSON.stringify(frozen, null, 2));
        console.log(`[benchmark] ${repo.key}: preparing and running ${repo.questions.length} questions on ${model}`);
        const artifacts = await new MiniEvalRunner().run({
            repoPath, questionsPath: harnessQuestions, threshold: 0.8,
            prepare: true, useExistingArtifacts: false, shadowEval: false, outputDir: evalOut
        });
        const run = JSON.parse(fs.readFileSync(artifacts.jsonPath, 'utf8'));
        gz(path.join(fullDir, `${repo.key}_run.json.gz`), run);
        const repoCaptured = {};
        const repoOut = path.join(outDir, repo.key);
        fs.mkdirSync(repoOut, { recursive: true });
        for (const r of run.results) {
            const qOut = path.join(repoOut, r.id);
            fs.mkdirSync(qOut, { recursive: true });
            const t = r.telemetry || {};
            const calls = (captured.get(r.id) || []).map(c => ({ ...c, isSynthesis: (c.messages || []).some(m => m.role === 'system' && String(m.content).includes('--- STRUCTURAL EVIDENCE ---')) }));
            repoCaptured[r.id] = calls;
            gz(path.join(qOut, 'prompts.json.gz'), calls);
            if (t.packet) { gz(path.join(qOut, 'packet.json.gz'), t.packet); }
            let packed = null;
            if (t.packet) {
                const e = console.error; console.error = () => {};
                const { messages, telemetry } = ep.buildEvidenceMessagesWithTelemetry(t.packet);
                console.error = e;
                const terms = ep.questionTerms(t.packet.query);
                const byId = new Map(t.packet.items.map(i => [String(i.id), i]));
                const factById = new Map(t.packet.facts.map(f => [String(f.id), f]));
                const synth = calls.filter(c => c.isSynthesis);
                packed = {
                    telemetry: { estPromptTokens: telemetry.estPromptTokens, promptChars: telemetry.promptChars, itemsPacked: telemetry.itemsPacked, itemsDropped: telemetry.itemsDropped, itemsTruncated: telemetry.itemsTruncated, factsPacked: telemetry.factsPacked, factsDropped: telemetry.factsDropped },
                    replayMatchesCapturedSynthesisPrompt: synth.length > 0 ? synth.some(c => c.messages[0] && c.messages[0].content === messages[0].content) : null,
                    synthesisCalls: synth.length,
                    items: telemetry.packedItemIds.map(id => { const i = byId.get(id) || {}; return { id, file: i.file, lines: `${i.startLine}-${i.endLine}`, type: i.type, symbol: i.symbol, score: i.score, chars: (i.content || '').length, truncated: ep.truncateItemContent(i.content || '', terms, ep.MAX_ITEM_CHARS).truncated }; }),
                    facts: telemetry.packedFactIds.map(id => { const f = factById.get(id) || {}; return { id, file: f.file, line: f.startLine, type: f.type, symbol: f.symbol, score: f.score, content: String(f.content || '').slice(0, 200) }; })
                };
            }
            fs.writeFileSync(path.join(qOut, 'packed.json'), JSON.stringify(packed, null, 2));
            fs.writeFileSync(path.join(qOut, 'draft.txt'), t.synthesizedAnswer || '');
            const g = t.answerGate || {};
            fs.writeFileSync(path.join(qOut, 'gate.json'), JSON.stringify({ outcome: g.outcome || null, checks: g.checks || null, unsupported_claims: g.unsupported_claims || [], diagnostics: g.diagnostics || [], confidence: r.confidence || null, answerPath: r.answerPath || null }, null, 2));
            fs.writeFileSync(path.join(qOut, 'final.txt'), r.answer || '');
        }
        gz(path.join(fullDir, `${repo.key}_captured_prompts.json.gz`), repoCaptured);
        fs.writeFileSync(path.join(repoOut, 'run_meta.json'), JSON.stringify({
            repo: repo.repo, sha: repo.sha, model, startedAt, completedAt: new Date().toISOString(), runId: run.runId,
            questions: run.results.length, fullRunCopy: path.join(fullDir, `${repo.key}_run.json.gz`),
            frozenQuestionsFile: repo.questionsFile, frozenQuestionsSha256: sha256(path.resolve(root, repo.questionsFile)),
            harnessTypeRemappedFlowToExplanation: remapped,
            gateSha256: sha256(path.join(root, 'src/query/answerGate.ts')), promptSha256: sha256(path.join(root, 'src/prompts/evidencePrompt.ts'))
        }, null, 2));
        console.log(`[benchmark] ${repo.key}: done, ${run.results.length} results`);
    }
}

main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
