import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { extractLogicalUnits } from '../../indexing/logicalUnitExtractor';
import { extractFacts } from '../../indexing/factExtractor';
import { ParsedConditionValue } from '../../indexing/conditionAstTypes';
import { ConditionFact, detectBranchClaims, verifyBranchClaims } from '../../query/branchConsistencyVerifier';

/**
 * Gate check 6e claim ANCHORING, against real code and real captured answers.
 *
 * Part 1 pins ledger #69: on the 2026-10-21 Phase 3 re-run, 6e flagged a CORRECT node-retry
 * answer (nr_bool_5) by anchoring an unrelated guard in `exports.timeouts`. Replayed against
 * facts rebuilt by the production extractor, the real path was: a line of the answer's fenced
 * code (`var timeouts = exports.timeouts(options);`) read as a "sentence", where the function name
 * `timeouts` and the guard's effect identifier `timeouts` (`timeouts.push(...)`) are one word.
 * A second, latent claim anchored `retry_operation.js:61` because `retry` matched inside the path
 * `lib/retry.js`; it was only harmless because it came out undetermined.
 *
 * Part 2 pins pass 3 (paraphrased conditions, the tn_bool_5 class) and the three false-flag
 * scenarios written down before it was built (FF1-FF3), plus a bare-mention case.
 *
 * Facts are built exactly as production builds them -- `extractLogicalUnits` + `extractFacts` on
 * the real source, de-duplicated by the same key `queryDispatcher.fetchConditionFacts` uses.
 * Fixtures under src/test/fixtures/branch-claim-anchoring/ are verbatim: node-retry `lib/` @
 * 11efd6e4 (MIT), tenacity `__init__.py:441-468` @ 3e58094d (Apache-2.0) under its class line, and
 * the two answers exactly as `qwen2.5-coder:7b` produced them before the gate ran.
 */

const fixtureDir = path.resolve(__dirname, '../../../src/test/fixtures/branch-claim-anchoring');
const read = (name: string) => fs.readFileSync(path.join(fixtureDir, name), 'utf8');

function conditionFactsFrom(filePath: string, content: string, language: string): ConditionFact[] {
    const byKey = new Map<string, ConditionFact>();
    for (const unit of extractLogicalUnits(filePath, content, language)) {
        for (const record of extractFacts(unit)) {
            const value = record.value as ParsedConditionValue | undefined;
            if (record.factType !== 'parsed_condition' || !value?.ast || !value.kind) {
                continue;
            }
            const fact: ConditionFact = {
                symbol: record.symbol ?? '',
                file: record.filePath,
                line: record.startLine,
                kind: value.kind,
                ast: value.ast,
                raw: value.raw,
                ...(value.consequence === undefined ? {} : { consequence: value.consequence })
            };
            byKey.set(`${fact.file}:${fact.line}:${fact.kind}:${fact.symbol}`, fact);
        }
    }
    return Array.from(byKey.values());
}

const NODE_RETRY_FACTS = [
    ...conditionFactsFrom('lib/retry.js', read('node_retry_retry.js'), 'javascript'),
    ...conditionFactsFrom('lib/retry_operation.js', read('node_retry_retry_operation.js'), 'javascript')
];
const TENACITY_FACTS = conditionFactsFrom('tenacity/__init__.py', read('tenacity_begin_iter.py'), 'python');

const NR_BOOL_5_QUESTION = "Calling `require('retry').operation({ retries: Infinity })` with no explicit `forever` key -- is the resulting operation's internal `forever` option true?";
const NR_BOOL_4_QUESTION = 'The same operation was created with `forever: true` and its original timeouts array is now empty. Does `retry()` still schedule another attempt?';
const TN_BOOL_5_QUESTION = 'During one `iter()` call, `fut.failed` is False because the wrapped function returned normally. Does `_run_retry` get scheduled as an action for this iteration?';

