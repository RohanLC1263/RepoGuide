import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { analyzeFileStructure } from '../../comprehension/staticAnalyzer';
import { buildLexicalMap } from '../../comprehension/lexicalMapBuilder';
import { DecoratorMapBuilder } from '../../comprehension/typeDecoratorInheritanceBuilders';
import { EntryPointDetector } from '../../comprehension/entryPointDetector';
import { FileStructure } from '../../comprehension/types';

/**
 * Ledger #54: the JS/TS event-handler strategy matched `/\b(addEventListener|on)\s*\(/` on any
 * line, reporting axios as having 144 event-handler entry points (151 total). Every one was a
 * subscription made by already-running code or a test-mock method definition. The negative
 * fixtures below are the REAL axios line shapes, copied from the measured false positives.
 */

async function detectFor(files: Record<string, string>) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'entry-point-events-'));
    const structures: FileStructure[] = [];
    for (const [rel, content] of Object.entries(files)) {
        const abs = path.join(root, rel);
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, content, 'utf8');
        const structure = analyzeFileStructure(abs, content, root);
        if (structure) structures.push(structure);
    }
    const lexicalMap = buildLexicalMap(root, structures);
    const decoratorMap = new DecoratorMapBuilder(root).build(lexicalMap);
    return new EntryPointDetector(root, lexicalMap, decoratorMap, null, new Map()).detect();
}

const handlers = (index: Awaited<ReturnType<typeof detectFor>>) =>
    index.entryPoints.filter(ep => ep.type === 'event_handler');

test('host-delivered events are still entry points: window, document, process, and worker-scope addEventListener', async () => {
    const index = await detectFor({
        'src/app.ts':
            "export function mount() {\n" +
            "    window.addEventListener('resize', measure);\n" +
            '    document.addEventListener("keydown", onKey);\n' +
            "}\n",
        'src/server.js':
            "export function start() {\n" +
            "    process.on('SIGTERM', () => shutdown());\n" +
            "}\n",
        'public/sw.js':
            "self.addEventListener('install', onInstall);\n" +
            "addEventListener('fetch', (event) => event.respondWith(handle(event)));\n"
    });
    const found = handlers(index).map(ep => `${ep.relativePath}:${ep.startLine}`).sort();
    assert.deepEqual(found, ['public/sw.js:1', 'public/sw.js:2', 'src/app.ts:2', 'src/app.ts:3', 'src/server.js:2']);
});

test('subscriptions made by already-running code are not entry points (real axios lib/examples shapes)', async () => {
    const index = await detectFor({
        'lib/adapters/http.js':
            "export default function httpAdapter(config) {\n" +
            "    socket.on('error', function handleSocketError(err) {\n" +
            "    });\n" +
            "    config.signal.aborted ? abort() : config.signal.addEventListener('abort', abort);\n" +
            "    stream.on('end', flush).on('error', flush);\n" +
            "    request.upload.addEventListener('progress', uploadThrottled);\n" +
            "}\n",
        'examples/post/server.js':
            "export function handler(req, res) {\n" +
            "    req.on('data', function (chunk) {\n" +
            "    });\n" +
            "}\n"
    });
    assert.deepEqual(handlers(index), []);
});

test('receiver names that merely contain a host global are not host subscriptions', async () => {
    const index = await detectFor({
        'src/widget.ts':
            "export function wire() {\n" +
            "    myWindow.addEventListener('resize', f);\n" +
            "    this.process.on('exit', g);\n" +
            "}\n"
    });
    assert.deepEqual(handlers(index), []);
});

test('test files contribute no event-handler entry points, including test-mock method definitions', async () => {
    const index = await detectFor({
        'tests/unit/adapters/http.test.js':
            "process.on('warning', warningHandler);\n" +
            "res.on('data', (data) => {\n" +
            "});\n",
        'src/xhrShim.js':
            "export class MockXMLHttpRequest {\n" +
            "    addEventListener() {}\n" +
            "    removeEventListener(type, listener) {}\n" +
            "}\n"
    });
    assert.deepEqual(handlers(index), []);
});
