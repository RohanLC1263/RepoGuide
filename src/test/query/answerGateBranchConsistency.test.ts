import test from 'node:test';
import * as assert from 'node:assert/strict';
import { AnswerGate } from '../../query/answerGate';
import { EvidencePacket, EvidenceItem } from '../../query/evidencePacket';
import { EvidencePlan } from '../../query/evidencePlanTypes';
import { ConditionFact } from '../../query/branchConsistencyVerifier';

/**
 * Gate check 6e end-to-end, including its `CheckOutcome` recording (which the confidence badge,
 * ledger #49, consumes). Conditions below are the real ones from the held-out repos pinned in
 * `docs/engineering-log/PHASE3_HELD_OUT_SET_2026-09-16.md`.
 */

function basePlan(): EvidencePlan {
    return {
        originalQuery: 'q', normalizedQuery: 'q', queryType: 'architecture' as any, requiredEvidence: [],
        symbolHints: [], fileHints: [], factTypes: [], unitTypes: [], fileScope: 'workspace' as any,
        retrievalStrategy: 'hybrid' as any, mustExcludeRoles: [], diagnostics: [], confidence_mode: 'exact'
    };
}

function item(overrides: Partial<EvidenceItem>): EvidenceItem {
    return {
        id: 'item-1', file: '', startLine: 1, endLine: 1, role: 'implementation', type: 'snippet',
        content: '', retrieval_signal: 'test', score: 1, confidence: 1, extractionMethod: 'heuristic',
        ...overrides
    };
}

function packet(query: string): EvidencePacket {
    return {
        query, plan: basePlan(),
        items: [item({ id: 'b1' }), item({ id: 'b2' }), item({ id: 'b3' })],
        facts: [], coverage: [], gaps: [], diagnostics: [], coverageScore: 1, matchedEvidenceTypes: []
    };
}

/** tenacity stop.py:89-97 -- `stop_after_attempt.__call__`. */
function stopAfterAttemptFact(): ConditionFact {
    return {
        symbol: '__call__',
        file: 'tenacity/stop.py',
        line: 97,
        kind: 'return',
        raw: 'retry_state.attempt_number >= self.max_attempt_number',
        ast: { op: '>=', left: 'retry_state.attempt_number', right: 'self.max_attempt_number' }
    };
}

const STOP_QUESTION = 'Given `stop_after_attempt(max_attempt_number=3)` and `retry_state.attempt_number == 3`, does the stop condition say to stop?';

test('6e: an INVERTED conclusion about a correctly-quoted condition is flagged and downgrades to revise (the §1.3 failure class)', () => {
    const gate = new AnswerGate();
    const answer = 'No. `retry_state.attempt_number >= self.max_attempt_number` is false here, so it does not stop.';
    const result = gate.verify(answer, packet(STOP_QUESTION), undefined, undefined, undefined, undefined, undefined, undefined, [stopAfterAttemptFact()]);

    const check = result.checks!.find(c => c.checkId === '6e');
    assert.ok(check, 'expected a 6e entry in checks');
    assert.equal(check!.applicable, true);
    assert.equal(check!.result, 'flagged');
    assert.equal(result.outcome, 'revise', 'caveat tier -- never a block');
    assert.ok(
        result.unsupported_claims.some(c => c.includes('branch conclusion the condition contradicts')),
        `expected a branch-consistency entry, got ${JSON.stringify(result.unsupported_claims)}`
    );
    assert.ok(result.finalAnswer.startsWith('⚠️'), 'the caveat is prepended to the delivered answer');
});

test('6e: the CORRECT conclusion about the same condition and premises is supported, not flagged', () => {
    const gate = new AnswerGate();
    const answer = 'Yes. `retry_state.attempt_number >= self.max_attempt_number` is true, so it stops.';
    const result = gate.verify(answer, packet(STOP_QUESTION), undefined, undefined, undefined, undefined, undefined, undefined, [stopAfterAttemptFact()]);

    const check = result.checks!.find(c => c.checkId === '6e');
    assert.ok(check);
    assert.equal(check!.result, 'supported');
    assert.notEqual(result.outcome, 'block');
    assert.ok(!result.unsupported_claims.some(c => c.includes('branch conclusion')), 'a correct trace must not be flagged');
});

