import test from 'node:test';
import * as assert from 'node:assert/strict';
import {
    ConditionFact,
    detectBranchClaims,
    evaluateCondition,
    extractPremiseBindings,
    inlineDefinitions,
    verifyBranchClaims
} from '../../query/branchConsistencyVerifier';
import { CondNode } from '../../indexing/conditionAstTypes';

/**
 * Phase 3, steps 2-3: negation-through-assignment inlining and the premise-completeness gate.
 *
 * Fixtures mirror the two held-out repos pinned in
 * `docs/engineering-log/PHASE3_HELD_OUT_SET_2026-09-16.md`. The tenacity cases below are the
 * shapes of `tn_bool_5` and `tn_bool_6` -- the set's only negation-through-assignment cases --
 * and the node-retry cases are `nr_bool_1`/`nr_bool_2`'s conditions.
 */

function fact(overrides: Partial<ConditionFact> & { symbol: string; ast: CondNode; raw: string }): ConditionFact {
    return { file: 'x.py', line: 1, kind: 'if', ...overrides };
}

// --- premise extraction ------------------------------------------------------------------------

test('premises: binds the shapes a real question and answer use, and refuses the shapes that are not bindings', () => {
    const bindings = extractPremiseBindings(
        'Given `stop_after_attempt(max_attempt_number=3)` and `retry_state.attempt_number == 3`, ' +
        'with maxRetryTime set to 5000, a falsy `err`, and `fut.failed` is false.'
    );
    assert.deepEqual(bindings.get('max_attempt_number'), { kind: 'num', value: 3 });
    assert.deepEqual(bindings.get('retry_state.attempt_number'), { kind: 'num', value: 3 });
    assert.deepEqual(bindings.get('maxRetryTime'), { kind: 'num', value: 5000 });
    assert.deepEqual(bindings.get('err'), { kind: 'nullish' });
    assert.deepEqual(bindings.get('fut.failed'), { kind: 'bool', value: false });
});

test('premises: a COMPARISON being asserted is never read as a binding (>= must not become =)', () => {
    const bindings = extractPremiseBindings('the elapsed time `seconds_since_start >= 60` and `attempts != 4`');
    assert.equal(bindings.get('seconds_since_start'), undefined, '`>= 60` asserts a comparison, it does not state the value');
    assert.equal(bindings.get('attempts'), undefined, '`!= 4` likewise states what the value is NOT');
});

// --- evaluation + the premise-completeness gate -------------------------------------------------

test('evaluate: a bound numeric comparison resolves (tn_bool_1 shape, stop_after_attempt)', () => {
    const ast: CondNode = { op: '>=', left: 'retry_state.attempt_number', right: 'self.max_attempt_number' };
    const bindings = extractPremiseBindings('`attempt_number == 3` and `max_attempt_number = 3`');
    assert.deepEqual(evaluateCondition(ast, bindings), { kind: 'bool', value: true });
});

test('evaluate: arithmetic inside a comparison resolves (tn_bool_2 shape, stop_before_delay)', () => {
    const ast: CondNode = {
        op: '>=',
        left: { op: '+', left: 'retry_state.seconds_since_start', right: 'retry_state.upcoming_sleep' },
        right: 'self.max_delay'
    };
    const bindings = extractPremiseBindings('`seconds_since_start = 8`, `upcoming_sleep = 3`, `max_delay = 10`');
    assert.deepEqual(evaluateCondition(ast, bindings), { kind: 'bool', value: true }, '8 + 3 >= 10');
});

test('PREMISE GATE: an unbound leaf yields unknown -- never a guessed branch (the §1.3 failure)', () => {
    const ast: CondNode = { op: '>=', left: 'retry_state.attempt_number', right: 'self.max_attempt_number' };
    const bindings = extractPremiseBindings('`attempt_number == 3`'); // max_attempt_number never stated
    assert.deepEqual(evaluateCondition(ast, bindings), { kind: 'unknown' });
});

test('PREMISE GATE: an ambiguous bare name resolves to unknown rather than picking one binding', () => {
    const ast: CondNode = { op: '>', left: 'a.limit', right: '0' };
    const bindings = extractPremiseBindings('`x.limit = 5` and `y.limit = 0`');
    assert.deepEqual(evaluateCondition(ast, bindings), { kind: 'unknown' });
});

