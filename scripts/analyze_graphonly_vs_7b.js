#!/usr/bin/env node
/*
 * Combines the deterministic graph-only answers (scripts/graph_only_answers.js output) with the stored 7B
 * baseline/after drafts, scores both with scripts/score_stage2_mechanical.js under two views
 * (strict = symbol + file:line, symbol-only = symbols), applies the pre-registered decision rule
 * (docs/engineering-log/14B_GRAPHONLY_PREDICTIONS_2026-10-31.md Section 4) and writes a results JSON.
 *
 * Contradicting claims for 7B drafts come from the stored human adjudication files
 * (eval_data/benchmark_stage2/adjudication_{baseline,after}.json: falseEdges / noCallers).
 * Contradicting claims for deterministic answers: none beyond the target audit recorded in the results doc.
 *
 * Usage: node scripts/analyze_graphonly_vs_7b.js --graph-only <frozen.json> --shapefix <variant.json>
 *          --runs <eval_data/runs> --out <results.json>
 */
const fs = require('fs');
const path = require('path');
const { scoreAnswer, wilson } = require('./score_stage2_mechanical.js');

const arg = n => { const i = process.argv.indexOf(n); return i !== -1 ? process.argv[i + 1] : undefined; };
const root = path.resolve(__dirname, '..');
const frozen = JSON.parse(fs.readFileSync(arg('--graph-only'), 'utf8')).results;
const shapefix = JSON.parse(fs.readFileSync(arg('--shapefix'), 'utf8')).results;
const runs = arg('--runs');
const out = arg('--out');
const REPO_OF = id => id.startsWith('s2_dc') ? 'diskcache' : id.startsWith('s2_ws') ? 'ws' : id.startsWith('s2_td') ? 'tinydb' : null;
const RANK = { CORRECT: 3, PARTLY: 2, ABSTAINED: 1, WRONG: 0 };
const KINDS = {};
for (const r of ['diskcache', 'ws', 'tinydb']) {
    for (const q of JSON.parse(fs.readFileSync(path.join(root, `eval_data/benchmark_stage2/ground_truth_${r}.json`), 'utf8')).questions) { KINDS[q.id] = q.kind; }
}

function sevenB(run) {
    const adj = JSON.parse(fs.readFileSync(path.join(root, `eval_data/benchmark_stage2/adjudication_${run}.json`), 'utf8'));
    const res = {};
    for (const repo of ['diskcache', 'ws', 'tinydb']) {
        const dir = path.join(runs, `2026-10-31_stage2_${run}`, repo);
        for (const q of fs.readdirSync(dir).filter(d => d.startsWith('s2_'))) {
            const a = adj[q] || {};
            const contradiction = (a.falseEdges || []).length > 0 || a.noCallers === true;
            const text = fs.readFileSync(path.join(dir, q, 'draft.txt'), 'utf8');
            const s = scoreAnswer(q, text, { contradiction });
            res[q] = { strict: s.verdict, symbolOnly: s.verdictLoose, human: a.draft, contradiction };
        }
    }
    return res;
}

function tally(ids, pick) {
    const t = { CORRECT: 0, PARTLY: 0, WRONG: 0, ABSTAINED: 0 };
    for (const id of ids) { t[pick(id)]++; }
    const n = ids.length;
    const [lo, hi] = wilson(t.CORRECT, n);
    return { ...t, n, correctCI: [Math.round(lo * 100), Math.round(hi * 100)] };
}