test('fixtures produce the real guards these tests depend on', () => {
    const timeoutsGuard = NODE_RETRY_FACTS.find(f => f.kind === 'if' && f.symbol === 'timeouts' && /timeouts\.length/.test(f.raw));
    assert.ok(timeoutsGuard, 'exports.timeouts forever/empty guard (retry.js:37)');
    assert.match(timeoutsGuard.consequence ?? '', /timeouts\.push/);
    assert.ok(TENACITY_FACTS.some(f => f.kind === 'if' && f.raw === 'not self.iter_state.is_explicit_retry'));
    assert.ok(TENACITY_FACTS.some(f => f.kind === 'assignment' && f.symbol === 'self.iter_state.is_explicit_retry'));
});

// --- Part 1: ledger #69 --------------------------------------------------------------------

test('#69 regression: the real nr_bool_5 answer (correct) anchors no claim and is never flagged', () => {
    const answer = read('nr_bool_5_answer.txt');
    assert.deepEqual(detectBranchClaims(answer, NODE_RETRY_FACTS, NR_BOOL_5_QUESTION), []);
    const outcomes = verifyBranchClaims(answer, NR_BOOL_5_QUESTION, NODE_RETRY_FACTS);
    assert.equal(outcomes.filter(o => o.status === 'flagged').length, 0);
});

test('#69: a line of fenced code is not a sentence -- quoted code asserts nothing', () => {
    // One quoted line carrying the function name, a distinctive effect word (`push`) and the
    // condition's own leaves: as a "sentence" it would anchor the retry.js:37 guard.
    const answer = 'The array is filled like this:\n```js\nif (options.forever && !timeouts.length) timeouts.push(this.createTimeout(i, opts));\n```\nThat is all.';
    assert.deepEqual(detectBranchClaims(answer, NODE_RETRY_FACTS, 'Does `timeouts` push a timeout?'), []);
});

test('#69: an effect identifier equal to the function name is not evidence the effect happened', () => {
    // The prose sentence from the real answer, on its own.
    const sentence = 'Inside the `operation` function, the `timeouts` are calculated using `exports.timeouts(options)`.';
    assert.deepEqual(detectBranchClaims(sentence, NODE_RETRY_FACTS, NR_BOOL_5_QUESTION), []);
});

test('#69: a function name inside a file path is not a mention of the function', () => {
    // The real answer's sentence (anchored pre-fix via `retry` in the path), and a variant that
    // also names the guard's leaf and a distinctive effect -- so ONLY the path stands between it
    // and anchoring `retry`'s exhausted-timeouts guard.
    const real = 'This function is also defined in `lib/retry.js` and handles the creation of timeout arrays based on the provided options.';
    const pathOnly = 'In `lib/retry.js`, `this._cachedTimeouts` is used when `timeout` is undefined.';
    assert.deepEqual(detectBranchClaims(real, NODE_RETRY_FACTS, NR_BOOL_5_QUESTION), []);
    assert.deepEqual(detectBranchClaims(pathOnly, NODE_RETRY_FACTS, NR_BOOL_5_QUESTION), []);
});

test('#69 tightening keeps the real nr_bool_4 claim: anchored to the exhausted-timeouts guard and supported', () => {
    const answer = read('nr_bool_4_answer.txt');
    const claims = detectBranchClaims(answer, NODE_RETRY_FACTS, NR_BOOL_4_QUESTION);
    assert.equal(claims.length, 1);
    assert.equal(claims[0].fact.file, 'lib/retry_operation.js');
    assert.equal(claims[0].fact.raw, '(timeout === undefined)');
    assert.equal(claims[0].claimedConditionTrue, true);
    const outcomes = verifyBranchClaims(answer, NR_BOOL_4_QUESTION, NODE_RETRY_FACTS);
    assert.deepEqual(outcomes.map(o => o.status), ['supported']);
});

// --- Part 2: pass 3, paraphrased conditions --------------------------------------------------

