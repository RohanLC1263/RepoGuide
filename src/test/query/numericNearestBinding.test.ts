import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { AnswerGate, NumericFact } from '../../query/answerGate';
import { EvidencePacket, EvidenceItem } from '../../query/evidencePacket';
import { EvidencePlan } from '../../query/evidencePlanTypes';

/**
 * Gate check 1 (numeric), nearest-binding attribution -- ledger #72 type C.
 *
 * A number that is syntactically tied to symbol A (`max_delay=10`, `stop_after_delay(60)`) was being
 * compared against symbol B's fact merely because B was named within CLAIM_SYMBOL_WINDOW_CHARS of
 * it. Found on the 2026-10-22 Phase 3 re-run: six numbers in three correct-or-near-correct tenacity
 * answers were flagged "contradicts self.attempt_number=1" / "contradicts retry_state.upcoming_sleep=0"
 * (docs/engineering-log/CHECK1_OVERBLOCKING_INVESTIGATION_2026-10-22.md, Part 2).
 *
 * The fix is attribution only. It is NOT an exemption: a number tied to the symbol a fact is about is
 * still compared, an ambiguous pairing keeps the old behaviour, and type P (a hypothetical value
 * stated for the very symbol the fact is about) and type U (unsupported hypothetical) are deliberately
 * unchanged and pinned below.
 *
 * Fixtures under src/test/fixtures/check1-type-c/: tenacity `stop.py`, `wait.py`, `__init__.py` @
 * 3e58094d (Apache-2.0, as checked out on Windows, so CRLF), and the three answers exactly as
 * `qwen2.5-coder:7b` produced them before the gate ran. The numeric facts are the real
 * `numeric_threshold` facts the gate compared against in that run (symbol, value, file, line).
 */

const fixtureDir = path.resolve(__dirname, '../../../src/test/fixtures/check1-type-c');
const read = (name: string) => fs.readFileSync(path.join(fixtureDir, name), 'utf8');

function basePlan(): EvidencePlan {
    return {
        originalQuery: 'test query',
        normalizedQuery: 'test query',
        queryType: 'architecture' as any,
        requiredEvidence: [],
        symbolHints: [],
        fileHints: [],
        factTypes: [],
        unitTypes: [],
        fileScope: 'workspace' as any,
        retrievalStrategy: 'hybrid' as any,
        mustExcludeRoles: [],
        diagnostics: [],
        confidence_mode: 'exact'
    };
}

function item(overrides: Partial<EvidenceItem>): EvidenceItem {
    return {
        id: 'item-1', file: '', startLine: 1, endLine: 1, role: 'implementation', type: 'snippet',
        content: '', retrieval_signal: 'test', score: 1, confidence: 1, extractionMethod: 'heuristic',
        ...overrides
    };
}

function packetOf(items: EvidenceItem[]): EvidencePacket {
    const pad = [item({ id: 'pad-1' }), item({ id: 'pad-2' }), item({ id: 'pad-3' })];
    return {
        query: 'test query', plan: basePlan(), items: [...items, ...pad], facts: [], coverage: [], gaps: [],
        coverageScore: 1, tokenEstimate: 0
    } as unknown as EvidencePacket;
}

const REAL_ITEMS = [
    item({ id: 'stop', file: 'tenacity/stop.py', startLine: 1, endLine: 138, content: read('tenacity_stop.py') }),
    item({ id: 'wait', file: 'tenacity/wait.py', startLine: 1, endLine: 327, content: read('tenacity_wait.py') }),
    item({ id: 'init', file: 'tenacity/__init__.py', startLine: 1, endLine: 870, content: read('tenacity_init.py') })
];

/** The numeric_threshold facts the 2026-10-22 run's packet held for the two compared symbols. */
const REAL_FACTS: NumericFact[] = [
    { symbol: 'self.attempt_number', value: 1, file: 'tenacity/__init__.py', line: 610 },
    { symbol: 'self.statistics["attempt_number"]', value: 1, file: 'tenacity/__init__.py', line: 410 },
    { symbol: 'retry_state.upcoming_sleep', value: 0, file: 'tenacity/__init__.py', line: 426 },
    { symbol: 'self.upcoming_sleep', value: 0, file: 'tenacity/__init__.py', line: 620 },
    { symbol: 'retry_state.upcoming_sleep', value: 0, file: 'tenacity/asyncio/__init__.py', line: 158 }
];

function verifyReal(answer: string) {
    return new AnswerGate().verify(answer, packetOf(REAL_ITEMS), undefined, undefined, undefined, undefined, REAL_FACTS);
}

