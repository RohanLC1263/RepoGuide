import { LogicalUnitRole } from '../indexing/logicalUnitTypes';
import { DegradedChannel, HybridContextAssembly, HybridRetrievalFusion } from './hybridRetrievalFusion';
import { EvidenceItem, SemanticCategory } from './evidencePacket';
import { withNormalizedEvidenceFields } from './normalizedEvidence';
import { toRepoRelativeEvidenceId, toRepoRelativePath } from '../store/pathNormalization';
import { SEMANTIC_SEARCH_UNAVAILABLE } from '../indexing/embeddingMode';
import {
    EvidenceGap,
    EvidenceProvider,
    EvidenceProviderCapabilities,
    EvidenceProviderRequest,
    EvidenceProviderResponse,
    ProviderContext,
    ProviderDecision,
    ProviderDiagnostic,
    ProviderHealth,
    ProviderInitResult,
    ProviderReadinessStatus
} from './retrievalProvider';

export interface HybridRetrievalProviderOptions {
    emitEvidenceItems?: boolean;
}

export class HybridRetrievalProvider implements EvidenceProvider {
    readonly id = 'hybrid_retrieval';
    readonly kind = 'hybrid_retrieval' as const;
    readonly capabilities: EvidenceProviderCapabilities = {
        evidenceTypes: ['hybrid_chunk', 'annotation', 'community_summary'],
        queryCategories: [
            'factual_lookup',
            'symbol_lookup',
            'dependency_analysis',
            'architectural_reasoning',
            'debugging',
            'investigation',
            'explain_selection',
            'documentation',
            'repository_exploration',
            'engineering_decision_support',
            'multi_step_reasoning'
        ],
        supportsFreshness: false,
        supportsProvenance: true
    };

    private initialized = false;
    /** LanceDB/BM25 chunk rows store absolute paths; evidence carries them repo-relative (T-005). */
    private workspaceRoot: string | undefined;

    constructor(
        private readonly fusion: HybridRetrievalFusion,
        private readonly options: HybridRetrievalProviderOptions = {}
    ) {}

    async initialize(context: ProviderContext): Promise<ProviderInitResult> {
        this.initialized = true;
        this.workspaceRoot = context.repositoryContext.workspaceRoot;
        return { ready: true, diagnostics: [] };
    }

    async health(): Promise<ProviderHealth> {
        return {
            status: this.initialized ? 'ready' : 'degraded',
            diagnostics: this.initialized ? [] : [{
                level: 'warn',
                providerId: this.id,
                message: 'HybridRetrievalProvider has not been initialized.'
            }]
        };
    }

    async readiness(): Promise<ProviderReadinessStatus> {
        return {
            status: this.initialized ? 'READY' : 'FAILED',
            diagnostics: this.initialized ? [] : [{ level: 'warn', providerId: this.id, message: 'HybridRetrievalProvider has not been initialized.' }],
            backingArtifacts: ['lance_chunks', 'bm25']
        };
    }

    canHandle(request: EvidenceProviderRequest): ProviderDecision {
        if (!request.retrievalPlan.providerIds.includes(this.id)) {
            return { canHandle: false, reason: 'Provider was not selected by the execution plan.' };
        }
        return { canHandle: true };
    }

