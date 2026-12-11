import { RepositoryContext } from '../context/repositoryContext';

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { LanceStore } from '../store/lanceStore';
import { StatusBarManager } from '../ui/statusBar';
import { walkFiles, DEFAULT_MAX_FILES } from './fileWalker';
import { detectLanguage, getTreeSitterLanguage } from './languageDetector';
import { redactDotenvContent } from './dotenvRedactor';
import { astChunk } from './astChunker';
import { chunkId, hashText, hashFileContent } from './chunkHasher';
import { embedText } from '../ollama/embedder';
import { CodeChunk } from '../store/storeTypes';
import { setFileHash, deleteFileHash, clearFileHashes } from '../watchers/syncHelpers';
import { MIN_CHUNK_CHARS } from './textChunker';
import { Bm25Store } from '../store/bm25Store';
import { PageRankGraphBuilder } from './pageRankGraphBuilder';
import { SymbolIndex } from './symbolIndex';
import { extractSymbols } from './symbolExtractor';
import { loadMeta, saveMeta, updateSyncTime } from '../store/indexMeta';
import { decideEmbeddings, describeModelFreeIndex, probeEmbeddings, resolveEmbeddingSetting } from './embeddingMode';
import { PendingChunk, PendingEmbeddingStore } from '../store/pendingEmbeddingStore';
import { ensureRepoguideDirIgnored } from '../store/repoguideDirIgnore';
import { QAGenerator } from '../cache/qaGenerator';
import { QACache } from '../cache/qaCache';
import { getProfile } from '../config/performanceConfig';
import { ComprehensionEngine } from '../comprehension/comprehensionEngine';
import { ComprehensionJobRunner } from '../comprehension/comprehensionJobRunner';

import { FileAnnotationEngine } from '../comprehension/fileAnnotationEngine';
import { MerkleHashTracker } from '../comprehension/merkleHashTracker';
import { CommunityClustering } from '../comprehension/communityClustering';
import { LogicalUnitStore } from '../store/logicalUnitStore';
import { extractLogicalUnitsFromFile } from './logicalUnitExtractor';
import { LogicalUnit } from './logicalUnitTypes';
import { extractFacts } from './factExtractor';
import { FactRecord } from './factTypes';
import { FactStore } from '../store/factStore';
import { IndexManifestStore } from './indexManifest';
import { LogicalUnitBm25Store } from '../store/logicalUnitBm25Store';
import { ProgramGraphStore } from '../store/programGraphStore';
import * as crypto from 'crypto';
import { StoragePipeline } from '../store/storagePipeline';
import { ExtractionCoordinator } from './semantic/extractionCoordinator';
import { ExtractionDispatcher } from './semantic/extractionDispatcher';
import { ExtractionExecutionPolicy, ExtractionMode } from './semantic/extractionExecutionPolicy';
import { TypeScriptSemanticProvider } from './semantic/providers/typescript/typeScriptSemanticProvider';
import { PythonSemanticProvider } from './semantic/providers/python/pythonSemanticProvider';
import { JavaSemanticProvider } from './semantic/providers/java/javaSemanticProvider';
import { CSharpSemanticProvider } from './semantic/providers/csharp/csharpSemanticProvider';
import { GoSemanticProvider } from './semantic/providers/go/goSemanticProvider';
import { RustSemanticProvider } from './semantic/providers/rust/rustSemanticProvider';
import { CppSemanticProvider } from './semantic/providers/cpp/cppSemanticProvider';

import { AdrIngester, isAdrFilePath } from '../memory/ingestion/adrIngester';
import { MemoryIngestionPipeline } from '../memory/ingestion/memoryIngestionPipeline';
import { ValidationPipeline } from '../memory/ingestion/validationPipeline';
import { DeduplicationService } from '../memory/ingestion/deduplicationService';
import { ConflictResolutionService } from '../memory/ingestion/conflictResolutionService';
import { PromotionService } from '../memory/ingestion/promotionService';
import { InMemoryEphemeralMemoryRepository } from '../memory/ingestion/ephemeralMemoryRepository';
import { TimelineEventEmitter } from '../memory/lifecycle/timelineEventEmitter';
import { InMemoryTimelineStore } from '../memory/lifecycle/inMemoryTimelineStore';
import { LanceDbMemoryStore } from '../memory/lanceDbMemoryStore';
import { LocalEmbeddingProvider } from '../memory/embeddings/localEmbeddingProvider';
import { MemoryStoreFactory } from '../memory/memoryStoreFactory';

export interface IndexDiagnostics {
    logicalUnitCount: number;
    factCount: number;
    chunkCount: number;
    fileCount: number;
    truncated: boolean;
    totalDiscovered: number;
}

/**
 * The same list package.json declares as `repoguide.excludePatterns`' default.
 *
 * Call sites previously passed `[]` as the getConfig fallback. Under the real VS Code
 * host that was harmless -- the declared default came back -- but every shimmed host (the
 * MCP server, the evaluation harness) returns the CALLER's fallback, so those paths saw
 * no exclusions at all and would have indexed node_modules, .venv and dist. Keeping the
 * list here means the fallback is the real list rather than nothing.
 */
export const DEFAULT_EXCLUDE_PATTERNS: string[] = [
    "node_modules",
    "dist",
    "out",
    "build",
    "coverage",
    ".git",
    ".repoguide",
    ".venv",
    "venv",
    "env",
    "__pycache__",
    ".pytest_cache",
    ".next",
    ".turbo",
    "target",
    "local_models",
    "_local_models",
    "artifacts",
    "logs"
];

export class IndexManager {
    /** Files the last fullIndex() actually walked. Zero chunks from a non-zero walk means the
     *  indexing pipeline failed, not that the repository is empty -- see forceFullReindex(). */
    private lastWalkedFileCount = 0;
    /** Text chunks the last fullIndex() produced, embedded or pending (T-019 commit messages). */
    private lastRunChunkCount = 0;
    private isIndexing = false;
    private isAnnotating = false;
    private indexingProgress: { current: number; total: number } | null = null;
    private lastIndexCompletedAt: Date | null = null;
    private indexingStateListeners = new Set<() => void>();
    private lastProgressNotifyAt = 0;
    /** How often an in-progress file-count update pushes a notification to
     * subscribers (e.g. SidebarProvider -> the Index Health panel), so its
     * displayed count tracks the status bar's real-time count closely instead
     * of only refreshing on the existing 3s poll -- confirmed via screenshot
     * to visibly lag otherwise (56/401 on the status bar vs 66/401 in Index
     * Health at the same instant). isIndexing/isAnnotating transitions
     * themselves are NEVER throttled (see setIsIndexing/setIsAnnotating) --
     * only these frequent per-file progress ticks are. */
    private static readonly PROGRESS_NOTIFY_THROTTLE_MS = 1000;
    private activeUpdates = new Set<string>();
    private bm25Store: Bm25Store;
    private pageRankGraphBuilder: PageRankGraphBuilder;
    private annotationEngine: FileAnnotationEngine;
    private hashTracker: MerkleHashTracker;
    private communityClustering: CommunityClustering;
    private logicalUnitStore: LogicalUnitStore;
    private factStore: FactStore;
    private logicalUnitBm25Store: LogicalUnitBm25Store;
    private programGraphStore: ProgramGraphStore;
    private manifestStore: IndexManifestStore;
    private lastDiagnostics: IndexDiagnostics = {
        logicalUnitCount: 0,
        factCount: 0,
        chunkCount: 0,
        fileCount: 0,
        truncated: false,
        totalDiscovered: 0
    };
    private adrIngester: AdrIngester | null = null;
    private storagePipeline: StoragePipeline;
    /** Chunks indexed without a vector, waiting for the lazy upgrade (T-019). */
    private pendingStore: PendingEmbeddingStore;
    /** Whether the current (or last) index run embeds chunks and may start other model work. */
    private embeddingsEnabled = true;
    private embeddingBackfillRunning = false;
    private embeddingBackfillCancelled = false;
    /** Serialises chunk-store writes between incremental updates and the embedding backfill. */
    private chunkWriteChain: Promise<unknown> = Promise.resolve();
    private extractionCoordinator: ExtractionCoordinator;

