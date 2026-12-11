import * as fs from 'fs';
import * as path from 'path';
import { RepositoryContext } from '../context/repositoryContext';
import { embedText } from '../ollama/embedder';

/**
 * Model-free index mode (T-019, T-016 F-02).
 *
 * `repoguide.embeddings` (or the `REPOGUIDE_EMBEDDINGS` environment variable, which the MCP
 * server, the eval CLI's `--embeddings` flag and a future `repoguide index` CLI use, because
 * their hosts have no VS Code settings):
 *   - `auto` (default): probe the embedding model once per index run; use embeddings when it
 *     answers, otherwise index without them and say so once.
 *   - `on`: always embed; an unreachable model fails the run (the pre-T-019 behaviour).
 *   - `off`: never call a model while indexing.
 *
 * Without embeddings an index is still complete for everything deterministic: logical units,
 * facts, symbols, the program and call graphs, chunk keyword (BM25) search and git history.
 * Chunks wait in the pending list (`pendingEmbeddingStore.ts`) and get their vectors later
 * without re-parsing (`IndexManager.fillPendingEmbeddings`). Model-free indexing also starts
 * no other model work: file annotations, community summaries, Q&A pre-generation and ADR
 * memory ingestion all need a model.
 */
export type EmbeddingSetting = 'auto' | 'on' | 'off';

export const EMBEDDING_SETTING_ENV = 'REPOGUIDE_EMBEDDINGS';

/** The status text every retrieval route uses when it cannot search by meaning. */
export const SEMANTIC_SEARCH_UNAVAILABLE =
    'Semantic search unavailable (no embedding model). Keyword, symbol and structure search were used instead.';

export function parseEmbeddingSetting(value: unknown): EmbeddingSetting | undefined {
    const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
    return v === 'auto' || v === 'on' || v === 'off' ? v : undefined;
}

export function resolveEmbeddingSetting(context: Pick<RepositoryContext, 'getConfig'>): EmbeddingSetting {
    return parseEmbeddingSetting(process.env[EMBEDDING_SETTING_ENV])
        ?? parseEmbeddingSetting(context.getConfig<string>('embeddings', 'auto'))
        ?? 'auto';
}

export interface EmbeddingProbeResult {
    available: boolean;
    reason?: string;
}

const PROBE_TIMEOUT_MS = 3000;
const PROBE_CACHE_MS = 60_000;
let cachedProbe: { result: EmbeddingProbeResult; at: number } | null = null;

/** Test hook: forget the cached probe. */
export function resetEmbeddingProbeCache(): void {
    cachedProbe = null;
}

/**
 * One small embedding request, bounded to 3 s, cached for a minute so an incremental update
 * after every save does not pay for it each time. `fresh` bypasses the cache (the lazy upgrade
 * uses it, because "a model became available" is exactly what it is checking).
 */
export async function probeEmbeddings(context: RepositoryContext, fresh = false): Promise<EmbeddingProbeResult> {
    if (!fresh && cachedProbe && Date.now() - cachedProbe.at < PROBE_CACHE_MS) {
        return cachedProbe.result;
    }
    let result: EmbeddingProbeResult;
    try {
        await Promise.race([
            embedText(context, 'repoguide embedding probe'),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`no answer within ${PROBE_TIMEOUT_MS} ms`)), PROBE_TIMEOUT_MS))
        ]);
        result = { available: true };
    } catch (e) {
        result = { available: false, reason: e instanceof Error ? e.message : String(e) };
    }
    cachedProbe = { result, at: Date.now() };
    return result;
}

/** Decides whether this run embeds. `on` never probes: it embeds and fails loudly if it cannot. */
export async function decideEmbeddings(context: RepositoryContext): Promise<{ enabled: boolean; setting: EmbeddingSetting; reason?: string }> {
    const setting = resolveEmbeddingSetting(context);
    if (setting === 'off') {
        return { enabled: false, setting, reason: 'embeddings are turned off (repoguide.embeddings = off)' };
    }
    if (setting === 'on') {
        return { enabled: true, setting };
    }
    const probe = await probeEmbeddings(context);
    return probe.available
        ? { enabled: true, setting }
        : { enabled: false, setting, reason: `the embedding model did not answer (${probe.reason})` };
}

/** What `meta.json` says about the index's vectors. Missing fields mean an index built before T-019, which always embedded. */
export interface IndexEmbeddingState {
    /** False when the index was built (or last updated) without embeddings. */
    embeddings: boolean;
    pendingEmbeddings: number;
}

export function readIndexEmbeddingState(repoguideDir: string): IndexEmbeddingState {
    try {
        const meta = JSON.parse(fs.readFileSync(path.join(repoguideDir, 'meta.json'), 'utf8'));
        return {
            embeddings: meta.embeddings !== 'off',
            pendingEmbeddings: typeof meta.pendingEmbeddings === 'number' ? meta.pendingEmbeddings : 0
        };
    } catch {
        return { embeddings: true, pendingEmbeddings: 0 };
    }
}

/** The one plain message shown when indexing runs without a model (T-019 scope 5). */
export function describeModelFreeIndex(embeddingModel: string): string {
    return 'RepoGuide indexed this project without a local model. Search by name and keyword, symbols, facts, '
        + 'callers and callees, and git history work now. Search by meaning and answers written by RepoGuide '
        + `need Ollama: install it, run "ollama pull ${embeddingModel}", and RepoGuide adds the missing parts `
        + 'by itself without re-reading unchanged files.';
}
