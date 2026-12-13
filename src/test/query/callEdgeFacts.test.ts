import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
    buildCallEdgeFactsItem,
    CALL_EDGE_BUDGET_CHARS,
    CALL_GRAPH_EDGES_ITEM_ID,
    describeSubject,
    isCallGraphQuestion,
    resolveSubjects
} from '../../answerers/relations/callEdgeFacts';
import { buildEvidenceMessagesWithTelemetry, MAX_ITEM_CHARS } from '../../prompts/evidencePrompt';
import { EvidencePacket } from '../../query/evidencePacket';
import { buildFixtureGraph, DISKCACHE_FIXTURE_FILES, storeFor, WS_FIXTURE_FILES } from '../helpers/graphFixtures';

/**
 * Stage 2 of the call-graph plan (ledger #91, #92): explicit call-edge facts for call-graph
 * questions. Graphs come from the real extractors over trimmed diskcache/ws excerpts; the
 * regression packet is a real one stored by the 2026-10-31 stage-2 baseline run. tinydb (held
 * out) is deliberately not used.
 */

const DISKCACHE_WITH_DEQUE: Array<[string, string]> = [...DISKCACHE_FIXTURE_FILES, ['diskcache/persistent.py', 'python']];
const STAGE2_FIXTURES = path.resolve(__dirname, '../../../src/test/fixtures/stage2');

/** Wording that would claim a symbol has no callers. The edge facts must never produce it. */
const NO_CALLERS_FORBIDDEN = /\bno callers\b|\bnothing calls\b|\bnot called (?:by|from) anything\b|\bnever called\b|\bis not called\b|\bdead code\b|\bunused\b|\bno one calls\b/i;

async function diskcacheStore() {
    return storeFor((await buildFixtureGraph('diskcache', DISKCACHE_WITH_DEQUE)).graph);
}
async function wsStore() {
    return storeFor((await buildFixtureGraph('ws', WS_FIXTURE_FILES)).graph);
}

function quiet<T>(fn: () => T): T {
    const original = console.error;
    console.error = () => {};
    try {
        return fn();
    } finally {
        console.error = original;
    }
}

// ---------------------------------------------------------------------------------------------
// Regression: real stored baseline prompt
// ---------------------------------------------------------------------------------------------

test('regression s2_dc_8: the stored baseline prompt had no edge facts; with them, Deque.append shows push (unresolved), never Cache.set', async () => {
    const packet = JSON.parse(fs.readFileSync(path.join(STAGE2_FIXTURES, 'baseline_s2_dc_8_packet.json'), 'utf8')) as EvidencePacket;
    const before = quiet(() => buildEvidenceMessagesWithTelemetry(packet)).messages[0].content;
    assert.ok(!before.includes('CALL GRAPH EDGES'));
    assert.ok(!before.includes('10. CALL GRAPH QUESTIONS'));

    const item = buildCallEdgeFactsItem(packet.query, await diskcacheStore());
    assert.ok(item, 'a call-graph question naming indexed definitions gets edge facts');
    const after = quiet(() => buildEvidenceMessagesWithTelemetry({ ...packet, items: [...packet.items, item] }));
    const prompt = after.messages[0].content;
    assert.ok(prompt.includes('10. CALL GRAPH QUESTIONS'));
    assert.ok(after.telemetry.packedItemIds.includes(CALL_GRAPH_EDGES_ITEM_ID));
    assert.ok(prompt.includes('SUBJECT Deque.append (diskcache/persistent.py:'));
    assert.match(prompt, /UNRESOLVED call in Deque\.append \(diskcache\/persistent\.py:\d+\): self\._cache\.push, receiver type unknown/);
    assert.ok(!/caller Deque\.append \([^)]*\) -> callee Cache\.set/.test(prompt), 'no edge Deque.append -> Cache.set');
    // Packed in the priority prefix: before every code chunk of the stored packet.
    assert.ok(prompt.indexOf('CALL GRAPH EDGES') < prompt.indexOf('class Deque'));
});

test('regression s2_dc_8 (first after-run): a doctest line in a docstring is not a call edge', async () => {
    // The first stage-2 after-run listed "E26 CALLS caller Deque.append (persistent.py:331) ->
    // callee Deque [resolved: same-file]" -- line 331 is `>>> deque = Deque()` in the docstring,
    // read by the fact extractor's regex fallback -- and the model cited E26 in a false "yes".
    const item = buildCallEdgeFactsItem('Does Deque.append call Cache.set?', await diskcacheStore());
    assert.ok(item);
    assert.ok(!/caller Deque\.append \([^)]*\) -> callee Deque \(/.test(item.content), item.content);
});

// ---------------------------------------------------------------------------------------------
// True positives
// ---------------------------------------------------------------------------------------------

