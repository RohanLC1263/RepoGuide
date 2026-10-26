import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as Module from 'node:module';

// Same defensive vscode shim as comprehensionEngineEntryPointStages.test.ts.
(function installVscodeShim() {
    const originalRequire = (Module as any).prototype.require;
    const shim = {
        workspace: { workspaceFolders: [], getConfiguration: () => ({ get: (_k: string, fallback: unknown) => fallback }) },
        window: { createOutputChannel: () => ({ appendLine: () => {}, show: () => {}, dispose: () => {} }) }
    };
    (Module as any).prototype.require = function (id: string) {
        if (id === 'vscode') return shim;
        return originalRequire.apply(this, arguments);
    };
})();

import { ComprehensionEngine } from '../../comprehension/comprehensionEngine';
import {
    hashManifestInput,
    loadUnderstandingManifest,
    saveUnderstandingManifest
} from '../../comprehension/understandingManifest';

/**
 * Ledger #51: TypeAnnotationMapBuilder, InheritanceMapBuilder and ImportGraphBuilder were
 * finished and unit-tested but never run by runFullComprehension(), so their three manifest
 * stages sat at `pending` on every real repo and EntryPointDetector got `inheritanceMap: null`,
 * permanently disabling detectInheritanceBackgroundTasks. These tests run the real engine over a
 * real temp workspace and assert each stage runs, writes its artifact with real content, and
 * that the re-enabled detection strategy actually fires.
 */

const STRUCTURAL_ARTIFACTS = ['import_graph.json', 'type_annotation_map.json', 'inheritance_map.json'];

async function makeTempWorkspace(): Promise<{ workspaceRoot: string; repoguideDir: string; understandingDir: string }> {
    const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'comprehension-structural-'));
    const repoguideDir = path.join(workspaceRoot, '.repoguide');
    await fs.mkdir(repoguideDir, { recursive: true });
    await fs.writeFile(path.join(workspaceRoot, 'base.ts'),
        'export class BaseTask {\n' +
        '    describe(): string { return "task"; }\n' +
        '}\n', 'utf8');
    await fs.writeFile(path.join(workspaceRoot, 'worker.ts'),
        "import { BaseTask } from './base';\n\n" +
        'export class EmailWorker extends BaseTask {\n' +
        '    run(): void {\n' +
        '        this.describe();\n' +
        '    }\n' +
        '}\n', 'utf8');
    await fs.writeFile(path.join(workspaceRoot, 'util.ts'),
        'export function add(a: number, b: number): number {\n' +
        '    return a + b;\n' +
        '}\n', 'utf8');
    return { workspaceRoot, repoguideDir, understandingDir: path.join(repoguideDir, 'understanding') };
}

async function readJson(filePath: string): Promise<any> {
    const raw = JSON.parse(await fs.readFile(filePath, 'utf8'));
    return raw && typeof raw === 'object' && 'data' in raw ? raw.data : raw;
}

test('a full comprehension pass runs import_graph, type_annotation_map and inheritance_map and flips each to complete', async () => {
    const { workspaceRoot, repoguideDir, understandingDir } = await makeTempWorkspace();

    const before = await loadUnderstandingManifest(understandingDir, workspaceRoot);
    for (const stage of ['import_graph', 'type_annotation_map', 'inheritance_map'] as const) {
        assert.equal(before.stages[stage].status, 'pending', `${stage} starts pending`);
    }

    await new ComprehensionEngine(undefined, repoguideDir).runFullComprehension(workspaceRoot);

    const manifest = await loadUnderstandingManifest(understandingDir, workspaceRoot);
    for (const [stage, artifact] of [
        ['import_graph', 'import_graph.json'],
        ['type_annotation_map', 'type_annotation_map.json'],
        ['inheritance_map', 'inheritance_map.json']
    ] as const) {
        assert.equal(manifest.stages[stage].status, 'complete', `${stage} must be complete`);
        assert.deepEqual(manifest.stages[stage].artifactPaths, [artifact], `${stage} must record its artifact`);
        await assert.doesNotReject(fs.access(path.join(understandingDir, artifact)), `${artifact} must be written`);
    }
    // The five pre-existing stages are unaffected.
    for (const stage of ['static_analysis', 'call_graph_v1', 'lexical_map', 'decorator_map', 'entry_points'] as const) {
        assert.equal(manifest.stages[stage].status, 'complete', `${stage} must still be complete`);
    }
});

