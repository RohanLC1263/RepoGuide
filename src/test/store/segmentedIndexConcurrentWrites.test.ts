import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SegmentedMiniSearchIndex } from '../../store/segmentedMiniSearchIndex';

/**
 * Found in T-019: the full index inserts from several file workers at once. Overlapping
 * addAllAsync calls could seal the same active segment twice (duplicates on disk) and lose
 * documents added while a sealed segment's file was being written (in memory until the next
 * load, then gone). A model-free index, whose only chunk search is this store, lost 99 of
 * 1,766 ws chunks this way. Mutations are now serialised.
 */

interface Doc extends Record<string, unknown> { id: string; content: string }
const opts = { fields: ['content'], storeFields: ['id', 'content'], idField: 'id' };

test('concurrent inserts across seal boundaries all reach disk exactly once', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-seg-concurrent-'));
    try {
        const idx = new SegmentedMiniSearchIndex<Doc>(dir, 'chunks', opts, 25);
        await idx.init();
        await idx.beginRebuild();
        const workers = 4;
        const perWorker = 60;
        await Promise.all(Array.from({ length: workers }, (_, w) => (async () => {
            for (let i = 0; i < perWorker; i += 3) {
                const batch = [0, 1, 2].map(k => ({ id: `w${w}_${i + k}`, content: `token${w} doc ${i + k}` }));
                await idx.addAllAsync(batch);
            }
        })()));
        assert.equal(idx.documentCount, workers * perWorker);
        assert.equal(await idx.commitRebuild(0, true), true);

        const reloaded = new SegmentedMiniSearchIndex<Doc>(dir, 'chunks', opts, 25);
        await reloaded.init();
        assert.equal(reloaded.documentCount, workers * perWorker, 'every document is on disk, once');
        for (let w = 0; w < workers; w++) {
            assert.equal(reloaded.search(`token${w}`).length, perWorker);
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
