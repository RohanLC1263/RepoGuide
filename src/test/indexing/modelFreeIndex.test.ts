import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { IndexManager } from '../../indexing/indexManager';
import { SymbolIndex } from '../../indexing/symbolIndex';
import { RepositoryContext } from '../../context/repositoryContext';
import { LanceStore } from '../../store/lanceStore';
import { loadMeta } from '../../store/indexMeta';
import { PendingEmbeddingStore } from '../../store/pendingEmbeddingStore';
import { ensureRepoguideDirIgnored } from '../../store/repoguideDirIgnore';
import { buildRepositoryReadinessReport } from '../../preparation/repositoryReadiness';
import {
    EMBEDDING_SETTING_ENV,
    SEMANTIC_SEARCH_UNAVAILABLE,
    decideEmbeddings,
    parseEmbeddingSetting,
    readIndexEmbeddingState,
    resetEmbeddingProbeCache
} from '../../indexing/embeddingMode';
import { computeDegradedChannels } from '../../query/hybridRetrievalFusion';

/**
 * T-019 (T-016 F-02, F-13): an index built with no embedding model.
 *
 * The end-to-end tests run the real IndexManager.forceFullReindex() on a small temporary repo
 * with a real LanceStore and `fetch` replaced by a counter, so "no model call" is measured,
 * not assumed: every embedding and LLM request in this codebase goes through global fetch.
 */

function stubContext(root: string, logs: string[]): RepositoryContext {
    return {
        workspaceRoot: root,
        getConfig: (_key: string, defaultValue?: unknown) => defaultValue as any,
        asRelativePath: (p: string) => path.relative(root, p),
        logger: {
            appendLine: (l: string) => { logs.push(l); },
            debug: () => undefined,
            info: (l: string) => { logs.push(l); },
            warn: (l: string) => { logs.push(l); },
            error: (l: string) => { logs.push(l); },
            stageStart: () => undefined,
            stageProgress: () => undefined,
            stageComplete: () => undefined,
            stageFailed: () => undefined,
            artifactWritten: () => undefined,
            queryLog: () => undefined,
            repairLog: () => undefined
        },
        notifyInfo: () => undefined,
        notifyWarning: () => undefined,
        notifyError: () => undefined
    } as unknown as RepositoryContext;
}

/** Windows keeps the SQLite/Lance files open after a test; leftover temp dirs are harmless. */
function cleanup(dir: string): void {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* handles still open */ }
}

const statusBar: any = new Proxy({}, { get: () => () => undefined });

const SOURCES: Record<string, string> = {
    'src/orders.ts': [
        'export interface Order { id: string; total: number }',
        '',
        'export function applyLoyaltyDiscount(order: Order, percent: number): Order {',
        '    const discounted = order.total * (1 - percent / 100);',
        '    return { ...order, total: Math.round(discounted * 100) / 100 };',
        '}',
        '',
        'export class OrderValidator {',
        '    validate(order: Order): boolean {',
        '        return order.total >= 0 && order.id.length > 0;',
        '    }',
        '}',
        ''
    ].join('\n'),
    'app/pricing.py': [
        'def compute_retail_price(cost, margin):',
        '    """Return the retail price for a cost and a margin."""',
        '    if margin < 0:',
        '        raise ValueError("margin must be positive")',
        '    return round(cost * (1 + margin), 2)',
        '',
        '',
        'class PriceBook:',
        '    def __init__(self):',
        '        self.prices = {}',
        '',
        '    def add(self, sku, price):',
        '        self.prices[sku] = price',
        ''
    ].join('\n')
};

function makeRepo(): { root: string; repoguideDir: string } {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-model-free-'));
    for (const [rel, text] of Object.entries(SOURCES)) {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), text);
    }
    return { root, repoguideDir: path.join(root, '.repoguide') };
}

interface FetchLog { calls: string[] }

function installFetch(mode: 'refuse' | 'embed'): { log: FetchLog; restore: () => void } {
    const real = globalThis.fetch;
    const log: FetchLog = { calls: [] };
    (globalThis as any).fetch = async (input: any) => {
        const url = String(input?.url ?? input);
        log.calls.push(url);
        if (mode === 'refuse') {
            throw new TypeError('fetch failed (port blocked by test)');
        }
        if (url.endsWith('/api/embeddings')) {
            return new Response(JSON.stringify({ embedding: Array.from({ length: 768 }, (_, i) => (i % 7) / 7) }), { status: 200 });
        }
        throw new TypeError(`unexpected model call in test: ${url}`);
    };
    return { log, restore: () => { (globalThis as any).fetch = real; } };
}

