import { RepositoryContext } from '../context/repositoryContext';
import { EvidencePlan } from './evidencePlanTypes';
import { buildEvidencePlan } from './evidencePlanner';
import { scoreQueryComplexity } from './planning/complexityScorer';
import { buildLLMEvidencePlan, partitionHints } from './planning/llmEvidencePlanner';
import { LogicalUnitStore } from '../store/logicalUnitStore';
import { IntentClassifier } from './intentClassifier';
import { StrategyRouter, RoutedStrategy } from './strategyRouter';
import { ClassifiedIntent, IntentType } from '../comprehension/types';
import { EntryPointsIndexReader } from '../comprehension/entryPointsIndexReader';
import { ProgramGraphStore } from '../store/programGraphStore';
import { toRepoRelativePath } from '../store/pathNormalization';
import { AnswerRoute } from '../answerers/answererTypes';
import { classifyAnswerRoute } from '../answerers/answerRoute';

export type QueryCategory =
    | 'factual_lookup'
    | 'symbol_lookup'
    | 'dependency_analysis'
    | 'architectural_reasoning'
    | 'debugging'
    | 'investigation'
    | 'explain_selection'
    | 'documentation'
    | 'repository_exploration'
    | 'engineering_decision_support'
    | 'multi_step_reasoning';

export interface PlanningRequest {
    requestId: string;
    query: string;
    client: 'vscode' | 'mcp' | 'internal';
    workspaceRoot: string;
    repoguideDir: string;
    mode: 'answer' | 'raw_evidence' | 'investigation' | 'explain_selection' | 'documentation';
    selection?: {
        file: string;
        startLine: number;
        endLine: number;
        text: string;
        language?: string;
    };
    conversationContext?: Array<{ role: 'user' | 'assistant'; content: string }>;
    constraints?: {
        maxLatencyMs?: number;
        maxEvidenceItems?: number;
        requireFreshEvidence?: boolean;
        allowLLMPlanning?: boolean;
        /** Default true. False: never attach an answerer route (the dispatcher's one re-route to the open path after `not_applicable`). */
        answerRouting?: boolean;
    };
}

export interface PlannerDiagnostic {
    level: 'info' | 'warn' | 'error';
    message: string;
}

export interface IntentResult {
    category: QueryCategory;
    queryType: EvidencePlan['queryType'];
}

export interface ComplexityResult {
    classification: 'simple' | 'complex';
    score: number;
    reasons: string[];
}

/**
 * How the EVIDENCE PLAN was built, not how the answer is produced: `deterministic` means the
 * regex planner (`buildEvidencePlan`) chose query type, hints and retrieval strategy;
 * `llm_decomposed` means the LLM planner did. A plan with `deterministic` planning still goes to
 * model synthesis unless it carries an `answerRoute` of kind `answerer` (ADR-001, T-021), which is
 * what "answered without a model" means. Name kept to avoid churning telemetry and tests.
 */
export type PlanningStrategyName = 'deterministic' | 'llm_decomposed' | 'fallback';

export interface PlanningStrategy {
    name: PlanningStrategyName;
    reason: string;
    llmUsed: boolean;
}

export type RepositoryKnowledgeType =
    | 'architecture_decision'
    | 'decision_outcome'
    | 'causal_explanation'
    | 'change_impact'
    | 'runtime_mapping'
    | 'incident_pattern'
    | 'knowledge_hotspot'
    | 'coverage_risk'
    | 'prediction_accountability'
    | 'developer_note'
    | 'ownership_expertise'
    | 'dependency_insight'
    | 'module_summary'
    | 'repository_pattern';

export type ExcludedEvidenceRole = 'test' | 'generated' | 'docs';

