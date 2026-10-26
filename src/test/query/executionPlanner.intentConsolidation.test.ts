import test from 'node:test';
import * as assert from 'node:assert/strict';
import { ExecutionPlanner, mapIntentTypeToCategory } from '../../query/executionPlanner';
import { RepositoryContext } from '../../context/repositoryContext';
import { ClassifiedIntent, IntentType } from '../../comprehension/types';

/**
 * Query-intent-routing consolidation (QUERY_INTENT_ROUTING_CONSOLIDATION_EVIDENCE_2026-09-09.md,
 * ISSUES_3_QUERY_INTENT_CONSOLIDATION_2026-09-09.md): `ExecutionPlanner.plan()` now classifies
 * intent once, before `providerIds` is finalized, and the result widens (never narrows) provider
 * selection via `mapIntentTypeToCategory`. These tests use a MOCK `IntentClassifier` (a plain
 * object satisfying its shape) so the consolidation's own logic is exercised deterministically,
 * without a real model call -- the mapping function itself, and the live 27-question corpus
 * validation, are covered separately.
 */

function stubContext(): RepositoryContext {
    return {
        workspaceRoot: '/workspace',
        getConfig: (_k: string, d?: unknown) => d as any,
        asRelativePath: (p: string) => p,
        logger: { info: () => {}, appendLine: () => {}, debug: () => {}, warn: () => {}, error: () => {} } as any,
        notifyInfo: async () => {}, notifyWarning: async () => {}, notifyError: async () => {}
    };
}

function mockIntentClassifier(result: ClassifiedIntent) {
    return { classify: async (_q: string, _opts?: { heuristicOnly?: boolean }) => result } as any;
}

function intent(type: IntentType): ClassifiedIntent {
    return {
        intent: type, confidence: 0.9, concepts: [], primaryEntity: '', entityConfidence: 0,
        reasoning: 'test', classifiedBy: 'model', classifiedAt: new Date().toISOString()
    };
}

test('mapIntentTypeToCategory covers all 6 IntentType values', () => {
    const types: IntentType[] = ['flow', 'location', 'debugging', 'orientation', 'architecture', 'explanation'];
    for (const t of types) {
        assert.ok(mapIntentTypeToCategory(t), `mapIntentTypeToCategory must return a category for '${t}'`);
    }
    assert.equal(mapIntentTypeToCategory('flow'), 'architectural_reasoning');
    assert.equal(mapIntentTypeToCategory('orientation'), 'architectural_reasoning');
    assert.equal(mapIntentTypeToCategory('architecture'), 'architectural_reasoning');
    assert.equal(mapIntentTypeToCategory('debugging'), 'debugging');
    assert.equal(mapIntentTypeToCategory('location'), 'symbol_lookup');
    assert.equal(mapIntentTypeToCategory('explanation'), 'investigation');
});

test('a real motivating case: a question that queryType classifies as symbol_lookup, but intent classifies as orientation, gains program_graph via the union', async () => {
    // Mirrors Q2 ("where's the entry point") in substance: classifyQueryType's bare \bwhere\b
    // catch-all lands this on symbol_location -> symbol_lookup (no program_graph), but
    // IntentClassifier's orientation pattern (/\bentry\s+point\b/i) correctly recognizes it.
    // (Phrased without an apostrophe: buildEvidencePlan's normalize() strips punctuation
    // including apostrophes before classification, so "Where's" becomes "wheres" and misses
    // the \bwhere\b word boundary -- a real, pre-existing quirk, unrelated to this change.)
    const planner = new ExecutionPlanner(stubContext(), undefined, mockIntentClassifier(intent('orientation')));
    const plan = await planner.plan({
        requestId: 'r1', query: 'Where is the actual entry point?', client: 'internal',
        workspaceRoot: '/workspace', repoguideDir: '/workspace/.repoguide', mode: 'answer',
        constraints: { allowLLMPlanning: false }
    }, 'test-model');

    assert.equal(plan.category, 'symbol_lookup', 'the original queryType-derived category is untouched');
    assert.ok(plan.retrievalPlan.providerIds.includes('program_graph'),
        'the union with orientation->architectural_reasoning must add program_graph');
    // Union, not replacement: everything symbol_lookup already provided must still be present.
    for (const p of ['symbol_index', 'logical_unit_store', 'fact_store', 'hybrid_retrieval']) {
        assert.ok(plan.retrievalPlan.providerIds.includes(p), `${p} must survive the union`);
    }
    assert.equal(plan.retrievalPlan.classifiedIntent?.intent, 'orientation');
    assert.ok(plan.retrievalPlan.routedStrategy, 'a chunk-budget strategy must be derived from the same classification');
});

