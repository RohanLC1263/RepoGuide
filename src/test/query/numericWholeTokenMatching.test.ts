import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { AnswerGate, NumericFact } from '../../query/answerGate';
import { EvidencePacket, EvidenceItem } from '../../query/evidencePacket';
import { EvidencePlan } from '../../query/evidencePlanTypes';

/**
 * Gate check 1 (numeric), whole-token symbol matching -- ledger #74 type D.
 *
 * `findNearbyNumericFacts` paired a number with a fact whenever the fact's name occurred as a
 * SUBSTRING of the 150-char window: the single-word fact `redirect = 0` (urllib3 `retry.py:254`)
 * matched inside `redirects`, `redirect_location` and `REDIRECT_STATUSES`, so every HTTP status code
 * in a redirect answer was "contradicted" by 0 (docs/engineering-log/THIRD_REPO_CLEAN_RUN_2026-10-22.md:
 * 10 of the run's 14 flagged numbers, three correct drafts withheld). The compound form of the same
 * bug: axios `ax_loc_11` paired `300` with `res.statusCode = 200` because the token `res` occurs
 * inside "cor-res-ponds".
 *
 * The fix requires whole matches. A full symbol name must match a whole identifier, and a
 * single-word symbol never matches as part of a longer word or identifier (`redirects`,
 * `REDIRECT_STATUSES`). Each word of a compound symbol must match a whole word or the START of one
 * (identifier segments count, so `backoff` is found inside `backoff_max`; the pinned `min_words` true
 * positive in answerGate.contentVerification.test.ts needs `min` to match "minimum"), but never the
 * middle of a word (`res` inside "corresponds"). See the bundle write-up for the replay evidence.
 *
 * The urllib3 drafts were not retained (the 2026-10-22 run's outputs were deleted), so the b2/b3/f1
 * cases below are reconstructions of the shape the clean-run report describes, labelled as such.
 * `ax_loc_11` is the verbatim stored draft (src/test/fixtures/check1-type-d/).
 */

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

/** Evidence that holds every number used below, so only the contradiction branch is under test. */
const numbersItem = item({ id: 'nums', file: 'notes.md', content: 'values 0 3 5 10 50 60 120 200 300 301 302 303 307 308 9110 15.4 4' });

function verify(answer: string, facts: NumericFact[]) {
    return new AnswerGate().verify(answer, packetOf([numbersItem]), undefined, undefined, undefined, undefined, facts);
}

function contradicted(result: ReturnType<typeof verify>, num: string): boolean {
    return result.unsupported_claims.some(c => c.startsWith(`Numeric: ${num} (contradicts`));
}

/** The real urllib3 fact type D collided with (`if redirect is False or total is False: redirect = 0`). */
const REDIRECT_FACT: NumericFact[] = [{ symbol: 'redirect', value: 0, file: 'src/urllib3/util/retry.py', line: 254 }];

// ---------------------------------------------------------------------------
// True positives: must block before AND after the fix
// ---------------------------------------------------------------------------

test('TP: a wrong value attached to the exact single-word symbol still contradicts (`redirect=5`)', () => {
    assert.equal(contradicted(verify('In `Retry.__init__`, setting `redirect=5` is normalised away.', REDIRECT_FACT), '5'), true);
});

test('TP: the single-word symbol as a standalone prose word still pairs ("the redirect counter is 3")', () => {
    assert.equal(contradicted(verify('After normalisation the redirect counter is 3.', REDIRECT_FACT), '3'), true);
});

test('TP: a compound symbol still matches through its own identifier segments (`backoff_max` vs DEFAULT_BACKOFF_MAX)', () => {
    const facts: NumericFact[] = [{ symbol: 'DEFAULT_BACKOFF_MAX', value: 120, file: 'src/urllib3/util/retry.py', line: 216 }];
    assert.equal(contradicted(verify('By default `backoff_max` caps the sleep at 60 seconds.', facts), '60'), true);
});

test('TP: the full compound name as a whole identifier still pairs (`samplesCount` default is 50, real 10)', () => {
    const facts: NumericFact[] = [{ symbol: 'samplesCount', value: 10, file: 'lib/helpers/speedometer.js', line: 9 }];
    assert.equal(contradicted(verify('`speedometer(samplesCount, min)` keeps a ring buffer: `samplesCount` (default is 50).', facts), '50'), true);
});

test('TP: a compound symbol named in plain prose words still pairs ("the max delay is 60", fact max_delay=10)', () => {
    const facts: NumericFact[] = [{ symbol: 'self.max_delay', value: 10, file: 'stop.py', line: 120 }];
    assert.equal(contradicted(verify('Here the max delay is 60 seconds.', facts), '60'), true);
});

// ---------------------------------------------------------------------------
// Type D false positives: each fails on the pre-fix gate
// ---------------------------------------------------------------------------

test('type D (urllib3 f1 shape, reconstructed): a status-code list next to `REDIRECT_STATUSES`/"redirects" is not compared with redirect=0', () => {
    const answer = 'urllib3 treats 301, 302, 303, 307 and 308 as redirects. They are listed in `REDIRECT_STATUSES` on `BaseHTTPResponse`.';
    const result = verify(answer, REDIRECT_FACT);
    for (const n of ['301', '302', '303', '307', '308']) {
        assert.equal(contradicted(result, n), false, `${n} must not be compared with redirect=0`);
    }
});

test('type D (urllib3 b3 shape, reconstructed): "a 302 with no Location" next to `redirect_location` is not compared with redirect=0', () => {
    const answer = 'If the server sends a 302 with no Location header, `get_redirect_location()` returns None, so `redirect_location` is falsy and the response is returned.';
    assert.equal(contradicted(verify(answer, REDIRECT_FACT), '302'), false);
});

test('type D (urllib3 b2 shape, reconstructed): 303 and RFC section numbers next to "redirects" are not compared with redirect=0', () => {
    const answer = 'On a 303 the redirected request becomes a GET with no body, as RFC 9110 section 15.4.4 requires for redirects.';
    const result = verify(answer, REDIRECT_FACT);
    for (const n of ['303', '9110', '15.4']) {
        assert.equal(contradicted(result, n), false, `${n} must not be compared with redirect=0`);
    }
});

test('type D (axios ax_loc_11, verbatim draft): 300 is not compared with res.statusCode=200 via "cor-res-ponds"', () => {
    const draft = fs.readFileSync(path.resolve(__dirname, '../../../src/test/fixtures/check1-type-d/draft_ax_loc_11.txt'), 'utf8');
    const facts: NumericFact[] = [
        { symbol: 'res.statusCode', value: 200, file: 'tests/smoke/esm/tests/basic.smoke.test.js', line: 20 },
        { symbol: 'res.statusCode', value: 200, file: 'tests/smoke/esm/tests/headers.smoke.test.js', line: 34 }
    ];
    assert.equal(contradicted(verify(draft, facts), '300'), false);
});
