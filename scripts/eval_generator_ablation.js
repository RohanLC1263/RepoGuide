/**
 * EVALUATION-ONLY generator ablation harness.
 *
 * Purpose: measure how much of RepoGuide's answer-quality gap is the GENERATOR MODEL rather than
 * the retrieval/comprehension pipeline, by swapping ONLY the synthesis call and holding the
 * evidence pipeline byte-identical.
 *
 * THIS DOES NOT CHANGE THE PRODUCT. No file under src/ is modified. RepoGuide's extension and MCP
 * server continue to synthesize exclusively through local Ollama (src/ollama/inferencer.ts), per
 * its local-first positioning in VISION.md. This script monkey-patches
 * `EvidenceAnswerSynthesizer.prototype.synthesize` **from within itself, at runtime, in this
 * process only** -- the same technique src/evaluation/hallucinationInvestigation.ts already uses
 * to instrument the real pipeline without editing it. Nothing here is imported by production code.
 *
 * Byte-identical evidence guarantee: the patch calls the REAL `buildEvidenceMessages(packet,
 * history)` -- the same token-budgeted packer the local path uses -- and sends exactly those
 * messages to the alternate provider. With --dump-prompts, the messages are written to disk so
 * the two conditions' prompts can be diffed rather than assumed equal.
 *
 * Reasoning-model note: NVIDIA's nemotron-3 line returns chain-of-thought in a separate
 * `reasoning_content` field. This reads ONLY `message.content`. That matters: LOCAL_MODEL_FIT_
 * REPORT_2026-09-06.md documented qwen3:8b failing in RepoGuide precisely because
 * src/ollama/inferencer.ts has no such separation and leaked scratch reasoning into answers,
 * which AnswerGate then (correctly) blocked.
 *
 * Rate limiting: NVIDIA's free tier has an undocumented ~40 RPM ceiling (see
 * docs/ACCURACY_EVALUATION_METHODOLOGY.md). Default pacing here is ~27 RPM, matching
 * scripts/ragas_score.py's deliberate headroom-below-ceiling choice.
 *
 * Usage:
 *   node scripts/eval_generator_ablation.js --repo <path> --questions <json> --output <dir> \
 *        [--generator-provider ollama|nvidia] [--generator-model <id>] [--dump-prompts <file>]
 *
 * --generator-provider defaults to `ollama`, i.e. running this with no provider flag reproduces
 * the stock local-model behaviour and patches nothing.
 */
const fs = require('fs');
const path = require('path');

function parseArgs(argv) {
    const args = {
        repo: '', questions: '', output: '',
        provider: 'ollama',
        model: 'nvidia/nemotron-3-super-120b-a12b',
        dumpPrompts: '',
        rps: 0.45,
        maxTokens: 8192,
        useExistingArtifacts: true
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i], next = argv[i + 1];
        if (a === '--repo') { args.repo = next; i++; }
        else if (a === '--questions') { args.questions = next; i++; }
        else if (a === '--output') { args.output = next; i++; }
        else if (a === '--generator-provider') { args.provider = next; i++; }
        else if (a === '--generator-model') { args.model = next; i++; }
        else if (a === '--dump-prompts') { args.dumpPrompts = next; i++; }
        else if (a === '--rps') { args.rps = Number(next); i++; }
        else if (a === '--prepare') { args.useExistingArtifacts = false; }
    }
    return args;
}

const args = parseArgs(process.argv.slice(2));
if (!args.repo || !args.questions || !args.output) {
    console.error('Required: --repo <path> --questions <json> --output <dir>');
    process.exit(2);
}
if (!['ollama', 'nvidia'].includes(args.provider)) {
    console.error(`Unknown --generator-provider ${args.provider}; expected ollama or nvidia`);
    process.exit(2);
}

// Load .env for NVIDIA_API_KEY without adding a dependency.
(function loadEnv() {
    const envPath = path.join(__dirname, '..', '.env');
    if (!fs.existsSync(envPath)) { return; }
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (m && !process.env[m[1]]) { process.env[m[1]] = m[2].trim(); }
    }
})();

let lastCallAt = 0;
const minIntervalMs = 1000 / args.rps;
async function paced() {
    const wait = lastCallAt + minIntervalMs - Date.now();
    if (wait > 0) { await new Promise(r => setTimeout(r, wait)); }
    lastCallAt = Date.now();
}

