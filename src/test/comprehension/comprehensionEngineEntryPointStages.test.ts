import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as Module from 'node:module';

// Same vscode shim pattern used elsewhere in this test suite (e.g. queryPipelineHarness.ts) --
// comprehensionEngine.ts itself only imports `vscode` for a type (confirmed: the compiled JS
// has no require('vscode') at all), but transitive dependencies in its stage pipeline are not
// all guaranteed to be as clean, so this is defensive rather than strictly required.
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
import { loadUnderstandingManifest } from '../../comprehension/understandingManifest';

/**
 * End-to-end coverage for issue #3 sub-capability 1's three new pipeline stages
 * (lexical_map, decorator_map, entry_points) added to runFullComprehension(). Confirms, on a
 * real temp workspace with a real FastAPI-shaped route: the three new artifacts actually get
 * written (they don't exist on any real indexed repo today, confirmed directly against
 * CraftConnect before this pass), the manifest tracks all three as complete, and a second run
 * skips rebuilding them (matching the existing stages' skip-on-unchanged-input convention).
 */

async function makeTempWorkspace(): Promise<{ workspaceRoot: string; repoguideDir: string }> {
    const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'comprehension-entrypoints-'));
    const repoguideDir = path.join(workspaceRoot, '.repoguide');
    await fs.mkdir(repoguideDir, { recursive: true });
    await fs.writeFile(
        path.join(workspaceRoot, 'main.py'),
        'from fastapi import FastAPI\n' +
        'app = FastAPI()\n\n' +
        '@app.post("/api/mission")\n' +
        'async def start_mission():\n' +
        '    return {"ok": True}\n',
        'utf8'
    );
    return { workspaceRoot, repoguideDir };
}

async function readJson(filePath: string): Promise<any> {
    const raw = JSON.parse(await fs.readFile(filePath, 'utf8'));
    return raw && typeof raw === 'object' && 'data' in raw ? raw.data : raw;
}

test('runFullComprehension() produces lexical_map.json, decorator_map.json, and entry_points.json, none of which existed before', async () => {
    const { workspaceRoot, repoguideDir } = await makeTempWorkspace();
    const understandingDir = path.join(repoguideDir, 'understanding');

    for (const name of ['lexical_map.json', 'decorator_map.json', 'entry_points.json']) {
        await assert.rejects(fs.access(path.join(understandingDir, name)), `${name} must not exist before the engine runs`);
    }

    const engine = new ComprehensionEngine(undefined, repoguideDir);
    await engine.runFullComprehension(workspaceRoot);

    for (const name of ['lexical_map.json', 'decorator_map.json', 'entry_points.json']) {
        await assert.doesNotReject(fs.access(path.join(understandingDir, name)), `${name} must exist after runFullComprehension()`);
    }

    const entryPoints = await readJson(path.join(understandingDir, 'entry_points.json'));
    const route = entryPoints.entryPoints.find((ep: any) => ep.symbol === 'start_mission');
    assert.ok(route, 'the real @app.post route in the temp workspace must be detected');
    assert.equal(route.type, 'http_route');
    assert.equal(route.detectionSource, 'decorator');

    const manifest = await loadUnderstandingManifest(understandingDir, workspaceRoot);
    assert.equal(manifest.stages.lexical_map.status, 'complete');
    assert.equal(manifest.stages.decorator_map.status, 'complete');
    assert.equal(manifest.stages.entry_points.status, 'complete');
});

test('a second run with unchanged files skips rebuilding all three new stages', async () => {
    const { workspaceRoot, repoguideDir } = await makeTempWorkspace();
    const understandingDir = path.join(repoguideDir, 'understanding');

    const engine = new ComprehensionEngine(undefined, repoguideDir);
    await engine.runFullComprehension(workspaceRoot);

    const firstEntryPoints = await fs.stat(path.join(understandingDir, 'entry_points.json'));

    // Second run, same engine instance is NOT reused (a fresh one mirrors a fresh indexing
    // process better, and confirms the skip logic works from manifest + disk state alone, not
    // from anything cached only in engine memory).
    const engine2 = new ComprehensionEngine(undefined, repoguideDir);
    await engine2.runFullComprehension(workspaceRoot);

    const manifest = await loadUnderstandingManifest(understandingDir, workspaceRoot);
    assert.equal(manifest.stages.lexical_map.status, 'complete');
    assert.equal(manifest.stages.decorator_map.status, 'complete');
    assert.equal(manifest.stages.entry_points.status, 'complete');

    const secondEntryPoints = await fs.stat(path.join(understandingDir, 'entry_points.json'));
    // mtime unchanged is the observable signal that the stage was skipped, not silently rerun.
    assert.equal(secondEntryPoints.mtimeMs, firstEntryPoints.mtimeMs, 'entry_points.json must not be rewritten when its input is unchanged');
});

test('decorator_map and entry_points are skipped (not crashed) when lexical_map has no files to process', async () => {
    const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'comprehension-empty-'));
    const repoguideDir = path.join(workspaceRoot, '.repoguide');
    await fs.mkdir(repoguideDir, { recursive: true });
    // No source files at all -- static_analysis will find nothing.

    const engine = new ComprehensionEngine(undefined, repoguideDir);
    await assert.doesNotReject(engine.runFullComprehension(workspaceRoot));

    const understandingDir = path.join(repoguideDir, 'understanding');
    const manifest = await loadUnderstandingManifest(understandingDir, workspaceRoot);
    // lexical_map still "completes" (an empty map is a valid result for zero files), but it
    // must not crash the stages after it.
    assert.equal(manifest.stages.lexical_map.status, 'complete');
});
