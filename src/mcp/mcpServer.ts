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
import { GATHER_EVIDENCE_UI_URI, GATHER_EVIDENCE_CARD_HTML } from './gatherEvidenceCardHtml.js';
import { buildToolDefinitions } from './toolDefinitions.js';
import { createToolHandler, ToolDeps } from './toolHandlers.js';
import { buildBriefing } from '../changes/briefingBuilder.js';
import { parseBase } from '../changes/changeBase.js';
import { classifyPath } from '../answerers/shared/hitClass.js';
import { readQueryEvidence } from '../query/queryEvidenceExporter.js';
import { guardOutboundValue } from '../query/evidencePathGuard';
import { ensureRepoguideDirIgnored } from '../store/repoguideDirIgnore';

/** The server's own version, from package.json (ledger #114). */
function readServerVersion(): string {
    for (const candidate of [path.join(__dirname, '..', '..', 'package.json'), path.join(__dirname, '..', 'package.json')]) {
        try {
            const pkg = JSON.parse(fs.readFileSync(candidate, 'utf8')) as { name?: string; version?: string };
            if (pkg.name === 'repoguide' && typeof pkg.version === 'string') {
                return pkg.version;
            }
        } catch {
            // try the next location
        }
    }
    return '0.0.0';
}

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

    // 3. Initialize Stores & Searchers -- only when an index exists (T-025). Without one the
    // server still starts, and every index tool answers with the typed `not_indexed` state and
    // how to get an index (ADR-010 section 4), instead of the process exiting with an error.
    const serverVersion = readServerVersion();
    let index: ToolDeps['index'] = null;
    if (!fs.existsSync(path.join(repoguideDir, 'manifest.json'))) {
        mcpLogger.warn(`No RepoGuide index in ${repoguideDir}: starting without one; tools answer not_indexed.`);
    } else {
        try {
            index = await initIndex();
        } catch (error) {
            mcpLogger.error(`The RepoGuide index could not be loaded, starting without one: ${error instanceof Error ? error.message : String(error)}`);
            index = null;
        }
    }

    async function initIndex(): Promise<NonNullable<ToolDeps['index']>> {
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
    const graphTestFiles = new Set(programGraphStore.getAllNodes()
        .filter(n => (n.type === 'function' || n.type === 'method' || n.type === 'class') && classifyPath(n.filePath) === 'test')
        .map(n => n.filePath)).size;
    return {
        dispatcher: queryDispatcher as unknown as NonNullable<ToolDeps['index']>['dispatcher'],
        manifest: manifestStore,
        coverage: {
            manifestEntries: () => manifestStore.getAllPaths().map(p => {
                const e = manifestStore.getEntry(p);
                return { relativePath: p, language: e?.language ?? 'unknown', role: e?.role ?? 'unknown' };
            }),
            graphFiles: () => new Set(programGraphStore.getAllNodes().map(n => n.filePath)).size,
            graphNodes: () => programGraphStore.getAllNodes().length,
            graphBuiltAt: () => programGraphStore.getBuiltAt() ?? null,
            graphTestFilesWithFunctions: () => graphTestFiles
        }
    };
    }

    // 4. Set up MCP Server
    const server = new Server(
        {
            name: "repoguide",
            // ledger #114: the real version, from package.json.
            version: serverVersion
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

    // ADR-010 section 1 tool table (T-025): typed fact tools, the briefing, coverage, the kept
    // tools, and the two deprecated aliases. Every result is the v2 envelope (envelope.ts).
    const TOOLS: Tool[] = buildToolDefinitions();
    const callTool = createToolHandler({
        workspaceRoot,
        repoguideDir,
        serverVersion,
        index,
        buildBriefing: (root, options) => buildBriefing(root, options),
        parseBase,
        readChatEvidence: readQueryEvidence,
        log: msg => mcpLogger.error(msg)
    });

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
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
        const { envelope: _envelope, ...result } = await callTool(request.params.name, request.params.arguments);
        return guardOutboundValue(result, workspaceRoot, `MCP ${request.params.name}`);
    });

    const transport = new StdioServerTransport();
    await server.connect(transport);
    mcpLogger.info('MCP server is running and listening on stdin/stdout.');
}

main().catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
});