    constructor(
        private store: LanceStore, 
        private statusBar: StatusBarManager, 
        private workspaceRoot: string,
        private repoguideDir: string,
        private context: RepositoryContext,
        private symbolIndex: SymbolIndex,
        private qaGenerator?: QAGenerator,
        private qaCache?: QACache,
        private comprehensionEngine?: ComprehensionEngine,
        private comprehensionJobRunner?: ComprehensionJobRunner
    ) {
        this.bm25Store = new Bm25Store(this.repoguideDir);
        this.pageRankGraphBuilder = new PageRankGraphBuilder(this.repoguideDir, this.workspaceRoot, this.symbolIndex);
        this.annotationEngine = new FileAnnotationEngine(this.repoguideDir, this.workspaceRoot, this.context);
        this.hashTracker = new MerkleHashTracker(this.repoguideDir);
        this.communityClustering = new CommunityClustering(this.repoguideDir, this.context);
        this.logicalUnitStore = new LogicalUnitStore(this.repoguideDir);
        this.factStore = new FactStore(this.repoguideDir);
        this.storagePipeline = new StoragePipeline(this.repoguideDir, this.logicalUnitStore, this.factStore);
        this.logicalUnitBm25Store = new LogicalUnitBm25Store(this.repoguideDir);
        this.programGraphStore = new ProgramGraphStore();
        this.manifestStore = new IndexManifestStore(this.repoguideDir, this.context.logger);
        this.pendingStore = new PendingEmbeddingStore(this.repoguideDir);
        // T-019 / F-13: the index directory never shows up in the user's git status.
        ensureRepoguideDirIgnored(this.repoguideDir);

        // CP3A Semantic Framework Setup (Shadow Mode)
        const policy = new ExtractionExecutionPolicy();
        policy.setMode(ExtractionMode.ShadowMode);
        
        const dispatcher = new ExtractionDispatcher();
        dispatcher.registerProvider(new TypeScriptSemanticProvider());
        dispatcher.registerProvider(new PythonSemanticProvider());
        dispatcher.registerProvider(new JavaSemanticProvider());
        dispatcher.registerProvider(new CSharpSemanticProvider());
        dispatcher.registerProvider(new GoSemanticProvider());
        dispatcher.registerProvider(new RustSemanticProvider());
        dispatcher.registerProvider(new CppSemanticProvider());
        
        this.extractionCoordinator = new ExtractionCoordinator(
            policy,
            dispatcher,
            extractLogicalUnitsFromFile
        );
    }

    getIsIndexing(): boolean {
        return this.isIndexing;
    }

    getIsAnnotating(): boolean {
        return this.isAnnotating;
    }

    getIndexingProgress(): { current: number; total: number } | null {
        return this.indexingProgress;
    }

    /** Set once a forceFullReindex() rebuild commits successfully -- in-memory
     * only (never persisted), so it's a genuine "completed THIS session" signal
     * that resets on extension host restart, distinct from the persisted
     * lastIndexedAt meta field which survives restarts. */
    getLastIndexCompletedAt(): Date | null {
        return this.lastIndexCompletedAt;
    }

    /**
     * Subscribes to isIndexing/isAnnotating flag transitions. Returns an
     * unsubscribe function. Listeners are called synchronously and
     * fire-and-forget from this class's perspective -- callers that need to
     * do async work (e.g. pushing a webview message) should not block this
     * call site on it.
     */
    onIndexingStateChanged(listener: () => void): () => void {
        this.indexingStateListeners.add(listener);
        return () => {
            this.indexingStateListeners.delete(listener);
        };
    }

    private notifyIndexingStateChanged(): void {
        for (const listener of this.indexingStateListeners) {
            try {
                listener();
            } catch (e) {
                this.context.logger.appendLine(`[Warn] onIndexingStateChanged listener threw: ${e}`);
            }
        }
    }

    private setIsIndexing(value: boolean): void {
        if (this.isIndexing === value) {
            return;
        }
        this.isIndexing = value;
        if (value) {
            // Reset so a fresh run's first progress tick isn't held back by
            // a throttle window left over from whatever previous run last
            // notified (which could have been just before this one started).
            this.lastProgressNotifyAt = 0;
        }
        this.notifyIndexingStateChanged();
    }

    private setIsAnnotating(value: boolean): void {
        if (this.isAnnotating === value) {
            return;
        }
        this.isAnnotating = value;
        this.notifyIndexingStateChanged();
    }

    /**
     * Records a new {current, total} progress tick and notifies subscribers
     * at most once per PROGRESS_NOTIFY_THROTTLE_MS -- called once per file
     * from both fullIndex()'s and reindexChanged()'s worker loops, so without
     * throttling this would fire (and trigger a webview postMessage) on
     * every single file for a large repo. Distinct from
     * this.statusBar.setIndexingProgress(), which is unthrottled by design
     * (a direct in-process method call, not a cross-process webview push).
     */
    private recordIndexingProgress(current: number, total: number): void {
        this.indexingProgress = { current, total };
        const now = Date.now();
        if (now - this.lastProgressNotifyAt >= IndexManager.PROGRESS_NOTIFY_THROTTLE_MS) {
            this.lastProgressNotifyAt = now;
            this.notifyIndexingStateChanged();
        }
    }

    public getAnnotationEngine(): FileAnnotationEngine {
        return this.annotationEngine;
    }

    public getUnitStore(): LogicalUnitStore {
        return this.logicalUnitStore;
    }

    public getFactStore(): FactStore {
        return this.factStore;
    }

    public getLogicalUnitBm25Store(): LogicalUnitBm25Store {
        return this.logicalUnitBm25Store;
    }

    public getProgramGraphStore(): ProgramGraphStore {
        return this.programGraphStore;
    }

    public getManifestStore(): IndexManifestStore {
        return this.manifestStore;
    }
    private adrIngesterPromise: Promise<AdrIngester> | null = null;
    private async getAdrIngester(): Promise<AdrIngester> {
        // Memoized as an in-flight promise, not just the resolved value -- with
        // concurrent file workers, multiple callers can otherwise all observe
        // `this.adrIngester` as unset and each construct their own instance.
        if (!this.adrIngesterPromise) {
            this.adrIngesterPromise = (async () => {
                const memoryStore = await MemoryStoreFactory.getMemoryStore(this.workspaceRoot);
                const pipeline = new MemoryIngestionPipeline(
                    memoryStore,
                    new ValidationPipeline(),
                    new DeduplicationService(memoryStore),
                    new ConflictResolutionService(memoryStore),
                    new PromotionService(new InMemoryEphemeralMemoryRepository()),
                    new TimelineEventEmitter(new InMemoryTimelineStore())
                );
                this.adrIngester = new AdrIngester(pipeline);
                return this.adrIngester;
            })();
        }
        return this.adrIngesterPromise;
    }
    public getDiagnostics(): IndexDiagnostics {
        return { ...this.lastDiagnostics };
    }

