import test from 'node:test';
import assert from 'node:assert/strict';
import { detectUnnamedRelationClaims } from '../../query/relationClaimVerifier';

/**
 * Ledger #12's unnamed half. `detectRelationClaims` (relationClaimVerifier.test.ts) already
 * covers "`<file>` calls `<symbol>`"; this pins the OTHER shape it cannot see -- "`<symbolA>`
 * calls `<symbolB>`" with no file named for either side. `sm_bool_3`
 * (`REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §10.2) is exactly this shape: "`nextValue` calls
 * `transform`."
 */

test('detect: the sm_bool_3 shape -- two backticked symbols, no file for either', () => {
    const answer = 'This works because `nextValue` calls `transform` on every sampled value.';
    const claims = detectUnnamedRelationClaims(answer);
    assert.equal(claims.length, 1);
    assert.equal(claims[0].symbolA, 'nextValue');
    assert.equal(claims[0].symbolB, 'transform');
});

test('detect: negated clauses are honest denials, never claims', () => {
    const answer = '`nextValue` never calls `transform` directly.';
    assert.deepEqual(detectUnnamedRelationClaims(answer), []);
});

test('detect: a file path anywhere in the clause disqualifies it -- that is detectRelationClaims\'s shape', () => {
    const answer = 'In `data/item.go`, `nextValue` calls `transform`.';
    assert.deepEqual(detectUnnamedRelationClaims(answer), [], 'a clause naming a file is the named-claim shape, not this one');
});

test('detect: a symbol cannot be claimed to call itself', () => {
    const answer = '`transform` calls `transform` recursively for retries.';
    assert.deepEqual(detectUnnamedRelationClaims(answer), []);
});

test('detect: clause-bounded -- a symbol in one sentence never pairs with a predicate+symbol in the next', () => {
    const answer = '`nextValue` runs first. It then calls `transform` internally.';
    assert.deepEqual(detectUnnamedRelationClaims(answer), [], 'a period must end the claim -- nextValue must not pair with transform across it');
});

test('detect: duplicate symbol pairs collapse to one claim', () => {
    const answer = '`nextValue` calls `transform`. Later, `nextValue` also calls `transform` again for retries.';
    const claims = detectUnnamedRelationClaims(answer);
    assert.equal(claims.length, 1);
});

test('detect: recognizes the full predicate vocabulary shared with the named-claim check', () => {
    for (const verb of ['calls', 'invokes', 'triggers', 'uses', 'instantiates']) {
        const answer = `\`consumeSample\` ${verb} \`renderLines\` afterward.`;
        const claims = detectUnnamedRelationClaims(answer);
        assert.equal(claims.length, 1, `expected "${verb}" to be recognized as a relation predicate`);
        assert.equal(claims[0].symbolA, 'consumeSample');
        assert.equal(claims[0].symbolB, 'renderLines');
    }
});

test('detect: a real, correct multi-step flow answer produces one claim per sentence', () => {
    const answer = 'The `start` function calls `NewComponent` to build the widget. `NewComponent` in turn calls `NewSampler` to begin sampling.';
    const claims = detectUnnamedRelationClaims(answer);
    assert.equal(claims.length, 2);
    assert.deepEqual(claims.map(c => `${c.symbolA}->${c.symbolB}`), ['start->NewComponent', 'NewComponent->NewSampler']);
});