test('6e: an unstated premise records the check as SKIPPED, with no verdict either way', () => {
    const gate = new AnswerGate();
    // No premise anywhere: neither question nor answer says what attempt_number or the max is.
    const answer = '`retry_state.attempt_number >= self.max_attempt_number` is false, so it keeps going.';
    const result = gate.verify(answer, packet('Does it stop?'), undefined, undefined, undefined, undefined, undefined, undefined, [stopAfterAttemptFact()]);

    const check = result.checks!.find(c => c.checkId === '6e');
    assert.ok(check);
    assert.equal(check!.applicable, true, 'a claim of this shape WAS found -- it just could not be adjudicated');
    assert.equal(check!.result, 'skipped', 'abstention is recorded as skipped, never as supported');
    assert.ok(!result.unsupported_claims.some(c => c.includes('branch conclusion')));
    assert.equal(result.outcome, 'pass', 'abstaining must not penalise the answer');
});

test('6e: an answer making no branch claim at all leaves the check not_applicable', () => {
    const gate = new AnswerGate();
    const result = gate.verify(
        'The stop strategies live in `tenacity/stop.py` and are composed with `stop_any`.',
        packet(STOP_QUESTION), undefined, undefined, undefined, undefined, undefined, undefined, [stopAfterAttemptFact()]
    );
    const check = result.checks!.find(c => c.checkId === '6e');
    assert.ok(check);
    assert.equal(check!.applicable, false);
    assert.equal(check!.result, 'not_applicable');
});

test('6e: backward compatible -- a caller that passes no condition facts records no 6e entry at all', () => {
    const gate = new AnswerGate();
    const answer = 'No. `retry_state.attempt_number >= self.max_attempt_number` is false here, so it does not stop.';
    const result = gate.verify(answer, packet(STOP_QUESTION)); // pre-Phase-3 call shape
    assert.equal(result.checks!.find(c => c.checkId === '6e'), undefined);
    assert.ok(!result.unsupported_claims.some(c => c.includes('branch conclusion')));
});

test('6e: a negation-through-assignment inversion is flagged through the inlined definition (tn_bool_5 shape)', () => {
    const gate = new AnswerGate();
    const facts: ConditionFact[] = [
        {
            symbol: 'self.iter_state.is_explicit_retry',
            file: 'tenacity/__init__.py', line: 451, kind: 'assignment',
            raw: 'fut.failed and isinstance(fut.exception(), TryAgain)',
            ast: { op: 'and', left: 'fut.failed', right: 'isinstance(fut.exception(), TryAgain)' }
        },
        {
            symbol: '_begin_iter',
            file: 'tenacity/__init__.py', line: 454, kind: 'if',
            raw: 'not self.iter_state.is_explicit_retry',
            ast: { op: 'not', operand: 'self.iter_state.is_explicit_retry' },
            consequence: 'self._add_action_func(self._run_retry)'
        }
    ];
    // `fut.failed` is false, so is_explicit_retry short-circuits to false and the guard is TRUE.
    // This answer claims the opposite.
    const answer = 'Since `fut.failed` is false, `not self.iter_state.is_explicit_retry` is false, so `_run_retry` is not scheduled.';
    const result = gate.verify(answer, packet('Does _run_retry get scheduled?'), undefined, undefined, undefined, undefined, undefined, undefined, facts);

    const check = result.checks!.find(c => c.checkId === '6e');
    assert.ok(check);
    assert.equal(check!.result, 'flagged', 'the negation lives at the assignment, one line above the branch -- exactly what §1.3 could not trace');
    assert.ok(result.diagnostics.some(d => d.includes('fut.failed')), `the caveat should name the inlined condition, got ${JSON.stringify(result.diagnostics)}`);
});