test('TP callers of a method: Which Cache methods call _cull? lists set, add, incr, push as resolved self-method edges', async () => {
    const item = buildCallEdgeFactsItem('Which Cache methods call _cull?', await diskcacheStore());
    assert.ok(item);
    for (const caller of ['set', 'add', 'incr', 'push']) {
        assert.match(item.content, new RegExp(`CALLS caller Cache\\.${caller} \\(diskcache/core\\.py:\\d+\\) -> callee Cache\\._cull \\(diskcache/core\\.py:\\d+\\) \\[resolved: self-method\\]`), caller);
    }
    assert.ok(!item.content.includes('SUBJECT Cache ('), 'the class only qualifies the method');
});

test('TP callees: What does WebSocket.send call? names sendAfterClose (same file) and Sender.send (inferred field type, labelled)', async () => {
    const item = buildCallEdgeFactsItem('What does WebSocket.send call?', await wsStore());
    assert.ok(item);
    assert.match(item.content, /caller WebSocket\.send \(lib\/websocket\.js:\d+\) -> callee sendAfterClose \(lib\/websocket\.js:\d+\) \[resolved: same-file\]/);
    assert.match(item.content, /caller WebSocket\.send \(lib\/websocket\.js:\d+\) -> callee Sender\.send \(lib\/sender\.js:\d+\) \[lower confidence: inferred field type\]/);
    assert.ok(!/-> callee \S*error/i.test(item.content), 'new Error is not an edge');
});

test('TP imported function: What calls toBuffer? names sendAfterClose via the import', async () => {
    const item = buildCallEdgeFactsItem('What calls toBuffer?', await wsStore());
    assert.ok(item);
    assert.match(item.content, /CALLS caller sendAfterClose \(lib\/websocket\.js:\d+\) -> callee toBuffer \(lib\/buffer-util\.js:\d+\) \[resolved: import\]/);
});

test('TP uniquely named method: What calls setSocket? carries the lower-confidence label', async () => {
    const item = buildCallEdgeFactsItem('What calls setSocket?', await wsStore());
    assert.ok(item);
    assert.match(item.content, /CALLS caller initAsClient \(lib\/websocket\.js:\d+\) -> callee WebSocket\.setSocket \(lib\/websocket\.js:\d+\) \[lower confidence: unique method name\]/);
});

// ---------------------------------------------------------------------------------------------
// Ambiguity, unresolved, and wording
// ---------------------------------------------------------------------------------------------

test('a shared name is listed per definition with its class, and an unresolved call is never promoted', async () => {
    const item = buildCallEdgeFactsItem('What calls incr?', await diskcacheStore());
    assert.ok(item);
    assert.ok(item.content.includes('NOTE: "incr" is defined 3 times'));
    for (const subject of ['Cache.incr (diskcache/core.py:', 'FanoutCache.incr (diskcache/fanout.py:', 'DjangoCache.incr (diskcache/djangocache.py:']) {
        assert.ok(item.content.includes(`SUBJECT ${subject}`), subject);
    }
    assert.match(item.content, /CALLS caller Cache\.decr \(diskcache\/core\.py:\d+\) -> callee Cache\.incr/);
    // shard.incr in FanoutCache.incr: the shard's type is unknown, so it stays UNRESOLVED.
    assert.match(item.content, /UNRESOLVED call in FanoutCache\.incr \(diskcache\/fanout\.py:\d+\): shard\.incr, receiver type unknown/);
    assert.ok(!/CALLS caller FanoutCache\.incr \([^)]*\) -> callee Cache\.incr/.test(item.content));
});

test('zero resolved callers is worded as "No resolved static callers found", never as "no callers"', async () => {
    const item = buildCallEdgeFactsItem('What calls Cache.push?', await diskcacheStore());
    assert.ok(item);
    assert.match(item.content, /No resolved static callers found; 1 unresolved call site\(s\) name push\./);
    assert.ok(item.content.includes('Dynamic dispatch, callbacks, event listeners and option functions may add callers or callees not listed.'));
    assert.ok(!NO_CALLERS_FORBIDDEN.test(item.content));
});

test('the no-callers wording can never be produced, for any definition in either fixture graph', async () => {
    for (const store of [await diskcacheStore(), await wsStore()]) {
        const graph = (store as unknown as { graph: { nodes: Record<string, { id: string; type: string; symbol?: string; className?: string }> } }).graph;
        for (const node of Object.values(graph.nodes)) {
            if (!['function', 'method', 'class'].includes(node.type) || !node.symbol) {
                continue;
            }
            const text = describeSubject(store, { node: store.getNode(node.id)!, label: node.symbol }, store.getUnresolvedCalls(), { next: 1 }).join('\n');
            assert.ok(!NO_CALLERS_FORBIDDEN.test(text), `${node.id}: ${text.match(NO_CALLERS_FORBIDDEN)?.[0]}`);
        }
    }
});

