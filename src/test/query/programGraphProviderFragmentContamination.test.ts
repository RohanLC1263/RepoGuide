import test from 'node:test';
import * as assert from 'node:assert/strict';
import { ProgramGraphProvider } from '../../query/programGraphProvider';
import { ProgramGraphStore } from '../../store/programGraphStore';
import { EvidenceProviderRequest } from '../../query/retrievalProvider';
import { buildEvidencePlan } from '../../query/evidencePlanner';

/**
 * Regression test for the contamination bug that motivated removing `queryTermsForGraph`
 * (see `SYMBOL_HINT_EXTRACTION_EVIDENCE_2026-09-09.md`, `ISSUES_3_SYMBOL_HINT_EXTRACTION_
 * 2026-09-09.md`): a previous version of `ProgramGraphProvider.retrieveGraphEvidence()`
 * unioned in `queryTermsForGraph(request.query)`, which sub-token-split identifiers
 * ("BaseAgent" -> "Base", "Agent") and matched the bare fragments against unrelated real
 * graph nodes (e.g. a node literally named `agent` in a different file), contaminating chat
 * answers and a numeric blast-radius score with fabricated-looking dependents. No test for
 * this existed anywhere in the suite before this round; this pass fixes symbol-hint
 * extraction's opposite problem (too little recall on vague questions) and must not
 * reintroduce this exact failure mode while doing so -- written before shipping, not after.
 */

function fragmentRiskStore(): ProgramGraphStore {
    const node = (id: string, symbol: string, filePath: string) => ({
        id, symbol, filePath, type: 'class', startLine: 1, endLine: 10, role: 'implementation', uuid: id
    });
    // The real subject: a class named BaseAgent, in its own real file.
    const baseAgentNode = node('node_BaseAgent', 'BaseAgent', 'src/agents/baseAgent.ts');
    const baseAgentCaller = node('node_MissionCoordinator', 'MissionCoordinator', 'src/orchestrator/missionCoordinator.ts');
    // The unrelated fragment collision: a real but totally unrelated node literally named
    // "agent" (or "Base"), living in a different file, with its OWN, different dependents.
    // If sub-token fragment expansion ever comes back, this node's caller would leak into
    // a request that only ever named "BaseAgent".
    const unrelatedAgentNode = node('node_agent', 'agent', 'craft_classifier_agent/agent.py');
    const unrelatedAgentCaller = node('node_ClassifierPipeline', 'ClassifierPipeline', 'craft_classifier_agent/pipeline.py');
    const unrelatedBaseNode = node('node_Base', 'Base', 'src/db/models/base.ts');
    const unrelatedBaseCaller = node('node_UserModel', 'UserModel', 'src/db/models/user.ts');

    const byNode: Record<string, any> = {
        node_BaseAgent: baseAgentNode,
        node_MissionCoordinator: baseAgentCaller,
        node_agent: unrelatedAgentNode,
        node_ClassifierPipeline: unrelatedAgentCaller,
        node_Base: unrelatedBaseNode,
        node_UserModel: unrelatedBaseCaller
    };

    const emptyDependents = { callers: [], readers: [], importers: [], instantiators: [], fallbackConsumers: [], frameworkInvokers: [], confidence: 'LOW' };
    const emptyDependencies = { callees: [], readTargets: [], importTargets: [], instantiationTargets: [], fallbackTargets: [], confidence: 'LOW' };

    return {
        getNodesBySymbol: (sym: string) => {
            if (sym === 'BaseAgent') return ['node_BaseAgent'];
            if (sym === 'agent') return ['node_agent'];
            if (sym === 'Base') return ['node_Base'];
            return [];
        },
        getNode: (id: string) => byNode[id] ?? null,
        getDependents: (sym: string) => {
            if (sym === 'BaseAgent') return { ...emptyDependents, callers: [baseAgentCaller], confidence: 'HIGH' };
            if (sym === 'agent') return { ...emptyDependents, callers: [unrelatedAgentCaller], confidence: 'HIGH' };
            if (sym === 'Base') return { ...emptyDependents, callers: [unrelatedBaseCaller], confidence: 'HIGH' };
            return emptyDependents;
        },
        getDependencies: () => emptyDependencies,
        getOutboundEdges: () => []
    } as unknown as ProgramGraphStore;
}