async function newManager(root: string, repoguideDir: string, logs: string[]): Promise<IndexManager> {
    const store = new LanceStore(repoguideDir);
    await store.init();
    return new IndexManager(store, statusBar, root, repoguideDir, stubContext(root, logs), new SymbolIndex());
}

async function withSetting<T>(setting: string | undefined, fn: () => Promise<T>): Promise<T> {
    const before = process.env[EMBEDDING_SETTING_ENV];
    if (setting === undefined) {
        delete process.env[EMBEDDING_SETTING_ENV];
    } else {
        process.env[EMBEDDING_SETTING_ENV] = setting;
    }
    resetEmbeddingProbeCache();
    try {
        return await fn();
    } finally {
        if (before === undefined) {
            delete process.env[EMBEDDING_SETTING_ENV];
        } else {
            process.env[EMBEDDING_SETTING_ENV] = before;
        }
        resetEmbeddingProbeCache();
    }
}

test('embeddings=off: full index commits with units, facts and keyword chunks, and makes NO model call', async () => {
    const { root, repoguideDir } = makeRepo();
    const logs: string[] = [];
    const fetchStub = installFetch('refuse');
    try {
        await withSetting('off', async () => {
            const im = await newManager(root, repoguideDir, logs);
            await im.forceFullReindex();
            const d = im.getDiagnostics();
            assert.ok(d.logicalUnitCount > 0, 'logical units are indexed without a model');
            assert.ok(d.factCount > 0, 'facts are indexed without a model');
            assert.ok(d.chunkCount > 0, 'chunks are indexed (keyword search) without a model');
            assert.equal(im.getPendingEmbeddingCount(), d.chunkCount, 'every chunk waits for its embedding');
            // The git watcher reconciles the workspace against this list; before T-019 it read the
            // vector store, which is empty here, so every file looked new on every git change.
            assert.deepEqual((await im.getIndexedFilePaths()).map(p => path.relative(root, p).split(path.sep).join('/')).sort(), ['app/pricing.py', 'src/orders.ts']);

            const meta = await loadMeta(repoguideDir);
            assert.equal(meta?.embeddings, 'off');
            assert.equal(meta?.pendingEmbeddings, d.chunkCount);
            assert.deepEqual(readIndexEmbeddingState(repoguideDir), { embeddings: false, pendingEmbeddings: d.chunkCount });

            const readiness = await buildRepositoryReadinessReport(root, repoguideDir);
            assert.equal(readiness.status, 'READY', `a model-free index is ready: ${readiness.diagnostics.join(' | ')}`);
        });
        assert.deepEqual(fetchStub.log.calls, [], 'no request may reach a model while indexing with embeddings off');
        assert.equal(fs.readFileSync(path.join(repoguideDir, '.gitignore'), 'utf8').split(/\r?\n/).includes('*'), true);
    } finally {
        fetchStub.restore();
        cleanup(root);
    }
});

test('embeddings=auto with the model port blocked: one probe, then a committed model-free index', async () => {
    const { root, repoguideDir } = makeRepo();
    const logs: string[] = [];
    const fetchStub = installFetch('refuse');
    try {
        await withSetting('auto', async () => {
            const im = await newManager(root, repoguideDir, logs);
            await im.forceFullReindex();
            assert.ok(im.getDiagnostics().chunkCount > 0);
            assert.equal((await loadMeta(repoguideDir))?.embeddings, 'off');
        });
        assert.ok(fetchStub.log.calls.length >= 1 && fetchStub.log.calls.every(u => u.endsWith('/api/embeddings')),
            `only the embedding probe may be attempted: ${fetchStub.log.calls.join(', ')}`);
        assert.ok(logs.some(l => l.includes('Indexing without embeddings')), 'the run says plainly that it indexed without a model');
    } finally {
        fetchStub.restore();
        cleanup(root);
    }
});