test('pass 3 (tn_bool_5 shape): a paraphrased INVERTED conclusion is anchored and flagged', () => {
    const answer = 'Since `fut.failed` is False, `is_explicit_retry` is computed from it, and `_run_retry` is not scheduled for this iteration.';
    const claims = detectBranchClaims(answer, TENACITY_FACTS, TN_BOOL_5_QUESTION);
    assert.equal(claims.length, 1);
    assert.equal(claims[0].fact.raw, 'not self.iter_state.is_explicit_retry');
    assert.equal(claims[0].claimedConditionTrue, false);
    assert.equal(claims[0].subject, '_run_retry');
    const outcomes = verifyBranchClaims(answer, TN_BOOL_5_QUESTION, TENACITY_FACTS);
    assert.deepEqual(outcomes.map(o => o.status), ['flagged']);
    assert.equal(outcomes[0].actualConditionTrue, true);
});

test('pass 3 (tn_bool_5 shape): the same paraphrase with the CORRECT conclusion is supported', () => {
    const answer = 'Since `fut.failed` is False, `is_explicit_retry` is computed from it, so `_run_retry` is scheduled for this iteration.';
    const outcomes = verifyBranchClaims(answer, TN_BOOL_5_QUESTION, TENACITY_FACTS);
    assert.deepEqual(outcomes.map(o => o.status), ['supported']);
});

test('pass 3: the premise gate still abstains when the paraphrased condition\'s leaf is unbound', () => {
    const answer = 'Here `is_explicit_retry` comes from the outcome, so `_run_retry` is not scheduled.';
    const question = 'Does `_run_retry` get scheduled as an action for this iteration?';
    const outcomes = verifyBranchClaims(answer, question, TENACITY_FACTS);
    assert.deepEqual(outcomes.map(o => o.status), ['undetermined']);
});

test('FF1: an action word that is the condition\'s own identifier or part of the function name anchors nothing', () => {
    // The guard's body assigns the condition's own variable, so its "action" vocabulary is the
    // condition itself: `is_ready` is both what is tested and what the body touches.
    const source = [
        'class Loader:',
        '    def ensure_ready(self):',
        '        if not self.is_ready:',
        '            self.is_ready = self.check_is_ready()',
        '        return self.is_ready'
    ].join('\n');
    const facts = conditionFactsFrom('app/loader.py', source, 'python');
    assert.ok(facts.some(f => f.kind === 'if' && f.raw === 'not self.is_ready'));
    const answer = 'Because `is_ready` is False here, `is_ready` is called again.';
    assert.deepEqual(detectBranchClaims(answer, facts, 'Is `is_ready` False?'), []);
});

test('FF2: a counterfactual clause about the other branch is not read as a claim', () => {
    const answer = 'If `is_explicit_retry` were True, `_run_retry` would not be scheduled; here it is not.';
    assert.deepEqual(detectBranchClaims(answer, TENACITY_FACTS, TN_BOOL_5_QUESTION), []);
    assert.equal(verifyBranchClaims(answer, TN_BOOL_5_QUESTION, TENACITY_FACTS).length, 0);
});

test('FF3: an action every guard shares (`_add_action_func`) identifies no branch', () => {
    const answer = 'Since `is_explicit_retry` is False, `_add_action_func` is called with the next action.';
    assert.deepEqual(detectBranchClaims(answer, TENACITY_FACTS, TN_BOOL_5_QUESTION), []);
});

test('pass 3: a bare mention of the action, with no event verb, is not a claim', () => {
    const answer = '`_run_retry` is the method that evaluates the retry strategy, and `is_explicit_retry` records whether a TryAgain was raised.';
    assert.deepEqual(detectBranchClaims(answer, TENACITY_FACTS, TN_BOOL_5_QUESTION), []);
});

test('pass 3: a sentence asserting AND denying the same action is ambiguous and yields nothing', () => {
    const answer = 'With `is_explicit_retry` False, `_run_retry` is scheduled, though some readers think `_run_retry` is not scheduled.';
    assert.deepEqual(detectBranchClaims(answer, TENACITY_FACTS, TN_BOOL_5_QUESTION), []);
});
