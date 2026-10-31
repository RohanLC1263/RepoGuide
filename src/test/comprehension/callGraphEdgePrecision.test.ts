import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeFileStructure } from '../../comprehension/staticAnalyzer';
import { extractFunctionNodes } from '../../comprehension/callGraph/functionNodeExtractor';
import { resolveEdges } from '../../comprehension/callGraph/edgeResolver';
import { FileStructure, FunctionEdge } from '../../comprehension/types';

/**
 * Ledger #94 (call_graph_v1 precision) and the #93c constructor case for this graph. Real
 * excerpts of the two development repos (python-diskcache @ ebfa37cd, ws @ b54ca101) under
 * src/test/fixtures/graph-precision/, run through the production analyzer and resolver. The
 * held-out precision repo is deliberately not used here.
 *
 * "True positive" cases assert inclusion only, so they hold before and after the fix.
 */

const FIXTURES = path.resolve(__dirname, '../../../src/test/fixtures/graph-precision');

interface Resolved {
    root: string;
    edges: FunctionEdge[];
    unresolvedCallees: string[];
}

function resolveFixture(repo: string, files: string[]): Resolved {
    const root = path.join(FIXTURES, repo);
    const structures: FileStructure[] = files.map(rel => {
        const abs = path.join(root, rel);
        const structure = analyzeFileStructure(abs, fs.readFileSync(abs, 'utf8'), root);
        assert.ok(structure, rel);
        return structure;
    });
    const nodes = extractFunctionNodes(structures);
    const { edges, unresolvedCalls } = resolveEdges(nodes, structures);
    return { root, edges, unresolvedCallees: unresolvedCalls.map(c => c.fullExpression ?? c.callee) };
}

/** `file::Class.fn` with a repo-relative, forward-slash file, from an absolute node id. */
function rel(r: Resolved, nodeId: string): string {
    const [file, name] = nodeId.split('::');
    return `${path.relative(r.root, file).split(path.sep).join('/')}::${name}`;
}

function targets(r: Resolved, from: string, callee: string): string[] {
    return [...new Set(r.edges
        .filter(e => rel(r, e.from) === from && e.callExpression === callee)
        .map(e => rel(r, e.to)))].sort();
}

const DISKCACHE = ['diskcache/core.py', 'diskcache/fanout.py', 'diskcache/djangocache.py'];
const WS = ['lib/websocket.js', 'lib/sender.js', 'lib/websocket-server.js', 'lib/event-target.js', 'lib/buffer-util.js'];

// ---------------------------------------------------------------------------------------------
// Regression cases (fail on the pre-fix resolver)
// ---------------------------------------------------------------------------------------------

test('#94: this._sender.send in WebSocket.send is not resolved to WebSocket.send itself', () => {
    const r = resolveFixture('ws', WS);
    // call_graph_v1 has no field-type information, so the honest outcome is unresolved.
    assert.deepEqual(targets(r, 'lib/websocket.js::WebSocket.send', 'send'), []);
    assert.deepEqual(targets(r, 'lib/websocket.js::WebSocket.close', 'close'), []);
    assert.ok(r.unresolvedCallees.includes('this._sender.send'));
});

test('#94: a this.<field>.<method>() call is never resolved by name alone', () => {
    const r = resolveFixture('ws', WS);
    assert.deepEqual(targets(r, 'lib/websocket.js::WebSocket.pause', 'pause'), []);
    assert.deepEqual(targets(r, 'lib/websocket.js::WebSocket.ping', 'ping'), []);
});

test('#94 (Python): self._disk.put is not resolved by the file-name heuristic', () => {
    const r = resolveFixture('diskcache', DISKCACHE);
    // `self._disk = disk(...)` from a parameter: type unknown. The old container heuristic matched
    // `'_disk'.split('_')[0] === ''`, which every file name "includes".
    assert.deepEqual(targets(r, 'diskcache/core.py::Cache.set', 'put'), []);
    assert.deepEqual(targets(r, 'diskcache/core.py::Cache.incr', 'put'), []);
});

test('#93c (call_graph_v1): new Error / new Set do not resolve to an error getter or a set function', () => {
    const r = resolveFixture('ws', WS);
    assert.deepEqual(targets(r, 'lib/websocket.js::WebSocket.send', 'Error'), []);
    assert.deepEqual(targets(r, 'lib/websocket-server.js::WebSocketServer.handleUpgrade', 'Set'), []);
    assert.deepEqual(targets(r, 'lib/websocket-server.js::WebSocketServer.constructor', 'Set'), []);
});

