import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ProgramGraphBuilder } from '../../graph/programGraphBuilder';
import { ProgramGraph } from '../../graph/programGraphTypes';
import { extractLogicalUnits } from '../../indexing/logicalUnitExtractor';
import { extractFacts } from '../../indexing/factExtractor';
import { LogicalUnit } from '../../indexing/logicalUnitTypes';
import { FactRecord } from '../../indexing/factTypes';
import { LogicalUnitStore } from '../../store/logicalUnitStore';
import { FactStore } from '../../store/factStore';

/**
 * Ledger #93 (program graph precision). Every case runs the real unit and fact extractors over
 * trimmed excerpts of the two development repos (python-diskcache @ ebfa37cd, ws @ b54ca101)
 * under src/test/fixtures/graph-precision/. The held-out precision repo is deliberately NOT
 * used here, so these tests cannot tune the resolver toward it.
 *
 * "True positive" cases assert inclusion only, so they hold on the pre-fix builder (which linked
 * every call to up to 3 same-name targets) as well as after it.
 */

const FIXTURES = path.resolve(__dirname, '../../../src/test/fixtures/graph-precision');

interface Built {
    graph: ProgramGraph;
    units: LogicalUnit[];
}

async function buildFixtureGraph(repo: string, files: Array<[string, string]>): Promise<Built> {
    const units: LogicalUnit[] = [];
    const facts: FactRecord[] = [];
    for (const [relPath, language] of files) {
        const content = fs.readFileSync(path.join(FIXTURES, repo, relPath), 'utf8');
        const fileUnits = extractLogicalUnits(relPath, content, language);
        units.push(...fileUnits);
        for (const unit of fileUnits) {
            facts.push(...extractFacts(unit));
        }
    }
    const unitStore = {
        listIndexes: async () => units.map(u => ({
            id: u.id, type: u.type, symbol: u.symbol, filePath: u.filePath, language: u.language,
            startLine: u.startLine, endLine: u.endLine, role: u.role, parseStatus: u.parseStatus
        })),
        getUnit: async (id: string) => units.find(u => u.id === id)
    } as unknown as LogicalUnitStore;
    const factStore = {
        findByType: async (type: string) => facts.filter(f => f.factType === type)
    } as unknown as FactStore;
    const graph = await new ProgramGraphBuilder().build(unitStore, factStore, '/nonexistent-repo');
    return { graph, units };
}

function unitId(built: Built, filePath: string, symbol: string, className?: string): string {
    const matches = built.units.filter(u =>
        u.filePath === filePath && u.symbol === symbol && u.type !== 'branch'
        && (className === undefined ? u.metadata.className === undefined : u.metadata.className === className));
    assert.equal(matches.length, 1, `expected one unit ${filePath}::${className ?? ''}.${symbol}, got ${matches.length}`);
    return matches[0].id;
}

const CALL_EDGE_TYPES = new Set(['calls', 'calls_method', 'instantiates']);

/** Targets (as `file::Class.symbol`) of call edges from `fromId`, optionally only for one callee text. */
function callTargets(built: Built, fromId: string, callee?: string): string[] {
    const byId = new Map(built.units.map(u => [u.id, u]));
    const out = new Set<string>();
    for (const edge of built.graph.edges) {
        if (edge.from !== fromId || !CALL_EDGE_TYPES.has(edge.type)) {
            continue;
        }
        const text = edge.metadata?.callee ?? edge.metadata?.fullCall ?? edge.metadata?.className;
        if (callee !== undefined && text !== callee) {
            continue;
        }
        const target = byId.get(edge.to);
        if (!target) {
            continue;
        }
        out.add(`${target.filePath}::${target.metadata.className ? target.metadata.className + '.' : ''}${target.symbol}`);
    }
    return [...out].sort();
}

/** Targets reached from ANY unit (method, class or branch unit) for one callee text. */
function callTargetsFromAnyUnit(built: Built, callee: string): string[] {
    const ids = new Set<string>();
    for (const u of built.units) {
        for (const t of callTargets(built, u.id, callee)) {
            ids.add(t);
        }
    }
    return [...ids].sort();
}

const DISKCACHE_FILES: Array<[string, string]> = [
    ['diskcache/core.py', 'python'],
    ['diskcache/fanout.py', 'python'],
    ['diskcache/djangocache.py', 'python']
];
const WS_FILES: Array<[string, string]> = [
    ['lib/websocket.js', 'javascript'],
    ['lib/sender.js', 'javascript'],
    ['lib/websocket-server.js', 'javascript'],
    ['lib/event-target.js', 'javascript'],
    ['lib/buffer-util.js', 'javascript']
];

