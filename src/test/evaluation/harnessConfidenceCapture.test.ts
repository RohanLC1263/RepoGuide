import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// queryPipelineHarness installs its own vscode shim on import.
import { QueryPipelineHarness } from '../../evaluation/queryPipelineHarness';
import { summarizeByConfidenceLevel, isGateDerivedConfidence } from '../../evaluation/reportWriter';
import { ConfidenceResult } from '../../query/confidenceScorer';
import { EvalQuestionResult, EvalScores, GoldenQuestion } from '../../evaluation/types';

/**
 * Ledger #49 (measurement only): the eval harness hardcoded `confidence: null`, so the confidence
 * badge had never been compared with whether answers were right. These pin that the harness now
 * records the FINAL badge the chat path emits, and that the run summary buckets correctness by it.
 */

const conf = (level: ConfidenceResult['level'], explanation: string): ConfidenceResult => ({
    level, explanation, topFiles: [], topFilePaths: [], chunkCount: 3, avgScore: 0.6
});

function harnessWithFakeDispatcher(dispatcher: object): QueryPipelineHarness {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-confidence-'));
    const harness = new QueryPipelineHarness({ workspaceRoot: root, repoguideDir: path.join(root, '.repoguide') });
    (harness as any).queryDispatcher = dispatcher;
    return harness;
}

const question = (overrides: Partial<GoldenQuestion> = {}): GoldenQuestion => ({
    id: 'q1', type: 'flow', question: 'How does it work?', expectedAnswer: '', requiresLocations: false, ...overrides
});

test('the harness records the LAST onConfidence the chat path emits (the gate-derived badge), not null', async () => {
    const harness = harnessWithFakeDispatcher({
        async *query(_q: string, _signal: unknown, onConfidence?: (c: ConfidenceResult) => void) {
            onConfidence?.(conf('high', 'Running Evidence Pipeline. Classified as architecture.'));
            yield 'The answer.';
            onConfidence?.(conf('medium', 'Verification: gate revise.'));
        }
    });

    const { output } = await harness.runQuestion(question());
    assert.ok(output.confidence, 'confidence must be captured');
    assert.equal(output.confidence!.level, 'medium');
    assert.equal(output.confidence!.explanation, 'Verification: gate revise.');
});

test('a question answered by explainSelection (no onConfidence) records null, not a stale value', async () => {
    const harness = harnessWithFakeDispatcher({
        async *explainSelection() { yield 'Explained.'; }
    });
    const { output } = await harness.runQuestion(question({
        type: 'explanation',
        snippet: { filePath: 'a.ts', startLine: 1, endLine: 1, text: 'const a = 1;' }
    }));
    assert.equal(output.confidence, null);
});

const scores = (grounding: 0 | 1 | 2): EvalScores => ({
    locationAccuracy: null, grounding, honestUncertainty: null, flow: null, provenanceAccuracy: null, stalenessHandling: null
});
const result = (id: string, confidence: ConfidenceResult | null, grounding: 0 | 1 | 2): EvalQuestionResult => ({
    id, type: 'flow', question: '', expectedAnswer: '', answer: '',
    controlEvents: { navigationResults: [] } as any, capturedContext: {} as any,
    confidence, scores: scores(grounding), notes: []
});

test('the run summary reports mean correctness per confidence level, including a none bucket', () => {
    const buckets = summarizeByConfidenceLevel([
        result('a', conf('high', 'Verification: gate pass.'), 2),
        result('b', conf('high', 'Decomposed into 3 parts (3 verified).'), 0),
        result('c', conf('low', 'Verification: gate block.'), 0),
        result('d', conf('medium', 'Running Evidence Pipeline. Classified as flow.'), 1),
        result('e', null, 2)
    ]);
    assert.deepEqual(buckets.high, { count: 2, composite: 0.5, gateDerived: 2 });
    assert.deepEqual(buckets.medium, { count: 1, composite: 0.5, gateDerived: 0 });
    assert.deepEqual(buckets.low, { count: 1, composite: 0, gateDerived: 1 });
    assert.deepEqual(buckets.none, { count: 1, composite: 1, gateDerived: 0 });
});

test('gate-derived detection matches both confidenceFromGate call sites and rejects the provisional badge', () => {
    assert.equal(isGateDerivedConfidence('Verification: gate pass.'), true);
    assert.equal(isGateDerivedConfidence('Decomposed into 2 parts (1 verified).'), true);
    assert.equal(isGateDerivedConfidence('Running Evidence Pipeline. Classified as flow.'), false);
    assert.equal(isGateDerivedConfidence(undefined), false);
});
