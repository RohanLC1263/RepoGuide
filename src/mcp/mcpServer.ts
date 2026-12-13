import * as fs from 'fs';
import * as path from 'path';
import * as moduleObj from 'module';

function installVscodeShim(): void {
    const originalRequire = moduleObj.Module.prototype.require;
    const shim = {
        workspace: {
            workspaceFolders: [],
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback })
        },
        window: {
            createOutputChannel: () => ({ appendLine: console.error, show: () => undefined, dispose: () => undefined })
        },
        Uri: {
            file: (fsPath: string) => ({ fsPath }),
            joinPath: (base: any, ...parts: string[]) => ({ fsPath: path.join(base.fsPath, ...parts) })
        }
    };
    moduleObj.Module.prototype.require = function patchedRequire(id: string) {
        if (id === 'vscode') return shim;
        return originalRequire.apply(this, arguments as any);
    };
}
installVscodeShim();

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
    CallToolRequestSchema,
    ListToolsRequestSchema,
    ListResourcesRequestSchema,
    ReadResourceRequestSchema,
    Tool
} from '@modelcontextprotocol/sdk/types.js';

import { ComprehensionEngine } from '../comprehension/comprehensionEngine.js';
import { BehavioralPathSearcher } from '../comprehension/behavioralPathSearcher.js';
import { EntryPointsIndexReader } from '../comprehension/entryPointsIndexReader.js';
import { UnderstandingHealthService } from '../comprehension/understandingHealthService.js';
import { QueryDispatcher } from '../query/queryDispatcher.js';
import { ConversationHistory } from '../query/conversationHistory.js';
import { LogicalUnitBm25Store } from '../store/logicalUnitBm25Store.js';
import { IntentClassifier } from '../query/intentClassifier.js';
import { HybridRetrievalFusion } from '../query/hybridRetrievalFusion.js';
import { HybridRetrievalProvider } from '../query/hybridRetrievalProvider.js';
import { RetrievalOrchestrator } from '../query/retrievalOrchestrator.js';
import { ExecutionPlanner } from '../query/executionPlanner.js';
import { Bm25Store } from '../store/bm25Store.js';
import { ImportGraphSearcher } from '../comprehension/importGraphSearcher.js';
import { SymbolIndex } from '../indexing/symbolIndex.js';
import { LanceStore } from '../store/lanceStore.js';
import { LogicalUnitStore } from '../store/logicalUnitStore.js';
import { FactStore } from '../store/factStore.js';
import { ProgramGraphStore } from '../store/programGraphStore.js';
import { IndexManifestStore } from '../indexing/indexManifest.js';
import { getProfile } from '../config/performanceConfig.js';
import { FileAnnotationEngine } from '../comprehension/fileAnnotationEngine.js';
import { Logger, RepositoryContext } from '../context/repositoryContext.js';
import { RepositoryBrainStore } from '../query/repositoryBrainStore.js';
import { RepositoryBrain } from '../query/repositoryBrain.js';
import { RepositoryBrainProvider } from '../query/repositoryBrainProvider.js';
import { RepositoryBrainOrchestrator, BrainBuilders } from '../orchestrator/repositoryBrainOrchestrator.js';
import { OrchestratorStore } from '../orchestrator/orchestratorStore.js';
import { AuthorExpertiseBuilder } from '../ownership/authorExpertiseBuilder.js';
import { AuthorExpertiseStore } from '../ownership/authorExpertiseStore.js';
import { LogicalCouplingBuilder } from '../evolution/logicalCouplingBuilder.js';
import { LogicalCouplingStore } from '../evolution/logicalCouplingStore.js';
import { DriftBuilder } from '../drift/driftBuilder.js';
import { DriftStore } from '../drift/driftStore.js';
import { KnowledgeHotspotBuilder } from '../hotspots/knowledgeHotspotBuilder.js';
import { KnowledgeHotspotStore } from '../hotspots/knowledgeHotspotStore.js';
import { KnowledgeValidityBuilder } from '../validity/knowledgeValidityBuilder.js';
import { KnowledgeValidityStore } from '../validity/knowledgeValidityStore.js';
import { EvolutionBuilder } from '../evolution/evolutionBuilder.js';
import { EvolutionStore } from '../evolution/evolutionStore.js';
import { TestCoverageBuilder } from '../coverage/testCoverageBuilder.js';
import { TestCoverageStore } from '../coverage/testCoverageStore.js';
import { DecisionOutcomeBuilder } from '../outcomes/decisionOutcomeBuilder.js';
import { DecisionOutcomeStore } from '../outcomes/decisionOutcomeStore.js';
import { CausalReasoningBuilder } from '../causal/causalReasoningBuilder.js';
import { CausalReasoningStore } from '../causal/causalReasoningStore.js';
import { IncidentBuilder } from '../incidents/incidentBuilder.js';
import { IncidentEventStore } from '../incidents/incidentEventStore.js';
import { IncidentIntelligenceBuilder } from '../incidents/incidentIntelligenceBuilder.js';
import { IncidentIntelligenceStore } from '../incidents/incidentIntelligenceStore.js';
import { ChangeImpactBuilder } from '../changeImpact/changeImpactBuilder.js';
import { ChangeImpactStore } from '../changeImpact/changeImpactStore.js';
import { PredictionAccountabilityBuilder } from '../accountability/predictionAccountabilityBuilder.js';
import { PredictionAccountabilityStore } from '../accountability/predictionAccountabilityStore.js';
import { DatabaseSync } from 'node:sqlite';
import { CommitStore } from '../intent/commit/commitStore.js';
import { LocalGitCommitProvider } from '../intent/commit/providers/localGitCommitProvider.js';
import { CommitIngestionEngine } from '../intent/commit/commitIngestionEngine.js';
import { ADRStore } from '../intent/adr/adrStore.js';
import { ADRDiscoveryEngine } from '../intent/adr/adrDiscoveryEngine.js';
import { ADRParser } from '../intent/adr/adrParser.js';
import { ADRIngestionEngine } from '../intent/adr/adrIngestionEngine.js';
import { ADRQueryEngine } from '../intent/adr/adrQueryEngine.js';
import { ADRCodeLinkBuilder } from '../intent/linking/adrCodeLinkBuilder.js';
import { ADRCodeLinkStore } from '../intent/linking/adrCodeLinkStore.js';
import { IntentQueryEngine } from '../intent/extraction/intentQueryEngine.js';
import { IntentStore } from '../intent/extraction/intentStore.js';