test('SHORT-CIRCUIT: a definitely-false left makes `and` false even with an unknown right', () => {
    const ast: CondNode = { op: 'and', left: 'fut.failed', right: 'isinstance(fut.exception(), TryAgain)' };
    const bindings = extractPremiseBindings('`fut.failed` is false');
    assert.deepEqual(evaluateCondition(ast, bindings), { kind: 'bool', value: false },
        'no value of the unknown operand can change this -- soundly determined, not guessed');
});

test('SHORT-CIRCUIT: a TRUE left with an unknown right stays unknown (the unknown now decides)', () => {
    const ast: CondNode = { op: 'and', left: 'fut.failed', right: 'isinstance(fut.exception(), TryAgain)' };
    const bindings = extractPremiseBindings('`fut.failed` is true');
    assert.deepEqual(evaluateCondition(ast, bindings), { kind: 'unknown' });
});

test('evaluate: a negation over a bound falsy leaf (nr_bool_1 shape, `if (!err)`)', () => {
    const ast: CondNode = { op: 'not', operand: 'err' };
    assert.deepEqual(evaluateCondition(ast, extractPremiseBindings('called with a falsy `err`')), { kind: 'bool', value: true });
});

// --- negation-through-assignment inlining (§1.3 finding #2) -------------------------------------

test('INLINING: a negated read of a variable assigned a boolean expression is resolved (tn_bool_5 shape)', () => {
    // tenacity __init__.py:451 + :454 -- assigned on one line, negated on the next.
    const facts = [
        fact({
            symbol: 'self.iter_state.is_explicit_retry',
            kind: 'assignment',
            raw: 'fut.failed and isinstance(fut.exception(), TryAgain)',
            ast: { op: 'and', left: 'fut.failed', right: 'isinstance(fut.exception(), TryAgain)' }
        }),
        fact({
            symbol: '_begin_iter',
            raw: 'not self.iter_state.is_explicit_retry',
            ast: { op: 'not', operand: 'self.iter_state.is_explicit_retry' },
            consequence: 'self._add_action_func(self._run_retry)'
        })
    ];
    const bindings = extractPremiseBindings('`fut.failed` is false');
    const inlined = inlineDefinitions(facts[1].ast, facts, bindings);
    assert.deepEqual(inlined, { op: 'not', operand: { op: 'and', left: 'fut.failed', right: 'isinstance(fut.exception(), TryAgain)' } });
    assert.deepEqual(evaluateCondition(inlined, bindings), { kind: 'bool', value: true },
        'not (false and unknown) = not false = true -- _run_retry IS scheduled');
});

test('INLINING: a resolvable CALL is followed into the callee\'s own returned boolean, chaining two negations across files (tn_bool_6 shape)', () => {
    // The `if` lives in one file; `_check`'s `return not isinstance(...)` in another.
    const facts = [
        fact({
            file: 'tenacity/retry.py',
            line: 133,
            symbol: '_check',
            kind: 'return',
            raw: 'not isinstance(e, self.exception_types)',
            ast: { op: 'not', operand: 'isinstance(e, self.exception_types)' }
        }),
        fact({
            file: 'tenacity/__init__.py',
            line: 459,
            symbol: '_post_retry_check_actions',
            raw: 'not _check(e)',
            ast: { op: 'not', operand: '_check(e)' },
            consequence: 'return rs.outcome.result()'
        })
    ];
    const bindings = extractPremiseBindings('`isinstance(e, self.exception_types)` is true');
    const inlined = inlineDefinitions(facts[1].ast, facts, bindings);
    assert.deepEqual(inlined, { op: 'not', operand: { op: 'not', operand: 'isinstance(e, self.exception_types)' } });
    assert.deepEqual(evaluateCondition(inlined, bindings), { kind: 'bool', value: true },
        'not (not true) = true -- the double negation must survive the hop across files');
});

test('INLINING: a stated premise outranks the variable\'s own definition', () => {
    const facts = [
        fact({ symbol: 'flag', kind: 'assignment', raw: '!ready', ast: { op: 'not', operand: 'ready' } }),
        fact({ symbol: 'fn', raw: 'flag', ast: { op: 'not', operand: 'flag' } })
    ];
    const bindings = extractPremiseBindings('`flag` is false');
    const inlined = inlineDefinitions(facts[1].ast, facts, bindings);
    assert.deepEqual(inlined, { op: 'not', operand: 'flag' }, 'the answer pinned flag directly; its definition is not substituted');
});