    /**
     * Clears the entire index and rebuilds from scratch.
     * Used by the "Re-sync Index" command and sidebar button.
     */
    async forceFullReindex(): Promise<void> {
        if (this.isIndexing) {
            this.context.notifyWarning('RepoGuide: Indexing is already in progress.');
            return;
        }

        this.statusBar.setIndexing();
        this.context.logger.info('Starting full re-index...');

        // A running embedding backfill writes into the live stores; stop it before the
        // rebuild stages new generations (it resumes from the new pending list later).
        if (this.embeddingBackfillRunning) {
            this.embeddingBackfillCancelled = true;
            while (this.embeddingBackfillRunning) {
                await new Promise(r => setTimeout(r, 100));
            }
        }

        try {
            await this.storagePipeline.init(this.workspaceRoot);
            // await this.factStore.init(this.workspaceRoot);
            await this.bm25Store.init();
            await this.logicalUnitBm25Store.init();
            await this.hashTracker.init();
            await this.manifestStore.init();

            // Captured before anything is touched, so commitRebuild() below can tell
            // a genuinely-empty repo apart from a reindex that silently produced zero
            // chunks (e.g. every embedding call failed) despite having real data before.
            const previousChunkCount = await this.store.getChunkCount();
            const previousBm25Count = await this.bm25Store.getChunkCount();

            // These stores are cleared in place up front -- a smaller, disclosed residual
            // risk: they're not the chunk-level stores that were found to go empty, so they
            // don't get the generation-swap below.
            //
            // logicalUnitBm25Store is NO LONGER among them. It used to be cleared here,
            // unconditionally, before fullIndex() had run -- so a reindex that then produced
            // nothing left the store QueryDispatcher actually reads (extension.ts:740) empty
            // with no fallback, while Lance and chunk-BM25 rolled back cleanly. Clearing here
            // also zeroed the previous-count signal that fullIndex()'s guard now needs. It is
            // rebuilt through a generation swap at its population site instead.
            await this.storagePipeline.clearAll();
            // await this.factStore.clearAll();
            await this.pageRankGraphBuilder.clearAll();
            await this.annotationEngine.clearAll();
            clearFileHashes();
            this.symbolIndex.clear();
            this.hashTracker.clear();
            await this.hashTracker.save();
            this.manifestStore.clear();
            await this.manifestStore.save();
            this.qaCache?.clear();

            // Lance and BM25 (the chunk-level "hybrid retrieval" stores) build into a
            // fresh, inactive generation instead of clearing in place. If fullIndex()
            // throws, or completes but produces no chunks despite previously having
            // some, the previous, real chunk data stays live and queryable rather than
            // being replaced by an empty index.
            await this.store.beginRebuild();
            await this.bm25Store.beginRebuild();
            await this.pendingStore.beginRebuild();
            try {
                this.lastWalkedFileCount = 0;
                await this.fullIndex();
                // A walk that found files but produced no chunks is a pipeline failure
                // (chunker throwing, or -- when embeddings are on -- the model failing on
                // every chunk), NOT an empty repository. Passing this makes the guard absolute
                // rather than relative to the previous chunk count, which is what lets it fire
                // on a FIRST run -- where previousChunkCount is 0 by definition.
                const expectedNonEmpty = this.lastWalkedFileCount > 0;
                // T-019: chunk keyword search (BM25) never depends on a model, so its guard is
                // unchanged and still catches "walk found nothing" vs "chunker produced nothing".
                // The vector store is expected to be empty when this run indexed without
                // embeddings: every chunk is then in the pending list, and the previous
                // vectors are dropped with the generation (one consistent set of chunk ids).
                const lanceCommitted = this.embeddingsEnabled
                    ? await this.store.commitRebuild(previousChunkCount, expectedNonEmpty)
                    : await this.store.commitRebuild(0, false);
                const bm25Committed = lanceCommitted
                    ? await this.bm25Store.commitRebuild(previousBm25Count, expectedNonEmpty)
                    : false;
                if (!lanceCommitted || !bm25Committed) {
                    throw new Error(
                        this.lastRunChunkCount === 0
                            ? (previousBm25Count === 0
                                ? `Indexing walked ${this.lastWalkedFileCount} file(s) but produced no searchable text chunks, so the index was not committed. The file chunker produced nothing (this does not depend on any model). Re-index, and report this if it repeats.`
                                : `Reindex produced no text chunks (had ${previousBm25Count} before) -- keeping the previous chunk index intact instead of replacing it with an empty one.`)
                            : `Indexing produced ${this.lastRunChunkCount} text chunk(s) but the embedding model answered for none of them, so the index was not committed. Start Ollama and pull the embedding model, or set repoguide.embeddings to "auto" to index without it.`
                    );
                }
                await this.pendingStore.commitRebuild();
                this.lastIndexCompletedAt = new Date();
            } catch (e) {
                await this.store.abortRebuild();
                await this.bm25Store.abortRebuild();
                await this.pendingStore.abortRebuild();
                throw e;
            }
        } catch (e) {
            this.context.logger.error(`Force full re-index failed: ${e}`);
            this.statusBar.setError('Re-index failed');
            throw e;
        }
    }