const ADR_STATUS_CONFIDENCE: Record<string, number> = {
    ACCEPTED: 90,
    PROPOSED: 40,
    SUPERSEDED: 30,
    DEPRECATED: 20,
    REJECTED: 10
};

/** Mirrors extension.ts's runIngestionPipelines() — see docs/engineering-log/INGESTION_WIRING_REPORT.md. */
async function runIngestionPipelines(
    db: DatabaseSync,
    commitEngine: CommitIngestionEngine,
    adrEngine: ADRIngestionEngine,
    adrStore: ADRStore,
    adrCodeLinkBuilder: ADRCodeLinkBuilder,
    repositoryBrain: RepositoryBrain,
    log: Logger
): Promise<void> {
    try {
        const stats = await commitEngine.syncIncremental();
        log.info(`Commit ingestion: ${stats.commitsProcessed} commit(s) synced.`);
    } catch (error) {
        log.error(`Commit ingestion failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    try {
        const stats = await adrEngine.syncIncremental();
        log.info(`ADR ingestion: ${stats.adrsProcessed} ADR(s) synced.`);
        for (const adr of await adrStore.list()) {
            await repositoryBrain.observe({
                type: 'architecture_decision',
                subject: { kind: 'decision', id: adr.id },
                claim: {
                    text: `${adr.title}: ${adr.decision}`,
                    data: { status: adr.status, context: adr.context, decision: adr.decision, consequences: adr.consequences, number: adr.number }
                },
                confidence: { score: ADR_STATUS_CONFIDENCE[adr.status] ?? 40, breakdown: { statusDerived: ADR_STATUS_CONFIDENCE[adr.status] ?? 40 } },
                provenance: { sourceArtifacts: [`adrs:${adr.id}`, adr.sourcePath], producedBy: 'adrIngestionEngine' },
                supportingEvidence: [{ sourceTable: 'adrs', sourceId: adr.id, description: adr.title }],
                owner: 'imported',
                createdBy: 'adrIngestionEngine'
            });
        }
    } catch (error) {
        log.error(`ADR ingestion failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    // adrs.created_at has no source in the ADR document itself — the real signal is the first
    // commit that introduced the ADR file. ADRs with no matching commit are left NULL rather
    // than fabricating a date.
    try {
        db.exec(`
            UPDATE adrs SET created_at = (
                SELECT MIN(c.timestamp) FROM commit_files cf JOIN commits c ON c.sha = cf.sha WHERE cf.path = adrs.source_path
            ) WHERE EXISTS (
                SELECT 1 FROM commit_files cf WHERE cf.path = adrs.source_path
            )
        `);
        log.info('ADR creation dates backfilled from first-commit history.');
    } catch (error) {
        log.error(`ADR creation date backfill failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    try {
        await adrCodeLinkBuilder.build();
        log.info('ADR-code linking: adr_code_links refreshed.');
    } catch (error) {
        log.error(`ADR-code linking failed: ${error instanceof Error ? error.message : String(error)}`);
    }
}
import { FactStoreProvider } from '../query/factStoreProvider.js';
import { LogicalUnitStoreProvider } from '../query/logicalUnitStoreProvider.js';
import { ProgramGraphProvider } from '../query/programGraphProvider.js';
import { FlowContextProvider } from '../query/flowContextProvider.js';
import { SymbolIndexProvider } from '../query/symbolIndexProvider.js';
import { LanceStoreProvider } from '../query/lanceStoreProvider.js';
import { BM25Provider } from '../query/bm25Provider.js';
import { getRepositoryArtifactPaths } from '../preparation/repositoryPaths.js';
import { assertRepositoryReady, buildRepositoryReadinessReport, writeRepositoryReadinessReport } from '../preparation/repositoryReadiness.js';
import { relationsQuestionText } from '../answerers/relations/relationsAnswerer';
import { locateQuestionText } from '../answerers/locate/locateAnswerer';
import { existenceQuestionText } from '../answerers/existence/existenceAnswerer';
import { valueQuestionText } from '../answerers/value/valueAnswerer';
import { impactQuestionText } from '../answerers/impact/impactAnswerer';
import { AnswerRoute } from '../answerers/answererTypes';
import { processAskRepoguideTokens } from './askRepoguideTokenProcessor.js';
import { buildDependentsResponse } from './dependentsResponseBuilder.js';
import { buildDependenciesResponse } from './dependenciesResponseBuilder.js';
import { rankAndCapCitations } from './citationRanker.js';
import { trimEvidenceItemsForMcp } from './evidenceItemTrimmer.js';
import { buildGatherEvidenceMarkdown } from './gatherEvidenceMarkdownBuilder.js';
import { GATHER_EVIDENCE_MAX_PER_KIND } from './gatherEvidenceResponseBuilder.js';
import { GATHER_EVIDENCE_UI_URI, GATHER_EVIDENCE_CARD_HTML } from './gatherEvidenceCardHtml.js';
import { computeIndexAge } from './indexAge.js';
import { readQueryEvidence } from '../query/queryEvidenceExporter.js';
import { guardOutboundValue } from '../query/evidencePathGuard';
import { buildLastChatEvidenceResponse } from './lastChatEvidenceResponseBuilder.js';
import { assessEvidenceRelevance } from './evidenceRelevance.js';
import { ensureRepoguideDirIgnored } from '../store/repoguideDirIgnore';

async function main() {
    // 1. Parse arguments
    const args = process.argv.slice(2);
    let workspaceRoot = '';
    let repoguideDir = '';

    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--workspaceRoot' && i + 1 < args.length) {
            workspaceRoot = args[++i];
        } else if (args[i] === '--repoguideDir' && i + 1 < args.length) {
            repoguideDir = args[++i];
        }
    }

    if (!workspaceRoot || !repoguideDir) {
        console.error('Usage: node mcpServer.js --workspaceRoot <path> --repoguideDir <path>');
        process.exit(1);
    }

    // 2. Mock Logger and Context
    const mcpLogger: Logger = {
        appendLine: (msg) => console.error(`[RepoGuide] ${msg}`),
        debug: (msg) => console.error(`[RepoGuide DEBUG] ${msg}`),
        info: (msg) => console.error(`[RepoGuide INFO] ${msg}`),
        warn: (msg) => console.error(`[RepoGuide WARN] ${msg}`),
        error: (msg) => console.error(`[RepoGuide ERROR] ${msg}`),
        stageStart: () => {},
        stageProgress: () => {},
        stageComplete: () => {},
        stageFailed: () => {},
        artifactWritten: () => {},
        queryLog: () => {},
        repairLog: () => {}
    };

    const context: RepositoryContext = {
        workspaceRoot: workspaceRoot,
        repoguideDataDir: repoguideDir,
        getConfig: <T>(key: string, defaultValue?: T) => {
            // The MCP server has no settings UI, so the one setting a caller may genuinely
            // need to flip here -- reproducibility over speed, see modelStateReset.ts -- is
            // exposed as an environment variable instead. Follows the shipped default (ON)
            // unless explicitly opted out: an env var that had to be SET to get determinism
            // would silently keep this path on the old off-by-default behaviour, which is
            // exactly the harness-vs-live divergence this setting exists to close.
            if (key === 'retrieval.reranker') {
                return (process.env.REPOGUIDE_RERANKER ?? 'bge') as unknown as T;
            }
            if (key === 'determinism.resetModelBeforeSynthesis') {
                return (process.env.REPOGUIDE_DETERMINISTIC !== '0') as unknown as T;
            }
            return defaultValue as T;
        },
        asRelativePath: (p: string) => path.relative(workspaceRoot, p),
        logger: mcpLogger,
        notifyInfo: async () => {},
        notifyWarning: async () => {},
        notifyError: async () => {}
    };

    // 3. Initialize Stores & Searchers
    mcpLogger.info('Initializing RepoGuide data stores...');
    // T-019: the index folder must never show up in the user's `git status`.
    ensureRepoguideDirIgnored(repoguideDir);
    const artifactPaths = getRepositoryArtifactPaths(workspaceRoot, repoguideDir);
    const readinessReport = await buildRepositoryReadinessReport(workspaceRoot, repoguideDir);
    await writeRepositoryReadinessReport(readinessReport);
    assertRepositoryReady(readinessReport);
    
    const store = new LanceStore(artifactPaths.lanceDbDir);
    await store.init();

    const unitStore = new LogicalUnitStore(repoguideDir);
    await unitStore.init(workspaceRoot);

    const factStore = new FactStore(repoguideDir);
    await factStore.init(workspaceRoot);

    const symbolIndex = new SymbolIndex();
    symbolIndex.setLogger(mcpLogger);
    const symbolsPath = path.join(repoguideDir, 'symbols.json');
    if (fs.existsSync(symbolsPath)) {
        await symbolIndex.load(repoguideDir);
    }

    // OutputChannel for comprehensionEngine is expected to have appendLine
    const mockOutputChannel = {
        name: 'RepoGuide',
        append: () => {},
        appendLine: (msg: string) => mcpLogger.info(msg),
        replace: () => {},
        clear: () => {},
        show: () => {},
        hide: () => {},
        dispose: () => {}
    };
    const comprehensionEngine = new ComprehensionEngine(mockOutputChannel as any, repoguideDir);
    await comprehensionEngine.loadExisting(workspaceRoot);

    const behavioralPathSearcher = new BehavioralPathSearcher();
    behavioralPathSearcher.load(repoguideDir);
    const entryPointsIndex = new EntryPointsIndexReader();
    entryPointsIndex.load(repoguideDir);
    const understandingHealthService = new UnderstandingHealthService(path.join(repoguideDir, 'understanding'), workspaceRoot);

    const importGraphSearcher = new ImportGraphSearcher();
    importGraphSearcher.load(repoguideDir);

    const history = new ConversationHistory();
    const ollamaUrl = 'http://localhost:11434';
    const profile = getProfile();
    const intentClassifier = new IntentClassifier(ollamaUrl, profile.planningModel, context);

    const bm25Store = new Bm25Store(repoguideDir);
    await bm25Store.init();

    const luBm25Store = new LogicalUnitBm25Store(repoguideDir);
    await luBm25Store.init();

    const canonicalFusion = new HybridRetrievalFusion(
        store,
        bm25Store,
        repoguideDir,
        workspaceRoot,
        intentClassifier,
        context,
        symbolIndex,
        importGraphSearcher,
        comprehensionEngine,
        history
    );
    const programGraphStore = new ProgramGraphStore();
    await programGraphStore.load(workspaceRoot);

    const symbolIndexProvider = new SymbolIndexProvider(symbolIndex);
    const factStoreProvider = new FactStoreProvider(factStore);
    const logicalUnitStoreProvider = new LogicalUnitStoreProvider(unitStore);
    const programGraphProvider = new ProgramGraphProvider(programGraphStore);
    const hybridRetrievalProvider = new HybridRetrievalProvider(canonicalFusion, { emitEvidenceItems: true });
    const flowContextProvider = new FlowContextProvider(comprehensionEngine, behavioralPathSearcher, understandingHealthService);

    // RepositoryBrain: shared sqlite db for both the unified repository_knowledge table and
    // the domain builders' own detail tables. MCP is a facade over the canonical engine (Part 5):
    // it queries the store the VS Code extension's background rebuild already populated, and
    // only kicks off a rebuild itself, fire-and-forget, if one has never completed.
    const repositoryBrainDb = new DatabaseSync(artifactPaths.repositoryBrainDb);
    const repositoryBrainStore = new RepositoryBrainStore(repositoryBrainDb);
    const repositoryBrain = new RepositoryBrain(repositoryBrainStore);
    const repositoryBrainProvider = new RepositoryBrainProvider(repositoryBrain);

    const orchestratorStore = new OrchestratorStore(repositoryBrainDb);
    // DriftBuilder/KnowledgeHotspotBuilder take only `db`, but DriftStore/KnowledgeHotspotStore
    // still need constructing for their initSchema() side effect — they own the tables these
    // builders read/write (architectural_health*, drift_*, knowledge_hotspots, hotspot_*).
    new DriftStore(repositoryBrainDb);
    new KnowledgeHotspotStore(repositoryBrainDb);
    const brainBuilders: BrainBuilders = {
        authorExpertise: new AuthorExpertiseBuilder(repositoryBrainDb, new AuthorExpertiseStore(repositoryBrainDb)),
        logicalCoupling: new LogicalCouplingBuilder(repositoryBrainDb, new LogicalCouplingStore(repositoryBrainDb)),
        driftEngine: new DriftBuilder(repositoryBrainDb),
        knowledgeHotspots: new KnowledgeHotspotBuilder(repositoryBrainDb),
        knowledgeValidity: new KnowledgeValidityBuilder(repositoryBrainDb, new KnowledgeValidityStore(repositoryBrainDb)),
        architecturalEvolution: new EvolutionBuilder(repositoryBrainDb, new EvolutionStore(repositoryBrainDb)),
        testCoverage: new TestCoverageBuilder(repositoryBrainDb, new TestCoverageStore(repositoryBrainDb)),
        decisionOutcomes: new DecisionOutcomeBuilder(repositoryBrainDb, new DecisionOutcomeStore(repositoryBrainDb), repositoryBrain),
        causalReasoning: new CausalReasoningBuilder(repositoryBrainDb, new CausalReasoningStore(repositoryBrainDb), repositoryBrain),
        incidentBuilder: new IncidentBuilder(repositoryBrainDb, new IncidentEventStore(repositoryBrainDb)),
        incidentIntelligence: new IncidentIntelligenceBuilder(repositoryBrainDb, new IncidentIntelligenceStore(repositoryBrainDb), repositoryBrain),
        changeImpact: new ChangeImpactBuilder(repositoryBrainDb, new ChangeImpactStore(repositoryBrainDb)),
        predictionAccountability: new PredictionAccountabilityBuilder(new PredictionAccountabilityStore(repositoryBrainDb))
    };
    const repositoryBrainOrchestrator = new RepositoryBrainOrchestrator(orchestratorStore, brainBuilders);

    const commitStore = new CommitStore(repositoryBrainDb);
    const commitIngestionEngine = new CommitIngestionEngine(commitStore, new LocalGitCommitProvider(workspaceRoot));
    const adrStore = new ADRStore(repositoryBrainDb);
    const adrIngestionEngine = new ADRIngestionEngine(adrStore, new ADRDiscoveryEngine(workspaceRoot), new ADRParser(), workspaceRoot, 'local');
    const adrCodeLinkBuilder = new ADRCodeLinkBuilder(
        new ADRCodeLinkStore(repositoryBrainDb),
        programGraphStore,
        new ADRQueryEngine(adrStore),
        new IntentQueryEngine(new IntentStore(repositoryBrainDb))
    );

    if (!orchestratorStore.getState()) {
        mcpLogger.info('No prior RepositoryBrain rebuild found; kicking off a background rebuild.');
        void runIngestionPipelines(repositoryBrainDb, commitIngestionEngine, adrIngestionEngine, adrStore, adrCodeLinkBuilder, repositoryBrain, mcpLogger)
            .then(() => repositoryBrainOrchestrator.runFullRebuild())
            .catch(error =>
                mcpLogger.error(`RepositoryBrain background rebuild failed: ${error instanceof Error ? error.message : String(error)}`)
            );
    }

    const lanceStoreProvider = new LanceStoreProvider(store);
    const bm25Provider = new BM25Provider(bm25Store);
    await symbolIndexProvider.initialize({ repositoryContext: context });
    await factStoreProvider.initialize({ repositoryContext: context });
    await logicalUnitStoreProvider.initialize({ repositoryContext: context });
    await programGraphProvider.initialize({ repositoryContext: context });
    await hybridRetrievalProvider.initialize({ repositoryContext: context });
    await repositoryBrainProvider.initialize({ repositoryContext: context });
    await lanceStoreProvider.initialize({ repositoryContext: context });
    await bm25Provider.initialize({ repositoryContext: context });
    await flowContextProvider.initialize({ repositoryContext: context });
    const retrievalOrchestrator = new RetrievalOrchestrator([
        symbolIndexProvider,
        factStoreProvider,
        logicalUnitStoreProvider,
        programGraphProvider,
        hybridRetrievalProvider,
        repositoryBrainProvider,
        lanceStoreProvider,
        bm25Provider,
        flowContextProvider
    ], { workspaceRoot: workspaceRoot });
    const executionPlanner = new ExecutionPlanner(context, unitStore, intentClassifier, entryPointsIndex, programGraphStore);

    const manifestStore = new IndexManifestStore(repoguideDir);
    await manifestStore.init();

    const queryDispatcher = new QueryDispatcher(history, {
        unitStore,
        factStore,
        bm25Store: luBm25Store,
        manifestStore,
        programGraphStore,
        annotationStore: new FileAnnotationEngine(repoguideDir, workspaceRoot, context),
        communityStore: repoguideDir
    }, context, {
        executionPlanner,
        retrievalOrchestrator,
        client: 'mcp',
        symbolIndex
    });

    mcpLogger.info('Initialization complete. Starting MCP server...');

    // 4. Set up MCP Server
    const server = new Server(
        {
            name: "repoguide",
            version: "0.0.1"
        },
        {
            capabilities: {
                tools: {},
                // MCP Apps (SEP-1865): the gather_evidence tool ships a ui:// UI resource
                // (see gatherEvidenceCardHtml.ts) that MCP-Apps-capable hosts render inline.
                resources: {}
            }
        }
    );

    const TOOLS: Tool[] = [
        {
            name: "ask_repoguide",
            description: "Get RepoGuide's OWN quick answer about the codebase. Call-graph questions ('What calls X?', 'What does X call?'), location questions ('Where is X defined?') and existence questions ('Is X used anywhere?', 'Does the code use Y?') are computed from the index and a text search of the working tree with no model, and the response carries `answer_route` with the answerer's status, subject, candidates and coverage. Other questions are synthesized by a LOCAL model. KNOWN UNRESOLVED LIMITATION: that local model reliably quotes conditional/branch statements but sometimes INVERTS them when applying them to a specific case (confirmed across multiple real files -- a genuine model-capability ceiling, not a fixable bug). PREFER the `gather_evidence` tool when your goal is a well-reasoned, grounded answer rather than RepoGuide's own quick take: `gather_evidence` returns the same retrieved, ranked, cited evidence WITHOUT the local model's narrative conclusion, so YOU do the final reasoning (essential for branch-logic / 'under what condition does X happen' questions, which this tool is unreliable for). Use `ask_repoguide` only when you specifically want RepoGuide's own synthesized take.",
            inputSchema: {
                type: "object",
                properties: {
                    question: { type: "string", description: "The question about the repository. (Canonical argument name across this server is `query`; `question` is accepted here as an alias.)" }
                },
                required: ["question"]
            }
        },
        {
            name: "gather_evidence",
            description: "PREFERRED for well-reasoned answers. Gathers grounded, cited evidence about the codebase for YOU to reason over and answer yourself. Runs RepoGuide's full retrieval + ranking + evidence-packet pipeline but STOPS before any local-model narrative synthesis, so you get organized material and NO local conclusion: `deterministic_facts` (AST-derived, high-confidence structured facts) separated from `retrieved_code_context` (real but lower-certainty relevance-ranked code), each with a file:line citation and which retrieval method surfaced it, plus `coverage` metadata telling you whether grounding is strong or thin before you commit. Use this instead of ask_repoguide for open-ended how/why/what-happens questions, and ALWAYS for conditional/branch logic where RepoGuide's own local model is unreliable.",
            inputSchema: {
                type: "object",
                properties: {
                    question: { type: "string", description: "The question about the repository to gather evidence for. (The alias 'query' is also accepted.)" },
                    query: { type: "string", description: "Alias for 'question' -- accepted so callers consistent with retrieve_raw_evidence/get_facts (which use 'query') do not silently error." }
                }
            },
            // MCP Apps (SEP-1865): link this tool to its inline UI resource. Hosts that
            // support the extension render GATHER_EVIDENCE_UI_URI in a sandboxed iframe in
            // place of the generic "Used repoguide integration" panel; hosts that don't
            // simply ignore _meta and show the normal text/markdown result. visibility keeps
            // the tool model-callable as before ("model") while also allowing the app UI to
            // re-invoke it ("app").
            _meta: {
                ui: {
                    resourceUri: GATHER_EVIDENCE_UI_URI,
                    visibility: ["model", "app"]
                }
            }
        },
        {
            name: "retrieve_raw_evidence",
            description: "Retrieve raw code chunks, annotations, and community summaries without generating an answer.",
            inputSchema: {
                type: "object",
                properties: {
                    query: { type: "string", description: "The query to search for. Canonical argument name across this server. The response carries a `relevance` field -- check `relevance.verdict === 'none'` before treating the returned items as evidence for your query." },
                    seedFiles: { type: "array", items: { type: "string" }, description: "Optional seed files to prioritize." }
                },
                required: ["query"]
            }
        },
        {
            name: "get_dependents",
            description: "Find what depends on or imports a specific symbol or file -- use before modifying any exported/shared symbol to see what could break. Returns each dependent with its file, symbol, line, and relationship (caller/reader/importer/instantiator/fallback_consumer/framework_route_invoker/framework_lifespan_invoker -- the last two are web-framework-driven invocation inferred from a static pattern rather than a literal call site: a decorated route handler, or a function registered via FastAPI's `lifespan=` keyword argument).",
            inputSchema: {
                type: "object",
                properties: {
                    symbol: { type: "string", description: "The symbol to find dependents for." }
                },
                required: ["symbol"]
            }
        },
        {
            name: "get_dependencies",
            description: "Find what a specific symbol or file itself calls, reads, imports, instantiates, or falls back to -- the reverse of get_dependents. Use to understand what a symbol relies on before refactoring or removing something it uses. Returns each dependency with its file, symbol, line, and relationship (callee/read_target/import_target/instantiation_target/fallback_target).",
            inputSchema: {
                type: "object",
                properties: {
                    symbol: { type: "string", description: "The symbol to find dependencies for." }
                },
                required: ["symbol"]
            }
        },
        {
            name: "find_definition",
            description: "Where is a symbol defined? Computed from the index (program graph and symbol table) and a text search of the working tree, with NO model call. Returns `result` (the answerer result: status complete / partial / ambiguous_subject / not_found, every definition with repo-relative file and line, similar names when not found, coverage, and what was searched) and `answer` (the same result in plain words). Same answer as asking 'Where is X defined?' in ask_repoguide.",
            inputSchema: {
                type: "object",
                properties: {
                    symbol: { type: "string", description: "The name to locate: a function, method (`Class.method`), class, constant or file name." },
                    file: { type: "string", description: "Optional file name or path that narrows the definitions." }
                },
                required: ["symbol"]
            }
        },
        {
            name: "check_existence",
            description: "Does the code contain or do X at all? Searches the working tree with git grep (tracked and untracked files, not git-ignored) and the index's definitions, with NO model call. Returns `verdict` (found / partly_found / not_found) and `result`. found: every search term has product-code matches (file:line). partly_found: some distinctive terms match product code and others do not; `result.search.terms` gives each term's code and outside hit counts and whether it is distinctive (a common word such as 'entries' or 'values' is not); the code may use other words for the missing ones, so this is not a statement of absence. not_found: no distinctive term matches product code; `result.search` lists the terms, files searched by class, what was NOT searched, and possible matches outside product code such as tests, docs, comments and ignored files. not_applicable: no search term could be formed. A not_found is the result of a text search, not proof of absence; no answer ever means 'unused' or 'dead code'. Give `symbol` for an exact name, or `description` for a phrase such as 'retries with backoff'.",
            inputSchema: {
                type: "object",
                properties: {
                    symbol: { type: "string", description: "An exact name or text to look for (searched as written)." },
                    description: { type: "string", description: "A short phrase describing what to look for; its words are searched as word stems." }
                }
            }
        },
        {
            name: "get_value",
            description: "What is the value or default of a constant, setting, parameter default or environment-variable fallback? Computed from a whole-word text search of the working tree (Python, JavaScript, TypeScript) and the indexed facts, with NO model call. Returns `result` (status complete / partial / cannot_determine / not_found / not_applicable; `result.facts` has one `value` fact per definition site with repo-relative file and line, and `value` set only where a literal is written) and `answer` (the same in plain words). Values are exactly as written in the code, never evaluated (`2**30` stays `2**30`). Several definitions are all listed, each with its place. cannot_determine means no value is written where it is set (a call, a computation, an environment variable with no default, or two assignments in different branches): the lines and reasons are given. not_found is the result of a text search over product code, not proof the value does not exist (it may come from a dependency or the environment). Same answer as asking 'What is the value of X?' in ask_repoguide.",
            inputSchema: {
                type: "object",
                properties: {
                    symbol: { type: "string", description: "The name whose value to read: a constant, a setting key, a parameter or an environment variable. `Class.name` narrows it to a class." },
                    scope: { type: "string", description: "Optional class, function or file name that narrows the definitions." }
                },
                required: ["symbol"]
            }
        },
        {
            name: "get_impact",
            description: "What is directly affected if I change a function, method or class? Computed from the program graph with the same caller lookup the change briefing uses, with NO model call. Returns `result` (status partial / ambiguous_subject / not_found / not_indexed / not_applicable; never complete, because test code is only partly in the call graph and calls from tests are often missing; `result.facts` has one `impact` fact per direct call site, each `precise` or `heuristic`, plus `import` facts for files importing the defining file; `result.unresolved` has call sites that may call it because the receiver's type is unknown) and `answer` (the same in plain words, with callers in product code and in tests listed separately). Direct impact only: what calls those callers is not followed. An empty list means no direct callers were found in the indexed code; it never means the symbol is unused or safe to change (callbacks, dynamic calls, other languages and unindexed files are not covered; see `result.coverage`). Same answer as asking 'What is directly affected if I change X?' in ask_repoguide.",
            inputSchema: {
                type: "object",
                properties: {
                    symbol: { type: "string", description: "The function, method (`Class.method`) or class to assess." },
                    file: { type: "string", description: "Optional file name or path that picks one definition when the name has several." }
                },
                required: ["symbol"]
            }
        },
        {
            name: "get_facts",
            description: "Retrieve structured facts extracted from the codebase.",
            inputSchema: {
                type: "object",
                properties: {
                    query: { type: "string", description: "The term or query to match against facts. Canonical argument name across this server. The response carries a `relevance` field -- check `relevance.verdict === 'none'` before treating the returned facts as evidence for your query." }
                },
                required: ["query"]
            }
        },
        {
            name: "get_last_chat_evidence",
            description: "Retrieve the evidence (file/line references, not content) behind recent RepoGuide chat or ask_repoguide answers, newest first -- start here if the user was just discussing this in RepoGuide chat, instead of rediscovering the same context independently. Each entry gives a question, its answer, and the references that supported it; Read the referenced files yourself before acting on them.",
            inputSchema: {
                type: "object",
                properties: {
                    limit: { type: "number", description: "Maximum number of recent entries to return (default: all, up to 10)." }
                }
            }
        }
    ];

    server.setRequestHandler(ListToolsRequestSchema, async () => {
        return { tools: TOOLS };
    });

    // MCP Apps (SEP-1865) UI resources. The gather_evidence card is the only one today.
    // Listing it is optional per the spec (hosts discover it via the tool's
    // _meta.ui.resourceUri and fetch it with resources/read), but advertising it here keeps
    // resource-listing hosts consistent.
    const UI_RESOURCES = [
        {
            uri: GATHER_EVIDENCE_UI_URI,
            name: "RepoGuide evidence card",
            description: "Inline confirmation card shown when gather_evidence runs: RepoGuide branding, the repo, and a compact summary of retrieved evidence.",
            mimeType: "text/html;profile=mcp-app"
        }
    ];

    server.setRequestHandler(ListResourcesRequestSchema, async () => {
        return { resources: UI_RESOURCES };
    });

    server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
        const uri = request.params.uri;
        if (uri === GATHER_EVIDENCE_UI_URI) {
            return {
                contents: [
                    {
                        uri: GATHER_EVIDENCE_UI_URI,
                        mimeType: "text/html;profile=mcp-app",
                        text: GATHER_EVIDENCE_CARD_HTML,
                        // A visual boundary reads well for a small branded card.
                        _meta: { ui: { prefersBorder: true } }
                    }
                ]
            };
        }
        throw new Error(`Unknown resource: ${uri}`);
    });

    // Every tool response passes the local-path guard on its way out (T-005): answers,
    // evidence JSON, gather_evidence markdown, the stored last-chat evidence (which may predate
    // the repo-relative ids) and error text. Strict mode (tests) throws; production redacts.
    server.setRequestHandler(CallToolRequestSchema, async (request) =>
        guardOutboundValue(await handleCallTool(request), workspaceRoot, `MCP ${request.params.name}`)
    );

    async function handleCallTool(request: { params: { name: string; arguments?: Record<string, unknown> } }) {
        try {
            // Recomputed per call (not cached at startup) so it reflects a reindex
            // that happened, and an MCP server restart that picked it up, partway
            // through a session -- see indexAge.ts's doc comment.
            const indexAge = computeIndexAge(repoguideDir);
            switch (request.params.name) {
                case "ask_repoguide": {
                    // Canonical argument is `query` across every tool; `question` remains accepted here
                    // because it was this tool's original name. Inconsistent naming already
                    // produced a false finding in the MCP audit's own harness.
                    const question = (request.params.arguments?.query ?? request.params.arguments?.question) as string;
                    if (!question) throw new Error("Missing 'question' argument");

                    let confidenceData: any = null;
                    const generator = queryDispatcher.query(question, undefined, async (conf) => {
                        confidenceData = conf;
                    });

                    const { answer, metadata, gateStatus } = await processAskRepoguideTokens(generator);

                    // Parse embedded citations
                    const citations: any[] = [];
                    const cleanAnswer = answer.replace(/___CITE___(.*?)\|(.*?)\|(.*?)\|(.*?)___CITE_END___/g, (match, file, startLineStr, endLineStr, display) => {
                        const line_start = parseInt(startLineStr, 10);
                        const line_end = parseInt(endLineStr, 10);
                        citations.push({
                            file,
                            line_start: isNaN(line_start) ? undefined : line_start,
                            line_end: isNaN(line_end) ? undefined : line_end,
                            display
                        });
                        return display;
                    });

                    // Merge with file_references from metadata
                    if (metadata?.metadata?.file_references) {
                        for (const ref of metadata.metadata.file_references) {
                            if (!citations.some(c => c.file === ref.file && c.line_start === ref.line_start)) {
                                citations.push(ref);
                            }
                        }
                    }

                    // emitFinalAnswer (shared with chat) maps every fact in the evidence
                    // packet into file_references uncapped -- rank-and-cap here, scoped
                    // to this MCP response only, never touching the shared function chat
                    // also relies on. See citationRanker.ts's doc comment.
                    const rankedCitations = rankAndCapCitations(citations, cleanAnswer);

                    return {
                        content: [
                            {
                                type: "text",
                                text: JSON.stringify({
                                    answer: cleanAnswer,
                                    citations: rankedCitations,
                                    confidence: confidenceData,
                                    gateStatus: gateStatus,
                                    // T-021: which answer path ran. For an answerer route: the
                                    // AnswerRoute plus the answerer's status, subject and coverage.
                                    ...(gateStatus?.route ? { answer_route: { ...gateStatus.route, answerer_result: gateStatus.answerer } } : {}),
                                    index_age: indexAge
                                }, null, 2)
                            }
                        ]
                    };
                }

                case "gather_evidence": {
                    // Runs the SAME retrieval + ranking + evidence-packet pipeline as ask_repoguide
                    // but returns the built EvidencePacket directly (QueryDispatcher.gatherEvidencePacket)
                    // -- no local-model narrative synthesis, no AnswerGate. The caller reasons over it.
                    // Accept `query` as an alias for `question`: retrieve_raw_evidence/get_facts
                    // use `query`, so a caller (or Claude Desktop phrasing it differently) that
                    // passes `query` here would otherwise silently error. Non-breaking -- `question`
                    // remains the documented primary parameter.
                    const question = (request.params.arguments?.question ?? request.params.arguments?.query) as string;
                    if (!question) { throw new Error("gather_evidence requires a 'question' argument (its alias 'query' is also accepted) -- the question to gather codebase evidence for."); }
                    const packet = await queryDispatcher.gatherEvidencePacket(question);
                    // Tiered markdown is the deliberate hand-off format (see
                    // gatherEvidenceMarkdownBuilder.ts). Returned in TWO content blocks:
                    // an inline TextContent block (Claude Desktop renders this today) and
                    // an identical EmbeddedResource block carrying the same markdown as a
                    // .md resource -- currently not surfaced as a visible attachment by
                    // Claude Desktop (a tracked client-side gap), but included at zero cost
                    // so the output upgrades automatically once the client renders it.
                    const markdown = buildGatherEvidenceMarkdown(packet, indexAge ?? undefined);
                    const resourceUri = `repoguide://gather-evidence/${encodeURIComponent(question).slice(0, 120)}.md`;

                    // structuredContent feeds the MCP Apps UI card (SEP-1865) and is NOT added
                    // to model context -- it's display-only data for the inline confirmation
                    // view. Counts mirror gatherEvidenceResponseBuilder's coverage (returned =
                    // capped at GATHER_EVIDENCE_MAX_PER_KIND, found = true total; sparse uses the
                    // same threshold as that builder). Computed from the packet directly to avoid
                    // re-trimming the (potentially large) content a second time.
                    const codeFound = packet.items.length;
                    const factsFound = packet.facts.length;
                    const structuredContent = {
                        repo: path.basename(workspaceRoot) || workspaceRoot,
                        question,
                        codeContextReturned: Math.min(codeFound, GATHER_EVIDENCE_MAX_PER_KIND),
                        codeContextFound: codeFound,
                        factsReturned: Math.min(factsFound, GATHER_EVIDENCE_MAX_PER_KIND),
                        factsFound,
                        // coveragePct intentionally omitted from the card: coverageScore is
                        // not diagnostic of grounding (0 for most queries). sparse keys only
                        // on actual grounding volume, matching gatherEvidenceResponseBuilder.
                        sparse: (factsFound + codeFound) < 3
                    };

                    return {
                        content: [
                            { type: "text", text: markdown },
                            {
                                type: "resource",
                                resource: { uri: resourceUri, mimeType: "text/markdown", text: markdown }
                            }
                        ],
                        structuredContent,
                        // Belt-and-suspenders: hosts that read the UI link from the tool RESULT
                        // (rather than the tool DEFINITION) also find it here.
                        _meta: { ui: { resourceUri: GATHER_EVIDENCE_UI_URI } }
                    };
                }

                case "retrieve_raw_evidence": {
                    // Routed through QueryDispatcher's canonical mode:'raw_evidence' path
                    // (ExecutionPlanner -> RetrievalOrchestrator, no synthesis/gate) instead
                    // of calling HybridRetrievalProvider directly — this is a strict
                    // evidence upgrade, since the orchestrator also invokes
                    // fact_store/symbol_index/program_graph providers for the same query.
                    const query = request.params.arguments?.query as string;
                    const seedFiles = (request.params.arguments?.seedFiles as string[]) ?? [];
                    if (!query) throw new Error("Missing 'query' argument");
                    const { items, gaps } = await queryDispatcher.retrieveRawEvidenceWithGaps(query, { seedFiles });

                    return {
                        content: [
                            {
                                type: "text",
                                // `gaps` (T-019): e.g. "Semantic search unavailable (no embedding
                                // model)..." -- present only when a retrieval channel could not run.
                                text: JSON.stringify({ relevance: assessEvidenceRelevance(query, items), ...(gaps.length > 0 ? { gaps } : {}), items: trimEvidenceItemsForMcp(items), index_age: indexAge }, null, 2)
                            }
                        ]
                    };
                }

                case "get_dependents": {
                    // Forces symbol_index + program_graph regardless of how the bare
                    // symbol string would otherwise classify — ProgramGraphStore.getDependents()
                    // (via ProgramGraphProvider) already covers caller/reader/importer/
                    // instantiator/fallback-consumer relationships, the same data
                    // ImportGraphSearcher.getBlastRadius() provided directly before.
                    // `symbol` is this tool's own correct name; `query` is accepted as an alias so a
                    // caller using the canonical free-text argument name does not silently error.
                    // Inconsistent naming already produced a false finding in the MCP audit harness.
                    const symbol = (request.params.arguments?.symbol ?? request.params.arguments?.query) as string;
                    if (!symbol) throw new Error("Missing 'symbol' argument");

                    const items = await queryDispatcher.retrieveRawEvidence(symbol, {
                        targetSymbols: [symbol],
                        forceProviderIds: ['symbol_index', 'program_graph']
                    });

                    return {
                        content: [
                            {
                                type: "text",
                                // `relations` (T-021): the same answerer result chat and ask_repoguide
                                // give for "What calls X?"; the fields before it are unchanged.
                                text: JSON.stringify({ ...buildDependentsResponse(items, symbol), relations: (await queryDispatcher.computeRelations(relationsQuestionText({ subject: symbol, relation: 'callers' }))).result, index_age: indexAge }, null, 2)
                            }
                        ]
                    };
                }

                case "get_dependencies": {
                    // Same routing as get_dependents (forces symbol_index + program_graph) --
                    // ProgramGraphProvider computes both the inbound (dependents) and outbound
                    // (dependencies) breakdown for every target unconditionally; this tool's own
                    // buildDependenciesResponse filters the combined item set down to only the
                    // outbound-relationship signals, the reverse mirror of buildDependentsResponse.
                    // `symbol` is this tool's own correct name; `query` is accepted as an alias so a
                    // caller using the canonical free-text argument name does not silently error.
                    // Inconsistent naming already produced a false finding in the MCP audit harness.
                    const symbol = (request.params.arguments?.symbol ?? request.params.arguments?.query) as string;
                    if (!symbol) throw new Error("Missing 'symbol' argument");

                    const items = await queryDispatcher.retrieveRawEvidence(symbol, {
                        targetSymbols: [symbol],
                        forceProviderIds: ['symbol_index', 'program_graph']
                    });

                    return {
                        content: [
                            {
                                type: "text",
                                // `relations` (T-021): the same answerer result chat and ask_repoguide
                                // give for "What does X call?"; the fields before it are unchanged.
                                text: JSON.stringify({ ...buildDependenciesResponse(items, symbol), relations: (await queryDispatcher.computeRelations(relationsQuestionText({ subject: symbol, relation: 'callees' }))).result, index_age: indexAge }, null, 2)
                            }
                        ]
                    };
                }

                case "find_definition":
                case "check_existence": {
                    // T-022: thin adapters over the same answerers chat and ask_repoguide use
                    // (ADR-010); no model, no network.
                    const args = (request.params.arguments ?? {}) as Record<string, unknown>;
                    const isLocate = request.params.name === "find_definition";
                    let question: string;
                    if (isLocate) {
                        const symbol = (args.symbol ?? args.query) as string | undefined;
                        if (symbol === undefined || symbol === null || String(symbol).trim() === '') {
                            throw new Error("Missing 'symbol' argument");
                        }
                        question = locateQuestionText({ symbol: String(symbol), file: args.file === undefined ? undefined : String(args.file) });
                    } else {
                        question = existenceQuestionText({
                            symbol: args.symbol === undefined ? undefined : String(args.symbol),
                            description: args.description === undefined ? (args.query === undefined ? undefined : String(args.query)) : String(args.description)
                        });
                    }
                    const output = isLocate ? await queryDispatcher.computeLocate(question) : await queryDispatcher.computeExistence(question);
                    const route: AnswerRoute = {
                        questionClass: isLocate ? 'Q1' : 'Q9',
                        kind: 'answerer',
                        answerer: isLocate ? 'locate' : 'existence',
                        slots: { subjectText: output.result.subjects.map(s => s.symbol).join(', ') || output.result.search?.terms.map(t => t.text).join(', ') || '' },
                        classifiedBy: 'rules',
                        ruleId: request.params.name
                    };
                    return {
                        // T-023: check_existence names its three-state verdict at the top level
                        // (absent when the search could not finish or no term could be formed).
                        content: [{ type: "text", text: JSON.stringify({ question, route, ...(isLocate ? {} : { verdict: output.result.search?.verdict ?? null }), result: output.result, answer: output.text, index_age: indexAge }, null, 2) }]
                    };
                }

                case "get_value":
                case "get_impact": {
                    // T-024: thin adapters over the same answerers chat and ask_repoguide use
                    // (ADR-010); no model, no network. An empty symbol is answered (not_applicable).
                    const args = (request.params.arguments ?? {}) as Record<string, unknown>;
                    const raw = args.symbol ?? args.query;
                    if (raw === undefined || raw === null) {
                        throw new Error("Missing 'symbol' argument");
                    }
                    const symbol = String(raw);
                    const isValue = request.params.name === "get_value";
                    const narrow = isValue ? args.scope : args.file;
                    const narrowText = narrow === undefined || narrow === null ? undefined : String(narrow);
                    const question = isValue ? valueQuestionText({ symbol, scope: narrowText }) : impactQuestionText({ symbol, file: narrowText });
                    const output = isValue
                        ? await queryDispatcher.computeValue(question, { symbol, scope: narrowText })
                        : await queryDispatcher.computeImpact(question, { symbol, file: narrowText });
                    const route: AnswerRoute = {
                        questionClass: isValue ? 'Q3' : 'Q8',
                        kind: 'answerer',
                        answerer: isValue ? 'value' : 'impact',
                        slots: { subjectText: output.result.subjects.map(s => s.symbol).join(', ') },
                        classifiedBy: 'rules',
                        ruleId: request.params.name
                    };
                    return {
                        content: [{ type: "text", text: JSON.stringify({ question, route, result: output.result, answer: output.text, index_age: indexAge }, null, 2) }]
                    };
                }

                case "get_facts": {
                    // Forces fact_store; FactStoreProvider.retrieve() already covers both
                    // symbol-lookup and general fact-scoring, matching this tool's prior
                    // two-step findBySymbol/findExactValue behavior.
                    const query = request.params.arguments?.query as string;
                    if (!query) throw new Error("Missing 'query' argument");

                    const items = await queryDispatcher.retrieveRawEvidence(query, {
                        forceProviderIds: ['fact_store']
                    });

                    return {
                        content: [
                            {
                                type: "text",
                                text: JSON.stringify({ relevance: assessEvidenceRelevance(query, items), facts: trimEvidenceItemsForMcp(items), index_age: indexAge }, null, 2)
                            }
                        ]
                    };
                }

                case "get_last_chat_evidence": {
                    // Read-only over the same file queryEvidenceExporter.ts writes on
                    // every chat/ask_repoguide answer -- fresh per call, no caching, so
                    // a chat answer produced after this MCP server started is still
                    // visible (unlike every other tool here, which reads only the
                    // in-memory stores loaded once at startup).
                    const entries = await readQueryEvidence(repoguideDir);
                    const response = buildLastChatEvidenceResponse(entries, request.params.arguments?.limit, indexAge);

                    return {
                        content: [
                            {
                                type: "text",
                                text: JSON.stringify(response, null, 2)
                            }
                        ]
                    };
                }

                default:
                    throw new Error(`Unknown tool: ${request.params.name}`);
            }
        } catch (error: any) {
            mcpLogger.error(`Error in tool ${request.params.name}: ${error.message}`);
            return {
                isError: true,
                content: [{ type: "text", text: `Error: ${error.message}` }]
            };
        }
    }

    const transport = new StdioServerTransport();
    await server.connect(transport);
    mcpLogger.info('MCP server is running and listening on stdin/stdout.');
}

main().catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
});
