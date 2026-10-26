import test from 'node:test';
import * as assert from 'node:assert/strict';
import { confidenceFromGate } from '../../query/queryDispatcher';
import { EvidencePacket, EvidenceItem } from '../../query/evidencePacket';
import { CheckOutcome } from '../../query/answerGate';

/**
 * The Chat confidence badge must track what the gate actually VERIFIED, not how much
 * evidence was retrieved, and not merely whether the gate's outcome happened to be `pass`.
 *
 * SUPERSEDES the pre-2026-09-16 version of this file, which pinned the FIRST redesign
 * attempt (`evidenceCount >= 3` on a clean pass) -- the one `docs/ISSUE_LEDGER.md` #49
 * measured at Spearman 0.076. That version could not distinguish "the gate found nothing to
 * object to because the answer contained nothing checkable" from "the gate found several
 * things and confirmed every one of them" -- both looked like `outcome: 'pass'` with plenty
 * of retrieved evidence. This version reads `GateResult.checks` (added alongside ledger #12's
 * Phase 2, one entry per numbered AnswerGate check) instead. See `confidenceFromGate`'s own
 * doc comment in `queryDispatcher.ts` for the exact rule and `docs/ISSUE_LEDGER.md` #49 for
 * the re-measurement this was shipped against.
 */

function item(over: Partial<EvidenceItem> = {}): EvidenceItem {
    return {
        id: 'i1', file: 'src/a.ts', startLine: 1, endLine: 2, role: 'implementation' as any,
        type: 'function', content: 'code', retrieval_signal: 'lance_store', score: 0.9,
        confidence: 0.9, extractionMethod: 'tree_sitter' as any, ...over
    };
}

function packet(itemCount: number, coverageScore = 0): EvidencePacket {
    return {
        query: 'q', plan: {} as any,
        items: Array.from({ length: itemCount }, (_, i) => item({ id: 'i' + i })),
        facts: [], coverage: [], gaps: [], diagnostics: [],
        coverageScore, matchedEvidenceTypes: []
    };
}

function check(checkId: string, result: CheckOutcome['result']): CheckOutcome {
    return { checkId, applicable: result !== 'not_applicable', result };
}

test('a blocked gate is always low confidence, however many checks applied cleanly elsewhere', () => {
    const r = confidenceFromGate(packet(50, 1), {
        outcome: 'block', unsupported_claims: ['fabricated code'],
        checks: [check('1', 'supported'), check('3', 'supported'), check('4', 'supported')]
    }, 'x');
    assert.equal(r.level, 'low');
});

test('zero applicable checks caps at medium, NEVER high, however much evidence was retrieved (the Option D trap)', () => {
    const r = confidenceFromGate(packet(50, 1), { outcome: 'pass', unsupported_claims: [], checks: [] }, 'x');
    assert.equal(r.level, 'medium');
});

test('zero applicable checks caps at medium even when `checks` is entirely absent (a caller that has not populated it)', () => {
    const r = confidenceFromGate(packet(50, 1), { outcome: 'pass', unsupported_claims: [] }, 'x');
    assert.equal(r.level, 'medium');
});

test('at least one applicable check FLAGGED caps at medium, regardless of how many others were clean', () => {
    const r = confidenceFromGate(packet(10, 0), {
        outcome: 'revise', unsupported_claims: ['some claim'],
        checks: [check('1', 'supported'), check('3', 'supported'), check('6c2', 'flagged')]
    }, 'x');
    assert.equal(r.level, 'medium');
});

test('at least one applicable check SKIPPED (found something, declined a verdict) caps at medium -- a skip is not a confirmation', () => {
    const r = confidenceFromGate(packet(10, 0), {
        outcome: 'pass', unsupported_claims: [],
        checks: [check('1', 'supported'), check('3', 'supported'), check('6c2', 'skipped')]
    }, 'x');
    assert.equal(r.level, 'medium');
});

test('>= 3 applicable checks, all supported, earns high -- EVEN WHEN coverageScore is 0 (the Q4 regression this must still fix)', () => {
    const r = confidenceFromGate(packet(10, 0), {
        outcome: 'pass', unsupported_claims: [],
        checks: [check('1', 'supported'), check('3', 'supported'), check('4', 'supported')]
    }, 'x');
    assert.equal(r.level, 'high');
});

test('only 1 or 2 applicable checks, even all clean, stays medium -- not enough real verification yet to promote', () => {
    const r = confidenceFromGate(packet(10, 0), {
        outcome: 'pass', unsupported_claims: [],
        checks: [check('1', 'supported'), check('4', 'supported')]
    }, 'x');
    assert.equal(r.level, 'medium');
});

test('massive evidence volume alone (50 items) does not substitute for applicable checks', () => {
    const r = confidenceFromGate(packet(50, 1), {
        outcome: 'pass', unsupported_claims: [],
        checks: [check('4', 'supported')]
    }, 'x');
    assert.equal(r.level, 'medium', 'one applicable check, however much evidence sits alongside it, is not enough for high');
});

test('non-level fields (topFiles, chunkCount, explanation) are preserved from the evidence computation', () => {
    const r = confidenceFromGate(packet(4, 0), { outcome: 'pass', unsupported_claims: [], checks: [] }, 'my explanation');
    assert.equal(r.chunkCount, 4);
    assert.equal(r.explanation, 'my explanation');
});
