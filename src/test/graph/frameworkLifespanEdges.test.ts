import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { ProgramGraphStore } from '../../store/programGraphStore';
import { LogicalUnitStore } from '../../store/logicalUnitStore';
import { FactStore } from '../../store/factStore';
import { LogicalUnit } from '../../indexing/logicalUnitTypes';
import { FactRecord } from '../../indexing/factTypes';
import { EntryPointsIndex } from '../../comprehension/entryPointDetector';
import { wrapArtifact } from '../../comprehension/schema-versions';

/**
 * End-to-end coverage for issue #3 sub-capability 2 (bare-identifier `lifespan=` case): a real
 * entry_points.json containing a `framework_lifespan` entry feeding ProgramGraphBuilder's new
 * `invoked_by_framework_lifespan` edge production, surfaced through ProgramGraphStore.
 * getDependents()'s existing `frameworkInvokers` bucket -- the exact chain CraftConnect's real
 * `lifespan()` function (app/main.py's original #3 motivating case) goes through. Mirrors
 * frameworkRouteEdges.test.ts's structure for sub-capability 1.
 */

async function makeTempRepo(): Promise<string> {
    return fs.mkdtemp(path.join(os.tmpdir(), 'framework-lifespan-edges-'));
}

async function writeEntryPoints(repoRoot: string, index: EntryPointsIndex): Promise<void> {
    const dir = path.join(repoRoot, '.repoguide', 'understanding');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'entry_points.json'), JSON.stringify(wrapArtifact('entry_points.json', index)), 'utf8');
}

function unit(id: string, symbol: string, filePath: string): LogicalUnit {
    return {
        id, type: 'function', symbol, filePath, language: 'python', startLine: 58, endLine: 90,
        content: `async def ${symbol}(app): ...`, role: 'implementation', parseStatus: 'complete',
        extractionMethod: 'tree_sitter', metadata: { confidence: 'high' }
    };
}

function makeStores(units: LogicalUnit[], facts: FactRecord[] = []): { unitStore: LogicalUnitStore; factStore: FactStore } {
    const unitStore = {
        listIndexes: async () => units.map(u => ({
            id: u.id, type: u.type, symbol: u.symbol, filePath: u.filePath,
            language: u.language, startLine: u.startLine, endLine: u.endLine, role: u.role, parseStatus: u.parseStatus
        })),
        getUnit: async (id: string) => units.find(u => u.id === id)
    } as unknown as LogicalUnitStore;
    const factStore = {
        findByType: async (type: string) => facts.filter(f => f.factType === type)
    } as unknown as FactStore;
    return { unitStore, factStore };
}

test('a real entry_points.json produces an invoked_by_framework_lifespan edge, surfaced via getDependents\' frameworkInvokers bucket', async () => {
    const repoRoot = await makeTempRepo();
    const units = [unit('u::lifespan', 'lifespan', 'app/main.py')];
    const { unitStore, factStore } = makeStores(units);

    const index: EntryPointsIndex = {
        schemaVersion: '1.0',
        detectedAt: new Date().toISOString(),
        entryPoints: [{
            id: 'app/main.py:lifespan:58:framework_lifespan',
            type: 'framework_lifespan',
            relativePath: 'app/main.py',
            symbol: 'lifespan',
            startLine: 58,
            httpMethod: null,
            routePath: null,
            detectionSource: 'keyword_argument',
            confidence: 0.9
        }],
        stats: { total: 1, byType: { framework_lifespan: 1 } }
    };
    await writeEntryPoints(repoRoot, index);

    const store = new ProgramGraphStore();
    await store.build(unitStore, factStore, repoRoot);

    // The exact original #3 motivating case: before this feature (and before sub-capability 1),
    // getDependents('lifespan') returned every bucket empty -- confirmed in
    // ISSUES_3_5_BUILD_DECISION_2026-09-07.md's original investigation.
    const deps = store.getDependents('lifespan');
    assert.equal(deps.callers.length, 0, 'must NOT appear as a literal caller -- no call site exists for one');
    assert.equal(deps.frameworkInvokers.length, 1);
    assert.equal(deps.frameworkInvokers[0].id, 'framework::lifespan_dispatch');
    assert.equal(deps.confidence, 'MEDIUM');
});

