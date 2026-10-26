import { ClassifiedIntent } from '../comprehension/types';
import { RepositoryContext } from '../context/repositoryContext';

export type StrategyName =
    | 'symbol_lookup'
    | 'configuration_lookup'
    | 'targeted_extraction'
    | 'flow_tracing'
    | 'behavior_explanation'
    | 'architecture_analysis'
    | 'error_investigation';

export interface RoutedStrategy {
    strategy: StrategyName;
    minChunks: number;
    maxChunks: number;
    confidence: number;
}

const STRATEGY_CHUNKS: Record<StrategyName, { min: number, max: number }> = {
    symbol_lookup: { min: 5, max: 20 },
    configuration_lookup: { min: 5, max: 10 },
    targeted_extraction: { min: 3, max: 8 },
    flow_tracing: { min: 20, max: 50 },
    behavior_explanation: { min: 50, max: 150 },
    architecture_analysis: { min: 100, max: 300 }, // user said 300+, cap at 300 for safety
    error_investigation: { min: 15, max: 40 }
};

/**
 * Chunk-budget routing, keyed off intent rather than a second model call.
 *
 * `route()` used to try its own LLM classification (`routeWithModel`) before falling back to
 * this same heuristic -- a second, separate ~3.6s-class model call on every `ask_repoguide`
 * query, immediately after `IntentClassifier`'s own model call in the same `retrieveContext()`
 * invocation, for a result that only ever set `minChunks`/`maxChunks`. Retired as part of the
 * query-intent-routing consolidation (`QUERY_INTENT_ROUTING_CONSOLIDATION_EVIDENCE_2026-09-09.md`,
 * `ISSUES_3_QUERY_INTENT_CONSOLIDATION_2026-09-09.md`): `ExecutionPlanner.plan()` now computes
 * one `ClassifiedIntent` per query, before provider selection, and that same result feeds this
 * heuristic instead of a second, redundant model call. The heuristic itself -- both its own
 * pattern checks and the intent-based fallback switch -- is unchanged; only the now-dead
 * model-calling wrapper around it was removed.
 */
export class StrategyRouter {
    constructor(private context: RepositoryContext) {}

    async route(question: string, intent: ClassifiedIntent): Promise<RoutedStrategy> {
        const routed = this.routeViaHeuristic(question, intent);
        this.context.logger.info(`[StrategyRouter] Routed via heuristic to ${routed.strategy}`);
        return routed;
    }

    private routeViaHeuristic(question: string, intent: ClassifiedIntent): RoutedStrategy {
        const patterns: Record<StrategyName, RegExp[]> = {
            symbol_lookup: [
                /\bwhere\s+is\b/i, /\bwhere\s+are\b/i, /\bwhich\s+file\b/i, /\bfind\b/i, /\blocated\b/i, /\blocate\b/i
            ],
            flow_tracing: [
                /\btrace\b/i, /\bwalk\s+me\s+through\b/i, /\bstep\s+by\s+step\b/i, /\bwhat\s+happens\b/i,
                /\bsequence\b/i, /\blifecycle\b/i, /\bend\s+to\s+end\b/i, /\bflow\b/i, /\bhow\s+does\b.*?\bhandle\b/i,
                /\binitialized\b/i
            ],
            configuration_lookup: [
                /\bconfiguration\b/i, /\bconfig\b/i, /\bproperties\b/i, /threshold/i,
                /\bweights\b/i, /\bdefault\b/i, /\bvalue\b/i, /timeout/i, /\bport\b/i, /\bhow\s+many\b/i, /\blist\s+all\b/i
            ],
            targeted_extraction: [
                /\bextract\b/i, /\bexact\b/i, /\bshow\s+me\s+the\b/i, /\bget\s+the\b/i,
                /\bschema\b/i, /prompt/i, /\bregex\b/i, /\bsql\b/i, /\bstring\b/i
            ],
            error_investigation: [
                /\bwhy\b/i, /\berror\b/i, /\bcause\b/i, /\bfail\b/i, /\bbug\b/i, /\bcrash\b/i, /\bnot\s+found\b/i
            ],
            architecture_analysis: [
                /\bconnected\b/i, /\bstructure\b/i, /\bdesign\b/i, /\bcomponents\b/i,
                /\bdatabase\s+transactions\b/i, /\bmodules\b/i, /\bsystem\s+overview\b/i
            ],
            behavior_explanation: [
                /\bwhat\s+does\b/i, /\bexplain\b/i, /\bhow\s+is\b/i, /\bdescribe\b/i,
                /\bpurpose\b/i, /\brole\b/i, /\baccomplish\b/i
            ]
        };

        const checkOrder: StrategyName[] = [
            'symbol_lookup', 'flow_tracing', 'targeted_extraction', 'error_investigation',
            'configuration_lookup', 'architecture_analysis', 'behavior_explanation'
        ];

        for (const strategy of checkOrder) {
            if (patterns[strategy].some(p => p.test(question))) {
                return {
                    strategy,
                    minChunks: STRATEGY_CHUNKS[strategy].min,
                    maxChunks: STRATEGY_CHUNKS[strategy].max,
                    confidence: 0.7
                };
            }
        }

        let strategy: StrategyName = 'behavior_explanation';
        switch (intent.intent) {
            case 'location': strategy = 'symbol_lookup'; break;
            case 'explanation': strategy = 'behavior_explanation'; break;
            case 'flow': strategy = 'flow_tracing'; break;
            case 'architecture': strategy = 'architecture_analysis'; break;
            case 'debugging': strategy = 'error_investigation'; break;
            case 'orientation': strategy = 'architecture_analysis'; break;
        }

        return {
            strategy,
            minChunks: STRATEGY_CHUNKS[strategy].min,
            maxChunks: STRATEGY_CHUNKS[strategy].max,
            confidence: 0.6
        };
    }
}
