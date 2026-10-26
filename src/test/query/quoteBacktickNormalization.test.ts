import test from 'node:test';
import * as assert from 'node:assert/strict';
import { AnswerGate } from '../../query/answerGate';
import { EvidencePacket, EvidenceItem } from '../../query/evidencePacket';
import { EvidencePlan } from '../../query/evidencePlanTypes';

/**
 * Gate check 3 (quoted strings), backtick-run normalisation -- ledger #76.
 *
 * urllib3 `n5` (docs/engineering-log/THIRD_REPO_CLEAN_RUN_2026-10-22.md): a correct draft quoted the
 * `Retry` docstring as "Set to `0` to fail on the first retry of this type." The source
 * (`src/urllib3/util/retry.py:89` @ d07367de, MIT) writes reStructuredText double backticks,
 * ``0``, so the quote was not found verbatim and the whole answer was withheld. The fix treats a run
 * of one or two backticks as the same mark on both sides of the comparison, and changes nothing else:
 * wording, punctuation and whitespace handling are as before.
 *
 * The draft itself was not retained; the quote is the one the clean-run report records verbatim.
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

/** `src/urllib3/util/retry.py:81-89` verbatim. */
const RETRY_DOCSTRING = [
    '        Set to ``False`` to disable and imply ``raise_on_redirect=False``.',
    '',
    '    :param int connect:',
    '        How many connection-related errors to retry on.',
    '',
    '        These are errors raised before the request is sent to the remote server,',
    '        which we assume has not triggered the server to process the request.',
    '',
    '        Set to ``0`` to fail on the first retry of this type.'
].join('\n');

function verify(answer: string) {
    const items = [
        item({ id: 'retry', file: 'src/urllib3/util/retry.py', startLine: 81, endLine: 89, content: RETRY_DOCSTRING }),
        item({ id: 'pad-1' }), item({ id: 'pad-2' }), item({ id: 'pad-3' })
    ];
    const packet = { query: 'test query', plan: basePlan(), items, facts: [], coverage: [], gaps: [], coverageScore: 1, tokenEstimate: 0 } as unknown as EvidencePacket;
    return new AnswerGate().verify(answer, packet);
}

const quoteFlagged = (r: ReturnType<typeof verify>) => r.unsupported_claims.some(c => c.startsWith('Quote:'));

// ---------------------------------------------------------------------------
// True positives: must fail before AND after the fix
// ---------------------------------------------------------------------------

test('TP: a fabricated quote still fails', () => {
    const r = verify('The docstring says "Set to `0` to retry forever on errors of this type."');
    assert.equal(quoteFlagged(r), true);
    assert.equal(r.outcome, 'block');
});

test('TP: a quote with one changed word still fails, even when only its backticks differ otherwise', () => {
    const r = verify('The docstring says "Set to `0` to fail on the second retry of this type."');
    assert.equal(quoteFlagged(r), true);
    assert.equal(r.outcome, 'block');
});

test('TP: dropping the backticks altogether is not normalised away', () => {
    assert.equal(quoteFlagged(verify('The docstring says "Set to 0 to fail on the first retry of this type."')), true);
});

test('TP: an exact double-backtick quote still passes', () => {
    assert.equal(quoteFlagged(verify('The docstring says "Set to ``0`` to fail on the first retry of this type."')), false);
});

// ---------------------------------------------------------------------------
// #76 false positive: fails on the pre-fix gate
// ---------------------------------------------------------------------------

test('#76 (urllib3 n5): markdown single backticks quoting an RST double-backtick docstring pass', () => {
    const r = verify('No. The docstring for `connect` says "Set to `0` to fail on the first retry of this type."');
    assert.equal(quoteFlagged(r), false);
    assert.notEqual(r.outcome, 'block');
});