test('the lifespan and route dispatch nodes are distinct, even when both fire for the same symbolOrFile lookup universe', async () => {
    const repoRoot = await makeTempRepo();
    const units = [
        unit('u::lifespan', 'lifespan', 'app/main.py'),
        unit('u::start_mission', 'start_mission', 'app/main.py')
    ];
    const { unitStore, factStore } = makeStores(units);

    const index: EntryPointsIndex = {
        schemaVersion: '1.0',
        detectedAt: new Date().toISOString(),
        entryPoints: [
            {
                id: 'app/main.py:lifespan:58:framework_lifespan', type: 'framework_lifespan',
                relativePath: 'app/main.py', symbol: 'lifespan', startLine: 58,
                httpMethod: null, routePath: null, detectionSource: 'keyword_argument', confidence: 0.9
            },
            {
                id: 'app/main.py:start_mission:219:http_route', type: 'http_route',
                relativePath: 'app/main.py', symbol: 'start_mission', startLine: 219,
                httpMethod: 'POST', routePath: '/api/mission', detectionSource: 'decorator', confidence: 0.95
            }
        ],
        stats: { total: 2, byType: { framework_lifespan: 1, http_route: 1 } }
    };
    await writeEntryPoints(repoRoot, index);

    const store = new ProgramGraphStore();
    const graph = await store.build(unitStore, factStore, repoRoot);

    const lifespanEdges = graph.edges.filter(e => e.type === 'invoked_by_framework_lifespan');
    const routeEdges = graph.edges.filter(e => e.type === 'invoked_by_framework_route');
    assert.equal(lifespanEdges.length, 1);
    assert.equal(routeEdges.length, 1);
    assert.equal(lifespanEdges[0].from, 'framework::lifespan_dispatch');
    assert.equal(routeEdges[0].from, 'framework::route_dispatch');
    assert.notEqual(lifespanEdges[0].from, routeEdges[0].from, 'the two registration mechanisms must use distinct synthetic dispatch nodes');

    const lifespanDeps = store.getDependents('lifespan');
    const routeDeps = store.getDependents('start_mission');
    assert.equal(lifespanDeps.frameworkInvokers[0].id, 'framework::lifespan_dispatch');
    assert.equal(routeDeps.frameworkInvokers[0].id, 'framework::route_dispatch');
});

test('a http_route entry point (a different type) does not produce a lifespan edge', async () => {
    const repoRoot = await makeTempRepo();
    const units = [unit('u::start_mission', 'start_mission', 'app/main.py')];
    const { unitStore, factStore } = makeStores(units);

    const index: EntryPointsIndex = {
        schemaVersion: '1.0',
        detectedAt: new Date().toISOString(),
        entryPoints: [{
            id: 'app/main.py:start_mission:219:http_route', type: 'http_route',
            relativePath: 'app/main.py', symbol: 'start_mission', startLine: 219,
            httpMethod: 'POST', routePath: '/api/mission', detectionSource: 'decorator', confidence: 0.95
        }],
        stats: { total: 1, byType: { http_route: 1 } }
    };
    await writeEntryPoints(repoRoot, index);

    const store = new ProgramGraphStore();
    await store.build(unitStore, factStore, repoRoot);
    const deps = store.getDependents('start_mission');
    assert.equal(deps.frameworkInvokers.filter(n => n.id === 'framework::lifespan_dispatch').length, 0);
});

test('a missing entry_points.json is a silent no-op for the lifespan step too, not an error', async () => {
    const repoRoot = await makeTempRepo();
    const units = [unit('u::lifespan', 'lifespan', 'app/main.py')];
    const { unitStore, factStore } = makeStores(units);

    const store = new ProgramGraphStore();
    const graph = await store.build(unitStore, factStore, repoRoot);
    assert.ok(graph);
    const deps = store.getDependents('lifespan');
    assert.equal(deps.frameworkInvokers.length, 0);
});

test('an entry point whose symbol does not resolve to any real unit in this file produces no edge', async () => {
    const repoRoot = await makeTempRepo();
    const units = [unit('u::lifespan', 'lifespan', 'app/other_file.py')]; // wrong file
    const { unitStore, factStore } = makeStores(units);

    const index: EntryPointsIndex = {
        schemaVersion: '1.0',
        detectedAt: new Date().toISOString(),
        entryPoints: [{
            id: 'app/main.py:lifespan:58:framework_lifespan', type: 'framework_lifespan',
            relativePath: 'app/main.py', symbol: 'lifespan', startLine: 58,
            httpMethod: null, routePath: null, detectionSource: 'keyword_argument', confidence: 0.9
        }],
        stats: { total: 1, byType: { framework_lifespan: 1 } }
    };
    await writeEntryPoints(repoRoot, index);

    const store = new ProgramGraphStore();
    await store.build(unitStore, factStore, repoRoot);
    const deps = store.getDependents('lifespan');
    assert.equal(deps.frameworkInvokers.length, 0, 'a file mismatch must not fall back to a cross-file guess');
});