/** True when the gate recorded a contradiction for exactly this number. */
function contradicted(result: ReturnType<typeof verifyReal>, num: string): boolean {
    return result.unsupported_claims.some(c => c.startsWith(`Numeric: ${num} (contradicts`));
}

const synthItems = [item({ id: 'nums', file: 'notes.md', content: 'values 12 9 7 5 45 60 99 10 30 4 0' })];
function verifySynth(answer: string, facts: NumericFact[]) {
    return new AnswerGate().verify(answer, packetOf(synthItems), undefined, undefined, undefined, undefined, facts);
}
/** Two facts, no sibling for max_delay: only these symbols can be paired. */
const SYNTH_FACTS: NumericFact[] = [
    { symbol: 'self.upcoming_sleep', value: 0, file: '__init__.py', line: 426 },
    { symbol: 'self.request_timeout', value: 30, file: 'client.py', line: 12 }
];
/** Adds max_delay, so an answer naming both symbols has TWO distinct values nearby. */
const SYNTH_FACTS_WITH_MAX: NumericFact[] = [
    { symbol: 'self.max_delay', value: 10, file: 'stop.py', line: 120 },
    ...SYNTH_FACTS
];

// ---------------------------------------------------------------------------
// Type C: six real false positives (each fails on the pre-fix gate)
// ---------------------------------------------------------------------------

test('type C: tn_bool_2 `max_delay=10` is not compared against upcoming_sleep (attachment + fenced substitution)', () => {
    assert.equal(contradicted(verifyReal(read('draft_tn_bool_2.txt')), '10'), false);
});

test('type C: tn_bool_2 `seconds_since_start == 8` is not compared against upcoming_sleep', () => {
    assert.equal(contradicted(verifyReal(read('draft_tn_bool_2.txt')), '8'), false);
});

test('type C: tn_bool_3 `max=10` is not compared against attempt_number', () => {
    assert.equal(contradicted(verifyReal(read('draft_tn_bool_3.txt')), '10'), false);
});

test('type C: tn_bool_3 `exp_base=2` and "`2 ** 5 = 32`" are not compared against attempt_number', () => {
    assert.equal(contradicted(verifyReal(read('draft_tn_bool_3.txt')), '2'), false);
});

test('type C: tn_bool_7 `stop_after_delay(60)` is not compared against attempt_number', () => {
    assert.equal(contradicted(verifyReal(read('draft_tn_bool_7.txt')), '60'), false);
});

test('type C: tn_bool_7 `stop_after_attempt(5)` (call argument) is not compared against attempt_number', () => {
    // The real draft ALSO says "equal to 5" and "less than 5" in plain prose next to "the attempt
    // number"; those are genuinely ambiguous and pinned separately below. Those two phrases are
    // replaced here to isolate the call-argument occurrences, which are the type C ones.
    const isolated = read('draft_tn_bool_7.txt')
        .replace('greater than or equal to 5', 'greater than or equal to the limit')
        .replace('less than 5', 'less than the limit');
    assert.equal(contradicted(verifyReal(isolated), '5'), false);
});

// ---------------------------------------------------------------------------
// Out of scope, pinned so this fix cannot quietly become an exemption
// ---------------------------------------------------------------------------

test('type P unchanged: a hypothetical `attempt_number == 3` is still compared with the initial value 1', () => {
    assert.equal(contradicted(verifyReal(read('draft_tn_bool_7.txt')), '3'), true);
    assert.equal(contradicted(verifyReal(read('draft_tn_bool_3.txt')), '6'), true);
});

test('ambiguous pairing keeps the old behaviour: prose "the attempt number ... equal to 5" is still compared', () => {
    // Plain-word "attempt number" is a genuine reference to the symbol, and "equal to 5" has no
    // syntactic owner. No unique nearest symbol, so today's behaviour is preserved, not dropped.
    assert.equal(contradicted(verifyReal(read('draft_tn_bool_7.txt')), '5'), true);
});

test('ambiguous pairing keeps the old behaviour: a number in an identifier-free sentence pairs across the boundary', () => {
    const r = verifySynth('The `upcoming_sleep` value is stored on the state. It equals 7.', SYNTH_FACTS);
    assert.equal(contradicted(r, '7'), true);
});

// ---------------------------------------------------------------------------
// True positives: block BEFORE and AFTER the fix (verified against the pre-fix gate)
// ---------------------------------------------------------------------------

test('TP1: assignment form that contradicts the fact still blocks', () => {
    const r = verifySynth('In `_run_wait`, `retry_state.upcoming_sleep = 5` when no wait is configured.', SYNTH_FACTS);
    assert.equal(r.outcome, 'block');
    assert.ok(r.diagnostics.some(d => d.includes('"self.upcoming_sleep"') && d.includes('contradicts')), JSON.stringify(r.diagnostics));
});