export interface RetrievalPlan {
    strategy: 'exact' | 'hybrid' | 'graph_expansion' | 'broad_semantic' | 'investigation' | 'runtime_augmented';
    targetSymbols: string[];
    targetFiles: string[];
    targetConcepts: string[];
    providerIds: string[];
    // Providers a caller explicitly force-selected (via retrieveRawEvidenceWithGaps's
    // forceProviderIds), as opposed to ones the planner chose. A force-selected
    // provider has been deliberately narrowed to by the caller, so category-based
    // self-gating in canHandle should not second-guess it (e.g. get_dependents
    // forces program_graph for a bare symbol that classifies as repository_
    // exploration, a category program_graph would otherwise decline). Undefined
    // for normal planner-driven retrieval, where category gating still applies.
    forcedProviderIds?: string[];
    excludedRoles: ExcludedEvidenceRole[];
    preferredEvidenceTypes: string[];
    maxItems: number;
    maxLatencyMs: number;
    /** When set, hybrid retrieval uses the deterministic heuristic intent
     * classifier instead of the ~3.6s CPU-bound local-model classify call.
     * Set only on the gather_evidence path (see QueryDispatcher.gatherEvidencePacket);
     * ask_repoguide leaves it undefined and keeps model classification. */
    heuristicClassificationOnly?: boolean;
    /** Query-intent-routing consolidation (`QUERY_INTENT_ROUTING_CONSOLIDATION_EVIDENCE_2026-09-09.md`,
     * `ISSUES_3_QUERY_INTENT_CONSOLIDATION_2026-09-09.md`): `ExecutionPlanner.plan()` now runs
     * `IntentClassifier` once, before `providerIds` is finalized, so its result can widen
     * provider selection (see `mapIntentTypeToCategory`) instead of being computed a second time
     * inside `hybrid_retrieval` with no path back to provider selection. Threaded through here so
     * `HybridRetrievalProvider`/`HybridRetrievalFusion` can reuse this exact result instead of
     * classifying again. Undefined when no `IntentClassifier` was injected into this
     * `ExecutionPlanner` (smoke-test/mock construction sites) or for selection/documentation
     * modes that bypass free-text classification entirely. */
    classifiedIntent?: ClassifiedIntent;
    /** Same reasoning, for `StrategyRouter`'s chunk-budget decision -- computed once here from
     * `classifiedIntent`, instead of `hybrid_retrieval` making its own separate (formerly
     * model-calling, now heuristic) call. */
    routedStrategy?: RoutedStrategy;
    /**
     * Real bug found and fixed while live-validating the symbol-hint-extraction fix
     * (`ISSUES_3_SYMBOL_HINT_EXTRACTION_2026-09-09.md`), not part of that fix itself: the
     * query-intent-routing consolidation's "union, never replacement" widening
     * (`mapIntentTypeToCategory`) adds providers to `providerIds`, but `ExecutionPlan.category`
     * (and therefore `EvidenceProviderRequest.category`) stays the ORIGINAL, un-widened
     * category. Six providers (`FactStoreProvider`, `FlowContextProvider`,
     * `LogicalUnitStoreProvider`, `ProgramGraphProvider`, `RepositoryBrainProvider`,
     * `SymbolIndexProvider`) independently re-check `request.category` against their own
     * `capabilities.queryCategories` inside `canHandle()` -- so for EVERY case the union exists
     * to help (the original category isn't one the provider accepts, only the intent-derived
     * one is), `canHandle()` silently vetoed the widened selection regardless of `providerIds`.
     * Confirmed live: Q2 ("where's the entry point") widens `providerIds` to include
     * `program_graph` via `orientation` -> `architectural_reasoning`, but `category` stays
     * `symbol_lookup` (not in `ProgramGraphProvider`'s list) -- `program_graph` was never
     * actually invoked despite every prior check (`providerIds.includes('program_graph')`,
     * including this project's own recent test suite) reporting it as "reachable." Set only
     * when intent classification widened `providerIds` beyond `category`'s own list; the six
     * providers above accept a request when EITHER `category` OR `intentCategory` is in their
     * own `queryCategories` -- additive, matching the same union contract, never narrowing
     * what already worked when this field is absent (`undefined` for every caller without an
     * injected `IntentClassifier`, exactly like `classifiedIntent`/`routedStrategy`).
     */
    intentCategory?: QueryCategory;
}

/**
 * Maps `IntentClassifier`'s taxonomy onto `QueryCategory`, so a correct intent classification
 * (computed once, in `plan()`, before provider selection) can widen which evidence providers
 * run -- not just tune `hybrid_retrieval`'s own internal fusion weights, which is all it could
 * previously influence.
 *
 * The result of this mapping is UNIONED with (never replaces) the existing
 * `queryType`-derived category's own provider list in `plan()` -- an intent classification
 * disagreeing with `classifyQueryType()`/the LLM planner about category can only ADD providers
 * a query didn't previously reach, never remove ones it already had. This is the same
 * "additive, never displacing" contract this codebase already uses for issue #1's shape-rank
 * correction and issue #2's packing floor, applied here to provider selection instead of scoring.
 *
 * VALIDATED against real, live `IntentClassifier.classify()` + `ExecutionPlanner.plan()` runs
 * for all 27 questions in `craftconnect_new_developer_questions_2026-09-06.md` -- not shipped as
 * the evidence report's unvalidated starting hypothesis verbatim. Full results, and the one
 * entry changed after live testing, are in `ISSUES_3_QUERY_INTENT_CONSOLIDATION_2026-09-09.md`.
 * A real, disclosed limitation of that validation: live model classification is not perfectly
 * reproducible run to run (confirmed directly -- the same question classified differently on two
 * separate runs during validation), so these results are representative, not exactly
 * reproducible on a re-run. The union design is deliberately robust to this: a run that
 * classifies differently than the validation run simply gets whatever that classification's own
 * mapping provides, never a worse outcome than not having this mapping at all.
 */