    /**
     * Indexes all walkable files in the workspace from scratch.
     * Does NOT clear the store first, and does NOT re-init bm25Store/store --
     * forceFullReindex() handles that (including staging the Lance/BM25 rebuild
     * generation via beginRebuild(); a redundant bm25Store.init() here would
     * silently repoint writes back at the live generation mid-rebuild).
     */
    async fullIndex(): Promise<void> {
        if (this.isIndexing) {
            this.context.logger.appendLine('[Warn] Full index skipped -- already indexing.');
            return;
        }

        this.setIsIndexing(true);
        this.statusBar.setIndexing();
        const log = this.context.logger;
        log.stageStart('vector_indexing');

        try {
            await this.storagePipeline.init(this.workspaceRoot);
            // await this.factStore.init(this.workspaceRoot);
            await this.logicalUnitBm25Store.init();
            await this.pageRankGraphBuilder.init();
            await this.hashTracker.init();
            await this.manifestStore.init();
            this.manifestStore.clear();
            const excludePatterns = this.context.getConfig<string[]>('excludePatterns', DEFAULT_EXCLUDE_PATTERNS);
            const maxIndexedFiles = this.context.getConfig<number>('maxIndexedFiles', DEFAULT_MAX_FILES);
            const walkResult = await walkFiles(this.workspaceRoot, excludePatterns, maxIndexedFiles);
            const { filePaths, truncated, totalDiscovered } = walkResult;
            if (truncated) {
                this.context.logger.appendLine(`[Warn] Index budget reached: indexing ${filePaths.length} of ${totalDiscovered} discovered files. Set repoguide.maxIndexedFiles to raise the cap.`);
            }
            // Recorded so forceFullReindex() can tell "this repo has nothing indexable"
            // (zero chunks is correct) from "we had files and still produced nothing"
            // (embedding/chunking failed). Without it the empty-index guard is relative to
            // the previous chunk count and therefore inert on a FIRST run, which is exactly
            // when a false success is most damaging.
            this.lastWalkedFileCount = filePaths.length;
            // Files a grammar exists for, i.e. files that SHOULD have yielded logical units.
            // Uses getTreeSitterLanguage as the single source of truth so this cannot drift
            // from the set the extractor actually parses.
            let parseableSourceFileCount = 0;
            let totalChunks = 0;
            const logicalDiagnostics = createLogicalUnitDiagnostics();
            let totalFacts = 0;

            let pendingChunks = 0;
            this.lastRunChunkCount = 0;

            // T-019: decide once per run whether chunks are embedded. `auto` probes the model;
            // without one the index is built and committed with every deterministic part and
            // chunk keyword search, and the chunks wait in the pending list for the lazy upgrade.
            ensureRepoguideDirIgnored(this.repoguideDir);
            const embeddingDecision = await decideEmbeddings(this.context);
            this.embeddingsEnabled = embeddingDecision.enabled;
            if (!this.embeddingsEnabled) {
                this.context.logger.appendLine(`[Info] Indexing without embeddings: ${embeddingDecision.reason}. ${describeModelFreeIndex(getProfile().embeddingModel)}`);
            }
            // In `auto`, a model that stops answering mid-run must not cost 2 s of retry per
            // remaining chunk: after this many failures in a row the rest of the run is model-free.
            const MAX_CONSECUTIVE_EMBED_FAILURES = 3;
            let consecutiveEmbedFailures = 0;

            const embedWithRetry = async (text: string, retries = 1): Promise<number[]> => {
                try {
                    return await embedText(this.context, text);
                } catch (e) {
                    if (retries > 0) {
                        await new Promise(r => setTimeout(r, 2000));
                        return embedWithRetry(text, retries - 1);
                    }
                    throw e;
                }
            };

            const configuredConcurrency = this.context.getConfig<number>('indexingConcurrency', 0);
            const concurrency = Math.max(1, configuredConcurrency > 0 ? configuredConcurrency : Math.min(os.cpus().length, 4));
            let nextFileIndex = 0;
            let completedFiles = 0;

            const processFile = async (filePath: string): Promise<void> => {
                try {
                    const rawContent = await fs.promises.readFile(filePath, 'utf-8');
                    const stat = await fs.promises.stat(filePath);
                    const language = detectLanguage(filePath);
                    if (!language) {
                        return;
                    }
                    if (getTreeSitterLanguage(language)) {
                        parseableSourceFileCount++;
                    }
                    // Redact .env value sides before this content can reach an
                    // embedding call, an LLM prompt, or any on-disk store -- see
                    // dotenvRedactor.ts. rawContent is kept ONLY for change-detection
                    // hashing below (setFileHash/manifestStore), so re-editing just a
                    // secret's VALUE still correctly triggers re-indexing.
                    const content = language === 'dotenv' ? redactDotenvContent(rawContent) : rawContent;

                    const logicalUnits = await this.extractionCoordinator.extractFile(filePath, content, this.workspaceRoot);

                    let factsForFileCount = 0;
                    if (logicalUnits.length > 0) {
                        await this.storagePipeline.upsertUnits(logicalUnits);
                        const factsForFile: FactRecord[] = [];
                        for (const u of logicalUnits) {
                            factsForFile.push(...extractFacts(u));
                        }
                        await this.storagePipeline.upsertFacts(factsForFile);
                        factsForFileCount = factsForFile.length;
                        totalFacts += factsForFile.length;
                        updateLogicalUnitDiagnostics(logicalDiagnostics, logicalUnits);
                    }

                    // Path check first, ingester construction second: constructing an
                    // AdrIngester transitively initializes LocalEmbeddingProvider, which
                    // downloads a model on first use -- that must only fire for files
                    // that are actually ADRs, not on the first file of every index run.
                    // T-019: ADR memory ingestion needs a downloaded embedding model, so it is
                    // part of the model work a model-free run does not start.
                    if (this.embeddingsEnabled && isAdrFilePath(filePath, this.workspaceRoot)) {
                        const ingester = await this.getAdrIngester();
                        await ingester.processFile(filePath, content, 'local-repo', this.workspaceRoot);
                    }

                    const rawChunks = astChunk(filePath, content, language, this.context.logger);
                    const codeChunks: CodeChunk[] = [];
                    const textOnlyChunks: PendingChunk[] = [];

                    // Extract and index symbols
                    const symbols = extractSymbols(filePath, content, language);
                    if (symbols.length > 0) {
                        this.symbolIndex.addSymbols(symbols);
                    }

                    for (const chunk of rawChunks) {
                        if (chunk.text.trim().length < MIN_CHUNK_CHARS) {
                            continue;
                        }
                        const id = chunkId(filePath, chunk.startLine, hashText(chunk.text));
                        const hash = hashText(chunk.text);
                        const row: PendingChunk = {
                            id, filePath, language,
                            startLine: chunk.startLine, endLine: chunk.endLine,
                            text: chunk.text, hash
                        };
                        if (!this.embeddingsEnabled) {
                            textOnlyChunks.push(row);
                            continue;
                        }
                        try {
                            const vector = await embedWithRetry(chunk.text);
                            consecutiveEmbedFailures = 0;
                            codeChunks.push({ ...row, vector });
                        } catch (e) {
                            // Before T-019 a failed chunk was dropped from keyword search too.
                            // It now stays searchable by keyword and waits for its vector.
                            this.context.logger.appendLine(`[Error] Embedding chunk from ${filePath}:${chunk.startLine}: ${e}`);
                            log.warn(`Embedding failed for ${filePath}:${chunk.startLine}`);
                            textOnlyChunks.push(row);
                            consecutiveEmbedFailures++;
                            if (embeddingDecision.setting === 'auto' && consecutiveEmbedFailures >= MAX_CONSECUTIVE_EMBED_FAILURES && this.embeddingsEnabled) {
                                this.embeddingsEnabled = false;
                                this.context.logger.appendLine(`[Warn] The embedding model stopped answering (${MAX_CONSECUTIVE_EMBED_FAILURES} failures in a row); the rest of this index run continues without embeddings.`);
                            }
                        }
                    }

                    try {
                        if (codeChunks.length > 0) {
                            await this.store.insertChunks(codeChunks);
                            await this.bm25Store.insertChunks(codeChunks);
                        }
                        if (textOnlyChunks.length > 0) {
                            await this.bm25Store.insertChunks(textOnlyChunks.map(c => ({ ...c, vector: [] })));
                            this.pendingStore.add(textOnlyChunks);
                            pendingChunks += textOnlyChunks.length;
                        }
                        totalChunks += codeChunks.length + textOnlyChunks.length;
                        this.lastRunChunkCount += codeChunks.length + textOnlyChunks.length;
                    } catch (e) {
                        this.context.logger.appendLine(`[Error] Inserting chunks for ${filePath}: ${e}`);
                    }

                    // Record file-level hash for git watcher
                    setFileHash(filePath, hashFileContent(rawContent));

                    // Cache identifiers for PageRank
                    await this.pageRankGraphBuilder.updateFile(filePath, content, language);

                    const relPath = this.toRepoRelativePath(filePath);
                    this.manifestStore.setEntry(relPath, {
                        relativePath: relPath,
                        size: stat.size,
                        mtimeMs: stat.mtimeMs,
                        contentHash: hashFileContent(rawContent),
                        indexedAt: new Date().toISOString(),
                        language,
                        role: logicalUnits.length > 0 ? logicalUnits[0].role : 'unknown',
                        unitCount: logicalUnits.length,
                        factCount: factsForFileCount,
                        parseDiagnostics: []
                    });
                } catch (e) {
                    this.context.logger.appendLine(`[Error] Processing file ${filePath}: ${e}`);
                }
            };

            const worker = async (): Promise<void> => {
                while (nextFileIndex < filePaths.length) {
                    const filePath = filePaths[nextFileIndex++];
                    await processFile(filePath);
                    completedFiles++;
                    this.recordIndexingProgress(completedFiles, filePaths.length);
                    this.statusBar.setIndexingProgress(completedFiles, filePaths.length);
                }
            };

            const workerCount = Math.min(concurrency, filePaths.length);
            await Promise.all(Array.from({ length: workerCount }, () => worker()));

            await this.manifestStore.save();

            // The logical-unit BM25 index is what QueryDispatcher searches, so it gets the
            // same beginRebuild/commitRebuild treatment Lance and chunk-BM25 already had.
            // Captured BEFORE beginRebuild so the guard can tell a genuinely-empty repo apart
            // from a rebuild that produced nothing despite real input.
            const previousUnitCount = this.logicalUnitBm25Store.getIndexedCount();
            const allLogicalUnits = await this.logicalUnitStore.getAll();

            // Two independent reasons an empty index here is a failure rather than a fact:
            //   - we have units in hand and indexing them yielded nothing, or
            //   - we parsed real source files and extraction yielded no units at all.
            // The second is what catches the reproduced failure class (extraction returning
            // zero units while chunking succeeds). Deliberately NOT lastWalkedFileCount,
            // which counts every walked file: a docs-only repository legitimately produces
            // zero logical units, and would be failed by that signal.
            const expectedNonEmpty = allLogicalUnits.length > 0 || parseableSourceFileCount > 0;

            await this.logicalUnitBm25Store.beginRebuild();
            try {
                await this.logicalUnitBm25Store.indexUnits(allLogicalUnits);
                const luCommitted = await this.logicalUnitBm25Store.commitRebuild(previousUnitCount, expectedNonEmpty);
                if (!luCommitted) {
                    // Throwing here aborts the WHOLE reindex, not just this store. fullIndex()
                    // has no catch of its own (only a finally), so this propagates to
                    // forceFullReindex()'s handler, which calls abortRebuild() on Lance and
                    // chunk-BM25 before rethrowing -- they never reach their own commitRebuild().
                    // All three stores therefore return to the previous generation together.
                    // The messages say so; an earlier version claimed chunk search would
                    // survive, which the control flow does not do.
                    throw new Error(
                        allLogicalUnits.length === 0
                            ? `Indexing parsed ${parseableSourceFileCount} source file(s) but extracted no logical units, so the index was not committed. The whole re-index was rolled back -- code, keyword and symbol search all still reflect the previous successful index, not this run. Re-index, and report this if it repeats.`
                            : `Logical-unit indexing produced no searchable units from ${allLogicalUnits.length} unit(s) (had ${previousUnitCount} before). The whole re-index was rolled back -- all searches still reflect the previous successful index rather than being replaced by an incomplete one.`
                    );
                }
            } catch (e) {
                await this.logicalUnitBm25Store.abortRebuild();
                throw e;
            }
            this.context.logger.appendLine(`[Info] Logical unit BM25 indexed: ${this.logicalUnitBm25Store.getIndexedCount()} units.`);

            const programGraph = await this.programGraphStore.build(
                this.logicalUnitStore,
                this.factStore,
                this.workspaceRoot
            );
            this.context.logger.appendLine(`[Info] Program graph built: ${programGraph.nodeCount} nodes, ${programGraph.edgeCount} edges.`);

            this.statusBar.setReady(totalChunks);
            
            if (this.symbolIndex.getStats().totalSymbols > 0) {
                await this.symbolIndex.save(this.repoguideDir);
            }

            // T-019: file annotations, community summaries and Q&A pre-generation all call the
            // LLM. A run without a model (or whose model stopped answering) starts none of them.
            // A run with `on` whose model never answered (every chunk pending) counts as no model too.
            const modelWorkAllowed = embeddingDecision.enabled && this.embeddingsEnabled
                && (totalChunks === 0 || pendingChunks < totalChunks);

            // Build PageRank graph
            try {
                await this.pageRankGraphBuilder.buildGraph(filePaths);
                
                // Run community summary generation in background (needs the LLM; T-019:
                // not started when this run has no model).
                if (modelWorkAllowed) {
                    setTimeout(async () => {
                        try {
                            await this.communityClustering.clusterAndSummarize();
                        } catch (e) {
                            this.context.logger.appendLine(`[Warn] Community clustering failed: ${e}`);
                        }
                    }, 10000);
                }
            } catch (e) {
                this.context.logger.appendLine(`[Error] PageRank graph building failed: ${e}`);
            }

            if (pendingChunks > 0) {
                this.context.logger.appendLine(`[Info] ${pendingChunks} chunk(s) are searchable by keyword and wait for their embeddings (added later without re-parsing).`);
            }

            log.stageComplete('vector_indexing', { total: totalChunks });
            this.context.logger.appendLine(`[Info] Logical units indexed: ${logicalDiagnostics.total}. Roles=${formatCounts(logicalDiagnostics.roles)} Types=${formatCounts(logicalDiagnostics.types)} Parse=${formatCounts(logicalDiagnostics.parseStatus)} Methods=${formatCounts(logicalDiagnostics.extractionMethods)}`);
            log.artifactWritten({ artifactName: 'symbols.json', stats: { symbols: this.symbolIndex.getStats().totalSymbols } });

            // Output true post-index stats directly from the store to confirm health
            const vectorChunkCount = await this.store.getChunkCount();
            const finalChunkCount = await this.bm25Store.getChunkCount();
            const finalFilePaths = await this.chunkedFilePaths();
            const symStats = this.symbolIndex.getStats();
            const embeddingModel = getProfile().embeddingModel;
            this.lastDiagnostics = {
                logicalUnitCount: logicalDiagnostics.total,
                factCount: totalFacts,
                chunkCount: finalChunkCount,
                fileCount: finalFilePaths.length,
                truncated,
                totalDiscovered
            };
            await saveMeta(this.repoguideDir, {
                lastFullIndexAt: new Date().toISOString(),
                lastSyncAt: new Date().toISOString(),
                chunkCount: finalChunkCount,
                fileCount: finalFilePaths.length,
                embeddingModel,
                truncated,
                totalDiscovered,
                embeddings: vectorChunkCount > 0 ? 'on' : 'off',
                pendingEmbeddings: this.pendingStore.count()
            });
            this.context.logger.appendLine(`[Info] Full index complete: ${totalChunks} chunks indexed, ${totalChunks - pendingChunks} with embeddings, ${pendingChunks} waiting for embeddings.`);
            this.context.logger.appendLine(`[Info] Index Health Check: Store contains exactly ${finalChunkCount} chunks (${vectorChunkCount} with vectors). Symbols map tracked ${symStats.totalSymbols} symbols across ${symStats.totalFiles} files.`);

            if (this.comprehensionJobRunner) {
                setTimeout(() => {
                    this.comprehensionJobRunner!.run(this.workspaceRoot)
                        .catch(e => this.context.logger.appendLine(`[Warn] Comprehension error: ${e}`));
                }, 5000);
            }

            // Run file annotations in background after indexing
            // Collect files that need annotation based on hash changes
            const filesToAnnotate: Array<{ filePath: string; content: string }> = [];
            for (const fp of filePaths) {
                try {
                    const content = await fs.promises.readFile(fp, 'utf-8');
                    if (this.hashTracker.hasChanged(fp, content)) {
                        filesToAnnotate.push({ filePath: fp, content });
                    }
                } catch { /* skip unreadable files */ }
            }

            if (filesToAnnotate.length > 0 && modelWorkAllowed) {
                this.context.logger.appendLine(`[Info] Queuing ${filesToAnnotate.length} files for annotation...`);
                // Run in background, don't block indexing
                this.setIsAnnotating(true);
                setTimeout(async () => {
                    try {
                        await this.annotationEngine.annotateFiles(filesToAnnotate, 3);
                        // Update hashes for all annotated files
                        for (const f of filesToAnnotate) {
                            this.hashTracker.updateHash(f.filePath, f.content);
                        }
                        await this.hashTracker.save();
                        this.context.logger.appendLine(`[Info] Annotation complete: ${filesToAnnotate.length} files annotated.`);
                    } catch (e) {
                        this.context.logger.appendLine(`[Warn] Background annotation error: ${e}`);
                    } finally {
                        this.setIsAnnotating(false);
                    }
                }, 2000);
            }

            if (this.qaGenerator && modelWorkAllowed) {
                setTimeout(() => {
                    this.qaGenerator!.generateAll(this.workspaceRoot).catch(e =>
                        this.context.logger.appendLine(`[Warn] Q&A pre-generation error: ${e}`)
                    );
                }, 30000);
            }
        } finally {
            this.indexingProgress = null;
            this.setIsIndexing(false);
        }
    }