test('embeddings=on with the model port blocked: the index is refused with an embedding-specific message', async () => {
    const { root, repoguideDir } = makeRepo();
    const fetchStub = installFetch('refuse');
    try {
        await withSetting('on', async () => {
            const im = await newManager(root, repoguideDir, []);
            await assert.rejects(() => im.forceFullReindex(), /embedding model answered for none of them/);
        });
        // A run whose model never answered must not schedule LLM work (annotations start 2 s
        // after the run): before the fix this saw /api/chat calls here.
        await new Promise(r => setTimeout(r, 2500));
        assert.ok(fetchStub.log.calls.every(u => u.endsWith('/api/embeddings')), `no LLM call: ${fetchStub.log.calls.filter(u => !u.endsWith('/api/embeddings')).join(', ')}`);
    } finally {
        fetchStub.restore();
        cleanup(root);
    }
});

test('incremental update on a model-free index re-processes only the changed file and calls no model', async () => {
    const { root, repoguideDir } = makeRepo();
    const fetchStub = installFetch('refuse');
    try {
        await withSetting('off', async () => {
            const im = await newManager(root, repoguideDir, []);
            await im.forceFullReindex();
            const pendingBefore = new PendingEmbeddingStore(repoguideDir);
            await pendingBefore.init();
            const pyBefore = pendingBefore.all().filter(c => c.filePath.endsWith('pricing.py')).map(c => c.id).sort();

            const ts = path.join(root, 'src/orders.ts');
            fs.appendFileSync(ts, '\nexport function orderCount(orders: Order[]): number {\n    return orders.length;\n}\n');
            await im.incrementalUpdate(ts);

            const pendingAfter = new PendingEmbeddingStore(repoguideDir);
            await pendingAfter.init();
            const pyAfter = pendingAfter.all().filter(c => c.filePath.endsWith('pricing.py')).map(c => c.id).sort();
            assert.deepEqual(pyAfter, pyBefore, 'the unchanged file keeps exactly its chunks');
            assert.ok(pendingAfter.all().some(c => c.filePath.endsWith('orders.ts') && c.text.includes('orderCount')),
                'the changed file\'s new chunk is pending');
            assert.equal((await loadMeta(repoguideDir))?.pendingEmbeddings, pendingAfter.count());
        });
        assert.deepEqual(fetchStub.log.calls, [], 'an incremental update with embeddings off calls no model');
    } finally {
        fetchStub.restore();
        cleanup(root);
    }
});

test('lazy upgrade: fillPendingEmbeddings embeds every pending chunk from the list, without re-parsing', async () => {
    const { root, repoguideDir } = makeRepo();
    let fetchStub = installFetch('refuse');
    try {
        let chunkCount = 0;
        await withSetting('off', async () => {
            const im = await newManager(root, repoguideDir, []);
            await im.forceFullReindex();
            chunkCount = im.getDiagnostics().chunkCount;
            assert.equal((await im.fillPendingEmbeddings('test')).status, 'unavailable', 'off never backfills');
        });
        fetchStub.restore();
        fetchStub = installFetch('embed');

        // Change a source file on disk WITHOUT telling the indexer: a re-parse would pick it up;
        // the backfill must embed the stored chunk text and leave this edit for the watcher.
        fs.appendFileSync(path.join(root, 'app/pricing.py'), '\n\ndef never_indexed():\n    return 1\n');

        await withSetting('auto', async () => {
            const im = await newManager(root, repoguideDir, []);
            const result = await im.fillPendingEmbeddings('test');
            assert.equal(result.status, 'done');
            assert.equal(result.embedded, chunkCount);
            assert.equal(result.remaining, 0);
            assert.equal(im.getPendingEmbeddingCount(), 0);
        });
        const embedCalls = fetchStub.log.calls.filter(u => u.endsWith('/api/embeddings')).length;
        assert.equal(embedCalls, chunkCount + 1, 'one probe plus one call per pending chunk, nothing else');

        const store = new LanceStore(repoguideDir);
        await store.init();
        assert.equal(await store.getChunkCount(), chunkCount);
        const all = await store.getAllChunks();
        assert.ok(!all.some(c => c.text.includes('never_indexed')), 'nothing was re-parsed');
        const meta = await loadMeta(repoguideDir);
        assert.equal(meta?.embeddings, 'on');
        assert.equal(meta?.pendingEmbeddings, 0);
        const readiness = await buildRepositoryReadinessReport(root, repoguideDir);
        assert.equal(readiness.status, 'READY', JSON.stringify(readiness.artifacts.filter(a => a.status !== 'READY' && a.required).map(a => [a.name, a.status, a.diagnostics])));
    } finally {
        fetchStub.restore();
        cleanup(root);
    }
});

