#!/usr/bin/env node
/*
 * Measurement B (docs/engineering-log/14B_GRAPHONLY_PREDICTIONS_2026-10-31.md, Section 2): deterministic,
 * no-model answers to the call-graph questions, built from the product's own edge-fact builder
 * (out/query/callEdgeFacts.js) and ProgramGraphStore. Nothing under src/ is changed or reimplemented;
 * this script only selects sections of the builder's output and adds the fixed template sentences.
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
const cef = require(path.join(root, 'out/query/callEdgeFacts.js'));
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

/** Splits the builder's item text into header lines and per-subject blocks of (heading, lines) sections. */
function parseItem(content) {
    const header = [];
    const blocks = [];
    let block = null;
    let section = null;
    for (const line of content.split('\n')) {
        if (line.startsWith('SUBJECT ')) { block = { subject: line, sections: [], scope: null }; blocks.push(block); section = null; continue; }
        if (!block) { header.push(line); continue; }
        if (line.startsWith('Static call sites found for')) { block.scope = line; section = null; continue; }
        const heading = /^(CALLERS|POSSIBLE CALLERS|CALLEES|UNRESOLVED calls made by)\b/.exec(line);
        if (heading) { section = { name: heading[1], heading: line, lines: [] }; block.sections.push(section); continue; }
        if (section) { section.lines.push(line); } else { block.omitted = (block.omitted || []).concat(line); }
    }
    return { header, blocks };
}

function shapeOf(question) {
    if (/^\s*does\s+.+?\s+call\s+.+\?\s*$/i.test(question)) { return 'negative'; }
    if (/\bwhat\s+does\s+.+?\bcall\b/i.test(question)) { return 'callees'; }
    return 'callers';
}

const CANNOT = (reasons) => `Cannot determine statically: ${reasons.join('; ')}. Callbacks, event listeners, option functions and dynamic dispatch may add callers or callees not listed.`;

function render(parsed, shape, both) {
    const out = [...parsed.header];
    const reasons = [];
    for (const b of parsed.blocks) {
        out.push(b.subject);
        for (const s of b.sections) {
            const isCaller = s.name === 'CALLERS' || s.name === 'POSSIBLE CALLERS';
            if (!both && ((shape === 'callers') !== isCaller)) { continue; }
            out.push(s.heading, ...s.lines);
            if (s.name !== 'CALLERS' && s.name !== 'CALLEES') { reasons.push(`${s.lines.length} unresolved call site(s) shown under "${s.name}" for ${b.subject.replace(/^SUBJECT /, '').split(' (')[0]}`); }
            if (s.name === 'CALLERS' && s.lines.some(l => l.startsWith('No resolved static callers found'))) {
                const label = b.subject.replace(/^SUBJECT /, '').split(' (')[0];
                out.push(`No resolved static callers were found for ${label}.`);
                reasons.push(`no resolved caller of ${label}`);
            }
        }
        if (b.scope) { out.push(b.scope); }
    }
    if (parsed.header.some(h => h.startsWith('NOT FOUND'))) { reasons.push('a name in the question is not an indexed definition'); }
    return { lines: out, reasons };
}

function labelFromSubjectLine(line) { return line.replace(/^SUBJECT /, '').split(' (')[0]; }

function negativeAnswer(question, graph) {
    const m = /^\s*does\s+(.+?)\s+call\s+(.+?)\s*\?\s*$/i.exec(question);
    const x = m[1].trim();
    const y = m[2].trim().replace(/\s+on\s+.*$/i, '');
    const rx = cef.resolveSubjects(x, graph);
    const ry = cef.resolveSubjects(y, graph);
    const head = 'Static call-graph answer (no model; from the indexed call graph):';
    if (rx.subjects.length === 0 || ry.subjects.length === 0) {
        return { text: [head, CANNOT([`${rx.subjects.length === 0 ? x : y} is not an indexed definition`])].join('\n'), assertsEdges: false, verdictHint: 'cannot' };
    }
    const unresolved = graph.getUnresolvedCalls();
    const counter = { next: 1 };
    const ylabels = new Set(ry.subjects.map(s => s.label));
    const ysyms = new Set(ry.subjects.map(s => s.node.symbol));
    const yesLines = [];
    const noLines = [];
    const unresolvedNamingY = [];
    let nUnresolved = 0;
    let scope = null;
    for (const sx of rx.subjects) {
        const lines = cef.describeSubject(graph, sx, unresolved, counter);
        for (const l of lines) {
            const e = /^E\d+ CALLS caller (.+?) \((.+?)\) -> callee (.+?) \(/.exec(l);
            if (e && e[1] === sx.label) {
                if (ylabels.has(e[3])) { yesLines.push(l); } else { noLines.push(l); }
            }
            const u = /^U\d+ UNRESOLVED call in (.+?) \((.+?)\): (.+?), receiver type unknown/.exec(l);
            if (u && u[1] === sx.label) {
                nUnresolved++;
                const callees = u[3].split(', ');
                if (callees.some(c => ysyms.has((c.split('.').pop() || c).replace(/\(\)$/, '')))) { unresolvedNamingY.push(l); }
            }
            if (l.startsWith('Static call sites found for')) { scope = l; }
        }
    }
    if (yesLines.length > 0) {
        return { text: [head, `Yes: ${x} calls ${y}.`, ...yesLines].join('\n'), assertsEdges: true, verdictHint: 'yes' };
    }
    if (unresolvedNamingY.length === 0 && scope) {
        const xl = rx.subjects.map(s => s.label).join(', ');
        return { text: [head, `No: no static call from ${xl} to ${y} was found. Scope: resolved static call edges from the indexed code; none of ${xl}'s ${nUnresolved} unresolved call site(s) names ${y}. ${xl}'s resolved callees:`, ...(noLines.length ? noLines : ['(none resolved)']), scope].join('\n'), assertsEdges: true, verdictHint: 'no' };
    }
    return { text: [head, `Cannot determine statically whether ${x} calls ${y}: ${unresolvedNamingY.length} unresolved call site(s) in ${x} name ${y}'s symbol.`, ...unresolvedNamingY].join('\n'), assertsEdges: false, verdictHint: 'cannot' };
}

function buildAnswer(question, graph) {
    const head = 'Static call-graph answer (no model; from the indexed call graph):';
    let shape = shapeOf(question);
    if (variant === 'shapefix' && shape === 'negative') {
        const mm = /^\s*does\s+(.+?)\s+call\s+(.+?)\s*\?\s*$/i.exec(question);
        if (cef.resolveSubjects(mm[1].trim(), graph).subjects.length === 0) { shape = 'callers'; }
    }
    if (shape === 'negative') { return { shape, ...negativeAnswer(question, graph) }; }
    const item = cef.buildCallEdgeFactsItem(question, graph);
    if (!item) { return { shape, text: [head, CANNOT(['no indexed definition was resolved from the question'])].join('\n'), assertsEdges: false, verdictHint: 'cannot' }; }
    const parsed = parseItem(item.content);
    const both = parsed.blocks.some(b => b.subject.includes('second hop')) || parsed.header.some(h => h.startsWith('NOTE:'));
    const { lines, reasons } = render(parsed, shape, both);
    const out = [head, ...lines];
    if (reasons.length > 0) { out.push(CANNOT(reasons)); }
    const text = out.join('\n');
    const assertsEdges = /^E\d+ CALLS/m.test(text);
    return { shape, text, assertsEdges, verdictHint: assertsEdges ? 'edges' : 'cannot' };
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