    /**
     * Incrementally indexes all files that have changed or are new,
     * and deletes files that are removed, based on the manifest.
     */
    async reindexChanged(): Promise<void> {
        if (this.isIndexing) {
            this.context.logger.appendLine('[Warn] Incremental index skipped -- already indexing.');
            return;
        }

        this.setIsIndexing(true);
        this.statusBar.setIndexing();
        const log = this.context.logger;
        log.info('Starting incremental re-index...');

        try {
            await this.manifestStore.init();
            const excludePatterns = this.context.getConfig<string[]>('excludePatterns', DEFAULT_EXCLUDE_PATTERNS);
            const maxIndexedFiles = this.context.getConfig<number>('maxIndexedFiles', DEFAULT_MAX_FILES);
            const { filePaths, truncated, totalDiscovered } = await walkFiles(this.workspaceRoot, excludePatterns, maxIndexedFiles);
            if (truncated) {
                this.context.logger.appendLine(`[Warn] Index budget reached: reconciling ${filePaths.length} of ${totalDiscovered} discovered files. Set repoguide.maxIndexedFiles to raise the cap.`);
            }
            this.lastDiagnostics.truncated = truncated;
            this.lastDiagnostics.totalDiscovered = totalDiscovered;
            const currentFiles = new Set<string>();

            // 1a. Scan phase (parallelized): decide which files changed. Read-only
            // aside from per-key manifest refreshes, so safe under concurrency --
            // unlike incrementalUpdate() below, nothing here touches the shared
            // isIndexing reentrancy flag.
            const filesNeedingUpdate: string[] = [];
            const configuredConcurrency = this.context.getConfig<number>('indexingConcurrency', 0);
            const scanConcurrency = Math.max(1, configuredConcurrency > 0 ? configuredConcurrency : Math.min(os.cpus().length, 4));
            let nextScanIndex = 0;
            let scannedCount = 0;

            const scanFile = async (filePath: string): Promise<void> => {
                const relPath = this.toRepoRelativePath(filePath);
                currentFiles.add(relPath);
                try {
                    const stat = await fs.promises.stat(filePath);
                    const manifestEntry = this.manifestStore.getEntry(relPath);

                    let needsUpdate = false;
                    if (!manifestEntry) {
                        needsUpdate = true; // new file
                    } else if (stat.mtimeMs !== manifestEntry.mtimeMs || stat.size !== manifestEntry.size) {
                        // Check content hash to be sure
                        const content = await fs.promises.readFile(filePath, 'utf-8');
                        const hash = hashFileContent(content);
                        if (hash !== manifestEntry.contentHash) {
                            needsUpdate = true;
                        } else {
                            // Update manifest mtime to match even though content didn't change
                            manifestEntry.mtimeMs = stat.mtimeMs;
                            this.manifestStore.setEntry(relPath, manifestEntry);
                        }
                    }

                    if (needsUpdate) {
                        filesNeedingUpdate.push(filePath);
                    }
                } catch (e) {
                    log.error(`Error checking file ${filePath}: ${e}`);
                }
            };

            const scanWorker = async (): Promise<void> => {
                while (nextScanIndex < filePaths.length) {
                    const filePath = filePaths[nextScanIndex++];
                    await scanFile(filePath);
                    scannedCount++;
                    this.recordIndexingProgress(scannedCount, filePaths.length);
                    this.statusBar.setIndexingProgress(scannedCount, filePaths.length);
                }
            };

            const scanWorkerCount = Math.min(scanConcurrency, filePaths.length);
            await Promise.all(Array.from({ length: scanWorkerCount }, () => scanWorker()));

            // 1b. Apply updates sequentially. incrementalUpdate() toggles the shared
            // isIndexing flag as a reentrancy guard against file-watcher-triggered
            // updates firing mid-sweep; running these concurrently would race that flag.
            for (const filePath of filesNeedingUpdate) {
                const relPath = this.toRepoRelativePath(filePath);
                log.info(`Incrementally updating: ${relPath}`);
                this.setIsIndexing(false);
                await this.incrementalUpdate(filePath);
                this.setIsIndexing(true);
            }

            // 2. Process deleted files
            const allManifestPaths = this.manifestStore.getAllPaths();
            for (const relPath of allManifestPaths) {
                if (!currentFiles.has(relPath)) {
                    log.info(`Deleting removed file: ${relPath}`);
                    const filePath = path.join(this.workspaceRoot, relPath);
                    this.setIsIndexing(false);
                    await this.deleteFile(filePath);
                    this.setIsIndexing(true);
                }
            }

            await this.manifestStore.save();
        } finally {
            this.indexingProgress = null;
            this.setIsIndexing(false);
            this.statusBar.setReady(await this.store.getChunkCount());
        }
    }