test('INLINING: an unresolvable call target is left opaque and abstains (never guessed at)', () => {
    const facts = [
        fact({ symbol: 'fn', raw: 'not self.retry(retry_state)', ast: { op: 'not', operand: 'self.retry(retry_state)' } })
    ];
    const inlined = inlineDefinitions(facts[0].ast, facts, new Map());
    assert.deepEqual(inlined, { op: 'not', operand: 'self.retry(retry_state)' });
    assert.deepEqual(evaluateCondition(inlined, new Map()), { kind: 'unknown' });
});

test('INLINING: a cyclic definition terminates instead of recursing forever', () => {
    const facts = [
        fact({ symbol: 'a', kind: 'assignment', raw: '!b', ast: { op: 'not', operand: 'b' } }),
        fact({ symbol: 'b', kind: 'assignment', raw: '!a', ast: { op: 'not', operand: 'a' } })
    ];
    const inlined = inlineDefinitions({ op: 'not', operand: 'a' }, facts, new Map());
    assert.ok(inlined, 'must return rather than hang');
    assert.deepEqual(evaluateCondition(inlined, new Map()), { kind: 'unknown' });
});

// --- claim detection ---------------------------------------------------------------------------

test('claims: a quoted condition plus a verdict in the same sentence is adjudicable', () => {
    const facts = [fact({ symbol: 'retry', raw: '!err', ast: { op: 'not', operand: 'err' }, consequence: 'return false;' })];
    const claims = detectBranchClaims('Because `!err` is true, the guard fires and the call returns early.', facts);
    assert.equal(claims.length, 1);
    assert.equal(claims[0].claimedConditionTrue, true);
});

test('claims: "is not true" reads as a FALSE verdict, not a TRUE one', () => {
    const facts = [fact({ symbol: 'retry', raw: '!err', ast: { op: 'not', operand: 'err' } })];
    const claims = detectBranchClaims('Here `!err` is not true, so execution continues.', facts);
    assert.equal(claims.length, 1);
    assert.equal(claims[0].claimedConditionTrue, false);
});

test('claims: a named function plus its guard\'s exact outcome maps to a claim about the condition', () => {
    const facts = [fact({ symbol: 'retry', raw: '!err', ast: { op: 'not', operand: 'err' }, consequence: '{\n return false;\n}' })];
    const asserted = detectBranchClaims('With a falsy `err`, `retry` returns false without scheduling anything.', facts);
    assert.equal(asserted.length, 1);
    assert.equal(asserted[0].claimedConditionTrue, true, 'asserting the guard body ran means claiming the condition held');

    const denied = detectBranchClaims('In that case `retry` does not return false for `err`; it schedules another attempt.', facts);
    assert.equal(denied.length, 1);
    assert.equal(denied[0].claimedConditionTrue, false);
});

test('claims: a sentence that never uses the condition\'s own identifiers does not anchor to it', () => {
    const facts = [fact({ symbol: 'retry', raw: '!err', ast: { op: 'not', operand: 'err' }, consequence: '{\n return false;\n}' })];
    assert.deepEqual(
        detectBranchClaims('If `this._timeouts` is empty and `forever` is not set, `retry` returns false.', facts),
        [],
        'naming the function and its outcome identifies the FUNCTION, not which of its guards is meant'
    );
});

test('claims: two guards of one function sharing an outcome are ambiguous, and the better-matching one wins only when it is strictly better', () => {
    // node-retry's real `retry`: three branches, two of them `return false`.
    const errGuard = fact({ symbol: 'retry', line: 48, raw: '!err', ast: { op: 'not', operand: 'err' }, consequence: '{\n return false;\n}' });
    const timeGuard = fact({
        symbol: 'retry', line: 52,
        raw: 'err && currentTime - this._operationStart >= this._maxRetryTime',
        ast: { op: '&&', left: 'err', right: { op: '>=', left: { op: '-', left: 'currentTime', right: 'this._operationStart' }, right: 'this._maxRetryTime' } },
        consequence: '{\n return false;\n}'
    });
    const facts = [errGuard, timeGuard];

    // Mentions only `err`: the lone-leaf guard scores 1.0, the four-leaf one 0.25 -- unique best.
    const errClaim = detectBranchClaims('Called with a falsy `err`, `retry` returns false.', facts);
    assert.equal(errClaim.length, 1);
    assert.equal(errClaim[0].fact.line, 48);

    // Mentions the elapsed-time vocabulary: the time guard is the unique best.
    const timeClaim = detectBranchClaims('Since `currentTime` exceeds `this._maxRetryTime`, `retry` returns false.', facts);
    assert.equal(timeClaim.length, 1);
    assert.equal(timeClaim[0].fact.line, 52);
});

