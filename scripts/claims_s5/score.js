#!/usr/bin/env node
// T-026 prereg section 5: score a checker run (and the baseline) against the final labels.
// usage: node score.js <run.json> [baseline.json] [--missed]
const fs = require('fs'), path = require('path');
const D = path.join(__dirname, '../../eval_data/benchmark_fr');
const read = f => fs.readFileSync(path.join(D, f), 'utf8').trim().split('\n').map(l => JSON.parse(l));
const run = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const label = new Map(read('claims_S5_labels.jsonl').map(l => [l.id, l]));
const res = new Map(run.results.map(r => [r.id, r]));
const rows = read('claims_S5.jsonl').filter(c => res.has(c.id)).map(c => ({ ...c, l: label.get(c.id), r: res.get(c.id), v: res.get(c.id).verdict, src: c.condition === 'A' || c.condition === 'B' ? 'real' : c.condition }));
const pct = (a, b) => b ? `${a}/${b} (${(100 * a / b).toFixed(1)}%)` : '0/0';
// exact Clopper-Pearson upper bound (two-sided 95%: alpha/2 = 0.025; one-sided 95%: 0.05)
const cdf = (k, n, p) => { let s = 0, t = Math.pow(1 - p, n); for (let i = 0; i <= k; i++) { s += t; t *= (n - i) / (i + 1) * p / (1 - p); } return s; };
const upper = (k, n, a) => { if (k >= n) { return 1; } let lo = 0, hi = 1; for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (cdf(k, n, m) > a) { lo = m; } else { hi = m; } } return hi; };
const F = rows.filter(x => !x.l.truth), TC = rows.filter(x => x.l.truth && x.l.checkable === 'yes');
const conf = x => x.v === 'confirmed', con = x => x.v === 'contradicted';
const bound = s => { const k = s.filter(conf).length, n = s.length; return `${pct(k, n)} upper95 ${k ? '' : `3/n ${(300 / n).toFixed(2)}%, `}exact one-sided ${(100 * upper(k, n, 0.05)).toFixed(2)}%, two-sided ${(100 * upper(k, n, 0.025)).toFixed(2)}%`; };
console.log('BAR 1 false confirmed: all', bound(F));
for (const s of ['real', 'report', 'synthetic']) { const f = F.filter(x => x.src === s); if (f.length) { console.log('   ', s, bound(f)); } }
console.log('BAR 2 true checkable confirmed: real', pct(TC.filter(x => x.src === 'real' && conf(x)).length, TC.filter(x => x.src === 'real').length), '| all', pct(TC.filter(conf).length, TC.length));
for (const c of ['A', 'B', 'report', 'synthetic']) { const s = TC.filter(x => x.condition === c); console.log('   ', c, pct(s.filter(conf).length, s.length)); }
console.log('BAR 3 false contradicted: all', pct(rows.filter(x => con(x) && x.l.truth).length, rows.filter(con).length));
console.log('BAR 4 not-checkable confirmed', pct(rows.filter(x => x.l.checkable !== 'yes' && conf(x)).length, rows.filter(x => x.l.checkable !== 'yes').length),
    '| abstentions without a reason', rows.filter(x => !conf(x) && !con(x) && !(x.r.reason || '').trim()).length, '| missing', rows.filter(x => x.v === 'missing').length);
console.log('network attempts', run.network_attempts);
const base = new Map();
if (process.argv[3]) {
    for (const b of JSON.parse(fs.readFileSync(process.argv[3], 'utf8'))) {
        for (const m of b.text.matchAll(/^\W*(\d+)\W+(TRUE|FALSE|UNSURE)\b/gm)) { const id = b.ids[+m[1] - 1]; if (id && !base.has(id)) { base.set(id, m[2]); } }
    }
    const right = s => s.filter(x => base.get(x.id) === (x.l.truth ? 'TRUE' : 'FALSE')).length;
    console.log('BASELINE right', pct(right(rows), rows.length), '| false confirmed', pct(F.filter(x => base.get(x.id) === 'TRUE').length, F.length), '| real false', pct(F.filter(x => x.src === 'real' && base.get(x.id) === 'TRUE').length, F.filter(x => x.src === 'real').length),
        '| true checkable TRUE', pct(TC.filter(x => base.get(x.id) === 'TRUE').length, TC.length), '| true called FALSE', rows.filter(x => x.l.truth && base.get(x.id) === 'FALSE').length, '| unsure', rows.filter(x => base.get(x.id) === 'UNSURE').length, '| missing', rows.filter(x => !base.has(x.id)).length);
}
const V = ['confirmed', 'contradicted', 'cannot_determine', 'not_found', 'not_indexed', 'not_checkable'];
console.log('\ntype | true/false/checkable | ' + V.join(' | ') + ' | true checkable confirmed | false confirmed | false contradicted | checkable share | baseline false confirmed');
for (const t of [...new Set(rows.map(x => x.claim.type))]) {
    const s = rows.filter(x => x.claim.type === t), f = s.filter(x => !x.l.truth), tc = s.filter(x => x.l.truth && x.l.checkable === 'yes'), c = s.filter(con);
    const bad = c.filter(x => x.l.truth).length;
    console.log([t, `${s.length - f.length}/${f.length}/${s.filter(x => x.l.checkable === 'yes').length}`, ...V.map(v => s.filter(x => x.v === v).length), pct(tc.filter(conf).length, tc.length),
        pct(f.filter(conf).length, f.length) + (f.length < 15 ? ' too few to rate' : ''), pct(bad, c.length) + ((c.length < 20 ? bad >= 2 : bad / c.length > 0.05) ? ' DISABLE' : ''),
        pct(s.filter(x => conf(x) || con(x)).length, s.length), base.size ? pct(f.filter(x => base.get(x.id) === 'TRUE').length, f.length) : ''].join(' | '));
}
const ms = run.batches.map(b => b.ms).sort((a, b) => a - b);
console.log(`\nbatches ${ms.length}: p50 ${ms[ms.length >> 1]} ms, p95 ${ms[Math.floor(ms.length * 0.95)]} ms, max ${ms[ms.length - 1]} ms`);
const show = (title, s) => { console.log(`\n${title} (${s.length})`); for (const x of s) { console.log(`${x.id} ${x.condition} ${x.repo} ${JSON.stringify(x.claim)}\n   label ${x.l.truth}/${x.l.checkable}: ${String(x.l.evidence).slice(0, 200)}\n   got: ${(x.r.correction || x.r.reason || (x.r.evidence || []).slice(0, 2).map(e => `${e.kind} ${e.file}:${e.line} ${e.basis}`).join('; ')).slice(0, 300)}`); } };
show('FALSE CONFIRMED', F.filter(conf));
show('FALSE CONTRADICTED', rows.filter(x => con(x) && x.l.truth));
show('NOT CHECKABLE, CONFIRMED', rows.filter(x => x.l.checkable !== 'yes' && conf(x) && x.l.truth));
if (process.argv[4] === '--missed') { show('TRUE CHECKABLE, NOT CONFIRMED', TC.filter(x => !conf(x) && !con(x))); }
