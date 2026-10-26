import test from 'node:test';
import * as assert from 'node:assert/strict';
import { ProgramGraphProvider } from '../../query/programGraphProvider';
import { ProgramGraphStore } from '../../store/programGraphStore';
import { EvidenceProviderRequest } from '../../query/retrievalProvider';

/**
 * Regression test for a real bug found live-validating the symbol-hint-extraction fix
 * (ISSUES_3_SYMBOL_HINT_EXTRACTION_2026-09-09.md), not the symbol-hint fix itself: the
 * query-intent-routing consolidation's "union, never replacement" widening
 * (`mapIntentTypeToCategory`) adds providers to `retrievalPlan.providerIds`, but
 * `EvidenceProviderRequest.category` stays the ORIGINAL, un-widened category --
 * `ProgramGraphProvider.canHandle()`'s own independent category re-check used only that
 * original category, silently vetoing the widened selection regardless of `providerIds`.
 * Confirmed live: Q2 ("where's the entry point") widened `providerIds` to include
 * `program_graph` via `orientation` -> `architectural_reasoning`, but `category` stayed
 * `symbol_lookup` (not in `ProgramGraphProvider`'s `queryCategories`) -- `program_graph` was
 * never actually invoked despite `providerIds` reporting it as selected. Fixed by threading
 * the widened category through as `retrievalPlan.intentCategory` and accepting it as an
 * alternate in `canHandle()`. Five other providers share this exact pattern and received the
 * identical fix (`FactStoreProvider`, `FlowContextProvider`, `LogicalUnitStoreProvider`,
 * `RepositoryBrainProvider`, `SymbolIndexProvider`) -- not re-tested here individually since
 * the fix is mechanically identical in each; this file covers the shared contract via the one
 * provider this task's live validation actually exercised end to end.
 */

function loadedGraphStore(): ProgramGraphStore {
    return { isLoaded: () => true, getStats: () => ({ nodeCount: 1, edgeCount: 1 }) } as unknown as ProgramGraphStore;
}

function request(opts: { category: string; intentCategory?: string; providerIds: string[]; forcedProviderIds?: string[] }): EvidenceProviderRequest {
    return {
        requestId: 'r', planId: 'p', query: 'q',
        category: opts.category as EvidenceProviderRequest['category'],
        retrievalPlan: {
            strategy: 'exact', targetSymbols: [], targetFiles: [], targetConcepts: [],
            providerIds: opts.providerIds, forcedProviderIds: opts.forcedProviderIds,
            intentCategory: opts.intentCategory as any,
            excludedRoles: [], preferredEvidenceTypes: [], maxItems: 50, maxLatencyMs: 2500
        },
        targets: { symbols: [], files: [], concepts: [] },
        limits: { maxItems: 50, maxLatencyMs: 2500 },
        freshnessPolicy: { requireFreshEvidence: false }
    } as EvidenceProviderRequest;
}

test('BUG (pre-fix behavior, now closed): providerIds including this provider was not enough on its own -- category also had to already be accepted', () => {
    // This is the exact Q2 shape: providerIds was correctly widened, but category (symbol_lookup)
    // alone is not in ProgramGraphProvider's queryCategories, and no intentCategory was supplied.
    const provider = new ProgramGraphProvider(loadedGraphStore());
    const decision = provider.canHandle(request({ category: 'symbol_lookup', providerIds: ['program_graph'] }));
    assert.equal(decision.canHandle, false, 'without intentCategory threaded through, the pre-fix gate still declines -- this is the bug\'s exact shape, kept as a control');
});

test('FIXED: intentCategory being an accepted category is enough, even when the base category is not', () => {
    const provider = new ProgramGraphProvider(loadedGraphStore());
    const decision = provider.canHandle(request({
        category: 'symbol_lookup', // NOT in queryCategories
        intentCategory: 'architectural_reasoning', // IS in queryCategories -- this is what the union actually widened to
        providerIds: ['program_graph']
    }));
    assert.equal(decision.canHandle, true, 'the widened category must be honored, not just the original one -- this is the exact Q2 case, now fixed');
});

test('intentCategory alone does not bypass the providerIds check', () => {
    const provider = new ProgramGraphProvider(loadedGraphStore());
    const decision = provider.canHandle(request({
        category: 'symbol_lookup',
        intentCategory: 'architectural_reasoning',
        providerIds: ['symbol_index'] // program_graph was never actually selected
    }));
    assert.equal(decision.canHandle, false, 'intentCategory only widens the category gate, never substitutes for real provider selection');
});

test('when neither category nor intentCategory is accepted, still declines (no accidental over-acceptance)', () => {
    const provider = new ProgramGraphProvider(loadedGraphStore());
    const decision = provider.canHandle(request({
        category: 'symbol_lookup',
        intentCategory: 'factual_lookup', // also not in queryCategories
        providerIds: ['program_graph']
    }));
    assert.equal(decision.canHandle, false);
});

test('forcedProviderIds still bypasses both category checks entirely, unaffected by this fix', () => {
    const provider = new ProgramGraphProvider(loadedGraphStore());
    const decision = provider.canHandle(request({
        category: 'symbol_lookup',
        providerIds: ['program_graph'],
        forcedProviderIds: ['program_graph']
    }));
    assert.equal(decision.canHandle, true, 'the get_dependents/get_dependencies force-select path must remain unaffected by the intentCategory fix');
});

test('when the base category already resolves, intentCategory being absent changes nothing (backward compatible)', () => {
    const provider = new ProgramGraphProvider(loadedGraphStore());
    const decision = provider.canHandle(request({ category: 'dependency_analysis', providerIds: ['program_graph'] }));
    assert.equal(decision.canHandle, true, 'the happy path from before this fix, with no intentCategory at all, must still work exactly as before');
});
