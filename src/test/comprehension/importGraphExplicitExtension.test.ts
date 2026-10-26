import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { ImportGraphBuilder } from '../../comprehension/importGraphBuilder';
import { FileStructure } from '../../comprehension/types';

/**
 * Ledger #56: resolveTsJsRelativeImport only ever appended an extension, so any relative
 * specifier that already carried one (`./lib/axios.js`) resolved to nothing. Live on axios the
 * first full import graph (ledger #51) had 0 local edges and 261 unresolved imports. These tests
 * build a real graph over real files on disk.
 */

function workspace(files: Record<string, string>): { root: string; structures: FileStructure[] } {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'import-graph-ext-'));
    const structures: FileStructure[] = [];
    for (const [rel, content] of Object.entries(files)) {
        const abs = path.join(root, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content, 'utf8');
        const ext = path.extname(rel);
        const language = ext === '.py' ? 'python' : (ext === '.ts' || ext === '.tsx') ? 'typescript' : 'javascript';
        structures.push({
            filePath: abs, language, imports: [], exports: [], classes: [], functions: [],
            docstrings: [], topLevelCalls: [], analyzedAt: '', hash: ''
        });
    }
    return { root, structures };
}

function build(files: Record<string, string>) {
    const { root, structures } = workspace(files);
    return new ImportGraphBuilder(root, structures).build(structures);
}

const localEdge = (graph: ReturnType<typeof build>, from: string, to: string) =>
    graph.edges.find(e => e.from === from && e.to === to && e.type === 'local');

test('an import that already names its .js file resolves to that file (the axios shape)', () => {
    const graph = build({
        'index.js': "import axios from './lib/axios.js';\n",
        'lib/axios.js': 'export default {};\n'
    });
    assert.ok(localEdge(graph, 'index.js', 'lib/axios.js'), 'index.js -> lib/axios.js must be a local edge');
    assert.equal(graph.stats.unresolvedCount, 0);
});

test('a TypeScript NodeNext import of ./util.js resolves to util.ts', () => {
    const graph = build({
        'main.ts': "import { add } from './util.js';\n",
        'util.ts': 'export const add = (a: number, b: number) => a + b;\n'
    });
    assert.ok(localEdge(graph, 'main.ts', 'util.ts'));
});

test('extensionless and directory-index imports still resolve as before', () => {
    const graph = build({
        'main.ts': "import { a } from './a';\nimport { b } from './pkg';\n",
        'a.ts': 'export const a = 1;\n',
        'pkg/index.ts': 'export const b = 2;\n'
    });
    assert.ok(localEdge(graph, 'main.ts', 'a.ts'));
    assert.ok(localEdge(graph, 'main.ts', 'pkg/index.ts'));
});

test('a non-code relative import stays unresolved rather than becoming an edge to a node-less file', () => {
    const graph = build({
        'theme.ts': "import './style.css';\n",
        'style.css': 'body {}\n'
    });
    assert.equal(graph.edges.filter(e => e.type === 'local').length, 0);
    assert.equal(graph.stats.unresolvedCount, 1);
});

test('a directory whose name looks like a module file is not an import target', () => {
    const { root, structures } = workspace({
        'main.js': "import v from './vendor.js';\n",
        'vendor.js/README.md': 'not a module\n'
    });
    const graph = new ImportGraphBuilder(root, structures.filter(s => s.filePath.endsWith('main.js')))
        .build(structures.filter(s => s.filePath.endsWith('main.js')));
    assert.equal(graph.edges.filter(e => e.type === 'local').length, 0);
    assert.equal(graph.stats.unresolvedCount, 1);
});
