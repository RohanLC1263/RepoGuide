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
 * End-to-end coverage for issue #3 sub-capability 1: a real entry_points.json (the shape
 * `comprehensionEngine.ts`'s new `entry_points` stage actually writes) feeding
 * ProgramGraphBuilder's new `invoked_by_framework_route` edge production, surfaced through
 * ProgramGraphStore.getDependents()'s new `frameworkInvokers` bucket -- the full chain a real
 * MCP get_dependents call for a route handler goes through, not each piece in isolation.
 */

async function makeTempRepo(): Promise<string> {
    return fs.mkdtemp(path.join(os.tmpdir(), 'framework-route-edges-'));
}

async function writeEntryPoints(repoRoot: string, index: EntryPointsIndex): Promise<void> {
    const dir = path.join(repoRoot, '.repoguide', 'understanding');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'entry_points.json'), JSON.stringify(wrapArtifact('entry_points.json', index)), 'utf8');
}

function unit(id: string, symbol: string, filePath: string): LogicalUnit {
    return {
        id, type: 'function', symbol, filePath, language: 'python', startLine: 219, endLine: 280,
        content: `async def ${symbol}(...): ...`, role: 'implementation', parseStatus: 'complete',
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

test('a real entry_points.json produces an invoked_by_framework_route edge, surfaced via getDependents\' frameworkInvokers bucket', async () => {
    const repoRoot = await makeTempRepo();
    const units = [unit('u::start_mission', 'start_mission', 'app/main.py')];
    const { unitStore, factStore } = makeStores(units);

    const index: EntryPointsIndex = {
        schemaVersion: '1.0',
        detectedAt: new Date().toISOString(),
        entryPoints: [{
            id: 'app/main.py:start_mission:219:http_route',
            type: 'http_route',
            relativePath: 'app/main.py',
            symbol: 'start_mission',
            startLine: 219,
            httpMethod: 'POST',
            routePath: '/api/mission',
            detectionSource: 'decorator',
            confidence: 0.95
        }],
        stats: { total: 1, byType: { http_route: 1 } }
    };
    await writeEntryPoints(repoRoot, index);

    const store = new ProgramGraphStore();
    await store.build(unitStore, factStore, repoRoot);

    // Before this feature: this is the exact zero-inbound-edges result confirmed for the real
    // `start_mission` control case in the #3 investigation. After: it must show up as a
    // framework-dispatched invocation, not as a literal caller (which would overstate certainty
    // this graph has no basis for).
    const deps = store.getDependents('start_mission');
    assert.equal(deps.callers.length, 0, 'must NOT appear as a literal caller -- no call site exists for one');
    assert.equal(deps.frameworkInvokers.length, 1);
    // getDependents(X)'s buckets list what DEPENDS ON X -- for a literal call this is the
    // calling unit; here it is the synthetic dispatcher node representing "the framework"
    // itself, the same role a real caller node would fill in the `callers` bucket.
    assert.equal(deps.frameworkInvokers[0].id, 'framework::route_dispatch');
    assert.equal(deps.confidence, 'MEDIUM', 'framework-dispatched invocation is real signal but a lower-certainty tier than a literal call');
});

test('http_route entries with detectionSource "pattern" (a different, unhardened strategy) do NOT produce an edge', async () => {
    const repoRoot = await makeTempRepo();
    const units = [unit('u::health_check', 'health_check', 'app/routes.py')];
    const { unitStore, factStore } = makeStores(units);

    const index: EntryPointsIndex = {
        schemaVersion: '1.0',
        detectedAt: new Date().toISOString(),
        entryPoints: [{
            id: 'app/routes.py:health_check:10:http_route',
            type: 'http_route',
            relativePath: 'app/routes.py',
            symbol: 'health_check',
            startLine: 10,
            httpMethod: 'GET',
            routePath: '/health',
            detectionSource: 'pattern',
            confidence: 0.90
        }],
        stats: { total: 1, byType: { http_route: 1 } }
    };
    await writeEntryPoints(repoRoot, index);

    const store = new ProgramGraphStore();
    await store.build(unitStore, factStore, repoRoot);

    const deps = store.getDependents('health_check');
    assert.equal(deps.frameworkInvokers.length, 0,
        'only the anchored, decorator-sourced classification is promoted to a graph edge in this pass');
});

test('non-route entry point types (task, event_handler, etc.) do NOT produce an edge, even with detectionSource "decorator"', async () => {
    const repoRoot = await makeTempRepo();
    const units = [unit('u::process_queue', 'process_queue', 'app/tasks.py')];
    const { unitStore, factStore } = makeStores(units);

    const index: EntryPointsIndex = {
        schemaVersion: '1.0',
        detectedAt: new Date().toISOString(),
        entryPoints: [{
            id: 'app/tasks.py:process_queue:5:background_task',
            type: 'background_task',
            relativePath: 'app/tasks.py',
            symbol: 'process_queue',
            startLine: 5,
            httpMethod: null,
            routePath: null,
            detectionSource: 'decorator',
            confidence: 0.95
        }],
        stats: { total: 1, byType: { background_task: 1 } }
    };
    await writeEntryPoints(repoRoot, index);

    const store = new ProgramGraphStore();
    await store.build(unitStore, factStore, repoRoot);

    const deps = store.getDependents('process_queue');
    assert.equal(deps.frameworkInvokers.length, 0,
        'background_task is one of the looser, unhardened classifications named in the risk assessment -- not promoted to a graph edge in this pass');
});

test('a missing entry_points.json (the common case until a repo is reindexed) is a silent no-op, not an error', async () => {
    const repoRoot = await makeTempRepo();
    const units = [unit('u::start_mission', 'start_mission', 'app/main.py')];
    const { unitStore, factStore } = makeStores(units);

    const store = new ProgramGraphStore();
    const graph = await store.build(unitStore, factStore, repoRoot); // no entry_points.json written
    assert.ok(graph);
    const deps = store.getDependents('start_mission');
    assert.equal(deps.frameworkInvokers.length, 0);
});

test('an entry point whose symbol does not resolve to any real unit in this file produces no edge, rather than guessing across files', async () => {
    const repoRoot = await makeTempRepo();
    // Real unit lives in a DIFFERENT file than the entry point claims.
    const units = [unit('u::start_mission', 'start_mission', 'app/other_file.py')];
    const { unitStore, factStore } = makeStores(units);

    const index: EntryPointsIndex = {
        schemaVersion: '1.0',
        detectedAt: new Date().toISOString(),
        entryPoints: [{
            id: 'app/main.py:start_mission:219:http_route',
            type: 'http_route',
            relativePath: 'app/main.py',
            symbol: 'start_mission',
            startLine: 219,
            httpMethod: 'POST',
            routePath: '/api/mission',
            detectionSource: 'decorator',
            confidence: 0.95
        }],
        stats: { total: 1, byType: { http_route: 1 } }
    };
    await writeEntryPoints(repoRoot, index);

    const store = new ProgramGraphStore();
    await store.build(unitStore, factStore, repoRoot);
    const deps = store.getDependents('start_mission');
    assert.equal(deps.frameworkInvokers.length, 0, 'a file mismatch must not fall back to a cross-file guess');
});