// ---------------------------------------------------------------------------------------------
// Regression cases (fail on the pre-fix builder)
// ---------------------------------------------------------------------------------------------

test('#93a: self.incr in Cache.decr links only to Cache.incr, not to the same-name incr on FanoutCache/DjangoCache', async () => {
    const built = await buildFixtureGraph('diskcache', DISKCACHE_FILES);
    const decr = unitId(built, 'diskcache/core.py', 'decr', 'Cache');
    assert.deepEqual(callTargets(built, decr, 'self.incr'), ['diskcache/core.py::Cache.incr']);
});

test('#93a: self.get in FanoutCache.read links to FanoutCache.get, not to Disk/JSONDisk/Cache get', async () => {
    const built = await buildFixtureGraph('diskcache', DISKCACHE_FILES);
    const read = unitId(built, 'diskcache/fanout.py', 'read', 'FanoutCache');
    assert.deepEqual(callTargets(built, read, 'self.get'), ['diskcache/fanout.py::FanoutCache.get']);
});

test('#93a: a call on an untyped receiver with an ambiguous name emits one unresolved record, not up to 3 guessed edges', async () => {
    const built = await buildFixtureGraph('diskcache', DISKCACHE_FILES);
    const set = unitId(built, 'diskcache/fanout.py', 'set', 'FanoutCache');
    // `shard = self._shards[index]; shard.set(...)`: shard's type is not established statically.
    assert.deepEqual(callTargets(built, set, 'shard.set'), []);
    const records = (built.graph.unresolvedCalls ?? []).filter(r => r.from === set && r.callee === 'shard.set');
    assert.equal(records.length, 1);
    assert.ok(records[0].candidateCount >= 2, 'the record says how many same-name definitions exist');

    // `params.get(...)` on a dict parameter: no edge to any repo `get`.
    const init = unitId(built, 'diskcache/djangocache.py', '__init__', 'DjangoCache');
    assert.deepEqual(callTargets(built, init, 'params.get'), []);
});

test('#93a / #94 (program graph): this._sender.send never targets the enclosing WebSocket.send, from any unit', async () => {
    const built = await buildFixtureGraph('ws', WS_FILES);
    // `this._sender = sender` where `const sender = new Sender(...)` in setSocket: the field type is known.
    assert.deepEqual(callTargetsFromAnyUnit(built, 'this._sender.send'), ['lib/sender.js::Sender.send']);
    assert.deepEqual(callTargetsFromAnyUnit(built, 'this._sender.ping'), ['lib/sender.js::Sender.ping']);
});

test('#93a: this.<field>.<method>() with an unknown field type is not linked to a same-name method', async () => {
    const built = await buildFixtureGraph('ws', WS_FILES);
    // this._socket is assigned from the `socket` parameter: its type is not known.
    assert.deepEqual(callTargetsFromAnyUnit(built, 'this._socket.pause'), []);
    const diskcache = await buildFixtureGraph('diskcache', DISKCACHE_FILES);
    // self._disk = disk(directory, **kwargs): `disk` is a parameter, so the type is not known.
    assert.deepEqual(callTargetsFromAnyUnit(diskcache, 'self._disk.put'), []);
});

test('#93a: a doctest line in a docstring does not type a variable (cache.get/cache.set on a `cache` parameter)', async () => {
    const built = await buildFixtureGraph('diskcache', DISKCACHE_FILES);
    // memoize_stampede(cache, ...): the docstring's `>>> cache = Cache()` is matched by the fact
    // extractor's regex fallback, but it says nothing about the parameter's type.
    const stampede = unitId(built, 'diskcache/core.py', 'memoize_stampede');
    assert.deepEqual(callTargets(built, stampede, 'cache.get'), []);
    assert.deepEqual(callTargets(built, stampede, 'cache.set'), []);
});

test('#93c: constructors of builtins (new Error, new Set) do not link to same-named repo members', async () => {
    const built = await buildFixtureGraph('ws', WS_FILES);
    assert.deepEqual(callTargetsFromAnyUnit(built, 'Error'), []);
    assert.deepEqual(callTargetsFromAnyUnit(built, 'Set'), []);
});

test('#93 (case): Python Cache(...) links to the imported Cache class, not to the FanoutCache.cache method', async () => {
    const built = await buildFixtureGraph('diskcache', DISKCACHE_FILES);
    // Called from __init__, not from the `cache` method itself: the old builder only skipped self-edges.
    const init = unitId(built, 'diskcache/fanout.py', '__init__', 'FanoutCache');
    assert.deepEqual(callTargets(built, init, 'Cache'), ['diskcache/core.py::Cache']);
});