    /**
     * Incrementally updates the index for a single file.
     * Compares new chunks against existing ones by hash to avoid
     * unnecessary embedding calls:
     *   - Unchanged chunks (same id, same hash) -> skip
     *   - Changed chunks (same id, different hash) -> delete old, embed and insert new
     *   - New chunks (id not in store) -> embed and insert
     *   - Removed chunks (id in store but not in new parse) -> delete
     *
     * Also updates the file-level hash cache for git watcher.
     */
    async incrementalUpdate(filePath: string): Promise<void> {
        // Serialised with the embedding backfill (T-019), so a chunk this update removes can
        // never be re-inserted with a vector by a backfill batch that read it a moment earlier.
        return this.withChunkLock(() => this.incrementalUpdateLocked(filePath));
    }

    private async incrementalUpdateLocked(filePath: string): Promise<void> {
        if (this.isIndexing) {
            this.context.logger.appendLine(`[Info] Incremental update deferred for ${filePath} — full index in progress.`);
            return;
        }
        while (this.activeUpdates.has(filePath)) {
            await new Promise(r => setTimeout(r, 100));
        }

        this.activeUpdates.add(filePath);
        try {
            await this.bm25Store.init();
            await this.storagePipeline.init(this.workspaceRoot);
            // await this.factStore.init(this.workspaceRoot);
            await this.pageRankGraphBuilder.init();
            await this.pendingStore.init();
            // T-019: decided per update (the probe is cached for a minute), so an index built
            // without a model keeps working model-free, and one built with a model degrades
            // instead of dropping chunks if the model has gone away since.
            const embeddingDecision = await decideEmbeddings(this.context);
            const embedNow = embeddingDecision.enabled;
            // Existing chunks for this file: the ones with vectors (Lance) and the ones still
            // waiting for them (pending list). Both are in the chunk BM25 store.
            const existingChunks: PendingChunk[] = [
                ...(await this.store.getChunksByFile(filePath)),
                ...this.pendingStore.getChunksByFile(filePath)
            ];
            const existingMap = new Map<string, PendingChunk>();
            for (const chunk of existingChunks) {
                existingMap.set(chunk.id, chunk);
            }

            // Try to read and parse the current file content
            let rawContent = '';
            let content = '';
            let language: string | null = null;
            try {
                rawContent = await fs.promises.readFile(filePath, 'utf-8');
                language = detectLanguage(filePath);
                // Redact .env value sides before this content can reach an
                // embedding call, an LLM prompt, or any on-disk store -- see
                // dotenvRedactor.ts. rawContent is kept ONLY for change-detection
                // hashing below (setFileHash/manifestStore).
                content = language === 'dotenv' ? redactDotenvContent(rawContent) : rawContent;
            } catch (e) {
                // File might have been deleted between the event and now
            }

            if (!language) {
                // File is not parseable or does not exist -- remove all chunks
                if (existingChunks.length > 0) {
                    await this.store.deleteChunksByFile(filePath);
                    await this.bm25Store.deleteChunksByIds(existingChunks.map(c => c.id));
                    this.pendingStore.deleteByFile(filePath);
                    await this.pendingStore.save();
                }
                const relPath = this.toRepoRelativePath(filePath);
                await this.storagePipeline.deleteFile(relPath);
                // await this.factStore.deleteFile(relPath);
                await this.pageRankGraphBuilder.removeFile(filePath);
                if (embedNow && isAdrFilePath(filePath, this.workspaceRoot)) {
                    const ingester = await this.getAdrIngester();
                    await ingester.processDelete(filePath, 'local-repo', this.workspaceRoot);
                }
                deleteFileHash(filePath);
                this.manifestStore.removeEntry(relPath);
                await this.manifestStore.save();
                await this.writeEmbeddingStateToMeta();
                await updateSyncTime(this.repoguideDir);
                const allPaths = await this.chunkedFilePaths();
                await this.pageRankGraphBuilder.buildGraph(allPaths);
                this.statusBar.setSynced();
                return;
            }

            const stat = await fs.promises.stat(filePath);
            const rawChunks = astChunk(filePath, content, language, this.context.logger);
            const logicalUnits = await this.extractionCoordinator.extractFile(filePath, content, this.workspaceRoot);

            if (logicalUnits.length > 0) {
                const fileFacts: FactRecord[] = [];
                for (const u of logicalUnits) {
                    fileFacts.push(...extractFacts(u));
                }
                await this.storagePipeline.upsertUnits(logicalUnits);
                await this.storagePipeline.upsertFacts(fileFacts);
            } else {
                await this.storagePipeline.deleteFile(this.toRepoRelativePath(filePath));
                // await this.factStore.deleteFile(this.toRepoRelativePath(filePath));
            }
            if (embedNow && isAdrFilePath(filePath, this.workspaceRoot)) {
                const ingester = await this.getAdrIngester();
                await ingester.processFile(filePath, content, 'local-repo', this.workspaceRoot);
            }
            const newCodeChunks: CodeChunk[] = [];
            const newTextOnlyChunks: PendingChunk[] = [];
            const idsSeen = new Set<string>();

            this.symbolIndex.removeSymbolsByFile(filePath);
            const symbols = extractSymbols(filePath, content, language);
            if (symbols.length > 0) {
                this.symbolIndex.addSymbols(symbols);
            }

            for (const chunk of rawChunks) {
                if (chunk.text.trim().length < MIN_CHUNK_CHARS) {
                    continue;
                }
                const id = chunkId(filePath, chunk.startLine, hashText(chunk.text));
                const hash = hashText(chunk.text);
                idsSeen.add(id);

                const existing = existingMap.get(id);
                if (existing) {
                    if (existing.hash === hash) {
                        // Chunk unchanged -- skip entirely (no embedding needed)
                        continue;
                    }
                    // Chunk changed -- delete old version
                    await this.store.deleteChunkById(id);
                    await this.bm25Store.deleteChunkById(id);
                    this.pendingStore.deleteByIds([id]);
                }
                // New or changed chunk: embed it, or (no model, or the model failed) keep it
                // searchable by keyword and pending its vector (T-019).
                const row: PendingChunk = {
                    id, filePath, language,
                    startLine: chunk.startLine, endLine: chunk.endLine,
                    text: chunk.text, hash
                };
                if (!embedNow) {
                    newTextOnlyChunks.push(row);
                    continue;
                }
                try {
                    const vector = await embedText(this.context, chunk.text);
                    newCodeChunks.push({ ...row, vector });
                } catch (e) {
                    this.context.logger.appendLine(`[Error] Embedding ${existing ? 'changed' : 'new'} chunk ${filePath}:${chunk.startLine}: ${e}`);
                    newTextOnlyChunks.push(row);
                }
            }

            // Remove chunks that no longer exist in the parsed output
            const toDeleteIds: string[] = [];
            for (const existingId of existingMap.keys()) {
                if (!idsSeen.has(existingId)) {
                    await this.store.deleteChunkById(existingId);
                    toDeleteIds.push(existingId);
                }
            }
            if (toDeleteIds.length > 0) {
                await this.bm25Store.deleteChunksByIds(toDeleteIds);
                this.pendingStore.deleteByIds(toDeleteIds);
            }

            // Insert all new/changed chunks in one batch
            try {
                if (newCodeChunks.length > 0) {
                    await this.store.insertChunks(newCodeChunks);
                    await this.bm25Store.insertChunks(newCodeChunks);
                }
                if (newTextOnlyChunks.length > 0) {
                    await this.bm25Store.insertChunks(newTextOnlyChunks.map(c => ({ ...c, vector: [] })));
                    this.pendingStore.add(newTextOnlyChunks);
                }
            } catch (e) {
                this.context.logger.appendLine(`[Error] Incremental insert for ${filePath}: ${e}`);
            }
            await this.pendingStore.save();
            await this.writeEmbeddingStateToMeta();

            // Update file-level hash for git watcher
            setFileHash(filePath, hashFileContent(rawContent));

            await this.symbolIndex.save(this.repoguideDir);
            
            await this.pageRankGraphBuilder.updateFile(filePath, content, language);
            const allPaths = await this.chunkedFilePaths();
            await this.pageRankGraphBuilder.buildGraph(allPaths);
            
            if (embedNow) {
                setTimeout(async () => {
                    try {
                        await this.communityClustering.clusterAndSummarize();
                    } catch (e) {
                        this.context.logger.appendLine(`[Warn] Community clustering failed: ${e}`);
                    }
                }, 5000);
            }

            this.context.logger.appendLine(
                `[Info] Symbol index saved: ${this.symbolIndex.getStats().totalSymbols} symbols.`
            );
            if (this.comprehensionEngine) {
                await this.comprehensionEngine.handleFileChange(filePath);
            }

            // Annotate file if its hash changed (needs the LLM; T-019: not without a model)
            if (embedNow && this.hashTracker.hasChanged(filePath, content)) {
                try {
                    await this.annotationEngine.annotateFile(filePath, content);
                    this.hashTracker.updateHash(filePath, content);
                    await this.hashTracker.save();
                } catch (e) {
                    this.context.logger.appendLine(`[Warn] Annotation failed for ${filePath}: ${e}`);
                }
            }

            const relPath = this.toRepoRelativePath(filePath);
            this.manifestStore.setEntry(relPath, {
                relativePath: relPath,
                size: stat.size,
                mtimeMs: stat.mtimeMs,
                contentHash: hashFileContent(rawContent),
                indexedAt: new Date().toISOString(),
                language,
                role: logicalUnits.length > 0 ? logicalUnits[0].role : 'unknown',
                unitCount: logicalUnits.length,
                factCount: 0,
                parseDiagnostics: []
            });
            await this.manifestStore.save();

            await updateSyncTime(this.repoguideDir);
            this.statusBar.setSynced();
        } catch (e) {
            this.context.logger.appendLine(`[Error] Incremental update failed for ${filePath}: ${e}`);
        } finally {
            this.activeUpdates.delete(filePath);
        }
    }

