#!/usr/bin/env node
/*
 * T-018 grading. Rules come from tasks.json (frozen before the first run).
 *   node grade.js sheet   apply auto rules; write results/blind_sheet.md (every run, shuffled,
 *                         condition hidden) and results/blind_key.json (blind id -> run id)
 *   node grade.js merge   combine auto grades with results/manual_grades.json
 *                         ({ "<blindId>": { "grade": "CORRECT|PARTLY|WRONG", "note": "..." } };
 *                         an entry for an auto-graded run is an override and needs a note)
 *                         and write results/grades.json
 * The run analysed for each run id is attempt 2 if attempt 1 was an infrastructure failure
 * and was re-run, otherwise attempt 1. Harness-interrupted records are ignored.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const RESULTS = path.join(HERE, 'results');
const TASKS = JSON.parse(fs.readFileSync(path.join(HERE, 'tasks.json'), 'utf8'));
const SEED = 1018;

function finalRuns() {
    const recs = fs.readFileSync(path.join(RESULTS, 'runs.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
        .filter((r) => !r.harnessInterrupted);
    const by = {};
    for (const r of recs) { if (!by[r.runId] || r.attempt > by[r.runId].attempt) { by[r.runId] = r; } }
    return Object.values(by).sort((a, b) => a.seq - b.seq);
}

function autoGrade(task, run) {
    const g = task.grading;
    const a = g.auto || {};
    const text = run.answer || '';
    const re = (s) => new RegExp(s, 'i');
    if (g.mode === 'auto') {
        if (a.countOf) {
            const n = a.countOf.filter((k) => new RegExp(`\\b${k}\\b`).test(text)).length;
            return { grade: n >= a.correctMin ? 'CORRECT' : n >= a.partlyMin ? 'PARTLY' : 'WRONG', detail: `${n}/${a.countOf.length} keys` };
        }
        if ((a.wrongAny || []).some((s) => re(s).test(text))) { return { grade: 'WRONG', detail: 'wrongAny matched' }; }
        if ((a.correctAll || []).every((s) => re(s).test(text))) { return { grade: 'CORRECT', detail: 'correctAll matched' }; }
        if (a.partlyAll && a.partlyAll.every((s) => re(s).test(text)) && (!a.partlyAnyOf || a.partlyAnyOf.some((s) => re(s).test(text)))) {
            return { grade: 'PARTLY', detail: 'partly rule matched' };
        }
        return { grade: 'WRONG', detail: 'no rule matched' };
    }
    if (g.mode === 'auto-diff') {
        const lines = (run.diff || '').split('\n');
        const files = lines.filter((l) => l.startsWith('diff --git')).map((l) => l.split(' b/')[1]);
        const added = lines.filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1));
        const removed = lines.filter((l) => l.startsWith('-') && !l.startsWith('---')).map((l) => l.slice(1));
        const hit = added.some((l) => re(a.expectAdded).test(l));
        const clean = files.length === 1 && files[0] === a.file && added.length === 1 && removed.length === 1
            && re(a.expectRemoved).test(removed[0]) && !(run.untracked || []).length;
        return { grade: hit && clean ? 'CORRECT' : hit ? 'PARTLY' : 'WRONG', detail: `files=${files.join(',')} +${added.length} -${removed.length} untracked=${(run.untracked || []).length}` };
    }
    return null;
}

function shuffle(arr, seed) {
    let a = seed >>> 0;
    const r = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
}

function sheet() {
    const runs = finalRuns();
    const key = {};
    const lines = ['# T-018 blind grading sheet', '', 'Runs shuffled, condition hidden. Grade manual tasks into `manual_grades.json` by blind id; override an auto grade only with a note.', ''];
    // group by task so each rule is applied consistently; shuffle within the task
    for (const task of TASKS.tasks) {
        const rs = shuffle(runs.filter((r) => r.taskId === task.id), SEED + task.id.charCodeAt(0) * 31 + Number(task.id.slice(1)));
        lines.push(`## ${task.id}: ${task.prompt}`, '', `**Ground truth:** ${task.groundTruth}`, '', `**Rule (${task.grading.mode}):** ${task.grading.rule}`, '');
        rs.forEach((r, i) => {
            const id = `${task.id}-x${i + 1}`;
            key[id] = r.runId;
            const ag = autoGrade(task, r);
            lines.push(`### ${id}${ag ? `  (auto: ${ag.grade}; ${ag.detail})` : ''}`, '');
            lines.push('```text', (r.answer || '(no answer)').trim(), '```');
            if (task.suffix === 'edit') { lines.push('', '```diff', (r.diff || '(no diff)').trim(), '```'); }
            lines.push('');
        });
    }
    fs.writeFileSync(path.join(RESULTS, 'blind_sheet.md'), lines.join('\n'));
    fs.writeFileSync(path.join(RESULTS, 'blind_key.json'), JSON.stringify(key, null, 2));
    console.log(`blind sheet: ${Object.keys(key).length} runs`);
}

function merge() {
    const runs = finalRuns();
    const key = JSON.parse(fs.readFileSync(path.join(RESULTS, 'blind_key.json'), 'utf8'));
    const manualFile = path.join(RESULTS, 'manual_grades.json');
    const manual = fs.existsSync(manualFile) ? JSON.parse(fs.readFileSync(manualFile, 'utf8')) : {};
    const inv = Object.fromEntries(Object.entries(key).map(([b, r]) => [r, b]));
    const out = {};
    const missing = [];
    for (const r of runs) {
        const task = TASKS.tasks.find((t) => t.id === r.taskId);
        const blindId = inv[r.runId];
        const ag = autoGrade(task, r);
        const m = manual[blindId];
        if (m && ag && !m.note) { throw new Error(`override of ${blindId} needs a note`); }
        const grade = m ? m.grade : ag ? ag.grade : null;
        if (!grade) { missing.push(blindId); continue; }
        out[r.runId] = { grade, source: m ? (ag ? 'override' : 'manual') : 'auto', blindId, auto: ag ? ag.grade : null, note: m ? m.note || '' : ag.detail };
    }
    if (missing.length) { console.log(`ungraded: ${missing.join(', ')}`); }
    fs.writeFileSync(path.join(RESULTS, 'grades.json'), JSON.stringify(out, null, 2));
    console.log(`grades.json: ${Object.keys(out).length} graded, ${missing.length} missing`);
}

const cmd = process.argv[2];
if (cmd === 'sheet') { sheet(); } else if (cmd === 'merge') { merge(); } else { console.error('usage: grade.js sheet | merge'); process.exit(1); }
module.exports = { autoGrade };