test('#93 (JS method signature): a method definition line is not a call to its own name', async () => {
    const built = await buildFixtureGraph('ws', WS_FILES);
    // `close(cb) {` parsed out of class context reads as a call `close(cb)`.
    const serverClose = unitId(built, 'lib/websocket-server.js', 'close', 'WebSocketServer');
    assert.deepEqual(callTargets(built, serverClose, 'close'), []);
    const senderCtor = unitId(built, 'lib/sender.js', 'constructor', 'Sender');
    assert.deepEqual(callTargets(built, senderCtor, 'constructor'), []);
});

// ---------------------------------------------------------------------------------------------
// True positives (hold before and after the fix)
// ---------------------------------------------------------------------------------------------

test('TP: direct same-file function calls (close and senderOnError call setCloseTimer)', async () => {
    const built = await buildFixtureGraph('ws', WS_FILES);
    const close = unitId(built, 'lib/websocket.js', 'close', 'WebSocket');
    const senderOnError = unitId(built, 'lib/websocket.js', 'senderOnError');
    assert.ok(callTargets(built, close, 'setCloseTimer').includes('lib/websocket.js::setCloseTimer'));
    assert.ok(callTargets(built, senderOnError, 'setCloseTimer').includes('lib/websocket.js::setCloseTimer'));
});

test('TP: this.method() to a method of the same class (handleUpgrade -> shouldHandle, completeUpgrade)', async () => {
    const built = await buildFixtureGraph('ws', WS_FILES);
    const handleUpgrade = unitId(built, 'lib/websocket-server.js', 'handleUpgrade', 'WebSocketServer');
    assert.ok(callTargets(built, handleUpgrade, 'this.shouldHandle').includes('lib/websocket-server.js::WebSocketServer.shouldHandle'));
    assert.ok(callTargets(built, handleUpgrade, 'this.completeUpgrade').includes('lib/websocket-server.js::WebSocketServer.completeUpgrade'));
});

test('TP: self.method() to a method of the same class (set/add/incr/push -> _cull)', async () => {
    const built = await buildFixtureGraph('diskcache', DISKCACHE_FILES);
    for (const method of ['set', 'add', 'incr', 'push']) {
        const id = unitId(built, 'diskcache/core.py', method, 'Cache');
        assert.ok(callTargets(built, id, 'self._cull').includes('diskcache/core.py::Cache._cull'), method);
    }
});

test('TP: imported module function call (sendAfterClose -> toBuffer from ./buffer-util)', async () => {
    const built = await buildFixtureGraph('ws', WS_FILES);
    const sendAfterClose = unitId(built, 'lib/websocket.js', 'sendAfterClose');
    assert.ok(callTargets(built, sendAfterClose, 'toBuffer').includes('lib/buffer-util.js::toBuffer'));
});

test('TP: a call to a uniquely named method (websocket.setSocket -> WebSocket.setSocket)', async () => {
    const built = await buildFixtureGraph('ws', WS_FILES);
    const initAsClient = unitId(built, 'lib/websocket.js', 'initAsClient');
    assert.ok(callTargets(built, initAsClient, 'websocket.setSocket').includes('lib/websocket.js::WebSocket.setSocket'));
});

test('TP: benchmark ground-truth edges the program graph found before the fix (dc_cg_2, dc_cg_3, ws_cg_3)', async () => {
    const dc = await buildFixtureGraph('diskcache', DISKCACHE_FILES);
    const decr = unitId(dc, 'diskcache/core.py', 'decr', 'Cache');
    assert.ok(callTargets(dc, decr, 'self.incr').includes('diskcache/core.py::Cache.incr'));
    // Calls in memoize's nested wrapper/__cache_key__ are attributed to memoize (no nested-function units, #93b).
    const memoize = unitId(dc, 'diskcache/core.py', 'memoize', 'Cache');
    assert.ok(callTargets(dc, memoize, 'self.get').includes('diskcache/core.py::Cache.get'));
    assert.ok(callTargets(dc, memoize, 'self.set').includes('diskcache/core.py::Cache.set'));
    assert.ok(callTargets(dc, memoize, 'args_to_key').includes('diskcache/core.py::args_to_key'));

    const ws = await buildFixtureGraph('ws', WS_FILES);
    const send = unitId(ws, 'lib/websocket.js', 'send', 'WebSocket');
    assert.ok(callTargets(ws, send, 'sendAfterClose').includes('lib/websocket.js::sendAfterClose'));
    assert.ok(callTargets(ws, send, 'this._sender.send').includes('lib/sender.js::Sender.send'));
});