test('each new artifact carries real content, not an empty shell', async () => {
    const { workspaceRoot, repoguideDir, understandingDir } = await makeTempWorkspace();
    await new ComprehensionEngine(undefined, repoguideDir).runFullComprehension(workspaceRoot);

    const importGraph = await readJson(path.join(understandingDir, 'import_graph.json'));
    const localEdge = importGraph.edges.find((e: any) => e.from === 'worker.ts' && e.to === 'base.ts');
    assert.ok(localEdge, 'worker.ts -> base.ts import edge must be present');
    assert.equal(localEdge.type, 'local');

    const typeMap = await readJson(path.join(understandingDir, 'type_annotation_map.json'));
    const add = typeMap.files['util.ts']?.add;
    assert.ok(add, 'util.ts:add must have a type entry');
    assert.equal(add.returns, 'number');
    assert.equal(add.params.a.typeString, 'number');

    const inheritance = await readJson(path.join(understandingDir, 'inheritance_map.json'));
    const worker = inheritance.classes['worker.ts:EmailWorker'];
    assert.ok(worker, 'EmailWorker must be in the inheritance map');
    assert.deepEqual(worker.parents, ['BaseTask']);
    // The parent is resolved THROUGH the import graph to its defining file.
    assert.deepEqual(worker.resolvedParents, [{ name: 'BaseTask', relativePath: 'base.ts' }]);
    assert.deepEqual(inheritance.classes['base.ts:BaseTask'].children, [{ name: 'EmailWorker', relativePath: 'worker.ts' }]);
});

test('entry_points now receives the inheritance map: detectInheritanceBackgroundTasks fires', async () => {
    const { workspaceRoot, repoguideDir, understandingDir } = await makeTempWorkspace();
    await new ComprehensionEngine(undefined, repoguideDir).runFullComprehension(workspaceRoot);

    const index = await readJson(path.join(understandingDir, 'entry_points.json'));
    const task = index.entryPoints.find((ep: any) => ep.type === 'background_task' && ep.symbol === 'EmailWorker.run');
    assert.ok(task, 'a BaseTask subclass run() must be detected -- impossible while inheritanceMap was passed as null');
    assert.equal(task.relativePath, 'worker.ts');
});

test('an index built before #51 re-runs entry_points once instead of skipping it forever', async () => {
    const { workspaceRoot, repoguideDir, understandingDir } = await makeTempWorkspace();
    await new ComprehensionEngine(undefined, repoguideDir).runFullComprehension(workspaceRoot);

    // Recreate the pre-#51 state: entry_points recorded complete under the old files-only hash,
    // with an index that lacks the inheritance-derived entry point.
    const structures = await readJson(path.join(understandingDir, 'file-structures.json'));
    const legacyHash = hashManifestInput(structures.map((s: any) => s.filePath).sort());
    const manifest = await loadUnderstandingManifest(understandingDir, workspaceRoot);
    manifest.stages.entry_points.inputHash = legacyHash;
    await saveUnderstandingManifest(understandingDir, manifest);
    const entryPointsPath = path.join(understandingDir, 'entry_points.json');
    const stale = await readJson(entryPointsPath);
    stale.entryPoints = stale.entryPoints.filter((ep: any) => ep.type !== 'background_task');
    await fs.writeFile(entryPointsPath, JSON.stringify(stale), 'utf8');

    await new ComprehensionEngine(undefined, repoguideDir).runFullComprehension(workspaceRoot);

    const rebuilt = await readJson(entryPointsPath);
    assert.ok(
        rebuilt.entryPoints.some((ep: any) => ep.symbol === 'EmailWorker.run'),
        'entry_points must be rebuilt with the inheritance strategy on the first run after upgrade'
    );
});

test('a second run with unchanged files skips all three new stages', async () => {
    const { workspaceRoot, repoguideDir, understandingDir } = await makeTempWorkspace();
    await new ComprehensionEngine(undefined, repoguideDir).runFullComprehension(workspaceRoot);
    const firstMtimes = await Promise.all(STRUCTURAL_ARTIFACTS.map(a => fs.stat(path.join(understandingDir, a))));
    const firstEntryPoints = await fs.stat(path.join(understandingDir, 'entry_points.json'));

    await new ComprehensionEngine(undefined, repoguideDir).runFullComprehension(workspaceRoot);

    const secondMtimes = await Promise.all(STRUCTURAL_ARTIFACTS.map(a => fs.stat(path.join(understandingDir, a))));
    STRUCTURAL_ARTIFACTS.forEach((artifact, i) => {
        assert.equal(secondMtimes[i].mtimeMs, firstMtimes[i].mtimeMs, `${artifact} must not be rewritten when input is unchanged`);
    });
    // entry_points still skips too: the inheritance map is reloaded from disk on the skip path,
    // so its availability -- and therefore entry_points' input hash -- is unchanged.
    const secondEntryPoints = await fs.stat(path.join(understandingDir, 'entry_points.json'));
    assert.equal(secondEntryPoints.mtimeMs, firstEntryPoints.mtimeMs);
});