export function mapIntentTypeToCategory(intent: IntentType): QueryCategory {
    switch (intent) {
        case 'flow': return 'architectural_reasoning';
        case 'orientation': return 'architectural_reasoning';
        case 'architecture': return 'architectural_reasoning';
        case 'debugging': return 'debugging';
        // Left matching the evidence report's starting hypothesis -- validated as a correct,
        // intentional no-op, not an oversight: every real `location`-intent question in the
        // 27-question corpus (Q3, Q22, Q25) also independently classified as `symbol_location`
        // via `queryType`, which already maps to this same `symbol_lookup` category. A bare
        // "where is X defined" question doesn't obviously need dependency/graph context the way
        // a "what calls X" question does, and nothing in the live validation data argued for
        // widening it further.
        case 'location': return 'symbol_lookup';
        // CHANGED from the evidence report's hypothesis (`repository_exploration`, which does
        // NOT include `program_graph`) to `investigation` (which does, alongside
        // `repository_brain`) after live testing showed this was necessary, not optional:
        // `explanation` is by far the largest, most heterogeneous intent bucket in the real
        // 27-question corpus (18 of 27 questions) -- everything from "what's X vs Y" to "what
        // happens if a mission exists on disk but isn't in the DB" to Q6's own env-var question.
        // Under the original hypothesis, 7 of the 9 questions that still couldn't reach
        // `program_graph` were `explanation`-classified, `repository_exploration` doing no real
        // work for any of them. Remapped to `investigation`: this fixed all 7 (verified by
        // re-running the same 27-question validation after the change), leaving only the two
        // genuinely-narrow `location` no-ops above unreached -- see the validation report for
        // the full before/after table.
        case 'explanation': return 'investigation';
    }
}

export interface RepositoryIntelligencePlan {
    enabled: boolean;
    knowledgeTypes: RepositoryKnowledgeType[];
    subjects: string[];
    requireValidated: boolean;
    includeStale: boolean;
    maxItems: number;
}

export interface EvidenceRequirement {
    type: string;
    required: boolean;
}

export interface VerificationPlan {
    requireAnswerGate: boolean;
    requiredEvidenceTypes: string[];
    /** Whether AnswerGate should block on numeric claims not found in evidence. Default true. */
    checkNumericClaims: boolean;
    /** Whether AnswerGate should block on quoted strings not found in evidence. Default true. */
    checkQuotedStrings: boolean;
    /** Whether AnswerGate should block on file paths not found in evidence. Default true. */
    checkFilePaths: boolean;
}

export interface ConfidencePolicy {
    mode: EvidencePlan['confidence_mode'];
}

export interface FreshnessPolicy {
    requireFreshEvidence: boolean;
}

export interface FailurePolicy {
    plannerFailure: 'fallback' | 'fail';
    retrievalFailure: 'partial' | 'fail';
    synthesisFailure: 'fallback' | 'fail';
    validationFailure: 'block';
}

export interface PlannerMetadata {
    planner: 'regex' | 'llm' | 'fallback';
    createdAt: string;
}

export interface ExecutionPlan {
    planId: string;
    requestId: string;
    query: string;
    category: QueryCategory;
    intent: IntentResult;
    complexity: ComplexityResult;
    strategy: PlanningStrategy;
    retrievalPlan: RetrievalPlan;
    intelligencePlan: RepositoryIntelligencePlan;
    evidenceRequirements: EvidenceRequirement[];
    verificationPlan: VerificationPlan;
    confidencePolicy: ConfidencePolicy;
    freshnessPolicy: FreshnessPolicy;
    failurePolicy: FailurePolicy;
    diagnostics: PlannerDiagnostic[];
    metadata: PlannerMetadata;
    /** Temporary compatibility surface until EvidencePacketBuilder consumes only normalized orchestration output. */
    evidencePlan: EvidencePlan;
    /**
     * Set when the index can answer the question without a model (ADR-001): the dispatcher runs
     * the named answerer instead of retrieval and synthesis. Absent means today's open path.
     */
    answerRoute?: AnswerRoute;
}

