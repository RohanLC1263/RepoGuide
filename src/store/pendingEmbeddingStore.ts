import * as fs from 'fs';
import * as path from 'path';
import { CodeChunk } from './storeTypes';

/** A code chunk waiting for its embedding: everything LanceDB needs except the vector. */
export type PendingChunk = Omit<CodeChunk, 'vector'>;

const FILE_NAME = 'pending_embeddings.json';
const REBUILD_FILE_NAME = 'pending_embeddings.rebuild.json';

/**
 * Chunks indexed without an embedding (model-free mode, T-019). They are already searchable
 * by keyword through the chunk BM25 store; this list is what the lazy upgrade
 * (`IndexManager.fillPendingEmbeddings`) embeds later, so unchanged files are never re-parsed.
 *
 * Follows the same staged-rebuild contract as LanceStore and Bm25Store: a full re-index
 * writes a separate file that replaces the live one only on commit, so an aborted re-index
 * leaves the previous list in place.
 */
export class PendingEmbeddingStore {
    private chunks = new Map<string, PendingChunk>();
    private rebuilding = false;

    constructor(private readonly repoguideDir: string) {}

    private livePath(): string {
        return path.join(this.repoguideDir, FILE_NAME);
    }

    private rebuildPath(): string {
        return path.join(this.repoguideDir, REBUILD_FILE_NAME);
    }

    /** Loads the live list. Idempotent; a missing or unreadable file means nothing is pending. */
    async init(): Promise<void> {
        if (this.rebuilding) {
            return;
        }
        this.chunks = new Map();
        try {
            const rows = JSON.parse(await fs.promises.readFile(this.livePath(), 'utf8')) as PendingChunk[];
            for (const row of rows) {
                this.chunks.set(row.id, row);
            }
        } catch {
            // No pending chunks.
        }
    }

    has(id: string): boolean {
        return this.chunks.has(id);
    }

    count(): number {
        return this.chunks.size;
    }

    all(): PendingChunk[] {
        return Array.from(this.chunks.values());
    }

    getChunksByFile(filePath: string): PendingChunk[] {
        return this.all().filter(c => c.filePath === filePath);
    }

    add(chunks: PendingChunk[]): void {
        for (const c of chunks) {
            const { vector: _vector, ...row } = c as CodeChunk;
            this.chunks.set(row.id, row);
        }
    }

    deleteByIds(ids: Iterable<string>): void {
        for (const id of ids) {
            this.chunks.delete(id);
        }
    }

    deleteByFile(filePath: string): void {
        for (const [id, c] of this.chunks) {
            if (c.filePath === filePath) {
                this.chunks.delete(id);
            }
        }
    }

    async save(): Promise<void> {
        const target = this.rebuilding ? this.rebuildPath() : this.livePath();
        await fs.promises.mkdir(this.repoguideDir, { recursive: true });
        if (this.chunks.size === 0 && !this.rebuilding) {
            await fs.promises.rm(target, { force: true });
            return;
        }
        const tmp = `${target}.tmp`;
        await fs.promises.writeFile(tmp, JSON.stringify(this.all()), 'utf8');
        await fs.promises.rename(tmp, target);
    }

    /** Starts a staged rebuild: writes go to a separate file until commitRebuild(). */
    async beginRebuild(): Promise<void> {
        this.rebuilding = true;
        this.chunks = new Map();
        await fs.promises.rm(this.rebuildPath(), { force: true });
    }

    async commitRebuild(): Promise<void> {
        if (!this.rebuilding) {
            return;
        }
        await this.save();
        this.rebuilding = false;
        if (this.chunks.size === 0) {
            await fs.promises.rm(this.rebuildPath(), { force: true });
            await fs.promises.rm(this.livePath(), { force: true });
        } else {
            await fs.promises.rename(this.rebuildPath(), this.livePath());
        }
    }

    async abortRebuild(): Promise<void> {
        if (!this.rebuilding) {
            return;
        }
        this.rebuilding = false;
        await fs.promises.rm(this.rebuildPath(), { force: true });
        await this.init();
    }
}
