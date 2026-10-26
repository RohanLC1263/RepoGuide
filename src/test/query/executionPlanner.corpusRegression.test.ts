import test from 'node:test';
import * as assert from 'node:assert/strict';
import { ExecutionPlanner, QueryCategory } from '../../query/executionPlanner';
import { RepositoryContext } from '../../context/repositoryContext';
import { ClassifiedIntent, IntentType } from '../../comprehension/types';

/**
 * Regression coverage for the query-intent-routing consolidation
 * (QUERY_INTENT_ROUTING_CONSOLIDATION_EVIDENCE_2026-09-09.md,
 * ISSUES_3_QUERY_INTENT_CONSOLIDATION_2026-09-09.md), using a representative subset of the real
 * 27-question `craftconnect_new_developer_questions_2026-09-06.md` corpus. Live model calls are
 * NOT exercised here (that validation was run manually against CraftConnect's real index and is
 * reported in ISSUES_3_QUERY_INTENT_CONSOLIDATION_2026-09-09.md) -- instead, `IntentClassifier`
 * is stubbed to return the ACTUAL `IntentType` captured during that live run for each question,
 * keeping this suite fast and network-independent while still asserting the real, observed
 * before/after routing outcome doesn't regress.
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

function fixedIntentClassifier(type: IntentType) {
    const result: ClassifiedIntent = {
        intent: type, confidence: 0.9, concepts: [], primaryEntity: '', entityConfidence: 0,
        reasoning: 'corpus-regression fixture', classifiedBy: 'model', classifiedAt: new Date().toISOString()
    };
    return { classify: async () => result } as any;
}

async function planFor(query: string, intentType: IntentType): Promise<{ category: QueryCategory; providerIds: string[] }> {
    const planner = new ExecutionPlanner(stubContext(), undefined, fixedIntentClassifier(intentType));
    const plan = await planner.plan({
        requestId: 'corpus', query, client: 'internal', workspaceRoot: '/workspace',
        repoguideDir: '/workspace/.repoguide', mode: 'answer',
        constraints: { allowLLMPlanning: false } // regex queryType path; keeps this deterministic/offline
    }, 'test-model');
    return { category: plan.category, providerIds: plan.retrievalPlan.providerIds };
}

test('known-good case: "What calls lifespan()?" (dependency_analysis) still routes to program_graph unchanged', async () => {
    // ISSUES_3_LIFESPAN_CHAT_VERIFICATION_2026-09-09.md's original known-good case: classifyQueryType's
    // own "what calls" pattern already reaches program_graph via dependency_analysis, independent of
    // intent classification. Must remain true after the consolidation.
    const { category, providerIds } = await planFor('What calls lifespan()?', 'debugging');
    assert.equal(category, 'dependency_analysis');
    assert.ok(providerIds.includes('program_graph'));
});

test('Q11-equivalent: a flow-intent request-lifecycle question reaches program_graph via architectural_reasoning', async () => {
    // Real corpus Q11 ("walk me through what happens between a user hitting /api/mission and
    // getting a result back") -- live-validated to genuinely benefit from graph edges (10 real
    // graph_symbol_node/graph_contains items for craftconnect-frontend's api.ts), not noise.
    const { providerIds } = await planFor(
        'Walk me through what happens between a user hitting the API endpoint and getting a result back.',
        'flow'
    );
    assert.ok(providerIds.includes('program_graph'));
});

test('Q3/Q22/Q25-equivalent: a location-intent "where is X defined" question stays on symbol_lookup, program_graph not reached without forcing', async () => {
    // Validated no-op: real corpus location-intent questions independently agreed via
    // queryType's own symbol_location -> symbol_lookup, which does not include program_graph.
    const { category, providerIds } = await planFor('Where is the AuthValidatorAgent class defined?', 'location');
    assert.equal(category, 'symbol_lookup');
    assert.equal(providerIds.includes('program_graph'), false);
});

test('Q6-equivalent: an explanation-intent env-var question is widened to reach program_graph via investigation', async () => {
    // Real corpus Q6 ("what environment variables does this need to boot") -- classifyQueryType
    // lands this on behavior_explanation -> repository_exploration (no program_graph) under the
    // ORIGINAL hypothesis; the validated `explanation`->`investigation` mapping widens it.
    const { category, providerIds } = await planFor(
        'What environment variables does this actually need to boot, and what happens if one is missing?',
        'explanation'
    );
    assert.equal(category, 'repository_exploration', 'the queryType-derived category itself is untouched');
    assert.ok(providerIds.includes('program_graph'), 'the union with investigation must add program_graph');
    assert.ok(providerIds.includes('repository_brain'), 'investigation also brings repository_brain');
});

test('Q2-equivalent: an orientation-intent entry-point question is widened to reach program_graph via architectural_reasoning', async () => {
    const { category, providerIds } = await planFor(
        'Where is the actual entry point, and where do I start reading?',
        'orientation'
    );
    assert.equal(category, 'symbol_lookup', 'the queryType-derived category itself is untouched');
    assert.ok(providerIds.includes('program_graph'), 'the union with orientation->architectural_reasoning must add program_graph');
});

test('a debugging-intent question that queryType already routes to a rich category is unaffected (no widening needed)', async () => {
    const { category, providerIds } = await planFor(
        'Why does the mission request hang after submission, and what would cause that?',
        'debugging'
    );
    // classifyQueryType has no bespoke pattern for this phrasing -> falls to repository_exploration;
    // debugging intent widens it to the debugging category, which also includes program_graph.
    assert.ok(providerIds.includes('program_graph'));
    assert.ok(['repository_exploration', 'debugging'].includes(category));
});