export class ExecutionPlanner {
    /**
     * `unitStore` is optional: callers that only exercise this class against a mock
     * context (smoke-test scripts) don't have a real store to validate hints against,
     * and degrade gracefully to the pre-validation behavior rather than being forced
     * to construct one just to satisfy this constructor.
     *
     * `intentClassifier` is optional for the same reason: when absent (smoke-test/mock
     * construction sites), `plan()` degrades to its pre-consolidation behavior --
     * `providerIds` comes from `queryType`'s category alone, exactly as before this pass. When
     * present, its result additionally widens `providerIds` (see `mapIntentTypeToCategory`) and
     * is threaded through `retrievalPlan.classifiedIntent`/`routedStrategy` so
     * `HybridRetrievalFusion` never needs to classify the same query a second time.
     *
     * `entryPointsIndex` is optional for the same reason again: when absent, or when
     * `entry_points.json` doesn't exist for this repo, the orientation-intent entry-point
     * fallback below (`SYMBOL_HINT_EXTRACTION_EVIDENCE_2026-09-09.md`, Option 3) simply never
     * fires, and `plan()` degrades to hint-validation-only behavior.
     *
     * `programGraphStore` is optional for the same reason again, and specifically exists to
     * fix a real regression caught live-validating the symbol-hint fix: `ProgramGraphStore` has
     * its OWN symbol space, distinct from `LogicalUnitStore`'s function/class/method-level
     * table -- notably, a FILE node named after its own file stem (`craftconnect-frontend/src/
     * lib/api.ts` -> symbol `api`). Validating hints against `LogicalUnitStore` alone silently
     * discarded `api` for a real, previously-working question ("walk me through /api/mission"),
     * even though `ProgramGraphProvider` itself would have resolved it fine. When present, a
     * hint that fails the `LogicalUnitStore` check is re-admitted if it resolves against this
     * store instead -- still a pure precision filter (a hint must resolve against SOMETHING
     * real), just checking both of the two stores that actually consume `targetSymbols`.
     */
    constructor(
        private readonly context: RepositoryContext,
        private readonly unitStore?: LogicalUnitStore,
        private readonly intentClassifier?: IntentClassifier,
        private readonly entryPointsIndex?: EntryPointsIndexReader,
        private readonly programGraphStore?: ProgramGraphStore
    ) {}

