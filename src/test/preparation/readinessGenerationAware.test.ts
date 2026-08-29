import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildRepositoryReadinessReport } from '../../preparation/repositoryReadiness';

/**
 * Regression: readiness reported a fully-populated logical-unit BM25 index as FAILED /
 * missing whenever its active generation was 1.
 *
 * `SegmentedMiniSearchIndex` alternates between `<name>_segments` (generation 0) and
 * `<name>_segments_alt` (generation 1) on every rebuild, flipping the pointer in
 * `<name>_active_gen.json` at commit. `repositoryPaths.ts` only ever names the generation-0
 * directory, and `inspectStore` decides FAILED from a bare `fs.existsSync` on that path
 * BEFORE it calls the counter -- so a healthy index sitting in `_segments_alt` was reported
 * missing, and the record count was never even read.
 *
 * A `segmentedIndexExists` helper accepting either generation already existed and was
 * already applied to the chunk-level `bm25` store; the logical-unit store was simply
 * missed. Because generations alternate, this misfired on roughly every OTHER full rebuild,
 * and it gates both `npm run eval:mini` (via assertRepositoryReady) and extension startup
 * (via hasValidEvidenceIndex) -- a spurious "preparation incomplete" plus a forced reindex.
 *
 * Reproduced live on eval_repos/axios: preparation logged "Logical unit BM25 indexed: 828
 * units", then readiness reported `logical_unit_bm25=FAILED count=0` and aborted the run.
 */

function makeRepo(): { root: string; repoguideDir: string } {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-readiness-'));
    const repoguideDir = path.join(root, '.repoguide');
    fs.mkdirSync(repoguideDir, { recursive: true });
    return { root, repoguideDir };
}

async function statusOf(root: string, repoguideDir: string, artifact: string): Promise<string> {
    const report = await buildRepositoryReadinessReport(root, repoguideDir);
    const found = report.artifacts.find(a => a.name === artifact);
    assert.ok(found, `expected a ${artifact} artifact in the readiness report`);
    return found!.status;
}

test('a logical-unit BM25 index staged in generation 1 is not reported as missing', async () => {
    const { root, repoguideDir } = makeRepo();
    try {
        // Only the generation-1 directory exists -- exactly the on-disk shape left behind
        // when the most recent commitRebuild() flipped the active pointer to 1.
        fs.mkdirSync(path.join(repoguideDir, 'logical_unit_bm25_segments_alt'), { recursive: true });
        fs.writeFileSync(path.join(repoguideDir, 'logical_unit_bm25_active_gen.json'), JSON.stringify({ active: 1 }));

        const status = await statusOf(root, repoguideDir, 'logical_unit_bm25');

        // EMPTY is correct here (the directory has no segments in this fixture). FAILED is
        // the bug: it means the existence check refused the artifact before counting it.
        assert.notEqual(
            status, 'FAILED',
            'generation 1 must be recognised -- FAILED here means readiness only looks at _segments'
        );
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('the same generation-1 tolerance holds for the chunk-level BM25 index', async () => {
    const { root, repoguideDir } = makeRepo();
    try {
        fs.mkdirSync(path.join(repoguideDir, 'bm25_index_segments_alt'), { recursive: true });
        fs.writeFileSync(path.join(repoguideDir, 'bm25_index_active_gen.json'), JSON.stringify({ active: 1 }));

        assert.notEqual(await statusOf(root, repoguideDir, 'bm25'), 'FAILED');
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('an index with neither generation on disk is still reported FAILED', async () => {
    const { root, repoguideDir } = makeRepo();
    try {
        // The guard must stay a real guard: widening it to accept generation 1 must not
        // make a genuinely absent index look present.
        assert.equal(await statusOf(root, repoguideDir, 'logical_unit_bm25'), 'FAILED');
        assert.equal(await statusOf(root, repoguideDir, 'bm25'), 'FAILED');
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('generation 0 on disk is recognised exactly as before', async () => {
    const { root, repoguideDir } = makeRepo();
    try {
        fs.mkdirSync(path.join(repoguideDir, 'logical_unit_bm25_segments'), { recursive: true });

        assert.notEqual(await statusOf(root, repoguideDir, 'logical_unit_bm25'), 'FAILED');
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});
