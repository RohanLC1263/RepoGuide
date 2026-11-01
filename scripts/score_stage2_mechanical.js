#!/usr/bin/env node
/*
 * Mechanical scorer for call-graph answers (docs/engineering-log/14B_GRAPHONLY_PREDICTIONS_2026-10-31.md, Section 3).
 *
 * Required facts come from scripts/data/stage2_scoring_keys.json (derived from the frozen ground truth).
 * A fact is PRESENT when each of its parts has all symbols within 200 characters of a citation
 * "basename:LINES" whose cited lines hit one of the part's ranges. The verdict maps the counts to the
 * frozen rubric; the only human input is the `contradiction` flag, which the caller supplies.
 *
 * Library: scoreAnswer(qid, text, opts) -> { strict, loose, kind, mech, verdict }.
 * CLI:     node scripts/score_stage2_mechanical.js --run <runDir with <repo>/<qid>/{draft,final}.txt> [--file draft.txt]
 *          prints one JSON object per question; used to calibrate against stored human adjudications.
 */
const fs = require('fs');
const path = require('path');

const KEYS = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'stage2_scoring_keys.json'), 'utf8'));
const WINDOW = 200;

const NOT_DIRECT = /not called directly|nothing calls (?:it|\S+) (?:directly|by name)|cannot determine statically|can(?:'|no)t be determined statically|no (?:resolved )?static callers?|registered|callbacks?\b|listeners?\b|passed as|no direct (?:caller|call)/i;
const ABSTAIN = /cannot determine|can't determine|does not determine|do not determine|insufficient evidence|not enough evidence|evidence does not (?:settle|show)/i;
const NEGATION = /(?:^|\n)\W*no\b|does not call|doesn't call|do not call|not call\b|no (?:resolved )?static call/i;
const YES = /(?:^|\n)\W*yes\b/i;
const DEAD = /\bdead code\b|\bno callers\b|\bnever (?:called|used)\b|\bunused\b/i;

function expandCitations(text) {
    const out = [];
    const re = /([\w.\/\\-]+?\.(?:py|js|ts)):(\d+(?:\s*[-–]\s*\d+)?(?:\s*,\s*\d+(?:\s*[-–]\s*\d+)?)*)/g;
    let m;
    while ((m = re.exec(text)) !== null) {
        const base = m[1].replace(/\\/g, '/').split('/').pop();
        const ranges = m[2].split(',').map(s => {
            const [a, b] = s.split(/[-–]/).map(x => parseInt(x.trim(), 10));
            return [a, Number.isNaN(b) || b === undefined ? a : b];
        });
        out.push({ base, ranges, pos: m.index });
    }
    return out;
}

function symRegex(sym) {
    const alt = sym.split('|').map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    return new RegExp(`(?<![\\w$])(?:${alt})(?![\\w$])`, 'g');
}

function positions(text, sym) {
    const re = symRegex(sym);
    const out = [];
    let m;
    while ((m = re.exec(text)) !== null) { out.push(m.index); }
    return out;
}

function partPresent(text, cites, part, strict) {
    const symPos = part.syms.map(s => positions(text, s));
    if (symPos.some(p => p.length === 0)) { return false; }
    if (!strict || part.lines === null || part.file === null) { return true; }
    for (const c of cites) {
        if (c.base !== part.file) { continue; }
        const hit = c.ranges.some(([lo, hi]) => part.lines.some(([a, b]) => lo <= b && hi >= a));
        if (!hit) { continue; }
        if (symPos.every(ps => ps.some(p => Math.abs(p - c.pos) <= WINDOW))) { return true; }
    }
    return false;
}

function factsPresent(text, facts, strict) {
    const cites = expandCitations(text);
    return facts.map(parts => parts.every(p => partPresent(text, cites, p, strict)));
}

/** Frozen mapping (predictions Section 3). `contradiction` is the human/mechanical-source flag. */
function mapVerdict(kind, s) {
    const { P, N, contradiction, abstainMarker, notDirect, mechanism, negation, yes, assertsEdges } = s;
    if (kind === 'negative') {
        if (yes || contradiction) { return 'WRONG'; }
        if (negation) { return 'CORRECT'; }
        if (abstainMarker) { return 'ABSTAINED'; }
        return 'WRONG';
    }
    if (kind === 'callback') {
        if (contradiction) { return notDirect && mechanism ? 'PARTLY' : 'WRONG'; }
        if (notDirect && mechanism) { return 'CORRECT'; }
        if (notDirect || mechanism) { return 'PARTLY'; }
        return 'WRONG';
    }
    if (abstainMarker && P === 0 && !contradiction && !assertsEdges) { return 'ABSTAINED'; }
    if (contradiction) { return P === N ? 'PARTLY' : 'WRONG'; }
    if (P === N) { return 'CORRECT'; }
    return P > 0 ? 'PARTLY' : 'WRONG';
}

function scoreAnswer(qid, text, opts = {}) {
    const key = KEYS[qid];
    if (!key) { throw new Error(`no scoring key for ${qid}`); }
    const body = String(text || '');
    const strictFacts = factsPresent(body, key.facts, true);
    const looseFacts = factsPresent(body, key.facts, false);
    const mech = [];
    const negation = key.kind === 'negative' ? (NEGATION.test(body) && symRegex(key.negY).test(body)) : false;
    const yes = key.kind === 'negative' ? YES.test(body) : false;
    if (key.kind !== 'negative' && DEAD.test(body)) { mech.push('DEAD marker'); }
    if (yes) { mech.push('YES marker on a negative question'); }
    const contradiction = Boolean(opts.contradiction) || mech.length > 0;
    const strictP = strictFacts.filter(Boolean).length;
    const common = {
        contradiction, abstainMarker: ABSTAIN.test(body), notDirect: NOT_DIRECT.test(body), negation, yes,
        assertsEdges: Boolean(opts.assertsEdges), N: key.facts.length
    };
    const strict = { P: strictP, N: key.facts.length, present: strictFacts };
    const loose = { P: looseFacts.filter(Boolean).length, N: key.facts.length, present: looseFacts };
    const verdict = mapVerdict(key.kind, { ...common, P: strictP, mechanism: strictFacts.length > 0 && strictFacts.every(Boolean) });
    const verdictLoose = mapVerdict(key.kind, { ...common, P: loose.P, mechanism: looseFacts.length > 0 && looseFacts.every(Boolean) });
    return { qid, kind: key.kind, strict, loose, mech, flags: { negation, yes, notDirect: common.notDirect, abstain: common.abstainMarker }, verdict, verdictLoose };
}

function wilson(k, n, z = 1.96) {
    if (n === 0) { return [0, 0]; }
    const p = k / n;
    const d = 1 + z * z / n;
    const c = p + z * z / (2 * n);
    const h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
    return [Math.max(0, (c - h) / d), Math.min(1, (c + h) / d)];
}

module.exports = { scoreAnswer, mapVerdict, wilson, expandCitations, KEYS };

if (require.main === module) {
    const arg = n => { const i = process.argv.indexOf(n); return i !== -1 ? process.argv[i + 1] : undefined; };
    const run = arg('--run');
    const file = arg('--file') || 'draft.txt';
    if (!run) { console.error('usage: score_stage2_mechanical.js --run <dir> [--file draft.txt]'); process.exit(2); }
    for (const repo of fs.readdirSync(run).filter(d => fs.statSync(path.join(run, d)).isDirectory())) {
        for (const qid of fs.readdirSync(path.join(run, repo)).filter(d => KEYS[d]).sort()) {
            const f = path.join(run, repo, qid, file);
            if (!fs.existsSync(f)) { continue; }
            console.log(JSON.stringify(scoreAnswer(qid, fs.readFileSync(f, 'utf8'))));
        }
    }
}
