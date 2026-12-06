#!/usr/bin/env node
/*
 * T-018 summary: per-task A vs B medians, H1 and H2 against the pre-registered bar.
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

const median = (xs) => { const s = xs.filter((x) => x != null).sort((a, b) => a - b); if (!s.length) { return null; } const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (x) => (x == null ? 'n/a' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(0)}%`);
const k = (x) => (x == null ? 'n/a' : x >= 10000 ? `${(x / 1000).toFixed(0)}k` : x >= 1000 ? `${(x / 1000).toFixed(1)}k` : String(Math.round(x)));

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
        for (const c of ['A', 'B']) {
            const rs = runs.filter((r) => r.taskId === t.id && r.cond === c);
            row[c] = {
                n: rs.length,
                tokens: median(rs.map((r) => r.tokens.total)), input: median(rs.map((r) => r.tokens.input)), output: median(rs.map((r) => r.tokens.output)),
                cacheRead: median(rs.map((r) => r.tokens.cacheRead)), cacheWrite: median(rs.map((r) => r.tokens.cacheWrite)),
                uncached: median(rs.map((r) => r.tokens.input + r.tokens.output + r.tokens.cacheWrite)),
                cost: median(rs.map((r) => r.costUsd)), wallS: median(rs.map((r) => r.wallMs / 1000)), toolCalls: median(rs.map((r) => r.toolCallCount)),
                turns: median(rs.map((r) => r.numTurns)),
                grades: rs.sort((a, b) => a.rep - b.rep).map((r) => (grades[r.runId] || {}).grade || '?'),
                score: rs.reduce((s, r) => s + (SCORE[(grades[r.runId] || {}).grade] ?? 0), 0),
                mcpCalls: rs.reduce((s, r) => s + Object.entries(r.toolCalls).filter(([n]) => n.startsWith('mcp__')).reduce((a, [, v]) => a + v, 0), 0)
            };
        }
        row.dTokens = row.A.tokens ? (row.B.tokens - row.A.tokens) / row.A.tokens : null;
        row.dCost = row.A.cost ? (row.B.cost - row.A.cost) / row.A.cost : null;
        row.dUncached = row.A.uncached ? (row.B.uncached - row.A.uncached) / row.A.uncached : null;
        row.dWall = row.A.wallS ? (row.B.wallS - row.A.wallS) / row.A.wallS : null;
        perTask.push(row);
    }
    const pairs = (filter) => {
        let up = 0; let down = 0; let same = 0; let n = 0;
        for (const t of TASKS.tasks.filter(filter)) {
            for (let rep = 1; rep <= 3; rep++) {
                const a = runs.find((r) => r.taskId === t.id && r.cond === 'A' && r.rep === rep);
                const b = runs.find((r) => r.taskId === t.id && r.cond === 'B' && r.rep === rep);
                if (!a || !b || !grades[a.runId] || !grades[b.runId]) { continue; }
                n++;
                const sa = SCORE[grades[a.runId].grade]; const sb = SCORE[grades[b.runId].grade];
                if (sb > sa) { up++; } else if (sb < sa) { down++; } else { same++; }
            }
        }
        return { n, up, down, same, holds: down <= up };
    };
    const groupStat = (g) => {
        const rows = perTask.filter((r) => r.group === g);
        const ds = rows.map((r) => r.dTokens).filter((x) => x != null);
        const dc = rows.map((r) => r.dCost).filter((x) => x != null);
        const du = rows.map((r) => r.dUncached).filter((x) => x != null);
        return { tasks: rows.length, medianDTokens: median(ds), minDTokens: Math.min(...ds), maxDTokens: Math.max(...ds), medianDCost: median(dc), medianDUncached: median(du), tasksBelowMinus25: ds.filter((x) => x <= -0.25).length };
    };
    const lookup = groupStat('lookup');
    const h1 = { ...lookup, holds: lookup.medianDTokens != null && lookup.medianDTokens <= -0.25 };
    const h2 = { all: pairs(() => true), lookup: pairs((t) => t.group === 'lookup') };
    h2.holds = h2.all.holds && h2.lookup.holds;
    const verdict = h1.holds && h2.holds ? 'Supported' : h1.holds || h2.holds ? 'Mixed' : 'Not supported';
    let overhead = null;
    const ohFile = path.join(RESULTS, 'overhead.jsonl');
    if (fs.existsSync(ohFile)) {
        const oh = fs.readFileSync(ohFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
        const first = (c) => { const r = oh.find((x) => x.cond === c); const u = r && r.firstRequestUsage; return u ? (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) : null; };
        overhead = { firstRequestA: first('A'), firstRequestB: first('B') };
        overhead.delta = overhead.firstRequestA != null && overhead.firstRequestB != null ? overhead.firstRequestB - overhead.firstRequestA : null;
    }
    const toolUse = {};
    for (const r of runs.filter((x) => x.cond === 'B')) { for (const [n, v] of Object.entries(r.toolCalls)) { toolUse[n] = (toolUse[n] || 0) + v; } }
    const toolUseA = {};
    for (const r of runs.filter((x) => x.cond === 'A')) { for (const [n, v] of Object.entries(r.toolCalls)) { toolUseA[n] = (toolUseA[n] || 0) + v; } }
    const totals = { runs: runs.length, records: all.length, costUsd: all.reduce((s, r) => s + (r.costUsd || 0), 0), infraFailures: all.filter((r) => r.infraFailure).length, repoguideRestores: all.filter((r) => (r.repoguideChanged || []).length).length };
    const summary = { verdict, h1, h2, groups: { lookup, changed: groupStat('changed'), control: groupStat('control') }, overhead, toolUseB: toolUse, toolUseA, totals, perTask };
    fs.writeFileSync(path.join(RESULTS, 'summary.json'), JSON.stringify(summary, null, 2));

    const md = ['| Task | Group | A tokens | B tokens | Δ tokens | A cost | B cost | Δ cost | A s | B s | A tools | B tools (mcp) | A grades | B grades |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|'];
    for (const r of perTask) {
        md.push(`| ${r.id} | ${r.group} | ${k(r.A.tokens)} | ${k(r.B.tokens)} | ${pct(r.dTokens)} | $${r.A.cost?.toFixed(3)} | $${r.B.cost?.toFixed(3)} | ${pct(r.dCost)} | ${r.A.wallS?.toFixed(0)} | ${r.B.wallS?.toFixed(0)} | ${r.A.toolCalls} | ${r.B.toolCalls} (${r.B.mcpCalls}) | ${r.A.grades.map((g) => g[0]).join('')} | ${r.B.grades.map((g) => g[0]).join('')} |`);
    }
    md.push('', `Verdict: **${verdict}**. H1 (lookup median Δ tokens ${pct(h1.medianDTokens)}, range ${pct(h1.minDTokens)} to ${pct(h1.maxDTokens)}, bar -25%): ${h1.holds ? 'holds' : 'fails'}. H2 all pairs: down ${h2.all.down} / up ${h2.all.up} / same ${h2.all.same} of ${h2.all.n}; lookup pairs: down ${h2.lookup.down} / up ${h2.lookup.up} / same ${h2.lookup.same} of ${h2.lookup.n}: ${h2.holds ? 'holds' : 'fails'}.`);
    fs.writeFileSync(path.join(RESULTS, 'summary.md'), md.join('\n'));
    console.log(md.join('\n'));
    console.log(JSON.stringify({ groups: summary.groups, overhead, toolUseB: toolUse, toolUseA, totals }, null, 2));
}
main();
