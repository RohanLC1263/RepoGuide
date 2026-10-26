import test from 'node:test';
import * as assert from 'node:assert/strict';
import { buildPreFusionRankMap } from '../../query/hybridRetrievalFusion';
import { CodeChunk } from '../../store/storeTypes';

/**
 * Regression coverage for the exact bug found and fixed while prototyping issue #1's
 * pre-fusion rank passthrough (docs/engineering-log/ISSUES_1_3_5_GAP_CLOSURE_2026-09-06.md
 * #1 Gap B): a chunk found by BOTH the BM25 and vector channels exists as two SEPARATE
 * CodeChunk object instances in bm25Results/vectorResults, since they are resolved from two
 * independent store calls. A first cut of this design attached rank directly to each array's
 * chunk object; only one instance's object reference survives into retrieveContext()'s
 * combinedScores map, so that approach silently lost whichever channel's rank was attached to
 * the discarded instance. buildPreFusionRankMap fixes this by keying on chunk id instead of
 * object identity.
 */

function chunk(id: string, filePath: string): CodeChunk {
    return { id, filePath, language: 'text', startLine: 1, endLine: 1, text: 'x', vector: [], hash: id };
}

test('a chunk found by only BM25 gets a bm25Rank and no vectorRank', () => {
    const map = buildPreFusionRankMap([chunk('a', 'a.py')], []);
    assert.deepEqual(map.get('a'), { bm25Rank: 1 });
});

test('a chunk found by only the vector channel gets a vectorRank and no bm25Rank', () => {
    const map = buildPreFusionRankMap([], [chunk('a', 'a.py')]);
    assert.deepEqual(map.get('a'), { vectorRank: 1 });
});

test('THE FIX: a chunk found by BOTH channels, as two separate object instances, keeps both ranks', () => {
    // Two distinct objects, same id -- exactly how bm25Results/vectorResults really produce
    // overlapping hits (independently resolved from two different store calls, never the same
    // object reference).
    const bm25Instance = chunk('shared-id', 'llm_router.py');
    const vectorInstance = chunk('shared-id', 'llm_router.py');
    assert.notEqual(bm25Instance, vectorInstance, 'sanity: these must be different object instances, like the real arrays produce');

    const map = buildPreFusionRankMap([bm25Instance], [vectorInstance]);
    assert.deepEqual(map.get('shared-id'), { bm25Rank: 1, vectorRank: 1 },
        'both channels\' ranks must survive even though the id appears in two different object instances');
});

test('rank reflects each channel\'s own 1-indexed position, independent of the other channel', () => {
    const bm25 = [chunk('x', 'x.py'), chunk('shared', 'shared.py'), chunk('y', 'y.py')];
    const vector = [chunk('z', 'z.py'), chunk('shared', 'shared.py')];
    const map = buildPreFusionRankMap(bm25, vector);
    assert.deepEqual(map.get('shared'), { bm25Rank: 2, vectorRank: 2 });
    assert.deepEqual(map.get('x'), { bm25Rank: 1 });
    assert.deepEqual(map.get('z'), { vectorRank: 1 });
});

test('a chunk found by neither channel is simply absent from the map', () => {
    const map = buildPreFusionRankMap([chunk('a', 'a.py')], [chunk('b', 'b.py')]);
    assert.equal(map.has('never-retrieved'), false);
});

test('empty inputs produce an empty map, not an error', () => {
    const map = buildPreFusionRankMap([], []);
    assert.equal(map.size, 0);
});