    async retrieve(request: EvidenceProviderRequest): Promise<EvidenceProviderResponse> {
        const startedAt = performance.now();
        const assembly = await this.fusion.retrieveContext(
            request.query,
            request.targets.files,
            [],
            {
                heuristicClassificationOnly: request.retrievalPlan.heuristicClassificationOnly,
                // Query-intent-routing consolidation: reuse the classification/strategy
                // ExecutionPlanner.plan() already computed, rather than classifying this exact
                // query a second time here (see ISSUES_3_QUERY_INTENT_CONSOLIDATION_2026-09-09.md).
                // Both are undefined for a request built without going through plan() with an
                // IntentClassifier injected -- fusion.retrieveContext() degrades to its own
                // internal classification in that case, unchanged from before this pass.
                precomputedIntent: request.retrievalPlan.classifiedIntent,
                precomputedStrategy: request.retrievalPlan.routedStrategy
            }
        );

        const items = this.options.emitEvidenceItems
            ? assemblyToEvidenceItems(assembly, this.workspaceRoot)
            : [];

        const hasResults = items.length > 0 || assembly.chunks.length > 0;
        const hasDegradedChannels = assembly.degradedChannels.length > 0;

        const diagnostics: ProviderDiagnostic[] = [{
            level: 'info',
            providerId: this.id,
            message: `Hybrid retrieval returned ${assembly.chunks.length} chunks, ${assembly.annotations.length} annotations, and ${assembly.communities.length} communities.`
        }];
        diagnostics.push(...degradedChannelDiagnostics(this.id, assembly.degradedChannels));

        return {
            providerId: this.id,
            // A meaningfully-weighted channel that errored downgrades 'success' to
            // 'partial' even when other channels still returned evidence -- so a
            // 100% failure of e.g. the vector channel doesn't get silently absorbed
            // into an unqualified "success" just because BM25/symbol hits worked.
            status: !hasResults ? 'empty' : (hasDegradedChannels ? 'partial' : 'success'),
            items,
            diagnostics,
            gaps: degradedChannelGaps(assembly.degradedChannels),
            metadata: {
                latencyMs: performance.now() - startedAt,
                sourceCount: assembly.chunks.length + assembly.annotations.length + assembly.communities.length,
                raw: assembly
            }
        };
    }

    async retrieveRawContext(query: string, seedFiles: string[] = []): Promise<HybridContextAssembly> {
        return this.fusion.retrieveContext(query, seedFiles);
    }

    async shutdown(): Promise<void> {
        this.initialized = false;
    }
}

