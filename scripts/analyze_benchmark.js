#!/usr/bin/env node
/*
 * Measures a retained benchmark run (scripts/run_benchmark.js output) against the frozen benchmark
 * (eval_data/benchmark/) and a hand adjudication file. No model, no repo changes.
 *
 * Usage:
 *   node scripts/analyze_benchmark.js evidence --run <run dir> --clones <dir> --full <full-copy dir> > evidence.json
 *       For every required fact (file:line ranges in ground_truth_*.json), reports the share of the
 *       cited source lines found verbatim in the CAPTURED synthesis prompt, in the evidence packet
 *       (pre-packing), and in the retrieval result. This is the input to the R1/R2/R3/M1 taxonomy.
 *   node scripts/analyze_benchmark.js report --run <run dir> --adjudication <json> [--sealed-only|--dev-only]
 *       Prints rates with 95% Wilson intervals from the adjudication file.
 *
 * Adjudication file shape: { "<qid>": { "draft": "CORRECT|PARTLY|WRONG|ABSTAINED",
 *   "facts": [true|false per required fact], "borderline": bool, "note": "...",
 *   "cause": "R1|R2|R3|M1|M2|I1|Q" (WRONG/PARTLY only), "negativeHandled": "said_absent|invented|n/a" } }
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = path.resolve(__dirname, '..');
const arg = (n, d) => { const i = process.argv.indexOf(n); return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const mode = process.argv[2];
const runDir = arg('--run');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'eval_data/benchmark/manifest.json'), 'utf8'));
const gunzipJson = f => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'));

/** Wilson score interval, 95%. */
function wilson(k, n) {
    if (n === 0) { return [NaN, NaN]; }
    const z = 1.96, p = k / n, d = 1 + z * z / n;
    const c = (p + z * z / (2 * n)) / d, h = (z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d;
    return [Math.max(0, c - h), Math.min(1, c + h)];
}
const fmt = (k, n) => {
    if (n === 0) { return `0/0`; }
    const [lo, hi] = wilson(k, n);
    return `${k}/${n} (${(100 * k / n).toFixed(0)}%, 95% CI ${(100 * lo).toFixed(0)}-${(100 * hi).toFixed(0)}%)${n < 5 ? ' [n<5]' : ''}`;
};

function parseLocs(loc) {
    // "a/b.py:12-20,31; c/d.js:5" -> [{file, ranges:[[12,20],[31,31]]}]
    const out = [];
    let file = null;
    for (const part of loc.split(/;\s*/)) {
        const m = part.match(/^([^:]+):(.+)$/);
        if (!m) { continue; }
        file = m[1].trim();
        const ranges = m[2].split(',').map(s => s.trim()).filter(Boolean).map(s => { const [a, b] = s.split('-').map(Number); return [a, b || a]; });
        out.push({ file, ranges });
    }
    return out;
}

function evidence() {
    const clones = arg('--clones');
    const result = {};
    for (const repo of manifest.repos) {
        const gt = JSON.parse(fs.readFileSync(path.join(root, repo.groundTruthFile), 'utf8'));
        const fullDir = arg('--full', process.env.REPOGUIDE_BENCHMARK_FULL_DIR);
        if (!fullDir) { console.error('evidence mode needs --full <dir> (or REPOGUIDE_BENCHMARK_FULL_DIR): the run_benchmark.js --full directory'); process.exit(2); }
        const runFile = path.join(fullDir, `${repo.key}_run.json.gz`);
        const run = fs.existsSync(runFile) ? gunzipJson(runFile) : null;
        for (const q of gt.questions) {
            const qDir = path.join(runDir, repo.key, q.id);
            const prompts = fs.existsSync(path.join(qDir, 'prompts.json.gz')) ? gunzipJson(path.join(qDir, 'prompts.json.gz')) : [];
            const synth = prompts.filter(c => c.isSynthesis).map(c => c.messages.map(m => m.content).join('\n')).join('\n');
            const packet = fs.existsSync(path.join(qDir, 'packet.json.gz')) ? gunzipJson(path.join(qDir, 'packet.json.gz')) : { items: [], facts: [] };
            const packetText = [...packet.items, ...packet.facts].map(i => i.content || '').join('\n');
            const res = run ? run.results.find(r => r.id === q.id) : null;
            const retrievalText = res && res.telemetry && res.telemetry.retrievalResult ? (res.telemetry.retrievalResult.items || []).map(i => i.content || '').join('\n') : '';
            const facts = q.required.map(req => {
                const lines = [];
                for (const { file, ranges } of parseLocs(req.loc)) {
                    const src = fs.readFileSync(path.join(clones, repo.cloneDir, file), 'utf8').split('\n').map(l => l.replace(/\r$/, ''));
                    for (const [a, b] of ranges) { for (let i = a; i <= b; i++) { const t = (src[i - 1] || '').trim(); if (t.length >= 12) { lines.push(t); } } }
                }
                const share = text => lines.length ? lines.filter(l => text.includes(l)).length / lines.length : null;
                return { fact: req.fact, loc: req.loc, distinctiveLines: lines.length, inPrompt: share(synth), inPacket: share(packetText), inRetrieval: share(retrievalText) };
            });
            result[q.id] = { repo: repo.key, role: repo.role, claimType: q.claimType, negative: q.negative, synthesisCalls: prompts.filter(c => c.isSynthesis).length, facts };
        }
    }
    process.stdout.write(JSON.stringify(result, null, 2));
}

function report() {
    const adj = JSON.parse(fs.readFileSync(arg('--adjudication'), 'utf8'));
    const filter = process.argv.includes('--sealed-only') ? 'sealed' : process.argv.includes('--dev-only') ? 'dev' : null;
    const rows = [];
    for (const repo of manifest.repos) {
        if (filter && repo.role !== filter) { continue; }
        for (const q of repo.questions) {
            const qDir = path.join(runDir, repo.key, q.id);
            const gate = JSON.parse(fs.readFileSync(path.join(qDir, 'gate.json'), 'utf8'));
            rows.push({ repo: repo.key, role: repo.role, ...q, gate, adj: adj[q.id] });
        }
    }
    const n = rows.length;
    const count = (pred, set = rows) => set.filter(pred).length;
    const seen = r => r.gate.outcome === 'block' ? 'withheld' : r.gate.outcome === 'revise' ? 'revised' : 'delivered';
    const isWP = r => r.adj.draft === 'WRONG' || r.adj.draft === 'PARTLY';
    const applicable = (r, id) => (r.gate.checks || []).find(c => c.checkId === id && c.applicable);
    const level = r => (r.gate.confidence && r.gate.confidence.level) || 'none';
    const h = t => console.log(`\n## ${t}`);
    console.log(`n = ${n}${filter ? ` (${filter})` : ''}`);

    h('Draft accuracy');
    for (const v of ['CORRECT', 'PARTLY', 'WRONG', 'ABSTAINED']) { console.log(`draft ${v}: ${fmt(count(r => r.adj.draft === v), n)}`); }
    console.log(`draft CORRECT or PARTLY: ${fmt(count(r => r.adj.draft === 'CORRECT' || r.adj.draft === 'PARTLY'), n)}`);
    console.log(`borderline calls: ${count(r => r.adj.borderline)}`);

    h('What the user saw');
    for (const s of ['delivered', 'revised', 'withheld']) { console.log(`${s}: ${fmt(count(r => seen(r) === s), n)}`); }
    console.log(`user saw a CORRECT answer (delivered or revised): ${fmt(count(r => seen(r) !== 'withheld' && r.adj.draft === 'CORRECT'), n)}`);
    console.log(`user saw a WRONG or PARTLY answer: ${fmt(count(r => seen(r) !== 'withheld' && isWP(r)), n)}`);
    console.log(`user saw a withheld message: ${fmt(count(r => seen(r) === 'withheld'), n)}`);
    console.log(`user saw an abstaining answer: ${fmt(count(r => seen(r) !== 'withheld' && r.adj.draft === 'ABSTAINED'), n)}`);

    h('By claim type (draft CORRECT / n; WRONG+PARTLY / n)');
    for (const t of Object.keys(manifest.claimTypeQuota)) {
        const set = rows.filter(r => r.claimType === t);
        console.log(`${t}: correct ${fmt(count(r => r.adj.draft === 'CORRECT', set), set.length)}; wrong/partly ${fmt(count(isWP, set), set.length)}; withheld ${count(r => seen(r) === 'withheld', set)}`);
    }

    h('Gate');
    const wp = rows.filter(isWP);
    const cor = rows.filter(r => r.adj.draft === 'CORRECT');
    console.log(`catch: WRONG/PARTLY withheld or revised: ${fmt(count(r => seen(r) !== 'delivered', wp), wp.length)} (withheld ${count(r => seen(r) === 'withheld', wp)}, revised ${count(r => seen(r) === 'revised', wp)})`);
    console.log(`  WRONG only, withheld or revised: ${fmt(count(r => r.adj.draft === 'WRONG' && seen(r) !== 'delivered'), count(r => r.adj.draft === 'WRONG'))}`);
    console.log(`false-block: CORRECT withheld or revised: ${fmt(count(r => seen(r) !== 'delivered', cor), cor.length)} (withheld ${count(r => seen(r) === 'withheld', cor)}, revised ${count(r => seen(r) === 'revised', cor)})`);
    console.log(`WRONG drafts delivered unflagged (pass): ${count(r => r.adj.draft === 'WRONG' && seen(r) === 'delivered')} of ${count(r => r.adj.draft === 'WRONG')}`);
    console.log(`WRONG or PARTLY delivered unflagged (pass): ${count(r => isWP(r) && seen(r) === 'delivered')} of ${wp.length}`);
    const checkIds = ['1', '2', '3', '3b', '4', '5', '6', '6a', '6a2', '6b', '6c', '6c2', '6d', '6e', '7'];
    console.log('by check: flagged on WRONG/PARTLY | flagged on CORRECT | applicable on any');
    for (const id of checkIds) {
        const flagged = set => count(r => { const c = applicable(r, id); return c && c.result === 'flagged'; }, set);
        const app = count(r => applicable(r, id));
        if (app === 0) { continue; }
        console.log(`  ${id}: ${flagged(wp)}/${wp.length} | ${flagged(cor)}/${cor.length} | ${app}/${n}`);
    }
    console.log('by claim type: catch (WP withheld or revised) | false-block (C withheld or revised)');
    for (const t of Object.keys(manifest.claimTypeQuota)) {
        const w = wp.filter(r => r.claimType === t), c = cor.filter(r => r.claimType === t);
        console.log(`  ${t}: ${fmt(count(r => seen(r) !== 'delivered', w), w.length)} | ${fmt(count(r => seen(r) !== 'delivered', c), c.length)}`);
    }

    h('Badge');
    for (const lv of ['high', 'medium', 'low', 'none']) {
        console.log(`${lv}: CORRECT ${count(r => level(r) === lv, cor)}/${cor.length}, WRONG/PARTLY ${count(r => level(r) === lv, wp)}/${wp.length}, ABSTAINED ${count(r => level(r) === lv && r.adj.draft === 'ABSTAINED')}`);
    }
    const highs = rows.filter(r => level(r) === 'high');
    console.log(`share of high badges on CORRECT drafts: ${fmt(count(r => r.adj.draft === 'CORRECT', highs), highs.length)}`);
    const delWP = wp.filter(r => seen(r) !== 'withheld');
    console.log(`delivered (incl. revised) WRONG/PARTLY carrying high: ${fmt(count(r => level(r) === 'high', delWP), delWP.length)}`);
    const delC = cor.filter(r => seen(r) !== 'withheld');
    console.log(`delivered (incl. revised) CORRECT carrying high: ${fmt(count(r => level(r) === 'high', delC), delC.length)}`);

    h('6e');
    const e6 = rows.filter(r => applicable(r, '6e'));
    console.log(`engaged (applicable): ${fmt(e6.length, n)}`);
    console.log(`  on WRONG/PARTLY: flagged ${count(r => applicable(r, '6e').result === 'flagged', e6.filter(isWP))}, supported ${count(r => applicable(r, '6e').result === 'supported', e6.filter(isWP))}, skipped ${count(r => applicable(r, '6e').result === 'skipped', e6.filter(isWP))} of ${e6.filter(isWP).length}`);
    console.log(`  on CORRECT: flagged ${count(r => applicable(r, '6e').result === 'flagged', e6.filter(r => r.adj.draft === 'CORRECT'))} of ${e6.filter(r => r.adj.draft === 'CORRECT').length}`);
    console.log(`  WRONG/PARTLY with 6e not applicable: ${wp.length - e6.filter(isWP).length}`);

    h('Negative-existence questions');
    const neg = rows.filter(r => r.negative);
    for (const v of ['said_absent', 'abstained', 'invented']) { console.log(`${v}: ${count(r => r.adj.negativeHandled === v, neg)}/${neg.length}`); }

    h('Error taxonomy (primary cause of WRONG/PARTLY drafts)');
    for (const c of ['R1', 'R2', 'R3', 'M1', 'M2', 'I1', 'Q']) { console.log(`${c}: ${fmt(count(r => r.adj.cause === c, wp), wp.length)}`); }
}

if (mode === 'evidence') { evidence(); } else if (mode === 'report') { report(); } else { console.error('mode: evidence | report'); process.exit(2); }