    async plan(request: PlanningRequest, inferenceModel: string): Promise<ExecutionPlan> {
        // Selection-seeded and directive-seeded modes bypass free-text query classification
        // entirely: there is no question to classify, only a selection or a fixed directive.
        if (request.mode === 'explain_selection' && request.selection) {
            return this.planExplainSelection(request);
        }
        if (request.mode === 'documentation') {
            return this.planDocumentation(request);
        }

        // Answer routing (ADR-001, T-021) runs first, before LLM planning and model intent
        // classification, so a question the index can answer makes no model call at any step.
        // The plan is then built by the regex planner only; if the answerer later finds the
        // question does not fit (`not_applicable`), the dispatcher re-plans with
        // `answerRouting: false`, which yields exactly the plan this question got before T-021.
        if (request.mode === 'answer' && request.constraints?.answerRouting !== false) {
            const route = classifyAnswerRoute(request.query, this.programGraphStore, { workspaceRoot: this.context.workspaceRoot });
            if (route) {
                const plan = await this.plan({
                    ...request,
                    constraints: { ...request.constraints, allowLLMPlanning: false, answerRouting: false }
                }, inferenceModel);
                plan.answerRoute = route;
                plan.strategy = { ...plan.strategy, reason: `Answer route ${route.questionClass} (${route.answerer}) by rule ${route.ruleId}; evidence plan by the regex planner, no model.` };
                return plan;
            }
        }

        const conversationContext = request.conversationContext ?? [];
        const complexity = scoreQueryComplexity(request.query, conversationContext.length > 0);
        const allowLLMPlanning = request.constraints?.allowLLMPlanning !== false;
        let evidencePlan: EvidencePlan;
        let planner: PlannerMetadata['planner'] = 'regex';

        if (allowLLMPlanning && complexity.classification === 'complex') {
            evidencePlan = await buildLLMEvidencePlan(this.context, request.query, inferenceModel, conversationContext, this.unitStore);
            planner = 'llm';
        } else {
            evidencePlan = buildEvidencePlan(request.query);
        }

        const category = mapQueryTypeToCategory(evidencePlan.queryType);
        const maxItems = request.constraints?.maxEvidenceItems ?? 50;
        const maxLatencyMs = request.constraints?.maxLatencyMs ?? 2500;

        // Symbol/file-hint validation (SYMBOL_HINT_EXTRACTION_EVIDENCE_2026-09-09.md, Option 2):
        // classifyQueryType()'s regex path (buildEvidencePlan -> extractSymbolHints) has no
        // general-English-vocabulary filter -- "Where's the actual entry point, where do I
        // start reading?" produces symbolHints ['actual','entry','point','start','reading'],
        // none of which are identifiers. Those flowed straight into retrievalPlan.targetSymbols
        // and from there into ProgramGraphProvider's literal graph_store.getNodesBySymbol()
        // lookups (0 items, safely) AND SymbolIndexProvider's lookupFuzzy() (a real, if narrow,
        // false-positive-match risk a generic word carries that an LLM-invented hint already
        // gets checked for). `partitionHints()` (moved here from the LLM-only path, see its own
        // doc comment) validates every hint against the same exact lookups retrieval itself
        // uses, keeping only ones that resolve to something real. This is a pure precision
        // filter -- it can only ever REMOVE candidates, never introduce a new match -- which is
        // the deliberate opposite direction from the removed queryTermsForGraph fallback that
        // caused a real contamination regression by LOOSENING matching (see
        // programGraphProvider.ts's retrieveGraphEvidence() comment). Applied uniformly here,
        // after evidencePlan is built, so it covers BOTH the regex and LLM planning paths with
        // one check, without touching extractSymbolHints() itself (kept a pure function) or
        // duplicating llmEvidencePlanner.ts's existing validation of its OWN invented hints.
        // evidencePlan.symbolHints/fileHints themselves are left untouched (diagnostic value
        // preserved); only the LOCAL targetSymbols/targetFiles used below for retrievalPlan
        // change. Gated on `this.unitStore` for the same graceful-degradation reason as the
        // rest of this optional-injection convention -- absent, this degrades to the exact
        // pre-fix behavior (raw, unvalidated hints).
        let targetSymbols = evidencePlan.symbolHints;
        let targetFiles = evidencePlan.fileHints;
        if (this.unitStore) {
            const [symbolResult, fileResult] = await Promise.all([
                partitionHints(evidencePlan.symbolHints, 'symbol', this.unitStore),
                partitionHints(evidencePlan.fileHints, 'file', this.unitStore)
            ]);
            targetSymbols = symbolResult.valid;
            targetFiles = fileResult.valid;
            let stillDiscarded = symbolResult.discarded;
            // Re-admit hints discarded by LogicalUnitStore's check that resolve against
            // ProgramGraphStore's OWN, separate symbol space instead -- found live-validating
            // this fix (Q11, "walk me through /api/mission"): ProgramGraphStore names a FILE
            // node after its own file stem ("craftconnect-frontend/src/lib/api.ts" -> symbol
            // "api"), which LogicalUnitStore's function/class/method-level table has no
            // knowledge of at all. Without this, a hint real enough for ProgramGraphProvider to
            // use today would be wrongly discarded -- exactly the "don't regress an
            // already-working case" requirement this fix was built against.
            if (this.programGraphStore) {
                const graphRescued = symbolResult.discarded.filter(hint => this.programGraphStore!.getNodesBySymbol(hint).length > 0);
                if (graphRescued.length > 0) {
                    targetSymbols = unique([...targetSymbols, ...graphRescued]);
                    stillDiscarded = symbolResult.discarded.filter(hint => !graphRescued.includes(hint));
                }
            }
            if (stillDiscarded.length > 0) {
                evidencePlan.diagnostics.push(`Discarded ${stillDiscarded.length} symbol hint(s) with no match in the real repo: ${stillDiscarded.join(', ')}`);
            }
            if (fileResult.discarded.length > 0) {
                evidencePlan.diagnostics.push(`Discarded ${fileResult.discarded.length} file hint(s) with no match in the real repo: ${fileResult.discarded.join(', ')}`);
            }
        }

        // Query-intent-routing consolidation: classify intent HERE, before providerIds is
        // finalized, so a correct classification (IntentClassifier's `orientation` intent
        // already recognizes "entry point" questions) can widen provider selection instead of
        // being computed too late to matter -- see QUERY_INTENT_ROUTING_CONSOLIDATION_EVIDENCE_2026-09-09.md
        // and ISSUES_3_QUERY_INTENT_CONSOLIDATION_2026-09-09.md. `allowLLMPlanning === false`
        // (the gather_evidence path) also gates this call to the heuristic-only path, matching
        // the existing category-classification gate above -- otherwise moving classification
        // earlier would make gather_evidence pay the ~3.6s model-classification cost it
        // deliberately opts out of today.
        let classifiedIntent: ClassifiedIntent | undefined;
        let routedStrategy: RoutedStrategy | undefined;
        let providerIds = selectProviderIds(category);
        // Set only when intent classification widened providerIds beyond `category`'s own
        // list -- threaded onto retrievalPlan below so per-provider canHandle() gates (see the
        // fix note on RetrievalPlan.intentCategory) can recognize the widened selection, not
        // just the base category.
        let intentCategoryForPlan: QueryCategory | undefined;
        if (this.intentClassifier) {
            classifiedIntent = await this.intentClassifier.classify(request.query, { heuristicOnly: !allowLLMPlanning });
            const intentCategory = mapIntentTypeToCategory(classifiedIntent.intent);
            if (intentCategory !== category) {
                // Union, never replacement: a disagreeing intent classification can only ADD
                // providers a query didn't already reach, never remove ones it had.
                const widened = new Set([...providerIds, ...selectProviderIds(intentCategory)]);
                providerIds = Array.from(widened);
                intentCategoryForPlan = intentCategory;
            }
            routedStrategy = await new StrategyRouter(this.context).route(request.query, classifiedIntent);
        }

        // Orientation-intent entry-point fallback (SYMBOL_HINT_EXTRACTION_EVIDENCE_2026-09-09.md,
        // Option 3): a question like "where's the entry point, where do I start reading" names
        // no literal identifier at all -- hint validation above correctly leaves targetSymbols/
        // targetFiles empty, and no amount of filtering can invent a target that was never in
        // the question's text. Deliberately narrow, so it can only ever ADD a target, never
        // override real hints when they exist: fires only when (a) intent classification ran
        // and landed on `orientation` specifically (not the whole intent taxonomy), AND (b)
        // hint validation left NOTHING to anchor retrieval on. Resolves directly against the
        // repository's own already-detected entry points (`entry_points.json`) instead of
        // re-attempting lexical extraction. Validated live against the 27-question corpus
        // before shipping -- see ISSUES_3_SYMBOL_HINT_EXTRACTION_2026-09-09.md for whether this
        // was sufficient on its own or needed the entry-point fallback to actually close the gap.
        if (classifiedIntent?.intent === 'orientation' && targetSymbols.length === 0 && targetFiles.length === 0 && this.entryPointsIndex?.isLoaded()) {
            const primary = this.entryPointsIndex.getPrimaryEntryPoints();
            if (primary.length > 0) {
                targetSymbols = unique(primary.map(ep => ep.symbol));
                evidencePlan.diagnostics.push(`No lexical symbol/file hints resolved for this orientation-intent question; fell back to ${targetSymbols.length} real entry point(s) from entry_points.json: ${targetSymbols.join(', ')}`);
            }
        }

        const verification = verificationPlanForMode(request.mode, evidencePlan.requiredEvidence);

        return {
            planId: buildPlanId(),
            requestId: request.requestId,
            query: request.query,
            category,
            intent: {
                category,
                queryType: evidencePlan.queryType
            },
            complexity,
            strategy: {
                name: planner === 'llm' ? 'llm_decomposed' : 'deterministic',
                reason: planner === 'llm' ? 'Complexity score selected LLM planning.' : 'Complexity score selected deterministic planning.',
                llmUsed: planner === 'llm'
            },
            retrievalPlan: {
                strategy: mapRetrievalStrategy(evidencePlan.retrievalStrategy),
                targetSymbols,
                targetFiles,
                targetConcepts: [],
                providerIds,
                excludedRoles: evidencePlan.mustExcludeRoles as ExcludedEvidenceRole[],
                preferredEvidenceTypes: evidencePlan.requiredEvidence,
                maxItems,
                maxLatencyMs,
                classifiedIntent,
                routedStrategy,
                intentCategory: intentCategoryForPlan
            },
            intelligencePlan: {
                enabled: providerIds.includes('repository_brain'),
                knowledgeTypes: selectKnowledgeTypes(category),
                subjects: [...evidencePlan.symbolHints, ...evidencePlan.fileHints],
                requireValidated: true,
                includeStale: false,
                // Previously hardcoded to 0, which silently made RepositoryBrainProvider return
                // zero items on every request regardless of what was populated in the store.
                maxItems: providerIds.includes('repository_brain') ? 10 : 0
            },
            evidenceRequirements: evidencePlan.requiredEvidence.map(type => ({ type, required: true })),
            verificationPlan: verification,
            confidencePolicy: {
                mode: evidencePlan.confidence_mode
            },
            freshnessPolicy: {
                requireFreshEvidence: request.constraints?.requireFreshEvidence ?? false
            },
            failurePolicy: {
                plannerFailure: 'fallback',
                retrievalFailure: 'partial',
                synthesisFailure: 'fail',
                validationFailure: 'block'
            },
            diagnostics: evidencePlan.diagnostics.map(message => ({ level: 'info', message })),
            metadata: {
                planner,
                createdAt: new Date().toISOString()
            },
            evidencePlan
        };
    }