test('claims: an ALTERNATIVE outcome is not read as a claim about this condition', () => {
    const facts = [fact({ symbol: 'retry', raw: '!err', ast: { op: 'not', operand: 'err' }, consequence: '{\n return false;\n}' })];
    assert.deepEqual(detectBranchClaims('`retry` returns true here.', facts), [],
        'the function may return elsewhere -- inferring a verdict from a different outcome would manufacture a claim');
});

test('claims: a verdict with no condition reference, or a condition with no verdict, yields nothing', () => {
    const facts = [fact({ symbol: 'retry', raw: '!err', ast: { op: 'not', operand: 'err' } })];
    assert.deepEqual(detectBranchClaims('The condition is false.', facts), []);
    assert.deepEqual(detectBranchClaims('The guard is `!err`.', facts), []);
});

// --- end to end ---------------------------------------------------------------------------------

test('END TO END: a correct conclusion about a real condition is supported', () => {
    const facts = [fact({ symbol: 'retry', raw: '!err', ast: { op: 'not', operand: 'err' }, consequence: '{\n return false;\n}' })];
    const outcomes = verifyBranchClaims(
        'Called with a falsy `err`, the guard `!err` is true, so it returns false immediately.',
        'If retry() is called with a falsy err, does it schedule another attempt?',
        facts
    );
    assert.equal(outcomes.length, 1);
    assert.equal(outcomes[0].status, 'supported');
    assert.equal(outcomes[0].actualConditionTrue, true);
});

test('END TO END: an INVERTED conclusion about the same real condition is flagged', () => {
    const facts = [fact({ symbol: 'retry', raw: '!err', ast: { op: 'not', operand: 'err' }, consequence: '{\n return false;\n}' })];
    const outcomes = verifyBranchClaims(
        'Called with a falsy `err`, the guard `!err` is false, so another attempt is scheduled.',
        'If retry() is called with a falsy err, does it schedule another attempt?',
        facts
    );
    assert.equal(outcomes.length, 1);
    assert.equal(outcomes[0].status, 'flagged');
    assert.equal(outcomes[0].actualConditionTrue, true, 'the code says true; the answer said false');
});

test('END TO END: the same inverted wording is UNDETERMINED when the premise was never stated', () => {
    const facts = [fact({ symbol: 'retry', raw: '!err', ast: { op: 'not', operand: 'err' }, consequence: '{\n return false;\n}' })];
    const outcomes = verifyBranchClaims('The guard `!err` is false, so another attempt is scheduled.', 'Does retry schedule another attempt?', facts);
    assert.equal(outcomes.length, 1);
    assert.equal(outcomes[0].status, 'undetermined', 'no stated value for err -- abstain, never guess');
});

test('END TO END: a premise stated only in the QUESTION still binds (a correct answer need not restate it)', () => {
    const facts = [fact({ symbol: '__call__', raw: 'retry_state.attempt_number >= self.max_attempt_number', ast: { op: '>=', left: 'retry_state.attempt_number', right: 'self.max_attempt_number' } })];
    const outcomes = verifyBranchClaims(
        'Yes. `retry_state.attempt_number >= self.max_attempt_number` holds, so it stops.',
        'Given `stop_after_attempt(max_attempt_number=3)` and `retry_state.attempt_number == 3`, does it stop?',
        facts
    );
    assert.equal(outcomes.length, 1);
    assert.equal(outcomes[0].status, 'supported');
});

test('END TO END: a code-side default (numeric_threshold) is used only when nothing was stated for this question', () => {
    const facts = [fact({ symbol: 'timeouts', raw: 'opts.minTimeout > opts.maxTimeout', ast: { op: '>', left: 'opts.minTimeout', right: 'opts.maxTimeout' } })];
    const outcomes = verifyBranchClaims(
        'Here `opts.minTimeout > opts.maxTimeout` is false, so no error is thrown.',
        'Does timeouts() throw?',
        facts,
        [{ symbol: 'minTimeout', value: 1000 }, { symbol: 'maxTimeout', value: 5000 }]
    );
    assert.equal(outcomes.length, 1);
    assert.equal(outcomes[0].status, 'supported', '1000 > 5000 is false, matching the answer');
});