test('#93 (case, call_graph_v1): Python Cache(...) resolves to the Cache class, not FanoutCache.cache', () => {
    const r = resolveFixture('diskcache', DISKCACHE);
    assert.deepEqual(targets(r, 'diskcache/fanout.py::FanoutCache.cache', 'Cache'), ['diskcache/core.py::Cache']);
});

test('receiver-blind same-file match: shard.incr in FanoutCache.incr is not resolved to FanoutCache.incr itself', () => {
    const r = resolveFixture('diskcache', DISKCACHE);
    assert.deepEqual(targets(r, 'diskcache/fanout.py::FanoutCache.incr', 'incr'), []);
});

test('a function nested in another function is not a bare-name target from another file', () => {
    // `for decorator in reversed(decorators): worker = decorator(worker)` calls a loop variable.
    // The only non-method `decorator` in the excerpt is nested inside core.py's memoize_stampede,
    // where no other file can name it.
    const r = resolveFixture('diskcache', [...DISKCACHE, 'tests/plot_early_recompute.py']);
    assert.deepEqual(targets(r, 'tests/plot_early_recompute.py::main', 'decorator'), []);
});

test('self.get inside memoize\'s nested wrapper resolves to Cache.get (was unresolved: Disk.get shares core.py)', () => {
    const r = resolveFixture('diskcache', DISKCACHE);
    assert.deepEqual(targets(r, 'diskcache/core.py::Cache.wrapper', 'get'), ['diskcache/core.py::Cache.get']);
});

// ---------------------------------------------------------------------------------------------
// True positives (hold before and after the fix)
// ---------------------------------------------------------------------------------------------

test('TP: direct same-file function calls (close, senderOnError -> setCloseTimer; send -> sendAfterClose)', () => {
    const r = resolveFixture('ws', WS);
    assert.ok(targets(r, 'lib/websocket.js::WebSocket.close', 'setCloseTimer').includes('lib/websocket.js::setCloseTimer'));
    assert.ok(targets(r, 'lib/websocket.js::senderOnError', 'setCloseTimer').includes('lib/websocket.js::setCloseTimer'));
    assert.ok(targets(r, 'lib/websocket.js::WebSocket.send', 'sendAfterClose').includes('lib/websocket.js::sendAfterClose'));
});

test('TP: this.method() to a method of the same class (handleUpgrade -> shouldHandle, completeUpgrade)', () => {
    const r = resolveFixture('ws', WS);
    const from = 'lib/websocket-server.js::WebSocketServer.handleUpgrade';
    assert.ok(targets(r, from, 'shouldHandle').includes('lib/websocket-server.js::WebSocketServer.shouldHandle'));
    assert.ok(targets(r, from, 'completeUpgrade').includes('lib/websocket-server.js::WebSocketServer.completeUpgrade'));
});

test('TP: self.method() to a method of the same class (set/add/incr/push -> _cull; decr -> incr)', () => {
    const r = resolveFixture('diskcache', DISKCACHE);
    for (const method of ['set', 'add', 'incr', 'push']) {
        assert.ok(targets(r, `diskcache/core.py::Cache.${method}`, '_cull').includes('diskcache/core.py::Cache._cull'), method);
    }
    assert.ok(targets(r, 'diskcache/core.py::Cache.decr', 'incr').includes('diskcache/core.py::Cache.incr'));
});

test('TP: module function calls (__cache_key__ -> args_to_key; sendAfterClose -> imported toBuffer)', () => {
    const dc = resolveFixture('diskcache', DISKCACHE);
    assert.ok(targets(dc, 'diskcache/core.py::Cache.__cache_key__', 'args_to_key').includes('diskcache/core.py::args_to_key'));
    const ws = resolveFixture('ws', WS);
    assert.ok(targets(ws, 'lib/websocket.js::sendAfterClose', 'toBuffer').includes('lib/buffer-util.js::toBuffer'));
});

test('TP: a call to a uniquely named method (websocket.setSocket -> WebSocket.setSocket)', () => {
    const r = resolveFixture('ws', WS);
    assert.ok(targets(r, 'lib/websocket.js::initAsClient', 'setSocket').includes('lib/websocket.js::WebSocket.setSocket'));
});

test('TP: benchmark ground-truth edge wrapper -> self.set (dc_cg_3) resolves to Cache.set', () => {
    const r = resolveFixture('diskcache', DISKCACHE);
    assert.ok(targets(r, 'diskcache/core.py::Cache.wrapper', 'set').includes('diskcache/core.py::Cache.set'));
});
