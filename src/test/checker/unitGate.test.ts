import test, { after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { checkClaims } from '../../checker/claimChecker';
import { compareQuantity, unitAfterNumber, unitFromName, unitFromWord } from '../../checker/quantity';
import { detectAbstention } from '../../query/abstentionVerifier';
import { AnswerGate, GateResult, NumericFact } from '../../query/answerGate';
import { EvidencePacket } from '../../query/evidencePacket';
import { checkerRepo, CheckerRepo } from '../helpers/checkerRepo';

/**
 * T-031, ledger #175: numbers with units. The cases and expected verdicts are pre-registered in
 * `eval_data/benchmark_fr/unit_gate_T031_cases.json` (rules: `unit_gate_T031_prereg.md`) and run
 * through both callers of `quantity.ts`. Do not edit an expectation to make a case pass.
 */

interface UnitCase { id: string; group: 'match' | 'unit_open' | 'no_match'; claim: string; name: string; written: string; check_claims: string; gate: string | null }
const CASES: UnitCase[] = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../eval_data/benchmark_fr/unit_gate_T031_cases.json'), 'utf8'));
/** Number words are not read, by design: expected `confirmed`, known to stay `cannot_determine`. */
const KNOWN_MISSES = new Set(['A23', 'A24']);

function gate(answer: string, facts: NumericFact[], mode = 'exact', gaps: string[] = []): GateResult {
    const pad = { startLine: 1, endLine: 1, role: 'implementation', type: 'snippet', score: 1, confidence: 1 };
    const items = facts.map((f, i) => ({ ...pad, id: `f${i}`, file: f.file, content: `${f.symbol}: ${f.value}` })).concat(['a', 'b', 'c'].map(id => ({ ...pad, id, file: `${id}.js`, content: '' })));
    const packet = { query: 'q', plan: { confidence_mode: mode }, items, facts: [], coverage: [], gaps, coverageScore: 1, tokenEstimate: 0 } as unknown as EvidencePacket;
    return new AnswerGate().verify(answer, packet, undefined, undefined, undefined, undefined, facts);
}
const fact = (symbol: string, value: number, line = 10): NumericFact => ({ symbol, value, file: 'lib/constants.js', line });
const NOTE = 'RepoGuide could not confirm a unit';

function gateVerdict(r: GateResult): string {
    if (r.outcome === 'block') { return 'block'; }
    if (r.finalAnswer.includes(NOTE)) { return r.supported_claims.length === 0 && r.outcome === 'revise' ? 'note' : 'note but supported'; }
    return r.supported_claims.length > 0 ? 'supported' : 'unscanned';
}

let repo: CheckerRepo | undefined;
after(() => repo?.dispose());
async function claimVerdicts(): Promise<Map<string, string>> {
    repo ??= await checkerRepo([Object.fromEntries(CASES.map(c => [`lib/${c.id}.js`, `const ${c.name} = ${c.written};\nmodule.exports = { ${c.name} };\n`]))]);
    const out = new Map<string, string>();
    for (const c of CASES) {
        const [r] = await checkClaims([{ type: 'value_of', subject: c.name, value: c.claim, scope: `lib/${c.id}.js` }], repo.stores);
        out.set(c.id, r.verdict);
    }
    return out;
}

test('pre-registered cases through check_claims', async () => {
    const got = await claimVerdicts();
    const wrong = CASES.filter(c => got.get(c.id) !== c.check_claims).map(c => c.id);
    assert.deepEqual(CASES.filter(c => c.group !== 'match' && got.get(c.id) === 'confirmed').map(c => c.id), [], 'confirmed without certainty');
    assert.deepEqual(wrong, [...KNOWN_MISSES], JSON.stringify(wrong.map(id => [id, got.get(id)])));
});

test('pre-registered cases through the answer gate', () => {
    const wrong = CASES.filter(c => c.gate !== null)
        .map(c => ({ id: c.id, want: c.gate, got: gateVerdict(gate(`The setting \`${c.name}\` is ${c.claim}.`, [fact(c.name, Number(c.written))])) }))
        .filter(c => c.want !== c.got);
    assert.deepEqual(wrong, []);
});

test('#175: 30 seconds against CLOSE_TIMEOUT = 30000 is delivered with a note, never confirmed', () => {
    const answer = 'The socket waits `CLOSE_TIMEOUT`, which is 30 seconds, before it is destroyed.';
    const r = gate(answer, [fact('CLOSE_TIMEOUT', 30000)]);
    assert.equal(r.outcome, 'revise');
    assert.equal(r.finalAnswer, `${answer}\n\n> ${NOTE}: the answer says 30 seconds, and the code sets \`CLOSE_TIMEOUT\` to 30000 (lib/constants.js:10) without saying the unit. They agree only if the code counts in milliseconds.`);
    assert.deepEqual(r.supported_claims, []);
    assert.equal(r.checks!.find(c => c.checkId === '1')!.result, 'skipped');
    assert.equal(detectAbstention(r.finalAnswer), detectAbstention(answer), 'the note must not make the answer look like an abstention');
});

test('the note survives the missing-facts disclaimer (draft from a live run on the demo repository)', () => {
    const draft = 'The timer runs for `CLOSE_TIMEOUT`, which is defined in the `constants.js` file as `30000` milliseconds (30 seconds).';
    const r = gate(draft, [fact('CLOSE_TIMEOUT', 30000)], 'exact', ['a missing fact']);
    assert.equal(r.outcome, 'revise');
    assert.deepEqual(r.supported_claims.filter(c => c.startsWith('Numeric')), ['Numeric: 30000']);
    assert.match(r.finalAnswer, /^The evidence does not determine the full answer due to missing facts\. The timer runs[\s\S]*could not confirm a unit: the answer says 30 seconds/);
});

test('an open unit keeps the check from counting as supported, and a real conflict still withholds', () => {
    const facts = [fact('CLOSE_TIMEOUT', 30000), fact('SERVER_PORT', 8080, 11)];
    const mixed = gate('- `CLOSE_TIMEOUT` is 30 seconds.\n- `SERVER_PORT` is 8080.', facts);
    assert.deepEqual(mixed.supported_claims, ['Numeric: 8080']);
    assert.equal(mixed.checks!.find(c => c.checkId === '1')!.result, 'skipped');
    const wrong = gate('- `CLOSE_TIMEOUT` is 30 seconds.\n- `SERVER_PORT` is 9090.', facts);
    assert.equal(wrong.outcome, 'block');
    // The same number once with a unit that could fit and once without one: the bare one is a conflict.
    assert.equal(gate('- `CLOSE_TIMEOUT` is 30 seconds.\n- `CLOSE_TIMEOUT = 30` in code.', facts).outcome, 'block');
});

test('the same number under a name with no unit is unchanged, whatever unit the answer gives', () => {
    for (const answer of ['`request_timeout` is 5 minutes.', '`request_timeout` is 5 seconds.', '`request_timeout` is 5.']) {
        assert.equal(gateVerdict(gate(answer, [fact('request_timeout', 5)])), 'supported', answer);
    }
});

test('two facts for one name: equal needs both, and conceptual mode adds no note', () => {
    assert.equal(gateVerdict(gate('`TIMEOUT_MS` is 30 seconds.', [fact('TIMEOUT_MS', 30000), fact('self.TIMEOUT_MS', 30000, 20)])), 'supported');
    assert.equal(gateVerdict(gate('The `close_timeout` and `close_timeout_ms` are 30 seconds.', [fact('close_timeout', 30000), fact('close_timeout_ms', 30000, 20)])), 'note');
    // One of the two names states milliseconds, so 30,000 seconds is not supported through the other.
    assert.equal(gateVerdict(gate('The `close_timeout` and `close_timeout_ms` are 30,000 seconds.', [fact('close_timeout', 30000), fact('close_timeout_ms', 30000, 20)])), 'block');
    const conceptual = gate('`CLOSE_TIMEOUT` is 30 seconds.', [fact('CLOSE_TIMEOUT', 30000)], 'conceptual');
    assert.ok(!conceptual.finalAnswer.includes(NOTE));
    assert.deepEqual(conceptual.supported_claims, []);
});

test('a name states a unit only with its last word', () => {
    for (const [name, label] of [['TIMEOUT_MS', 'milliseconds'], ['timeoutMs', 'milliseconds'], ['self.ttl_seconds', 'seconds'], ['module.exports.MAX_BYTES', 'bytes'], ['usagePct', 'percent']]) {
        assert.equal(unitFromName(name)?.label, label, name);
    }
    for (const name of ['timeout', 'MS_PER_DAY', 'SECONDS_PER_MINUTES', 'timeout_ms_default', 'self.second', 'min', 'XML_NS', 'items', 'params', 'ms.count']) {
        assert.equal(unitFromName(name), undefined, name);
    }
});

test('units in text, and exact arithmetic', () => {
    for (const [text, label] of [[' seconds', 'seconds'], ['s', 'seconds'], ['-second timeout', 'seconds'], ['` ms', 'milliseconds'], ['%.', 'percent']]) {
        assert.equal(unitAfterNumber(text)?.label, label, text);
    }
    for (const text of [' retries', '', '. Seconds', ' secondsLeft', ', s', ' Mb']) {
        assert.equal(unitAfterNumber(text), undefined, text);
    }
    assert.equal(compareQuantity('0.3', unitFromWord('s')!, '300', 'delay_ms').verdict, 'equal');
    assert.equal(compareQuantity('9007199254740.993', unitFromWord('s')!, '9007199254740992', 'delay_ms').verdict, 'different');
    assert.deepEqual(compareQuantity('1', unitFromWord('KB')!, '1024', 'chunk_size'), { verdict: 'unit_open', condition: 'the code counts in bytes and KB means 1024 bytes' });
});

test('sweep: `equal` exactly when separately computed amounts agree, and never under a name with no unit', () => {
    // Written out again here on purpose, in milliseconds and bytes, not taken from quantity.ts.
    const times: Array<[string, string, number]> = [['ms', 'wait_ms', 1], ['seconds', 'wait_seconds', 1000], ['minutes', 'wait_minutes', 60000], ['hours', 'wait_hours', 3600000], ['days', 'wait_days', 86400000]];
    const sizes: Array<[string, string, number]> = [['bytes', 'max_bytes', 1], ['KiB', 'max_kib', 1024], ['MiB', 'max_mib', 1048576], ['GiB', 'max_gib', 1073741824]];
    const numbers = [1, 2, 3, 5, 10, 24, 30, 60, 100, 300, 1000, 1024, 3000, 3600, 30000, 60000, 86400, 1048576, 86400000];
    let equal = 0, total = 0;
    for (const table of [times, sizes]) {
        for (const [word, , claimScale] of table) {
            for (const [, name, codeScale] of table) {
                for (const a of numbers) {
                    for (const b of numbers) {
                        const got = compareQuantity(String(a), unitFromWord(word)!, String(b), name).verdict;
                        assert.equal(got, a * claimScale === b * codeScale ? 'equal' : 'different', `${a} ${word} / ${name} = ${b}`);
                        assert.notEqual(compareQuantity(String(a), unitFromWord(word)!, String(b), table === times ? 'wait_timeout' : 'max_size').verdict, 'equal');
                        total++;
                        equal += got === 'equal' ? 1 : 0;
                    }
                }
            }
        }
    }
    assert.equal(total, 41 * numbers.length ** 2);
    assert.ok(equal > 41, String(equal));
});
