import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as Module from 'node:module';

(function installVscodeShim() {
    const originalRequire = (Module as any).prototype.require;
    const shim = { window: { createOutputChannel: () => ({ appendLine: () => {} }) } };
    (Module as any).prototype.require = function (id: string) {
        if (id === 'vscode') return shim;
        return originalRequire.apply(this, arguments);
    };
})();

import { CallGraphBuilderV2 } from '../../comprehension/callGraph/callGraphBuilderV2';
import { getCallGraphFilePath } from '../../comprehension/callGraph/callGraphArtifact';
import { analyzeFileStructure } from '../../comprehension/staticAnalyzer';
import { loadFlowArtifacts } from '../../evaluation/flowArtifactInspector';
import { scoreQuestion } from '../../evaluation/scorers';
import { GoldenQuestion, PipelineQuestionOutput } from '../../evaluation/types';
import { emptyCapturedContext } from '../../evaluation/scorers';

/**
 * Ledger #27: the eval's flow scorer read `understanding/call_graph_v2.json` in an edge shape no
 * current builder writes, so avgFlow was 0 on every repo without a stale file from a deleted
 * builder. These build a REAL call graph with CallGraphBuilderV2 into a temp workspace and score
 * against whatever the builder actually wrote.
 */

function workspaceWithBuiltGraph(): Promise<{ root: string; repoguideDir: string }> {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-scorer-'));
    const repoguideDir = path.join(root, '.repoguide');
    fs.mkdirSync(path.join(root, 'lib'), { recursive: true });
    const files: Record<string, string> = {
        'lib/buildFullPath.ts':
            "import { isAbsoluteURL } from './isAbsoluteURL';\nimport { combineURLs } from './combineURLs';\n" +
            'export function buildFullPath(baseURL: string, requested: string): string {\n' +
            '    return isAbsoluteURL(requested) ? requested : combineURLs(baseURL, requested);\n}\n',
        'lib/isAbsoluteURL.ts': 'export function isAbsoluteURL(url: string): boolean {\n    return /^[a-z]+:\\/\\//i.test(url);\n}\n',
        'lib/combineURLs.ts': "export function combineURLs(base: string, rel: string): string {\n    return base + '/' + rel;\n}\n"
    };
    // Write EVERY file before analyzing any: import resolution checks the target exists on disk.
    for (const [rel, content] of Object.entries(files)) {
        fs.writeFileSync(path.join(root, rel), content, 'utf8');
    }
    const structures = Object.entries(files).map(([rel, content]) => analyzeFileStructure(path.join(root, rel), content, root)!);
    return new CallGraphBuilderV2(undefined, repoguideDir).build(structures, root).then(() => ({ root, repoguideDir }));
}

const flowQuestion: GoldenQuestion = {
    id: 'flow-1', type: 'flow', question: 'How is the full request URL built?', expectedAnswer: '', requiresLocations: false,
    expectedFlow: {
        files: ['lib/buildFullPath.ts', 'lib/isAbsoluteURL.ts', 'lib/combineURLs.ts'],
        symbols: ['buildFullPath', 'isAbsoluteURL', 'combineURLs'],
        description: 'buildFullPath checks isAbsoluteURL, else joins with combineURLs.'
    } as any
};

const output = (answer: string): PipelineQuestionOutput => ({
    answer, controlEvents: { navigationResults: [] } as any, capturedContext: emptyCapturedContext(), confidence: null, rawAnswerContexts: []
});

test('the flow inspector loads the call graph from exactly where CallGraphBuilderV2 wrote it', async () => {
    const { root, repoguideDir } = await workspaceWithBuiltGraph();
    assert.ok(fs.existsSync(getCallGraphFilePath(repoguideDir)), 'the builder must have written its artifact');
    assert.ok(!fs.existsSync(path.join(repoguideDir, 'understanding', 'call_graph_v2.json')), 'the old location must not exist -- nothing writes it');

    const state = loadFlowArtifacts(path.join(repoguideDir, 'understanding'), repoguideDir);
    assert.ok(state.callGraph, 'the real call graph must be loaded');
    assert.ok(state.callGraph!.edges.some(e => e.to.endsWith('::combineURLs')), 'buildFullPath -> combineURLs must be a real edge');
    assert.equal(state.behavioralPaths, null, 'behavioral_paths is an unbuilt stage (out of scope for #27)');
    fs.rmSync(root, { recursive: true, force: true });
});

test('a flow answer naming the real path scores 2 from the built call graph alone -- no behavioral_paths needed', async () => {
    const { root, repoguideDir } = await workspaceWithBuiltGraph();
    const flowArtifacts = loadFlowArtifacts(path.join(repoguideDir, 'understanding'), repoguideDir);
    const result = scoreQuestion({
        question: flowQuestion,
        output: output('buildFullPath() calls isAbsoluteURL(); if the URL is relative it joins it with combineURLs().'),
        flowArtifacts,
        workspaceRoot: root
    });
    assert.equal(result.scores.flow, 2);
    fs.rmSync(root, { recursive: true, force: true });
});

test('KNOWN LIMITATION (ledger #27, still Partial): the artifact check is entity PRESENCE, not a path -- a wrong-order answer scores the same', async () => {
    const { root, repoguideDir } = await workspaceWithBuiltGraph();
    const flowArtifacts = loadFlowArtifacts(path.join(repoguideDir, 'understanding'), repoguideDir);
    // Inverts the real control flow: combineURLs does not call isAbsoluteURL, and buildFullPath is
    // not the last step. The scorer only checks that expected files/symbols appear as ANY call-graph
    // edge endpoint and that the answer names at least one of them, so this still scores 2. Pinned
    // so the number is not mistaken for flow correctness; a real check needs connected
    // caller->callee paths (or the unbuilt behavioral_paths stage).
    const result = scoreQuestion({
        question: flowQuestion,
        output: output('combineURLs() runs first and calls isAbsoluteURL(), and only then does buildFullPath() finish.'),
        flowArtifacts,
        workspaceRoot: root
    });
    assert.equal(result.scores.flow, 2);
    fs.rmSync(root, { recursive: true, force: true });
});