test('TP2: adjacent symbols, the second (with a fact) is wrong -> its number still blocks against its own fact', () => {
    const r = verifySynth('The inputs are `max_delay=10, upcoming_sleep=9` for this call.', SYNTH_FACTS);
    assert.equal(contradicted(r, '9'), true);
});

test('TP3: adjacent symbols in the other order, the first (with a fact) is wrong -> still blocks', () => {
    const r = verifySynth('The inputs are `upcoming_sleep=9, max_delay=10` for this call.', SYNTH_FACTS);
    assert.equal(contradicted(r, '9'), true);
});

test('TP4: "is" binding to a backticked symbol still blocks, with another symbol earlier in the sentence', () => {
    const r = verifySynth('With `max_delay=10` set, the `self.upcoming_sleep` is 7 on the first pass.', SYNTH_FACTS);
    assert.equal(contradicted(r, '7'), true);
});

test('TP5: a shorter alias of the fact symbol (`timeout=60` vs request_timeout=30) is still compared', () => {
    const r = verifySynth('The client request is created with `timeout=60`.', SYNTH_FACTS);
    assert.ok(r.diagnostics.some(d => d.includes('Numeric claim 60') && d.includes('"self.request_timeout"')), JSON.stringify(r.diagnostics));
});

test('TP6: symbol and number inside the same fenced block still contradict', () => {
    const r = verifySynth('Here is the branch:\n\n```python\nretry_state.upcoming_sleep = 5\n```\n', SYNTH_FACTS);
    assert.ok(r.diagnostics.some(d => d.includes('Numeric claim 5') && d.includes('"self.upcoming_sleep"')), JSON.stringify(r.diagnostics));
});

test('TP7: a number with no symbol of its own, a wrong value for the only symbol named, still blocks', () => {
    const r = verifySynth('The upcoming_sleep is, in the no-wait case, 4 seconds.', SYNTH_FACTS);
    assert.equal(contradicted(r, '4'), true);
});

// ---------------------------------------------------------------------------
// Type C on synthetic text, and one recall GAIN (these fail on the pre-fix gate)
// ---------------------------------------------------------------------------

test('type C: an adjacent symbol WITHOUT a fact does not drag its number onto the neighbouring fact', () => {
    const r = verifySynth('The inputs are `upcoming_sleep=9, max_delay=10` for this call.', SYNTH_FACTS);
    assert.equal(contradicted(r, '9'), true, 'the real contradiction is kept');
    assert.equal(contradicted(r, '10'), false, 'max_delay=10 has no fact, so 10 is not compared to upcoming_sleep');
});

test('type C found by the stored-run replay (axios ax_flow_12): "`min` (default is 1000 ms)" is not compared against samplesCount', () => {
    // Verbatim sentence from the 2026-09-16 axios run. The real defaults are samplesCount = 10 and
    // min = 1000 (lib/helpers/speedometer.js). Here the answer states them correctly.
    const answer = '1. **Initialization**:\n   - The function takes two parameters: `samplesCount` (default is 10) and `min` (default is 1000 milliseconds).';
    const facts: NumericFact[] = [{ symbol: 'samplesCount', value: 10, file: 'lib/helpers/speedometer.js', line: 10 }];
    const r = verifySynth(answer, facts);
    assert.equal(contradicted(r, '1000'), false);
    assert.equal(contradicted(r, '10'), false);
});

test('...and the same sentence with a WRONG samplesCount default still blocks that number only', () => {
    const answer = '1. **Initialization**:\n   - The function takes two parameters: `samplesCount` (default is 50) and `min` (default is 1000 milliseconds).';
    const facts: NumericFact[] = [{ symbol: 'samplesCount', value: 10, file: 'lib/helpers/speedometer.js', line: 10 }];
    const r = new AnswerGate().verify(answer, packetOf([item({ id: 'nums', file: 'n.md', content: '50 1000 10' })]), undefined, undefined, undefined, undefined, facts);
    assert.equal(contradicted(r, '50'), true);
    assert.equal(contradicted(r, '1000'), false);
});

test('recall gain: two adjacent symbols that BOTH have facts used to cancel out (two distinct values nearby); now each number is checked against its own', () => {
    const r = verifySynth('The inputs are `max_delay=10, upcoming_sleep=9` for this call.', SYNTH_FACTS_WITH_MAX);
    assert.equal(contradicted(r, '9'), true);
    assert.equal(contradicted(r, '10'), false, 'max_delay=10 is correct');
});