    private planExplainSelection(request: PlanningRequest): ExecutionPlan {
        const selection = request.selection!;
        const category: QueryCategory = 'explain_selection';
        const providerIds = selectProviderIds(category);
        const maxItems = request.constraints?.maxEvidenceItems ?? 50;
        const maxLatencyMs = request.constraints?.maxLatencyMs ?? 2500;
        const targetConcepts = unique([
            ...extractIdentifierKeywords(selection.text).slice(0, 8),
            ...extractIdentifierKeywords(request.query).slice(0, 8)
        ]);
        const evidencePlan = buildSyntheticEvidencePlan(request.query || `Explain the selected code in ${toRepoRelativePath(selection.file, request.workspaceRoot)}.`, 'behavior_explanation', 'grounded', targetConcepts);

        return {
            planId: buildPlanId(),
            requestId: request.requestId,
            query: request.query,
            category,
            intent: { category, queryType: evidencePlan.queryType },
            complexity: { classification: 'simple', score: 0, reasons: ['explain_selection mode bypasses free-text classification'] },
            strategy: { name: 'deterministic', reason: 'Selection-seeded plan; no query classification required.', llmUsed: false },
            retrievalPlan: {
                strategy: 'hybrid',
                targetSymbols: [],
                targetFiles: [selection.file],
                targetConcepts,
                providerIds,
                excludedRoles: [],
                preferredEvidenceTypes: [],
                maxItems,
                maxLatencyMs
            },
            intelligencePlan: {
                enabled: false,
                knowledgeTypes: [],
                subjects: [selection.file],
                requireValidated: true,
                includeStale: false,
                maxItems: 0
            },
            evidenceRequirements: [],
            verificationPlan: {
                requireAnswerGate: true,
                requiredEvidenceTypes: [],
                checkNumericClaims: true,
                checkQuotedStrings: true,
                checkFilePaths: true
            },
            confidencePolicy: { mode: 'grounded' },
            freshnessPolicy: { requireFreshEvidence: request.constraints?.requireFreshEvidence ?? false },
            failurePolicy: { plannerFailure: 'fallback', retrievalFailure: 'partial', synthesisFailure: 'fail', validationFailure: 'block' },
            diagnostics: [{ level: 'info', message: 'Planned via explain_selection fast path.' }],
            metadata: { planner: 'regex', createdAt: new Date().toISOString() },
            evidencePlan
        };
    }