    /**
     * Removes all chunks for a file path from the store.
     * Used by watchers when a file is deleted.
     */
    async deleteFile(filePath: string): Promise<void> {
        return this.withChunkLock(() => this.deleteFileLocked(filePath));
    }

    private async deleteFileLocked(filePath: string): Promise<void> {
        if (this.isIndexing) {
            this.context.logger.appendLine(`[Info] Delete deferred for ${filePath} — full index in progress.`);
            return;
        }
        try {
            await this.bm25Store.init();
            await this.storagePipeline.init(this.workspaceRoot);
            await this.pageRankGraphBuilder.init();
            await this.pendingStore.init();
            const modelFree = !(await decideEmbeddings(this.context)).enabled;
            const existingChunks: PendingChunk[] = [
                ...(await this.store.getChunksByFile(filePath)),
                ...this.pendingStore.getChunksByFile(filePath)
            ];
            await this.store.deleteChunksByFile(filePath);
            this.pendingStore.deleteByFile(filePath);
            await this.pendingStore.save();
            const relPath = this.toRepoRelativePath(filePath);
            await this.storagePipeline.deleteFile(relPath);
            if (existingChunks.length > 0) {
                await this.bm25Store.deleteChunksByIds(existingChunks.map(c => c.id));
            }
            await this.writeEmbeddingStateToMeta();
            if (!modelFree && isAdrFilePath(filePath, this.workspaceRoot)) {
                const ingester = await this.getAdrIngester();
                await ingester.processDelete(filePath, 'local-repo', this.workspaceRoot);
            }
            deleteFileHash(filePath);
            this.manifestStore.removeEntry(relPath);
            await this.manifestStore.save();
            
            this.symbolIndex.removeSymbolsByFile(filePath);
            await this.symbolIndex.save(this.repoguideDir);
            
            await this.pageRankGraphBuilder.removeFile(filePath);
            const allPaths = await this.chunkedFilePaths();
            await this.pageRankGraphBuilder.buildGraph(allPaths);
            
            if (!modelFree) {
                setTimeout(async () => {
                    try {
                        await this.communityClustering.clusterAndSummarize();
                    } catch (e) {
                        this.context.logger.appendLine(`[Warn] Community clustering failed: ${e}`);
                    }
                }, 5000);
            }
            
            if (this.comprehensionEngine) {
                await this.comprehensionEngine.handleFileChange(filePath);
            }

            // Remove annotation hash tracking for deleted file
            this.hashTracker.removeFile(filePath);
            await this.hashTracker.save();

            await updateSyncTime(this.repoguideDir);
            this.statusBar.setSynced();
        } catch (e) {
            this.context.logger.appendLine(`[Error] Failed to delete chunks for ${filePath}: ${e}`);
        }
    }