test('a callee called from several lines is one edge line listing every line', async () => {
    const item = buildCallEdgeFactsItem('What does WebSocketServer.handleUpgrade call?', await wsStore());
    assert.ok(item);
    // handleUpgrade calls abortHandshake(socket, 400) and abortHandshake(socket, 401).
    assert.match(item.content, /CALLS caller WebSocketServer\.handleUpgrade \(lib\/websocket-server\.js:\d+, \d+\) -> callee abortHandshake/);
});

test('a multi-hop question adds the subject\'s RESOLVED callees as second-hop subjects, never an unresolved one', async () => {
    const item = buildCallEdgeFactsItem('When Cache.decr runs, what does it call, and what does that call in turn?', await diskcacheStore());
    assert.ok(item);
    assert.match(item.content, /SUBJECT Cache\.incr \(diskcache\/core\.py:\d+\) \[method, second hop: called by Cache\.decr\]/);
    const deque = buildCallEdgeFactsItem('When Deque.append adds a value, what does it call, and what does that call in turn?', await diskcacheStore());
    assert.ok(deque);
    assert.ok(!deque.content.includes('second hop'), 'Deque.append calls nothing resolved, so no hop is guessed');
});

test('a subject the index does not define is reported as not found, not as uncalled', async () => {
    const item = buildCallEdgeFactsItem('What calls the recompute_value function inside Cache.memoize?', await diskcacheStore());
    assert.ok(item);
    assert.ok(item.content.includes('NOT FOUND as an indexed definition: recompute_value'));
    assert.ok(!NO_CALLERS_FORBIDDEN.test(item.content));
});

// ---------------------------------------------------------------------------------------------
// Scope: non-call-graph questions and packing
// ---------------------------------------------------------------------------------------------

test('non-call-graph benchmark questions that merely mention calling are not call-graph questions', () => {
    // The six development-repo benchmark questions (eval_data/benchmark) that contain a call verb
    // but are control-flow, branch, numeric, hypothetical or location questions.
    for (const q of [
        'Walk me through what Cache.set does when the key already exists, from the call down to the database update and any eviction.',
        'After calling close(), how long does ws wait for the closing handshake before it destroys the underlying socket by default?',
        'What happens if I call ws.send() after the connection has already closed?',
        'Trace what happens when close() is called on an open WebSocket, up to the point where the socket is torn down.',
        "What happens if I call ws.close(1005, 'bye')?"
    ]) {
        assert.equal(isCallGraphQuestion(q), false, q);
    }
    for (const q of ['Which Cache methods call _cull?', 'What does Cache.decr call to do its work?', 'What calls setCloseTimer in ws?', 'Where is args_to_key used?', 'Does Deque.append call Cache.set?']) {
        assert.equal(isCallGraphQuestion(q), true, q);
    }
});

test('a call-graph question naming nothing indexed gets no edge item, so its prompt is unchanged', async () => {
    assert.equal(buildCallEdgeFactsItem('Where is the GUID used to compute Sec-WebSocket-Accept defined, and where is it used?', await wsStore()), null);
    assert.equal(buildCallEdgeFactsItem('What happens if I call ws.send() after the connection has already closed?', await wsStore()), null);
});

test('subjects are resolved against defined symbols with class and file qualifiers', async () => {
    const ws = await wsStore();
    const close = resolveSubjects('What does WebSocketServer.close call?', ws);
    assert.deepEqual(close.subjects.map(s => s.label), ['WebSocketServer.close']);
    const abort = resolveSubjects('What does abortHandshake in lib/websocket-server.js call?', ws);
    assert.deepEqual(abort.subjects.map(s => `${s.node.filePath}::${s.label}`), ['lib/websocket-server.js::abortHandshake']);
});

test('the edge item is packed whole even when larger than MAX_ITEM_CHARS, and stays within its own cap', async () => {
    const item = buildCallEdgeFactsItem('What calls incr?', await diskcacheStore());
    assert.ok(item);
    const padded = { ...item, content: item.content + '\n' + 'X'.repeat(MAX_ITEM_CHARS) };
    assert.ok(padded.content.length > MAX_ITEM_CHARS);
    const packet: EvidencePacket = {
        query: 'What calls incr?', plan: { queryType: 'symbol_usage' } as unknown as EvidencePacket['plan'], items: [padded], facts: [],
        coverage: [], gaps: [], diagnostics: [], coverageScore: 1, matchedEvidenceTypes: []
    };
    const { messages, telemetry } = quiet(() => buildEvidenceMessagesWithTelemetry(packet));
    assert.equal(telemetry.itemsTruncated, 0);
    assert.ok(messages[0].content.includes(padded.content));
    assert.ok(item.content.length <= CALL_EDGE_BUDGET_CHARS);
});