    private planDocumentation(request: PlanningRequest): ExecutionPlan {
        const category: QueryCategory = 'documentation';
        const providerIds = selectProviderIds(category);
        const query = request.query || 'Generate a structured project overview covering purpose, tech stack, architecture, modules, entry points, and key files.';
        const evidencePlan = buildSyntheticEvidencePlan(query, 'architecture_analysis', 'conceptual', []);

        return {
            planId: buildPlanId(),
            requestId: request.requestId,
            query,
            category,
            intent: { category, queryType: evidencePlan.queryType },
            complexity: { classification: 'simple', score: 0, reasons: ['documentation mode bypasses free-text classification'] },
            strategy: { name: 'deterministic', reason: 'Directive-seeded plan; no query classification required.', llmUsed: false },
            retrievalPlan: {
                strategy: 'broad_semantic',
                targetSymbols: [],
                targetFiles: [],
                targetConcepts: [],
                providerIds,
                excludedRoles: ['test', 'generated'],
                preferredEvidenceTypes: [],
                maxItems: request.constraints?.maxEvidenceItems ?? 200,
                maxLatencyMs: request.constraints?.maxLatencyMs ?? 120000
            },
            intelligencePlan: {
                enabled: false,
                knowledgeTypes: [],
                subjects: [],
                requireValidated: true,
                includeStale: false,
                maxItems: 0
            },
            evidenceRequirements: [],
            verificationPlan: {
                requireAnswerGate: true,
                requiredEvidenceTypes: [],
                checkNumericClaims: false,
                checkQuotedStrings: false,
                checkFilePaths: true
            },
            confidencePolicy: { mode: 'conceptual' },
            freshnessPolicy: { requireFreshEvidence: false },
            failurePolicy: { plannerFailure: 'fallback', retrievalFailure: 'partial', synthesisFailure: 'fail', validationFailure: 'block' },
            diagnostics: [{ level: 'info', message: 'Planned via documentation fast path.' }],
            metadata: { planner: 'regex', createdAt: new Date().toISOString() },
            evidencePlan
        };
    }
}