test('when intent maps to the same category queryType already selected, the union is a documented no-op', async () => {
    const planner = new ExecutionPlanner(stubContext(), undefined, mockIntentClassifier(intent('location')));
    const plan = await planner.plan({
        requestId: 'r2', query: 'Where is the AuthValidatorAgent defined?', client: 'internal',
        workspaceRoot: '/workspace', repoguideDir: '/workspace/.repoguide', mode: 'answer',
        constraints: { allowLLMPlanning: false }
    }, 'test-model');

    assert.equal(plan.category, 'symbol_lookup');
    assert.equal(plan.retrievalPlan.classifiedIntent?.intent, 'location');
    assert.equal(plan.retrievalPlan.providerIds.includes('program_graph'), false,
        'location intent maps to symbol_lookup, the same category queryType already chose -- no widening');
});

test('a category queryType already reaches program_graph through stays unaffected when intent agrees', async () => {
    const planner = new ExecutionPlanner(stubContext(), undefined, mockIntentClassifier(intent('debugging')));
    const plan = await planner.plan({
        requestId: 'r3', query: 'What calls lifespan()?', client: 'internal',
        workspaceRoot: '/workspace', repoguideDir: '/workspace/.repoguide', mode: 'answer',
        constraints: { allowLLMPlanning: false }
    }, 'test-model');

    // classifyQueryType's own "what calls" pattern already lands this on impact_analysis ->
    // dependency_analysis, which already includes program_graph -- confirming the known-good
    // real case (ISSUES_3_LIFESPAN_CHAT_VERIFICATION_2026-09-09.md) is unchanged by this pass.
    assert.equal(plan.category, 'dependency_analysis');
    assert.ok(plan.retrievalPlan.providerIds.includes('program_graph'));
});

test('gather_evidence-style requests (allowLLMPlanning: false) use heuristicOnly for intent classification too', async () => {
    let capturedHeuristicOnly: boolean | undefined;
    const classifier = {
        classify: async (_q: string, opts?: { heuristicOnly?: boolean }) => {
            capturedHeuristicOnly = opts?.heuristicOnly;
            return intent('explanation');
        }
    } as any;
    const planner = new ExecutionPlanner(stubContext(), undefined, classifier);
    await planner.plan({
        requestId: 'r4', query: 'What does the packager do?', client: 'internal',
        workspaceRoot: '/workspace', repoguideDir: '/workspace/.repoguide', mode: 'answer',
        constraints: { allowLLMPlanning: false }
    }, 'test-model');
    assert.equal(capturedHeuristicOnly, true,
        'moving classification into plan() must not make gather_evidence pay the model-classification cost it deliberately opts out of');
});

test('ask_repoguide-style requests (allowLLMPlanning: true/default) do not force heuristicOnly', async () => {
    let capturedHeuristicOnly: boolean | undefined;
    const classifier = {
        classify: async (_q: string, opts?: { heuristicOnly?: boolean }) => {
            capturedHeuristicOnly = opts?.heuristicOnly;
            return intent('explanation');
        }
    } as any;
    const planner = new ExecutionPlanner(stubContext(), undefined, classifier);
    await planner.plan({
        requestId: 'r5', query: 'What does the packager do and how is it used across many different modules?', client: 'internal',
        workspaceRoot: '/workspace', repoguideDir: '/workspace/.repoguide', mode: 'answer',
        constraints: { allowLLMPlanning: true }
    }, 'test-model');
    assert.equal(capturedHeuristicOnly, false);
});

test('no IntentClassifier injected: plan() degrades to pre-consolidation behavior unchanged', async () => {
    const planner = new ExecutionPlanner(stubContext()); // no intentClassifier, matching mock/smoke-test sites
    const plan = await planner.plan({
        requestId: 'r6', query: 'Where is the actual entry point?', client: 'internal',
        workspaceRoot: '/workspace', repoguideDir: '/workspace/.repoguide', mode: 'answer',
        constraints: { allowLLMPlanning: false }
    }, 'test-model');

    assert.equal(plan.retrievalPlan.classifiedIntent, undefined);
    assert.equal(plan.retrievalPlan.routedStrategy, undefined);
    assert.equal(plan.category, 'symbol_lookup');
    assert.equal(plan.retrievalPlan.providerIds.includes('program_graph'), false,
        'without an injected IntentClassifier, providerIds must come from queryType alone, exactly as before this pass');
});

test('explain_selection and documentation modes bypass intent classification entirely, unaffected by the consolidation', async () => {
    let classifyCalled = false;
    const classifier = { classify: async () => { classifyCalled = true; return intent('explanation'); } } as any;
    const planner = new ExecutionPlanner(stubContext(), undefined, classifier);
    await planner.plan({
        requestId: 'r7', query: 'Explain the selected code.', client: 'internal',
        workspaceRoot: '/workspace', repoguideDir: '/workspace/.repoguide', mode: 'explain_selection',
        selection: { file: 'a.ts', startLine: 1, endLine: 2, text: 'const x = 1;' }
    }, 'test-model');
    assert.equal(classifyCalled, false, 'selection-seeded planning must not pay a classification cost it never paid before');
});
