#!/usr/bin/env node
/*
 * T-018 summary: per-task A / B / C medians; H1 and H2 evaluated separately for B vs A and
 * for C vs A against the pre-registered bar.
 *   node summarize.js   reads results/runs.jsonl, results/grades.json, results/overhead.jsonl;
 *                       writes results/summary.json and results/summary.md
 */
'use strict';
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const RESULTS = path.join(HERE, 'results');
const TASKS = JSON.parse(fs.readFileSync(path.join(HERE, 'tasks.json'), 'utf8'));
const SCORE = { CORRECT: 1, PARTLY: 0.5, WRONG: 0 };
const CONDS = ['A', 'B', 'C'];
const TREATED = ['B', 'C'];

const median = (xs) => { const s = xs.filter((x) => x != null).sort((a, b) => a - b); if (!s.length) { return null; } const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (x) => (x == null ? 'n/a' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(0)}%`);
const k = (x) => (x == null ? 'n/a' : x >= 10000 ? `${(x / 1000).toFixed(0)}k` : x >= 1000 ? `${(x / 1000).toFixed(1)}k` : String(Math.round(x)));
const rel = (b, a) => (a ? (b - a) / a : null);

function load() {
    const recs = fs.readFileSync(path.join(RESULTS, 'runs.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => !r.harnessInterrupted);
    const by = {};
    for (const r of recs) { if (!by[r.runId] || r.attempt > by[r.runId].attempt) { by[r.runId] = r; } }
    const grades = JSON.parse(fs.readFileSync(path.join(RESULTS, 'grades.json'), 'utf8'));
    return { runs: Object.values(by), grades, all: recs };
}

function main() {
    const { runs, grades, all } = load();
    const perTask = [];
    for (const t of TASKS.tasks) {
        const row = { id: t.id, group: t.group, kind: t.kind, repo: t.repo };
        for (const c of CONDS) {
            const rs = runs.filter((r) => r.taskId === t.id && r.cond === c).sort((a, b) => a.rep - b.rep);
            row[c] = {
                n: rs.length,
                tokens: median(rs.map((r) => r.tokens.total)), input: median(rs.map((r) => r.tokens.input)), output: median(rs.map((r) => r.tokens.output)),
                cacheRead: median(rs.map((r) => r.tokens.cacheRead)), cacheWrite: median(rs.map((r) => r.tokens.cacheWrite)),
                uncached: median(rs.map((r) => r.tokens.input + r.tokens.output + r.tokens.cacheWrite)),
                cost: median(rs.map((r) => r.costUsd)), wallS: median(rs.map((r) => r.wallMs / 1000)), toolCalls: median(rs.map((r) => r.toolCallCount)),
                turns: median(rs.map((r) => r.numTurns)),
                grades: rs.map((r) => (grades[r.runId] || {}).grade || '?'),
                repoguideCalls: rs.map((r) => r.repoguideCallCount || 0),
                runsUsingRepoguide: rs.filter((r) => r.repoguideCalled).length
            };
        }
        for (const c of TREATED) {
            row[`d${c}`] = { tokens: rel(row[c].tokens, row.A.tokens), cost: rel(row[c].cost, row.A.cost), uncached: rel(row[c].uncached, row.A.uncached), wall: rel(row[c].wallS, row.A.wallS) };
        }
        perTask.push(row);
    }
    const pairs = (c, filter) => {
        let up = 0; let down = 0; let same = 0; let n = 0;
        for (const t of TASKS.tasks.filter(filter)) {
            for (let rep = 1; rep <= 3; rep++) {
                const a = runs.find((r) => r.taskId === t.id && r.cond === 'A' && r.rep === rep);
                const b = runs.find((r) => r.taskId === t.id && r.cond === c && r.rep === rep);
                if (!a || !b || !grades[a.runId] || !grades[b.runId]) { continue; }
                n++;
                const sa = SCORE[grades[a.runId].grade]; const sb = SCORE[grades[b.runId].grade];
                if (sb > sa) { up++; } else if (sb < sa) { down++; } else { same++; }
            }
        }
        return { n, up, down, same, holds: down <= up };
    };
    const groupStat = (c, g) => {
        const rows = perTask.filter((r) => r.group === g);
        const ds = rows.map((r) => r[`d${c}`].tokens).filter((x) => x != null);
        return {
            tasks: rows.length, medianDTokens: median(ds), minDTokens: Math.min(...ds), maxDTokens: Math.max(...ds),
            medianDCost: median(rows.map((r) => r[`d${c}`].cost)), medianDUncached: median(rows.map((r) => r[`d${c}`].uncached)),
            medianDWall: median(rows.map((r) => r[`d${c}`].wall)), tasksAtOrBelowMinus25: ds.filter((x) => x <= -0.25).length
        };
    };
    const verdicts = {};
    for (const c of TREATED) {
        const lookup = groupStat(c, 'lookup');
        const h1 = { ...lookup, holds: lookup.medianDTokens != null && lookup.medianDTokens <= -0.25 };
        const h2 = { all: pairs(c, () => true), lookup: pairs(c, (t) => t.group === 'lookup') };
        h2.holds = h2.all.holds && h2.lookup.holds;
        const cr = runs.filter((r) => r.cond === c);
        verdicts[c] = {
            verdict: h1.holds && h2.holds ? 'Supported' : h1.holds || h2.holds ? 'Mixed' : 'Not supported', h1, h2,
            groups: { lookup, changed: groupStat(c, 'changed'), control: groupStat(c, 'control') },
            repoguideUse: { runs: cr.length, runsCalling: cr.filter((r) => r.repoguideCalled).length, calls: cr.reduce((s, r) => s + (r.repoguideCallCount || 0), 0) }
        };
    }
    let overhead = null;
    const ohFile = path.join(RESULTS, 'overhead.jsonl');
    if (fs.existsSync(ohFile)) {
        const oh = fs.readFileSync(ohFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
        const first = (c) => { const r = oh.find((x) => x.cond === c); const u = r && r.firstRequestUsage; return u ? (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) : null; };
        overhead = { firstRequestA: first('A'), firstRequestB: first('B') };
        overhead.delta = overhead.firstRequestA != null && overhead.firstRequestB != null ? overhead.firstRequestB - overhead.firstRequestA : null;
    }
    const toolUse = {};
    for (const c of CONDS) {
        toolUse[c] = {};
        for (const r of runs.filter((x) => x.cond === c)) { for (const [n, v] of Object.entries(r.toolCalls)) { toolUse[c][n] = (toolUse[c][n] || 0) + v; } }
    }
    const totals = {
        runs: runs.length, records: all.length, costUsd: all.reduce((s, r) => s + (r.costUsd || 0), 0), wallMin: all.reduce((s, r) => s + r.wallMs, 0) / 60000,
        infraFailures: all.filter((r) => r.infraFailure).length, repoguideRestores: all.filter((r) => (r.repoguideChanged || []).length).length,
        memoryFilesSeen: all.filter((r) => (r.memoryFiles || []).length).length, dirtyBefore: all.filter((r) => r.dirtyBefore).length
    };
    const summary = { verdicts, overhead, toolUse, totals, perTask };
    fs.writeFileSync(path.join(RESULTS, 'summary.json'), JSON.stringify(summary, null, 2));

    const md = ['| Task | Group | A tokens | B tokens | Δ B | C tokens | Δ C | A cost | B cost | C cost | A s | B s | C s | A tools | B tools | C tools | B RG calls | C RG calls | A | B | C |',
        '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|'];
    for (const r of perTask) {
        const g = (c) => r[c].grades.map((x) => x[0]).join('');
        md.push(`| ${r.id} | ${r.group} | ${k(r.A.tokens)} | ${k(r.B.tokens)} | ${pct(r.dB.tokens)} | ${k(r.C.tokens)} | ${pct(r.dC.tokens)} | $${r.A.cost?.toFixed(3)} | $${r.B.cost?.toFixed(3)} | $${r.C.cost?.toFixed(3)} | ${r.A.wallS?.toFixed(0)} | ${r.B.wallS?.toFixed(0)} | ${r.C.wallS?.toFixed(0)} | ${r.A.toolCalls} | ${r.B.toolCalls} | ${r.C.toolCalls} | ${r.B.repoguideCalls.join('/')} | ${r.C.repoguideCalls.join('/')} | ${g('A')} | ${g('B')} | ${g('C')} |`);
    }
    md.push('', 'Medians of 3 runs. Tokens = input + output + cache read + cache write, all models. Grades per repeat: C = correct, P = partly, W = wrong. RG calls = RepoGuide tool calls per repeat.', '');
    for (const c of TREATED) {
        const v = verdicts[c];
        md.push(`**${c} vs A: ${v.verdict}.** H1: lookup median Δ tokens ${pct(v.h1.medianDTokens)} (range ${pct(v.h1.minDTokens)} to ${pct(v.h1.maxDTokens)}; ${v.h1.tasksAtOrBelowMinus25}/8 tasks at or below -25%; bar -25%): ${v.h1.holds ? 'holds' : 'fails'}. H2: all pairs down ${v.h2.all.down} / up ${v.h2.all.up} / same ${v.h2.all.same} of ${v.h2.all.n}; lookup pairs down ${v.h2.lookup.down} / up ${v.h2.lookup.up} / same ${v.h2.lookup.same} of ${v.h2.lookup.n}: ${v.h2.holds ? 'holds' : 'fails'}. RepoGuide called in ${v.repoguideUse.runsCalling}/${v.repoguideUse.runs} runs (${v.repoguideUse.calls} calls).`, '');
    }
    fs.writeFileSync(path.join(RESULTS, 'summary.md'), md.join('\n'));
    console.log(md.join('\n'));
    console.log(JSON.stringify({ groups: Object.fromEntries(TREATED.map((c) => [c, verdicts[c].groups])), overhead, toolUse, totals }, null, 2));
}
main();