function assemblyToEvidenceItems(assembly: HybridContextAssembly, workspaceRoot: string | undefined): EvidenceItem[] {
    const items: EvidenceItem[] = [];
    for (const fused of assembly.chunks) {
        const chunkFile = toRepoRelativePath(fused.chunk.filePath, workspaceRoot);
        const chunkId = toRepoRelativeEvidenceId(fused.chunk.id, workspaceRoot);
        items.push(withNormalizedEvidenceFields({
            id: `hybrid_${chunkId}`,
            file: chunkFile,
            startLine: fused.chunk.startLine,
            endLine: fused.chunk.endLine,
            role: inferRole(chunkFile),
            type: 'hybrid_chunk',
            content: fused.chunk.text,
            retrieval_signal: 'hybrid_retrieval',
            semanticCategory: SemanticCategory.GENERAL,
            score: fused.score,
            confidence: 0.8,
            extractionMethod: 'hybrid_retrieval'
        }, {
            providerId: 'hybrid_retrieval',
            evidenceType: 'hybrid_chunk',
            freshness: 'unknown',
            provenance: {
                providerId: 'hybrid_retrieval',
                source: 'HybridRetrievalFusion',
                sourceId: chunkId,
                sourceType: 'code_chunk',
                confidence: 0.8,
                metadata: {
                    language: fused.chunk.language,
                    hash: fused.chunk.hash,
                    fusedScore: fused.score,
                    rank: fused.rank,
                    // Pre-fusion per-channel rank (issue #1's reranker shape-bias correction --
                    // see crossEncoderReranker.ts). undefined means "not found by this channel",
                    // not "worst possible rank" -- a consumer must not treat an absent bm25Rank
                    // as an infinitely bad BM25 rank, only as "no BM25 signal available."
                    // Scope limit, disclosed: only items sourced from this provider carry these
                    // fields. LogicalUnitBm25Store-sourced and graph-expansion items reaching the
                    // reranker through other providers do not (see ROADMAP.md).
                    bm25Rank: (fused.chunk as any).__bm25Rank,
                    vectorRank: (fused.chunk as any).__vectorRank
                }
            },
            canonicalSource: {
                providerId: 'hybrid_retrieval',
                file: chunkFile,
                startLine: fused.chunk.startLine,
                endLine: fused.chunk.endLine,
                sourceId: chunkId,
                sourceType: 'code_chunk'
            }
        }));
    }

    for (const annotation of assembly.annotations) {
        const annotationFile = toRepoRelativePath(annotation.file, workspaceRoot);
        items.push(withNormalizedEvidenceFields({
            id: `hybrid_annotation_${annotationFile}`,
            file: annotationFile,
            startLine: 1,
            endLine: 1,
            role: inferRole(annotationFile),
            type: 'annotation',
            content: annotation.what,
            retrieval_signal: 'hybrid_annotation',
            semanticCategory: SemanticCategory.ARCHITECTURE,
            score: confidenceScore(annotation.confidence),
            confidence: annotation.confidence,
            extractionMethod: 'hybrid_retrieval'
        }, {
            providerId: 'hybrid_retrieval',
            evidenceType: 'annotation',
            freshness: 'unknown',
            provenance: {
                providerId: 'hybrid_retrieval',
                source: 'HybridRetrievalFusion',
                sourceId: annotationFile,
                sourceType: 'file_annotation',
                confidence: annotation.confidence,
                metadata: {
                    generatedAt: annotation.generated_at,
                    hash: annotation.hash,
                    role: annotation.role,
                    keySymbols: annotation.key_symbols,
                    dependsOn: annotation.depends_on,
                    signals: annotation.signals
                }
            },
            canonicalSource: {
                providerId: 'hybrid_retrieval',
                file: annotationFile,
                startLine: 1,
                endLine: 1,
                sourceId: annotationFile,
                sourceType: 'file_annotation'
            }
        }));
    }

    for (const community of assembly.communities) {
        const centralFile = toRepoRelativePath(community.central_file, workspaceRoot);
        items.push(withNormalizedEvidenceFields({
            id: `hybrid_community_${community.id}`,
            file: centralFile,
            startLine: 1,
            endLine: 1,
            role: inferRole(centralFile),
            type: 'community_summary',
            content: community.summary,
            retrieval_signal: 'hybrid_community',
            semanticCategory: SemanticCategory.COMMUNITY,
            score: 0.75,
            confidence: 0.75,
            extractionMethod: 'hybrid_retrieval'
        }, {
            providerId: 'hybrid_retrieval',
            evidenceType: 'community_summary',
            freshness: 'unknown',
            provenance: {
                providerId: 'hybrid_retrieval',
                source: 'HybridRetrievalFusion',
                sourceId: community.id,
                sourceType: 'community_summary',
                confidence: 0.75,
                metadata: {
                    name: community.name,
                    generatedAt: community.generated_at,
                    files: community.files
                }
            },
            canonicalSource: {
                providerId: 'hybrid_retrieval',
                file: centralFile,
                startLine: 1,
                endLine: 1,
                sourceId: community.id,
                sourceType: 'community_summary'
            }
        }));
    }
    return items;
}

function degradedChannelDiagnostics(providerId: string, degradedChannels: DegradedChannel[]): ProviderDiagnostic[] {
    return degradedChannels.map(dc => ({
        level: 'warn',
        providerId,
        message: `${dc.channel} retrieval failed (weight ${dc.weight} for this query's routed strategy): ${dc.error}`
    }));
}

function degradedChannelGaps(degradedChannels: DegradedChannel[]): EvidenceGap[] {
    return degradedChannels.map(dc => ({
        type: dc.isCorruption ? 'index_corruption' : 'degraded_channel',
        message: dc.noEmbeddingModel
            ? SEMANTIC_SEARCH_UNAVAILABLE
            : dc.isCorruption
            ? `The code-search index appears corrupted (a referenced data fragment is missing for the ${dc.channel} channel) -- results may be incomplete. Run 'RepoGuide: Re-sync Index' to repair this.`
            : `${dc.channel} retrieval was unavailable for this query (it errored rather than finding no matches), and was weighted meaningfully by the routed strategy. Evidence from this channel may be missing.`
    }));
}

function confidenceScore(confidence: string): number {
    if (confidence === 'high') return 0.9;
    if (confidence === 'medium') return 0.7;
    if (confidence === 'low') return 0.45;
    return 0.5;
}
function inferRole(filePath: string): LogicalUnitRole {
    if (/test|spec|mock|fixture/i.test(filePath)) return 'test';
    if (/dist|out|build|generated|node_modules/i.test(filePath)) return 'generated';
    return 'implementation';
}
