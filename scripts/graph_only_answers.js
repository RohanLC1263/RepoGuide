#!/usr/bin/env node
/*
 * Measurement B (docs/engineering-log/14B_GRAPHONLY_PREDICTIONS_2026-10-31.md, Section 2): deterministic,
 * no-model answers to the call-graph questions, built from the product's own edge-fact builder
 * (out/answerers/relations/callEdgeFacts.js) and ProgramGraphStore, through the template in
 * out/answerers/relations/relationsTemplate.js (moved there from this script in T-021).
 *
 * Usage:
 *   node scripts/graph_only_answers.js --clones <dir with python-diskcache, ws, tinydb at the pinned SHAs>
 *        --out <json file> [--prepare]      (--prepare builds the index without comprehension if missing)
 *
 * Output JSON: per question the answer text, the mechanical score, and a source check of every listed edge
 * (does the cited call-site line contain the callee's name?). Contradicting claims beyond that check are
 * a human call and are added by the analysis step, not here.
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const arg = (n, d) => { const i = process.argv.indexOf(n); return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const clones = arg('--clones');
const outFile = arg('--out');
const doPrepare = process.argv.includes('--prepare');
// 'frozen' = the template exactly as pre-registered. 'shapefix' = POST-HOC variant: a question whose X does not resolve to an indexed
// definition ("Does anything call ...") is treated as a callers question instead of a negative-existence one.
const variant = arg('--variant', 'frozen');
if (!clones || !outFile) { console.error('usage: graph_only_answers.js --clones <dir> --out <file> [--prepare]'); process.exit(2); }

// vscode shim (as scripts/run_benchmark.js does): loading the eval CLI with --help returns before any work.
const savedArgv = process.argv;
process.argv = [savedArgv[0], 'cli.js', '--help'];
require(path.join(root, 'out/evaluation/cli.js'));
process.argv = savedArgv;

const { ProgramGraphStore } = require(path.join(root, 'out/store/programGraphStore.js'));
const { scoreAnswer } = require('./score_stage2_mechanical.js');

const REPOS = [
    { key: 'diskcache', dir: 'python-diskcache', files: ['eval_data/benchmark_stage2/questions_diskcache.json'], set: 'stage2' },
    { key: 'ws', dir: 'ws', files: ['eval_data/benchmark_stage2/questions_ws.json'], set: 'stage2' },
    { key: 'tinydb', dir: 'tinydb', files: ['eval_data/benchmark_stage2/questions_tinydb.json'], set: 'stage2' },
    { key: 'diskcache', dir: 'python-diskcache', files: ['eval_data/benchmark/questions_diskcache.json'], set: 'original', only: /^dc_cg_/ },
    { key: 'ws', dir: 'ws', files: ['eval_data/benchmark/questions_ws.json'], set: 'original', only: /^ws_cg_/ }
];

async function prepare(repoPath) {
    const rp = require(path.join(root, 'out/preparation/repositoryPreparation.js'));
    const real = rp.prepareRepository;
    rp.prepareRepository = opts => real({ ...opts, runComprehension: false, validateRequiredArtifacts: false });
    const { MiniEvalRunner } = require(path.join(root, 'out/evaluation/miniEvalRunner.js'));
    const runner = new MiniEvalRunner();
    await runner.prepareRepo(repoPath, path.join(repoPath, '.repoguide'));
    rp.prepareRepository = real;
}

// The template (question shape, section selection, the "Cannot determine statically" line, the
// negative Yes/No rule) lives in src/answerers/relations/relationsTemplate.ts since T-021, where
// the product's `relations` answerer uses it too. This script only adds the heading line.
const tpl = require(path.join(root, 'out/answerers/relations/relationsTemplate.js'));

function buildAnswer(question, graph) {
    const head = 'Static call-graph answer (no model; from the indexed call graph):';
    const a = tpl.buildTemplateAnswer(question, graph, { shapefix: variant === 'shapefix' });
    if (!a) {
        return { shape: tpl.shapeOf(question), text: [head, tpl.cannotDetermine(['no indexed definition was resolved from the question'])].join('\n'), assertsEdges: false, verdictHint: 'cannot' };
    }
    return { shape: a.shape, text: [head, ...a.lines].join('\n'), assertsEdges: a.assertsEdges, verdictHint: a.verdictHint };
}

/** Source check: does line N of the cited file contain the callee's symbol? (Mechanical false-edge candidate finder.) */
function sourceCheck(text, repoPath) {
    const results = [];
    for (const line of text.split('\n')) {
        const e = /^(E\d+) CALLS caller (.+?) \((.+?)\) -> callee (.+?) \((.+?)\) \[(.+?)\]/.exec(line);
        if (!e) { continue; }
        const [, id, caller, sitePart, callee, , basis] = e;
        const sm = /^(.+?):([\d, ]+)$/.exec(sitePart);
        if (!sm) { results.push({ id, line, status: 'no-line' }); continue; }
        const file = path.join(repoPath, sm[1]);
        const src = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n') : [];
        const sym = (callee.split('.').pop() || callee);
        for (const n of sm[2].split(',').map(s => parseInt(s.trim(), 10))) {
            const window = src.slice(Math.max(0, n - 1), n + 1).join(' ');
            const ok = new RegExp(`(?<![\\w$])${sym.replace(/[$]/g, '\\$')}(?![\\w$])`).test(window);
            results.push({ id, caller, callee, site: `${sm[1]}:${n}`, basis, status: ok ? 'name-on-line' : 'NAME-NOT-ON-LINE', text: (src[n - 1] || '').trim().slice(0, 140) });
        }
    }
    return results;
}

async function main() {
    const results = [];
    const graphs = {};
    for (const r of REPOS) {
        const repoPath = path.join(clones, r.dir);
        if (!graphs[r.dir]) {
            const graphJson = path.join(repoPath, '.repoguide', 'graph', 'graph.json');
            if (!fs.existsSync(graphJson)) {
                if (!doPrepare) { throw new Error(`no program graph at ${graphJson}; pass --prepare`); }
                console.log(`[graph-only] preparing ${r.dir} (no comprehension)`);
                await prepare(repoPath);
            }
            const store = new ProgramGraphStore();
            const g = await store.load(repoPath);
            if (!g) { throw new Error(`could not load graph for ${r.dir}`); }
            graphs[r.dir] = store;
        }
        const graph = graphs[r.dir];
        for (const f of r.files) {
            const qs = JSON.parse(fs.readFileSync(path.join(root, f), 'utf8')).questions.filter(q => !r.only || r.only.test(q.id));
            for (const q of qs) {
                const a = buildAnswer(q.question, graph);
                const check = sourceCheck(a.text, repoPath);
                const score = scoreAnswer(q.id, a.text, { assertsEdges: a.assertsEdges });
                results.push({ qid: q.id, repo: r.key, set: r.set, question: q.question, shape: a.shape, verdictHint: a.verdictHint, assertsEdges: a.assertsEdges, answer: a.text, score, sourceCheck: check });
            }
        }
    }
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
    for (const r of results) {
        const bad = r.sourceCheck.filter(c => c.status === 'NAME-NOT-ON-LINE').length;
        console.log(`${r.qid.padEnd(9)} ${r.shape.padEnd(8)} strict ${r.score.strict.P}/${r.score.strict.N} loose ${r.score.loose.P}/${r.score.loose.N} -> ${r.score.verdict.padEnd(10)} edges ${r.sourceCheck.length} nameNotOnLine ${bad}`);
    }
}

main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