const stats = { calls: 0, failures: 0, totalMs: 0, reasoningSeen: 0 };

async function callNvidia(messages) {
    await paced();
    const started = Date.now();
    const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${process.env.NVIDIA_API_KEY}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            model: args.model,
            messages: messages.map(m => ({ role: m.role, content: m.content })),
            temperature: 0,
            max_tokens: args.maxTokens
        })
    });
    stats.calls++;
    stats.totalMs += Date.now() - started;
    if (!res.ok) {
        stats.failures++;
        const body = await res.text();
        throw new Error(`NVIDIA HTTP ${res.status}: ${body.slice(0, 300)}`);
    }
    const json = await res.json();
    const msg = json.choices?.[0]?.message ?? {};
    if (msg.reasoning_content) { stats.reasoningSeen++; }
    // Deliberately ignore reasoning_content -- only the real answer channel.
    return (msg.content ?? '').trim();
}

(async () => {
    if (args.provider === 'nvidia') {
        if (!process.env.NVIDIA_API_KEY) {
            console.error('NVIDIA_API_KEY not set (looked in environment and .env).');
            process.exit(2);
        }
        const synthMod = require('../out/query/evidenceAnswerSynthesizer');
        const promptMod = require('../out/prompts/evidencePrompt');
        const Synth = synthMod.EvidenceAnswerSynthesizer;
        const originalSynthesize = Synth.prototype.synthesize;

        Synth.prototype.synthesize = async function (packet, model, history = [], signal) {
            // REAL packer, same call the local path makes -- this is the byte-identical guarantee.
            const messages = promptMod.buildEvidenceMessages(packet, history);
            if (args.dumpPrompts) {
                fs.appendFileSync(args.dumpPrompts, JSON.stringify({ messages }) + '\n', 'utf8');
            }
            try {
                return await callNvidia(messages);
            } catch (e) {
                console.error(`[ablation] NVIDIA call failed, falling back to NOTHING (recorded as empty): ${e.message}`);
                return '';
            }
        };
        void originalSynthesize; // retained for reference; never restored (process is single-run)
        console.log(`[ablation] PATCHED synthesize -> NVIDIA ${args.model} (paced ${(args.rps * 60).toFixed(0)} RPM)`);
    } else {
        // Stock behaviour. Optionally still dump prompts, without changing the generator.
        if (args.dumpPrompts) {
            const synthMod = require('../out/query/evidenceAnswerSynthesizer');
            const promptMod = require('../out/prompts/evidencePrompt');
            const Synth = synthMod.EvidenceAnswerSynthesizer;
            const original = Synth.prototype.synthesize;
            Synth.prototype.synthesize = async function (packet, model, history = [], signal) {
                const messages = promptMod.buildEvidenceMessages(packet, history);
                fs.appendFileSync(args.dumpPrompts, JSON.stringify({ messages }) + '\n', 'utf8');
                return original.call(this, packet, model, history, signal);
            };
            console.log('[ablation] ollama (stock generator); prompts dumped for diffing only');
        } else {
            console.log('[ablation] ollama (stock generator); nothing patched');
        }
    }

    const { MiniEvalRunner } = require('../out/evaluation/miniEvalRunner');
    const runner = new MiniEvalRunner();
    const artifacts = await runner.run({
        repoPath: args.repo,
        questionsPath: args.questions,
        threshold: 0.8,
        prepare: false,
        useExistingArtifacts: args.useExistingArtifacts,
        shadowEval: false,
        outputDir: args.output
    });

    console.log('');
    console.log(`[ablation] provider=${args.provider} model=${args.provider === 'nvidia' ? args.model : 'qwen2.5-coder:7b (profile default)'}`);
    console.log(`[ablation] overall=${(artifacts.result.summary.overallScore * 100).toFixed(1)}% passed=${artifacts.result.summary.passed}`);
    if (args.provider === 'nvidia') {
        console.log(`[ablation] nvidia calls=${stats.calls} failures=${stats.failures} ` +
                    `avg_ms=${stats.calls ? Math.round(stats.totalMs / stats.calls) : 0} ` +
                    `responses_with_reasoning_field=${stats.reasoningSeen}`);
    }
    console.log(`[ablation] report: ${artifacts.jsonPath}`);
    process.exit(0);
})();