    private withChunkLock<T>(fn: () => Promise<T>): Promise<T> {
        const run = this.chunkWriteChain.then(fn, fn);
        this.chunkWriteChain = run.catch(() => undefined);
        return run;
    }

    /**
     * Files that have chunks, with or without vectors. Before T-019 this was the vector store's
     * file list, which is empty for an index built without a model.
     */
    async getIndexedFilePaths(): Promise<string[]> {
        await this.pendingStore.init();
        return this.chunkedFilePaths();
    }

    private async chunkedFilePaths(): Promise<string[]> {
        const paths = new Set(await this.store.getAllFilePaths());
        for (const c of this.pendingStore.all()) {
            paths.add(c.filePath);
        }
        return Array.from(paths);
    }

    /**
     * Every indexed chunk, with its vector when it has one (T-019): consumers that read chunk
     * text (the artifact dependency graph) see the same chunks with or without a model.
     */
    async getAllChunkRows(): Promise<CodeChunk[]> {
        await this.pendingStore.init();
        const embedded = await this.store.getAllChunks();
        const seen = new Set(embedded.map(c => c.id));
        return [...embedded, ...this.pendingStore.all().filter(c => !seen.has(c.id)).map(c => ({ ...c, vector: [] }))];
    }

    /** Number of chunks that are searchable by keyword but still wait for an embedding. */
    getPendingEmbeddingCount(): number {
        return this.pendingStore.count();
    }

    private async writeEmbeddingStateToMeta(): Promise<void> {
        const meta = await loadMeta(this.repoguideDir);
        if (!meta) {
            return;
        }
        meta.embeddings = (await this.store.getChunkCount()) > 0 ? 'on' : 'off';
        meta.pendingEmbeddings = this.pendingStore.count();
        meta.chunkCount = await this.bm25Store.getChunkCount();
        await saveMeta(this.repoguideDir, meta);
    }

    /**
     * The lazy embedding upgrade (T-019). Embeds the chunks an index built without a model left
     * pending, straight from the pending list: nothing is re-read or re-parsed. Runs when a
     * model has become available (checked fresh, not from the cache); stops at the first failure
     * and leaves the rest pending. Safe to call often: it returns at once when nothing is
     * pending, when embeddings are turned off, during a full index, or while already running.
     */
    async fillPendingEmbeddings(trigger: string): Promise<{ status: 'done' | 'nothing-pending' | 'unavailable' | 'busy' | 'stopped'; embedded: number; remaining: number }> {
        if (this.isIndexing || this.embeddingBackfillRunning) {
            return { status: 'busy', embedded: 0, remaining: this.pendingStore.count() };
        }
        this.embeddingBackfillRunning = true;
        let embedded = 0;
        try {
            await this.pendingStore.init();
            if (this.pendingStore.count() === 0) {
                return { status: 'nothing-pending', embedded, remaining: 0 };
            }
            if (resolveEmbeddingSetting(this.context) === 'off') {
                return { status: 'unavailable', embedded, remaining: this.pendingStore.count() };
            }
            const probe = await probeEmbeddings(this.context, true);
            if (!probe.available) {
                return { status: 'unavailable', embedded, remaining: this.pendingStore.count() };
            }
            this.context.logger.appendLine(`[Info] Adding embeddings to ${this.pendingStore.count()} chunk(s) indexed without a model (trigger: ${trigger}). No file is re-parsed.`);
            const BATCH = 32;
            const SAVE_EVERY = 512;
            let lastSavedAt = 0;
            let stopped = false;
            while (!stopped && !this.embeddingBackfillCancelled) {
                const batch = this.pendingStore.all().slice(0, BATCH);
                if (batch.length === 0) {
                    break;
                }
                const withVectors: CodeChunk[] = [];
                for (const c of batch) {
                    try {
                        withVectors.push({ ...c, vector: await embedText(this.context, c.text) });
                    } catch (e) {
                        this.context.logger.appendLine(`[Warn] Embedding backfill stopped: ${e}. ${this.pendingStore.count()} chunk(s) stay pending and searchable by keyword.`);
                        stopped = true;
                        break;
                    }
                }
                await this.withChunkLock(async () => {
                    // A concurrent incremental update may have removed some of these chunks.
                    const stillPending = withVectors.filter(c => this.pendingStore.has(c.id));
                    if (stillPending.length > 0) {
                        await this.store.insertChunks(stillPending);
                    }
                    this.pendingStore.deleteByIds(withVectors.map(c => c.id));
                    embedded += stillPending.length;
                    // The whole list is rewritten on save, so not after every batch. A crash
                    // between saves can leave up to SAVE_EVERY chunks both embedded and listed
                    // as pending; the next backfill would then add a second vector row for them.
                    if (embedded - lastSavedAt >= SAVE_EVERY) {
                        await this.pendingStore.save();
                        lastSavedAt = embedded;
                    }
                });
            }
            await this.withChunkLock(() => this.pendingStore.save());
            await this.writeEmbeddingStateToMeta();
            const remaining = this.pendingStore.count();
            this.context.logger.appendLine(`[Info] Embedding backfill: ${embedded} chunk(s) embedded, ${remaining} still pending.`);
            return { status: stopped ? 'stopped' : 'done', embedded, remaining };
        } finally {
            this.embeddingBackfillRunning = false;
            this.embeddingBackfillCancelled = false;
        }
    }

    private toRepoRelativePath(filePath: string): string {
        const absolutePath = path.isAbsolute(filePath)
            ? filePath
            : path.join(this.workspaceRoot, filePath);
        return path.relative(this.workspaceRoot, absolutePath).replace(/\\/g, '/');
    }
}

function createLogicalUnitDiagnostics(): {
    total: number;
    roles: Record<string, number>;
    types: Record<string, number>;
    parseStatus: Record<string, number>;
    extractionMethods: Record<string, number>;
} {
    return {
        total: 0,
        roles: {},
        types: {},
        parseStatus: {},
        extractionMethods: {}
    };
}

function updateLogicalUnitDiagnostics(
    diagnostics: ReturnType<typeof createLogicalUnitDiagnostics>,
    units: LogicalUnit[]
): void {
    diagnostics.total += units.length;
    for (const unit of units) {
        increment(diagnostics.roles, unit.role);
        increment(diagnostics.types, unit.type);
        increment(diagnostics.parseStatus, unit.parseStatus);
        increment(diagnostics.extractionMethods, unit.extractionMethod);
    }
}

function increment(counts: Record<string, number>, key: string): void {
    counts[key] = (counts[key] ?? 0) + 1;
}

function formatCounts(counts: Record<string, number>): string {
    return Object.entries(counts)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => `${key}:${value}`)
        .join(',');
}