const b = sevenB('baseline');
const a = sevenB('after');
const detOf = (rows, view) => Object.fromEntries(rows.map(r => [r.qid, view === 'strict' ? r.score.verdict : r.score.verdictLoose]));
const sets = {
    diskcache: Object.keys(KINDS).filter(i => REPO_OF(i) === 'diskcache'),
    ws: Object.keys(KINDS).filter(i => REPO_OF(i) === 'ws'),
    tinydb: Object.keys(KINDS).filter(i => REPO_OF(i) === 'tinydb'),
    pooled: Object.keys(KINDS),
    original6: frozen.filter(r => r.set === 'original').map(r => r.qid)
};
const result = { generatedAt: new Date().toISOString(), views: {}, kinds: {}, decision: {} };
for (const variantName of ['frozen', 'shapefix']) {
    const rows = variantName === 'frozen' ? frozen : shapefix;
    for (const view of ['strict', 'symbolOnly']) {
        const det = detOf(rows, view === 'strict' ? 'strict' : 'loose');
        const key = `${variantName}/${view}`;
        const table = {};
        for (const [name, ids] of Object.entries(sets)) {
            if (name === 'original6') {
                table[name] = { det: tally(ids, id => det[id]) };
                continue;
            }
            table[name] = {
                det: tally(ids, id => det[id]),
                sevenBaseline: tally(ids, id => b[id][view]),
                sevenAfter: tally(ids, id => a[id][view]),
                detVsAfter: {
                    detBetter: ids.filter(id => RANK[det[id]] > RANK[a[id][view]]).length,
                    detWorse: ids.filter(id => RANK[det[id]] < RANK[a[id][view]]).length
                }
            };
        }
        result.views[key] = table;
        const p = table.pooled;
        const detGood = p.det.WRONG <= 2 && (p.det.CORRECT + p.det.PARTLY) >= 22 && p.det.CORRECT >= p.sevenAfter.CORRECT;
        result.decision[key] = {
            detWRONG: p.det.WRONG, detCorrectPlusPartly: p.det.CORRECT + p.det.PARTLY, detCORRECT: p.det.CORRECT, sevenAfterCORRECT: p.sevenAfter.CORRECT,
            detGood, margins: { wrong: 2 - p.det.WRONG, correctPlusPartly: p.det.CORRECT + p.det.PARTLY - 22, correctVsSeven: p.det.CORRECT - p.sevenAfter.CORRECT },
            fourteenBGood: 'not measured'
        };
        // per-kind
        const byKind = {};
        for (const id of sets.pooled) { (byKind[KINDS[id]] = byKind[KINDS[id]] || []).push(id); }
        result.kinds[key] = Object.fromEntries(Object.entries(byKind).map(([k, ids]) => [k, {
            n: ids.length, det: tally(ids, i => det[i]).CORRECT, sevenBaseline: tally(ids, i => b[i][view]).CORRECT, sevenAfter: tally(ids, i => a[i][view]).CORRECT
        }]));
        result.views[key].perQuestion = Object.fromEntries(sets.pooled.map(id => [id, { kind: KINDS[id], det: det[id], sevenBaseline: b[id][view], sevenAfter: a[id][view], humanBaseline: b[id].human, humanAfter: a[id].human }]));
    }
}
fs.writeFileSync(out, JSON.stringify(result, null, 2));
for (const [k, t] of Object.entries(result.views)) {
    console.log(`== ${k}`);
    for (const [name, v] of Object.entries(t)) {
        if (name === 'perQuestion') { continue; }
        const f = x => `${x.CORRECT}/${x.PARTLY}/${x.WRONG}/${x.ABSTAINED} (n=${x.n}, C ${x.correctCI[0]}-${x.correctCI[1]}%)`;
        console.log(`${name.padEnd(10)} det ${f(v.det)}${v.sevenBaseline ? ` | 7B base ${f(v.sevenBaseline)} | 7B after ${f(v.sevenAfter)} | det better ${v.detVsAfter.detBetter} worse ${v.detVsAfter.detWorse}` : ''}`);
    }
    console.log('  kinds (CORRECT det / 7B base / 7B after):', Object.entries(result.kinds[k]).map(([kk, v]) => `${kk} n${v.n}: ${v.det}/${v.sevenBaseline}/${v.sevenAfter}`).join('; '));
    console.log('  decision:', JSON.stringify(result.decision[k]));
}
