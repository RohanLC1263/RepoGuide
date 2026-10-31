#!/usr/bin/env node
/*
 * Replays AnswerGate.verify() and confidenceFromGate()'s inputs over stored eval runs -- the
 * drafts and evidence packets already on disk -- with no model and no retrieval. Used to diff gate
 * changes (ledger #74, #76, #78) before and after a code change: run once on the current build,
 * save the output, rebuild, run again, compare.
 *
 * Inputs mirror QueryDispatcher's call (queryDispatcher.ts, `this.answerGate.verify(...)`): the
 * stored draft (`telemetry.synthesizedAnswer`), the stored packet, the policy from the stored
 * plan's verificationPlan, the repo path, and supplemental numeric facts re-fetched exactly as
 * `fetchSupplementalNumericFacts` does -- from a COPY of the repo's facts.db (FactStore.init writes
 * pragmas/CREATE IF NOT EXISTS, so the stored database is never opened directly). The program
 * graph, call graph, technology set and condition facts are NOT supplied, so checks 6b/6c2/6a/6e
 * may differ from the recorded run; both arms of a before/after diff use the same inputs, so the
 * diff still isolates a change to checks 1 and 3.
 *
 * Usage: node scripts/replay_gate_on_stored_runs.js <out.json> <scratchDir> [--call-graph <cloneDir>=<graph.json>]... <run.json|run.json.gz>...
 * A run's repo is taken from its `repoPath`; when that repo or its facts.db is gone, the replay runs
 * with no supplemental facts and says so in the output (`factsDb: null`).
 *
 * `--call-graph <cloneDir>=<graph.json>` (repeatable) supplies a call_graph_v1 graph (the
 * FunctionCallGraph JSON, bare or in its artifact envelope) for runs whose repoPath basename is
 * <cloneDir>, so check 6c2 runs. Added to diff a call-graph change (ledger #93/#94, 2026-10-31):
 * replay once with the old graph and once with the new one. Without it, 6c2 is skipped as before.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = path.resolve(__dirname, '..');
const { AnswerGate } = require(path.join(root, 'out/query/answerGate.js'));
const { FactStore } = require(path.join(root, 'out/store/factStore.js'));
const { extractSymbolsNearNumbers } = require(path.join(root, 'out/query/numericClaimSymbols.js'));

async function main() {
    const [outFile, scratchDir, ...rest] = process.argv.slice(2);
    const callGraphs = new Map();
    const runFiles = [];
    for (let i = 0; i < rest.length; i++) {
        if (rest[i] === '--call-graph') {
            const [cloneDir, graphFile] = rest[++i].split('=');
            const parsed = JSON.parse(fs.readFileSync(graphFile, 'utf8'));
            callGraphs.set(cloneDir, parsed && parsed.data && parsed.data.nodes ? parsed.data : parsed);
        } else {
            runFiles.push(rest[i]);
        }
    }
    if (!outFile || !scratchDir || runFiles.length === 0) {
        console.error('usage: replay_gate_on_stored_runs.js <out.json> <scratchDir> <run files...>');
        process.exit(2);
    }
    const gate = new AnswerGate();
    const stores = new Map();
    const rows = [];
    for (const runFile of runFiles) {
        const raw = fs.readFileSync(runFile);
        const run = JSON.parse(runFile.endsWith('.gz') ? zlib.gunzipSync(raw).toString('utf8') : raw.toString('utf8'));
        const repoPath = run.repoPath;
        const factsDb = repoPath ? path.join(repoPath, '.repoguide', 'facts.db') : null;
        let store = null;
        if (factsDb && fs.existsSync(factsDb)) {
            if (!stores.has(factsDb)) {
                const copyDir = path.join(scratchDir, 'facts', String(stores.size));
                fs.mkdirSync(copyDir, { recursive: true });
                fs.copyFileSync(factsDb, path.join(copyDir, 'facts.db'));
                const s = new FactStore(copyDir);
                await s.init(repoPath);
                stores.set(factsDb, s);
            }
            store = stores.get(factsDb);
        }
        for (const r of run.results || []) {
            const t = r.telemetry || {};
            const draft = t.synthesizedAnswer;
            const packet = t.packet;
            const plan = t.executionPlan;
            if (typeof draft !== 'string' || !packet || !plan || !plan.verificationPlan || !t.answerGate) {
                continue;
            }
            let supplemental = [];
            if (store) {
                const symbols = extractSymbolsNearNumbers(draft);
                if (symbols.length > 0) {
                    const records = await store.findBySymbols(symbols);
                    for (const rec of records) {
                        if (rec.factType !== 'numeric_threshold' || !rec.symbol) { continue; }
                        const v = Number(rec.value);
                        if (!isNaN(v)) { supplemental.push({ symbol: rec.symbol, value: v, file: rec.filePath, line: rec.startLine }); }
                    }
                }
            }
            const vp = plan.verificationPlan;
            const policy = { checkNumericClaims: vp.checkNumericClaims, checkQuotedStrings: vp.checkQuotedStrings, checkFilePaths: vp.checkFilePaths };
            const callGraph = repoPath ? callGraphs.get(path.basename(repoPath)) : undefined;
            const g = gate.verify(draft, packet, policy, repoPath, undefined, undefined, supplemental, callGraph);
            rows.push({
                run: path.basename(runFile),
                repo: repoPath ? path.basename(repoPath) : null,
                factsDb: store ? factsDb : null,
                callGraph: callGraph ? 'supplied' : null,
                id: r.id,
                recorded: { outcome: t.answerGate.outcome, unsupported: t.answerGate.unsupported_claims || [], checks: t.answerGate.checks || null, confidence: r.confidence ? r.confidence.level : null },
                replay: { outcome: g.outcome, unsupported: g.unsupported_claims, diagnostics: g.diagnostics, checks: g.checks }
            });
        }
    }
    fs.writeFileSync(outFile, JSON.stringify(rows, null, 2));
    const byRun = {};
    for (const row of rows) { byRun[row.run] = (byRun[row.run] || 0) + 1; }
    console.log(`replayed ${rows.length} answers from ${Object.keys(byRun).length} runs -> ${outFile}`);
}

main().catch(e => { console.error(e); process.exit(1); });
