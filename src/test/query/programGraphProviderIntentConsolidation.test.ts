import test from 'node:test';
import * as assert from 'node:assert/strict';
import { ProgramGraphProvider } from '../../query/programGraphProvider';
import { ProgramGraphStore } from '../../store/programGraphStore';
import { EvidenceProviderRequest } from '../../query/retrievalProvider';
import { mapIntentTypeToCategory } from '../../query/executionPlanner';
import { IntentType } from '../../comprehension/types';

/**
 * Query-intent-routing consolidation (QUERY_INTENT_ROUTING_CONSOLIDATION_EVIDENCE_2026-09-09.md
 * Gap 2, ISSUES_3_QUERY_INTENT_CONSOLIDATION_2026-09-09.md): `ProgramGraphProvider.capabilities.
 * queryCategories` is a SECOND, independently-maintained gate -- even if `ExecutionPlanner`
 * widens `providerIds` to include `program_graph`, this provider still self-declines unless the
 * winning category is also in this list. These tests confirm every category the final validated
 * `mapIntentTypeToCategory` can produce is handled consistently with that mapping's intent, and
 * that `forcedProviderIds` (the orthogonal get_dependents/get_dependencies bypass) is untouched
 * by this round -- extending the existing programGraphProviderCanHandle.test.ts pattern.
 */

function loadedGraphStore(): ProgramGraphStore {
    return { isLoaded: () => true, getStats: () => ({ nodeCount: 1, edgeCount: 1 }) } as unknown as ProgramGraphStore;
}

function request(opts: { category: string; providerIds: string[]; forcedProviderIds?: string[] }): EvidenceProviderRequest {
    return {
        requestId: 'r', planId: 'p', query: 'StoryGenerationAgent',
        category: opts.category as EvidenceProviderRequest['category'],
        retrievalPlan: {
            strategy: 'exact', targetSymbols: ['StoryGenerationAgent'], targetFiles: [], targetConcepts: [],
            providerIds: opts.providerIds, forcedProviderIds: opts.forcedProviderIds,
            excludedRoles: [], preferredEvidenceTypes: [], maxItems: 50, maxLatencyMs: 2500
        },
        targets: { symbols: ['StoryGenerationAgent'], files: [], concepts: [] },
        limits: { maxItems: 50, maxLatencyMs: 2500 },
        freshnessPolicy: { requireFreshEvidence: false }
    } as EvidenceProviderRequest;
}

test('every category mapIntentTypeToCategory can produce is already declared in ProgramGraphProvider.capabilities.queryCategories, OR is the deliberate symbol_lookup no-op', () => {
    const provider = new ProgramGraphProvider(loadedGraphStore());
    const allIntents: IntentType[] = ['flow', 'location', 'debugging', 'orientation', 'architecture', 'explanation'];
    const producedCategories = new Set(allIntents.map(mapIntentTypeToCategory));

    for (const category of producedCategories) {
        const declared = provider.capabilities.queryCategories.includes(category);
        if (category === 'symbol_lookup') {
            // The validated `location` no-op: deliberately NOT declared, so a plain
            // "where is X defined" question does not reach program_graph unless forced.
            assert.equal(declared, false,
                'symbol_lookup must stay outside queryCategories -- widening it would undo the validated location no-op');
        } else {
            assert.equal(declared, true,
                `${category} is produced by mapIntentTypeToCategory but missing from ProgramGraphProvider.capabilities.queryCategories -- Gap 2 regression`);
        }
    }
});

test('canHandle: investigation (the intent-consolidation explanation->investigation mapping) resolves true without forcing', () => {
    // This is the specific category the validated `explanation` mapping relies on to reach
    // program_graph for the 7 previously-unreachable corpus questions -- see
    // ISSUES_3_QUERY_INTENT_CONSOLIDATION_2026-09-09.md.
    const provider = new ProgramGraphProvider(loadedGraphStore());
    const decision = provider.canHandle(request({
        category: 'investigation',
        providerIds: ['program_graph']
    }));
    assert.equal(decision.canHandle, true);
});

test('canHandle: symbol_lookup (the intent-consolidation location mapping) still declines without forcing -- the validated no-op', () => {
    const provider = new ProgramGraphProvider(loadedGraphStore());
    const decision = provider.canHandle(request({
        category: 'symbol_lookup',
        providerIds: ['symbol_index', 'program_graph'] // widened providerIds alone is not enough
    }));
    assert.equal(decision.canHandle, false);
    assert.match(decision.reason ?? '', /does not handle/i);
});

test('canHandle: forcedProviderIds still bypasses the category gate on symbol_lookup unchanged (get_dependents path unaffected by this round)', () => {
    const provider = new ProgramGraphProvider(loadedGraphStore());
    const decision = provider.canHandle(request({
        category: 'symbol_lookup',
        providerIds: ['symbol_index', 'program_graph'],
        forcedProviderIds: ['symbol_index', 'program_graph']
    }));
    assert.equal(decision.canHandle, true,
        'forcedProviderIds must still bypass category gating regardless of which category the intent-consolidation union produced');
});
