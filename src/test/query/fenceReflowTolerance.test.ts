import test from 'node:test';
import * as assert from 'node:assert/strict';
import { AnswerGate } from '../../query/answerGate';
import { EvidencePacket, EvidenceItem } from '../../query/evidencePacket';
import { EvidencePlan } from '../../query/evidencePlanTypes';

/**
 * Ledger #65. Check 3b's fenced-code match required each fence line to appear verbatim (or with
 * only a trailing comment stripped, #32) in evidence. A model that joins a real multi-line
 * statement onto one fence line -- deleting the line break with no replacement space -- failed
 * that match even though every token was real, and was blocked as "likely fabricated illustrative
 * code". Reproduced live against sqshq/sampler (Go): `event/handler.go`'s real
 * `renderRate := time.Duration(\n\tint(float64(minRateMs)*refreshRateToRenderRateRatio)) *
 * time.Millisecond` (wrapped at the opening paren) was written by the model as one line
 * (`docs/engineering-log/REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §7.2, `sm_num_1`).
 *
 * The fix is DELIBERATELY bounded to bridging at most one real line break -- see
 * `MAX_BRIDGED_NEWLINES`'s comment in `answerGate.ts`. The last two tests below pin the boundary
 * against `answerGate.contentVerification.test.ts`'s existing `FLATTENED_FENCE` fixture (a REAL
 * 6-line `__init__` signature flattened onto one line, from the 2026-07-09 P1 incident), which
 * must keep failing this check exactly as before -- that fixture's own tests already assert it
 * still hard-blocks in exact/grounded mode and still gets the softer conceptual-mode
 * revise+annotation, never a silent pass. A fix that quietly reopened that would repeat the
 * over-blocking/over-leniency history CLAUDE.md's Definition of Done warns about (#14, #32).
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

function baselineItems(): EvidenceItem[] {
    return [item({ id: 'baseline-1' }), item({ id: 'baseline-2' }), item({ id: 'baseline-3' })];
}

function packet(items: EvidenceItem[]): EvidencePacket {
    return {
        query: 'q', plan: basePlan(), items: [...items, ...baselineItems()], facts: [],
        coverage: [], gaps: [], diagnostics: [], coverageScore: 1, matchedEvidenceTypes: []
    };
}

/** Real event/handler.go content (sqshq/sampler @ 9bc7ba7), the exact function the fence claims. */
const REAL_HANDLER_GO = [
    'func calcMinRenderRate(layout *layout.Layout) time.Duration {',
    '',
    '\tminRateMs := layout.Components[0].RateMs',
    '\tfor _, c := range layout.Components {',
    '\t\tif c.RateMs < minRateMs {',
    '\t\t\tminRateMs = c.RateMs',
    '\t\t}',
    '\t}',
    '',
    '\trenderRate := time.Duration(',
    '\t\tint(float64(minRateMs)*refreshRateToRenderRateRatio)) * time.Millisecond',
    '',
    '\tif renderRate < console.MinRenderInterval {',
    '\t\treturn console.MinRenderInterval',
    '\t}',
    '',
    '\treturn renderRate',
    '}'
].join('\n');

function handlerPacket(): EvidencePacket {
    return packet([item({ id: 'event/handler.go::calcMinRenderRate::function::102', file: 'event/handler.go', content: REAL_HANDLER_GO })]);
}

test('a real two-line Go statement joined onto one fence line (no space inserted at the join) is no longer fabrication-blocked (sm_num_1 reproduction)', () => {
    const gate = new AnswerGate();
    const answer = 'The render rate calculation:\n\n```go\nrenderRate := time.Duration(int(float64(minRateMs)*refreshRateToRenderRateRatio)) * time.Millisecond\n```\n';
    const result = gate.verify(answer, handlerPacket(), undefined, undefined);
    assert.notEqual(result.outcome, 'block', `expected not blocked, got diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.supported_claims.some(c => c.startsWith('Fenced code block:')));
});

test('CONTROL: a fabricated token inside an otherwise reflowed-looking fence still blocks', () => {
    const gate = new AnswerGate();
    const answer = 'The render rate calculation:\n\n```go\nrenderRate := time.Duration(int(float64(minRateMs)*totallyFabricatedMultiplier)) * time.Millisecond\n```\n';
    const result = gate.verify(answer, handlerPacket(), undefined, undefined);
    assert.equal(result.outcome, 'block', 'a genuinely fabricated token must still block, reflow tolerance notwithstanding');
});

test('CONTROL: splicing two NON-adjacent real fragments together still blocks (cannot bridge unrelated parts of the file)', () => {
    const gate = new AnswerGate();
    const answer = 'The render rate calculation:\n\n```go\nrenderRate := time.Duration(minRateMs := layout.Components[0].RateMs)\n```\n';
    const result = gate.verify(answer, handlerPacket(), undefined, undefined);
    assert.equal(result.outcome, 'block', 'two real fragments from different statements must not be treated as one contiguous match');
});

test('CONTROL: the existing verbatim (unreflowed) multi-line fence still passes, unaffected', () => {
    const gate = new AnswerGate();
    const answer = 'The render rate calculation:\n\n```go\nrenderRate := time.Duration(\n\tint(float64(minRateMs)*refreshRateToRenderRateRatio)) * time.Millisecond\n```\n';
    const result = gate.verify(answer, handlerPacket(), undefined, undefined);
    assert.equal(result.outcome, 'pass');
});

test('CONTROL: a short reflowed fence with no distinctive line is still skipped, not treated as fabricated (existing §3.3 residual preserved)', () => {
    const gate = new AnswerGate();
    const answer = 'A trivial fence:\n\n```go\nreturn renderRate\n```\n';
    const result = gate.verify(answer, handlerPacket(), undefined, undefined);
    assert.notEqual(result.outcome, 'block');
});

test('BOUNDARY: bridging exactly one real line break is tolerated, but a 6-line signature flattened onto one line is NOT (the existing FLATTENED_FENCE precedent, byte-identical fixture)', () => {
    // Verbatim from answerGate.contentVerification.test.ts's REAL_MISSION_COORDINATOR_EVIDENCE /
    // FLATTENED_FENCE -- a genuinely different repro of the SAME class of transformation
    // (multiple real lines joined onto one), at a size this fix must NOT tolerate.
    const realEvidence = [
        'class MissionCoordinator:',
        '    """',
        '    Coordinates the execution of a mission workflow.',
        '    """',
        '',
        '    def __init__(',
        '        self,',
        '        container: AgentContainer,',
        '        artifact_manager: ArtifactManager,',
        '        data_dir: str',
        '    ):',
        '        self.container = container',
        '        self.artifact_manager = artifact_manager',
        '        self.data_dir = Path(data_dir)'
    ].join('\n');
    const flattenedFence = [
        '```python',
        'class MissionCoordinator:',
        '    def __init__(self, container: AgentContainer, artifact_manager: ArtifactManager, data_dir: str):',
        '        self.container = container',
        '        self.artifact_manager = artifact_manager',
        '        self.data_dir = Path(data_dir)',
        '```'
    ].join('\n');

    const gate = new AnswerGate();
    const pkt = packet([item({ id: 'coordinator', file: 'app/agents/orchestrator/mission_coordinator.py', content: realEvidence })]);
    const answer = `The coordinator is constructed like this:\n\n${flattenedFence}\n`;
    const result = gate.verify(answer, pkt, undefined, undefined);
    assert.equal(result.outcome, 'block', 'a 6-line signature flattened onto one line must still be treated as unverified in exact/grounded mode, exactly as before this fix');
});