function request(targetSymbols: string[], query: string): EvidenceProviderRequest {
    return {
        requestId: 'r', planId: 'p', query, category: 'dependency_analysis',
        retrievalPlan: {
            strategy: 'exact', targetSymbols, targetFiles: [], targetConcepts: [],
            providerIds: ['program_graph'], forcedProviderIds: ['program_graph'],
            excludedRoles: [], preferredEvidenceTypes: [], maxItems: 50, maxLatencyMs: 2500
        },
        targets: { symbols: targetSymbols, files: [], concepts: [] },
        limits: { maxItems: 50, maxLatencyMs: 2500 },
        freshnessPolicy: { requireFreshEvidence: false }
    } as EvidenceProviderRequest;
}

test('a query naming "BaseAgent" only ever queries the whole identifier, never its "Base"/"Agent" fragments', async () => {
    const provider = new ProgramGraphProvider(fragmentRiskStore());
    const res = await provider.retrieve(request(['BaseAgent'], 'What calls BaseAgent?'));

    const subjectCaller = res.items.find(i => i.symbol === 'MissionCoordinator');
    assert.ok(subjectCaller, 'the real BaseAgent caller must be present');

    const fragmentContamination = res.items.filter(i => i.symbol === 'ClassifierPipeline' || i.symbol === 'UserModel');
    assert.equal(fragmentContamination.length, 0,
        'unrelated nodes reachable only via the "Base"/"Agent" sub-token fragments must never appear when only "BaseAgent" was ever a real target');

    // Confirm the fragment nodes themselves weren't even queried as anchors.
    const fragmentAnchors = res.items.filter(i => i.symbol === 'agent' || i.symbol === 'Base');
    assert.equal(fragmentAnchors.length, 0, 'the fragments themselves must never surface as graph_symbol_node anchors for a "BaseAgent"-only request');
});

test('extractSymbolHints never sub-token-splits a camelCase identifier in the query text', () => {
    const plan = buildEvidencePlan('What calls BaseAgent?');
    assert.ok(plan.symbolHints.includes('BaseAgent'), 'the whole identifier must be extracted');
    assert.equal(plan.symbolHints.includes('Base'), false, 'must never fragment into "Base"');
    assert.equal(plan.symbolHints.includes('Agent'), false, 'must never fragment into "Agent"');
});

test('even if a query separately, coincidentally uses a real-but-unrelated word, it is only ever queried as a real whole-word target -- not as a byproduct of splitting a different identifier', async () => {
    // Distinguishes the FIXED behavior (a real word the user actually typed, matched whole,
    // exact) from the REMOVED behavior (a fragment manufactured by splitting a DIFFERENT
    // identifier the user typed, which the user never typed as a separate word at all).
    // Here "agent" is a real, separate token in the query text itself, not a byproduct of
    // splitting "BaseAgent" -- so if it resolves, that is direct, explainable literal-word
    // matching, not the fragment-expansion class of bug this suite guards against.
    const provider = new ProgramGraphProvider(fragmentRiskStore());
    const res = await provider.retrieve(request(['BaseAgent', 'agent'], 'What calls BaseAgent, is it a kind of agent?'));
    const unrelatedCaller = res.items.find(i => i.symbol === 'ClassifierPipeline');
    assert.ok(unrelatedCaller, 'a real, separately-typed word that happens to match an unrelated symbol resolves as its own explicit target, not silently suppressed');
    // But the OTHER fragment ("Base"), which was never a separate word in this query, must
    // still never appear -- confirming targets.symbols only ever reflects what validation
    // actually put there, never a re-tokenization of the raw query string done downstream.
    const baseFragmentCaller = res.items.find(i => i.symbol === 'UserModel');
    assert.equal(baseFragmentCaller, undefined, '"Base" was never a target for this request and must not appear');
});