function buildPlanId(): string {
    return `plan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function verificationPlanForMode(mode: PlanningRequest['mode'], requiredEvidenceTypes: string[]): VerificationPlan {
    if (mode === 'investigation') {
        // Investigation/plan-analysis reports contain the engine's own computed confidence
        // and likelihood numbers, not claims about evidence — checking them against packet
        // content would spuriously block. File-path citations still get checked: a
        // hallucinated file in a detective report is a real risk.
        return {
            requireAnswerGate: true,
            requiredEvidenceTypes,
            checkNumericClaims: false,
            checkQuotedStrings: false,
            checkFilePaths: true
        };
    }
    if (mode === 'raw_evidence') {
        // No answer is synthesized for raw_evidence requests, so gate checks are moot —
        // QueryDispatcher.retrieveRawEvidenceWithGaps() never calls AnswerGate. Recorded here for
        // diagnostic clarity only.
        return {
            requireAnswerGate: false,
            requiredEvidenceTypes,
            checkNumericClaims: false,
            checkQuotedStrings: false,
            checkFilePaths: false
        };
    }
    return {
        requireAnswerGate: true,
        requiredEvidenceTypes,
        checkNumericClaims: true,
        checkQuotedStrings: true,
        checkFilePaths: true
    };
}

function buildSyntheticEvidencePlan(
    query: string,
    queryType: EvidencePlan['queryType'],
    confidence_mode: EvidencePlan['confidence_mode'],
    symbolHints: string[]
): EvidencePlan {
    return {
        originalQuery: query,
        normalizedQuery: query.toLowerCase(),
        queryType,
        requiredEvidence: [],
        symbolHints,
        fileHints: [],
        phrases: [],
        factTypes: [],
        unitTypes: [],
        fileScope: 'both',
        retrievalStrategy: 'hybrid',
        mustExcludeRoles: [],
        diagnostics: [],
        confidence_mode
    };
}

/** Shared with prompt-side selection handling; exported so callers don't duplicate keyword extraction. */
export function extractIdentifierKeywords(text: string): string[] {
    const keywords = new Set<string>();
    const allCapsMatches = text.match(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g) || [];
    for (const m of allCapsMatches) keywords.add(m);
    const snakeMatches = text.match(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g) || [];
    for (const m of snakeMatches) keywords.add(m);
    const pascalMatches = text.match(/\b[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)+\b/g) || [];
    for (const m of pascalMatches) keywords.add(m);
    const camelMatches = text.match(/\b[a-z][a-z0-9]*(?:[A-Z][a-z0-9]+)+\b/g) || [];
    for (const m of camelMatches) keywords.add(m);
    return Array.from(keywords);
}

function unique<T>(values: T[]): T[] {
    return Array.from(new Set(values));
}

function mapRetrievalStrategy(strategy: EvidencePlan['retrievalStrategy']): RetrievalPlan['strategy'] {
    switch (strategy) {
        case 'exact_match':
            return 'exact';
        case 'pagerank_expansion':
            return 'graph_expansion';
        case 'broad_semantic':
            return 'broad_semantic';
        case 'hybrid':
        default:
            return 'hybrid';
    }
}

function mapQueryTypeToCategory(queryType: EvidencePlan['queryType']): QueryCategory {
    switch (queryType) {
        case 'exact_constant':
        case 'threshold':
        case 'list_count':
        case 'prompt_template':
        case 'config_surface':
            return 'factual_lookup';
        case 'symbol_location':
            return 'symbol_lookup';
        case 'impact_analysis':
        case 'change_impact_prediction':
            return 'dependency_analysis';
        case 'architecture_analysis':
        case 'onboarding_analysis':
        case 'refactoring_analysis':
            return 'architectural_reasoning';
        case 'runtime_intelligence':
        case 'incident_analysis':
            return 'debugging';
        case 'prediction_accountability':
        case 'decision_outcome_analysis':
        case 'causal_analysis':
        case 'risk_analysis':
        case 'hotspot_analysis':
            return 'engineering_decision_support';
        default:
            return 'repository_exploration';
    }
}

function selectProviderIds(category: QueryCategory): string[] {
    switch (category) {
        case 'factual_lookup':
            return ['symbol_index', 'fact_store', 'logical_unit_store', 'hybrid_retrieval'];
        case 'symbol_lookup':
            return ['symbol_index', 'logical_unit_store', 'fact_store', 'hybrid_retrieval'];
        case 'dependency_analysis':
            return ['symbol_index', 'logical_unit_store', 'program_graph', 'fact_store', 'hybrid_retrieval', 'flow_context'];
        case 'architectural_reasoning':
        case 'debugging':
            return ['symbol_index', 'fact_store', 'logical_unit_store', 'program_graph', 'hybrid_retrieval', 'repository_brain', 'flow_context'];
        case 'investigation':
        case 'engineering_decision_support':
        case 'multi_step_reasoning':
            return ['symbol_index', 'fact_store', 'logical_unit_store', 'program_graph', 'hybrid_retrieval', 'repository_brain'];
        case 'explain_selection':
            return ['symbol_index', 'fact_store', 'logical_unit_store', 'program_graph', 'hybrid_retrieval'];
        case 'documentation':
            return ['lance_store'];
        case 'repository_exploration':
            // The default/fallback category, plus flow_context: the regex
            // planner classifies "trace the execution flow"/"how does X work"
            // style questions as queryType 'behavior_explanation' or 'unknown',
            // both of which land here (see flowContextProvider.ts's comment).
            return ['symbol_index', 'fact_store', 'logical_unit_store', 'hybrid_retrieval', 'flow_context'];
        default:
            return ['symbol_index', 'fact_store', 'logical_unit_store', 'hybrid_retrieval'];
    }
}

function selectKnowledgeTypes(category: QueryCategory): RepositoryKnowledgeType[] {
    switch (category) {
        case 'architectural_reasoning':
            return ['architecture_decision', 'module_summary', 'repository_pattern', 'dependency_insight'];
        case 'debugging':
        case 'investigation':
            return ['incident_pattern', 'runtime_mapping', 'causal_explanation'];
        case 'engineering_decision_support':
            return ['decision_outcome', 'change_impact', 'coverage_risk', 'prediction_accountability', 'knowledge_hotspot'];
        case 'multi_step_reasoning':
            return ['architecture_decision', 'causal_explanation', 'dependency_insight', 'repository_pattern'];
        default:
            return [];
    }
}