test('decideEmbeddings: off needs no probe, on never probes, auto follows the probe', async () => {
    const ctx = stubContext('/w', []);
    const fetchStub = installFetch('refuse');
    try {
        assert.deepEqual(
            await withSetting('off', async () => (await decideEmbeddings(ctx)).enabled), false);
        assert.deepEqual(
            await withSetting('on', async () => (await decideEmbeddings(ctx)).enabled), true);
        assert.equal(fetchStub.log.calls.length, 0, 'neither off nor on probes the model');
        assert.equal(await withSetting(undefined, async () => (await decideEmbeddings(ctx)).enabled), false, 'auto with no model');
        assert.equal(fetchStub.log.calls.length, 1, 'auto probes once');
    } finally {
        fetchStub.restore();
    }
    assert.equal(parseEmbeddingSetting(' OFF '), 'off');
    assert.equal(parseEmbeddingSetting('maybe'), undefined);
});

test('readIndexEmbeddingState: an index from before T-019 (no flag) reads as embedded', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-meta-'));
    try {
        assert.deepEqual(readIndexEmbeddingState(dir), { embeddings: true, pendingEmbeddings: 0 });
        fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ chunkCount: 3 }));
        assert.deepEqual(readIndexEmbeddingState(dir), { embeddings: true, pendingEmbeddings: 0 });
        fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ embeddings: 'off', pendingEmbeddings: 7 }));
        assert.deepEqual(readIndexEmbeddingState(dir), { embeddings: false, pendingEmbeddings: 7 });
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('PendingEmbeddingStore: add, delete, persist, and rebuild generations', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-pending-'));
    const row = (id: string, filePath: string) => ({ id, filePath, language: 'typescript', startLine: 1, endLine: 2, text: id, hash: id });
    try {
        const s = new PendingEmbeddingStore(dir);
        await s.init();
        s.add([row('a', '/r/x.ts'), row('b', '/r/x.ts'), { ...row('c', '/r/y.ts'), vector: [1, 2] } as any]);
        assert.equal(s.count(), 3);
        assert.equal((s.all().find(c => c.id === 'c') as any).vector, undefined, 'vectors are never stored in the pending list');
        s.deleteByIds(['a']);
        s.deleteByFile('/r/y.ts');
        await s.save();
        const reread = new PendingEmbeddingStore(dir);
        await reread.init();
        assert.deepEqual(reread.all().map(c => c.id), ['b']);
        assert.ok(reread.has('b') && !reread.has('a'));

        await reread.beginRebuild();
        reread.add([row('z', '/r/z.ts')]);
        await reread.abortRebuild();
        assert.deepEqual(reread.all().map(c => c.id), ['b'], 'an aborted rebuild keeps the previous list');

        await reread.beginRebuild();
        await reread.commitRebuild();
        assert.equal(reread.count(), 0);
        assert.equal(fs.existsSync(path.join(dir, 'pending_embeddings.json')), false, 'an empty list leaves no file');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('ensureRepoguideDirIgnored: writes "*" once, appends to an existing file, never touches the repo .gitignore', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-ignore-'));
    try {
        fs.writeFileSync(path.join(root, '.gitignore'), 'node_modules\n');
        const dir = path.join(root, '.repoguide');
        assert.equal(ensureRepoguideDirIgnored(dir), true);
        assert.equal(ensureRepoguideDirIgnored(dir), true);
        const lines = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8').split(/\r?\n/);
        assert.equal(lines.filter(l => l === '*').length, 1);
        assert.equal(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), 'node_modules\n');

        fs.writeFileSync(path.join(dir, '.gitignore'), 'eval/\n');
        ensureRepoguideDirIgnored(dir);
        assert.deepEqual(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8').split(/\r?\n/).filter(Boolean), ['eval/', '*']);
    } finally {
        cleanup(root);
    }
});

test('a missing embedding model is reported as a gap whatever the vector channel weight', () => {
    const lowVectorWeight = { bm25Weight: 0.6, vectorWeight: 0.1, pagerankWeight: 0.3 };
    const result = computeDegradedChannels(
        [{ channel: 'vector', error: SEMANTIC_SEARCH_UNAVAILABLE, noEmbeddingModel: true }],
        lowVectorWeight
    );
    assert.equal(result.length, 1);
    assert.equal(result[0].noEmbeddingModel, true);
    const ordinary = computeDegradedChannels([{ channel: 'vector', error: 'boom' }], lowVectorWeight);
    assert.equal(ordinary.length, 0, 'other low-weight channel errors stay below the threshold as before');
});
