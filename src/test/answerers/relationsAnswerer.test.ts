import test from 'node:test';
import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { classifyAnswerRoute } from '../../answerers/answerRoute';
import { readHeadSha } from '../../answerers/indexSnapshot';
import {
    answerRelations, COMPUTED_LABEL, relationsQuestionText, similarDefinitions, unitStoreNameLookup
} from '../../answerers/relations/relationsAnswerer';
import { RepositoryContext } from '../../context/repositoryContext';
import { processAskRepoguideTokens } from '../../mcp/askRepoguideTokenProcessor';
import { ConversationHistory } from '../../query/conversationHistory';
import { EvidenceAnswerSynthesizer } from '../../query/evidenceAnswerSynthesizer';
import { EvidenceQueryTelemetrySnapshot } from '../../query/evidenceQueryTelemetry';
import { ExecutionPlan, ExecutionPlanner, PlanningRequest } from '../../query/executionPlanner';
import { QueryDispatcher } from '../../query/queryDispatcher';
import { ProgramGraphStore } from '../../store/programGraphStore';
import { buildFixtureGraph, DISKCACHE_FIXTURE_FILES, storeFor, WS_FIXTURE_FILES } from '../helpers/graphFixtures';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const GateStatusRendering = require('../../../webviews/sidebar/gateStatusRendering.js');

/**
 * T-021: the `relations` answerer (ADR-001 Q2) and its route through the planner, the dispatcher
 * and the MCP token path. Graphs are built by the real extractors over the trimmed diskcache/ws
 * fixtures (tinydb, held out, is not used).
 */

const DISKCACHE_WITH_DEQUE: Array<[string, string]> = [...DISKCACHE_FIXTURE_FILES, ['diskcache/persistent.py', 'python']];
const NO_CALLERS_FORBIDDEN = /\bno callers\b|\bnothing calls\b|\bnever called\b|\bis not called\b|\bdead code\b|\bunused\b|\bno one calls\b/i;

let dcStore: ProgramGraphStore | undefined;
let wsStoreCache: ProgramGraphStore | undefined;
async function diskcache(): Promise<ProgramGraphStore> {
    dcStore ??= storeFor((await buildFixtureGraph('diskcache', DISKCACHE_WITH_DEQUE)).graph);
    return dcStore;
}
async function ws(): Promise<ProgramGraphStore> {
    wsStoreCache ??= storeFor((await buildFixtureGraph('ws', WS_FIXTURE_FILES)).graph);
    return wsStoreCache;
}
const inCode = (names: string[]) => async (n: string) => names.includes(n);

// ---------------------------------------------------------------------------------------------
// The answerer
// ---------------------------------------------------------------------------------------------

test('callers: label first, opening names the subject and counts, facts are repo-relative call edges with precision', async () => {
    const { result, text } = await answerRelations('What calls toBuffer?', { graph: await ws() });
    const lines = text.split('\n');
    assert.equal(lines[0], COMPUTED_LABEL);
    assert.match(lines[1], /^`toBuffer` \(lib\/buffer-util\.js:\d+\) is called from \d+ resolved place/);
    assert.ok(['complete', 'partial'].includes(result.status), result.status);
    assert.equal(result.subject?.symbol, 'toBuffer');
    assert.ok(result.facts.some(f => f.symbol === 'sendAfterClose -> toBuffer' && f.direction === 'caller' && f.precision === 'precise'));
    for (const f of result.facts) {
        assert.ok(!path.isAbsolute(f.file) && !f.file.includes('\\'), f.file);
        assert.match(f.sourceId, /^graph:[^:]+:\d+$/);
    }
    assert.match(text, /^Coverage: The call graph covers the \d+ files RepoGuide indexed/m);
    assert.ok(!/✓|checked against your code|Verified/i.test(text), 'no trust badge in the text');
});

test('callees: a lower-confidence edge is labelled heuristic and makes the answer partial', async () => {
    const { result, text } = await answerRelations('What does WebSocket.send call?', { graph: await ws() });
    assert.match(text.split('\n')[1], /^`WebSocket\.send` \(lib\/websocket\.js:\d+\) makes resolved calls to \d+ function/);
    const sender = result.facts.find(f => f.symbol === 'WebSocket.send -> Sender.send');
    assert.ok(sender, 'Sender.send edge');
    assert.equal(sender.precision, 'heuristic');
    assert.equal(sender.direction, 'callee');
    assert.equal(result.status, 'partial');
});

test('ambiguous name: every definition is a candidate, each is answered separately, status ambiguous_subject', async () => {
    const { result, text } = await answerRelations('What calls incr?', { graph: await diskcache() });
    assert.equal(result.status, 'ambiguous_subject');
    assert.deepEqual(result.candidates.map(c => c.symbol).sort(), ['Cache.incr', 'DjangoCache.incr', 'FanoutCache.incr']);
    assert.equal(result.subjects.length, 3);
    assert.equal(result.subject, null, 'no single subject is singled out');
    assert.match(text.split('\n')[1], /^`incr` is defined 3 times, and the question does not say which/);
});

test('a qualifier resolves the ambiguity', async () => {
    const { result } = await answerRelations('What calls Cache.incr?', { graph: await diskcache() });
    assert.notEqual(result.status, 'ambiguous_subject');
    assert.deepEqual(result.subjects.map(s => s.symbol), ['Cache.incr']);
});

test('unknown name nowhere in the code: not_found, similar definitions listed but never answered about', async () => {
    const { result, text } = await answerRelations('What calls Cahce.incr?', { graph: await diskcache(), codeContainsName: inCode([]) });
    assert.equal(result.status, 'not_found');
    assert.equal(result.facts.length, 0);
    assert.ok(result.candidates.some(c => c.symbol === 'Cache.incr'), JSON.stringify(result.candidates));
    assert.match(text, /No function, method or class named `Cahce\.incr`/);
    assert.match(text, /Similar names that are defined \(not answered about\): .*Cache\.incr/);
});

test('a name in the code that is not a definition: cannot_determine for a calls question, not_applicable for a "used" question', async () => {
    const graph = await diskcache();
    const calls = await answerRelations('What calls recompute_value?', { graph, codeContainsName: inCode(['recompute_value']) });
    assert.equal(calls.result.status, 'cannot_determine');
    assert.equal(calls.result.abstention?.kind, 'cannot_determine_statically');
    assert.match(calls.text, /Cannot determine statically: recompute_value occurs in the code but is not a function, method or class/);
    const used = await answerRelations('Where is the GUID used?', { graph: await ws(), codeContainsName: inCode(['GUID']) });
    assert.equal(used.result.status, 'not_applicable');
    assert.equal(used.text, '');
});

test('no subject at all: not_applicable', async () => {
    const { result, text } = await answerRelations('Which functions call?', { graph: await ws(), codeContainsName: inCode([]) });
    assert.equal(result.status, 'not_applicable');
    assert.equal(text, '');
});

test('no call graph: not_indexed, said plainly', async () => {
    const empty = await answerRelations('What calls toBuffer?', { graph: null });
    assert.equal(empty.result.status, 'not_indexed');
    assert.equal(empty.result.abstention?.kind, 'not_indexed_yet');
    assert.match(empty.text, /no call graph for this folder yet/);
    const unloaded = await answerRelations('What calls toBuffer?', { graph: new ProgramGraphStore() });
    assert.equal(unloaded.result.status, 'not_indexed');
});

test('negative question: the No answer leads, with the scope', async () => {
    const { result, text } = await answerRelations('Does Deque.append call Cache.set?', { graph: await diskcache() });
    assert.match(text.split('\n')[1], /^No: no static call from Deque\.append to Cache\.set was found\./);
    assert.ok(['complete', 'partial'].includes(result.status), result.status);
});

test('shapefix: "Does anything call X besides Y?" is a callers question, not "anything is not a definition"', async () => {
    const { result, text } = await answerRelations('Does anything call _cull besides set?', { graph: await diskcache() });
    assert.ok(!/anything is not an indexed definition/.test(text), text);
    assert.equal(result.subject?.symbol, 'Cache._cull');
    assert.ok(result.facts.some(f => f.direction === 'caller'));
});

test('the answerer text never claims a symbol has no callers, for any definition in either fixture graph', async () => {
    for (const store of [await diskcache(), await ws()]) {
        for (const node of store.getAllNodes().filter(n => ['function', 'method'].includes(n.type) && n.symbol)) {
            const label = node.className ? `${node.className}.${node.symbol}` : node.symbol as string;
            const { text } = await answerRelations(`What calls ${label}?`, { graph: store });
            assert.ok(!NO_CALLERS_FORBIDDEN.test(text), `${label}: ${text}`);
        }
    }
});

test('a typed question gives the same result as the same question asked in words', async () => {
    const graph = await ws();
    const typed = await answerRelations(relationsQuestionText({ subject: 'toBuffer', relation: 'callers' }), { graph });
    const asked = await answerRelations('What calls toBuffer?', { graph });
    assert.deepEqual({ ...typed.result, timingMs: 0 }, { ...asked.result, timingMs: 0 });
    assert.equal(relationsQuestionText({ subject: 'X', relation: 'callees' }), 'What does X call?');
});

test('similar-name candidates: same last part of a dotted name, case-insensitive name, edit distance up to 2', async () => {
    const defs = (await diskcache()).getAllNodes().filter(n => ['function', 'method', 'class'].includes(n.type) && n.symbol);
    assert.ok(similarDefinitions('Cahce.incr', defs).some(c => c.symbol === 'Cache.incr'));
    assert.ok(similarDefinitions('cache', defs).some(c => c.symbol === 'Cache'));
    assert.ok(similarDefinitions('Cachee', defs).some(c => c.symbol === 'Cache'));
    assert.deepEqual(similarDefinitions('zz', defs), []);
});

test('unitStoreNameLookup matches whole words only, case-sensitive', async () => {
    const units: Record<string, string> = { a: 'const { GUID, kWebSocket } = require("./constants");', b: 'function GUIDE() {}' };
    const lookup = unitStoreNameLookup({
        searchByContent: async () => Object.keys(units).map(id => ({ id })),
        getUnit: async (id: string) => ({ content: units[id] })
    });
    assert.equal(await lookup('GUID'), true);
    assert.equal(await lookup('guid'), false);
    assert.equal(await lookup('UID'), false);
    assert.equal(await lookup('kWebSocket'), true);
});

test('readHeadSha reads HEAD without spawning git', () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-head-'));
    try {
        execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
        execFileSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=T', 'commit', '-q', '--allow-empty', '-m', 'x'], { cwd: repo });
        const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
        assert.equal(readHeadSha(repo), sha);
        assert.equal(readHeadSha(os.tmpdir()), undefined);
    } finally {
        fs.rmSync(repo, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------------------------
// Routing: planner, dispatcher, MCP token path
// ---------------------------------------------------------------------------------------------

function stubContext(dir: string): RepositoryContext {
    const noop = () => undefined;
    return {
        workspaceRoot: dir, repoguideDataDir: dir,
        getConfig: (_k: string, d?: unknown) => d as any,
        asRelativePath: (p: string) => p,
        logger: new Proxy({}, { get: () => noop }) as any,
        notifyInfo: noop, notifyWarning: noop, notifyError: noop
    };
}

function request(query: string, extra: Partial<PlanningRequest['constraints']> = {}): PlanningRequest {
    return { requestId: 'r', query, client: 'internal', workspaceRoot: '.', repoguideDir: '.', mode: 'answer', constraints: { allowLLMPlanning: true, ...extra } };
}

test('classifyAnswerRoute: Q2 relations for call-graph questions, slots from the index; nothing for other questions', async () => {
    const route = classifyAnswerRoute('What calls toBuffer?', await ws());
    assert.equal(route?.questionClass, 'Q2');
    assert.equal(route?.answerer, 'relations');
    assert.equal(route?.slots.subjectText, 'toBuffer');
    assert.equal(classifyAnswerRoute('What happens if I call ws.send() after the connection has already closed?'), undefined);
    // T-024: a default-value question is Q3 (value), not Q2.
    assert.equal(classifyAnswerRoute('What is the default size limit of a diskcache Cache?')?.answerer, 'value');
});

test('planner: a Q2 question gets the answerer route with regex planning even when LLM planning is allowed; answerRouting false gives no route', async () => {
    const planner = new ExecutionPlanner(stubContext(os.tmpdir()), undefined, undefined, undefined, await ws());
    // Long and multi-part, so the complexity scorer would otherwise pick LLM planning.
    const q = 'Which functions in the sender and the websocket modules call toBuffer, and what do those functions call in turn on the way down to the socket write?';
    const plan = await planner.plan(request(q), 'unused-model');
    assert.equal(plan.answerRoute?.kind, 'answerer');
    assert.equal(plan.metadata.planner, 'regex');
    assert.equal(plan.strategy.llmUsed, false);
    const open = await planner.plan(request('What calls toBuffer?', { answerRouting: false }), 'unused-model');
    assert.equal(open.answerRoute, undefined);
    const other = await planner.plan(request('How does Cache.cull() decide what and how much to remove?'), 'unused-model');
    assert.equal(other.answerRoute, undefined);
    // T-024: a default-value question is routed to Q3 (value).
    const value = await planner.plan(request('What is the default size limit of a diskcache Cache?'), 'unused-model');
    assert.equal(value.answerRoute?.answerer, 'value');
});

interface NetGuard { attempts: string[]; restore(): void }
function blockNetwork(): NetGuard {
    const attempts: string[] = [];
    const realFetch = globalThis.fetch;
    const realConnect = net.Socket.prototype.connect;
    globalThis.fetch = (async (input: unknown) => {
        attempts.push(`fetch ${String(input)}`);
        throw new TypeError('network blocked by test');
    }) as typeof fetch;
    net.Socket.prototype.connect = function (this: net.Socket, ...args: any[]) {
        attempts.push(`connect ${JSON.stringify(args[0])}`);
        process.nextTick(() => this.destroy(new Error('connect blocked by test')));
        return this;
    } as any;
    return { attempts, restore: () => { globalThis.fetch = realFetch; net.Socket.prototype.connect = realConnect; } };
}

/** A store whose every method resolves to an empty result (the open path then retrieves nothing). */
function emptyStore(overrides: Record<string, unknown> = {}): any {
    return new Proxy(overrides, { get: (t, k) => (k in t ? (t as any)[k] : k === 'then' ? undefined : async () => []) });
}

function dispatcherFor(graph: ProgramGraphStore, dir: string, planner: { plan: ExecutionPlanner['plan'] }, telemetry: EvidenceQueryTelemetrySnapshot[], unitStore: Record<string, unknown> = {}) {
    return new QueryDispatcher(new ConversationHistory(), { unitStore: emptyStore(unitStore), factStore: emptyStore(), bm25Store: emptyStore(), programGraphStore: graph }, stubContext(dir), {
        executionPlanner: planner as ExecutionPlanner, client: 'internal', telemetrySink: t => telemetry.push(t)
    });
}

test('no model is called for a relations answer: no fetch, no socket, no synthesis; the MCP token path gets the answer and the route', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-t021-'));
    const graph = await ws();
    const telemetry: EvidenceQueryTelemetrySnapshot[] = [];
    let synthCalls = 0;
    const realSynth = EvidenceAnswerSynthesizer.prototype.synthesize;
    EvidenceAnswerSynthesizer.prototype.synthesize = async () => { synthCalls++; return 'model text'; };
    const guard = blockNetwork();
    try {
        const planner = new ExecutionPlanner(stubContext(dir), undefined, undefined, undefined, graph);
        const dispatcher = dispatcherFor(graph, dir, planner, telemetry);
        const { answer, gateStatus } = await processAskRepoguideTokens(dispatcher.query('What calls toBuffer?'));
        assert.deepEqual(guard.attempts, [], 'no network attempt');
        assert.equal(synthCalls, 0, 'synthesizer never called');
        assert.ok(answer.startsWith(COMPUTED_LABEL), answer);
        assert.match(answer, /sendAfterClose/);
        assert.equal(gateStatus.computedBy, 'relations');
        assert.equal(gateStatus.route.answerer, 'relations');
        assert.equal(gateStatus.route.questionClass, 'Q2');
        assert.equal(gateStatus.route.slots.subjectText, 'toBuffer');
        assert.ok(['complete', 'partial'].includes(gateStatus.answerer.status));
        assert.notEqual(gateStatus.outcome, 'block');
        // The chip shows the plain label, never "Verified".
        assert.equal(GateStatusRendering.deriveGateChipInfo(gateStatus).text, 'Computed (no model)');
        // A partial and an ambiguous answer also start with the label: the gate adds nothing in front.
        for (const q of ['What does WebSocket.send call?', 'What calls close?']) {
            const r = await processAskRepoguideTokens(dispatcher.query(q));
            assert.ok(r.answer.startsWith(COMPUTED_LABEL), `${q}: ${r.answer.slice(0, 120)}`);
            assert.ok(['partial', 'ambiguous_subject'].includes(r.gateStatus.answerer.status), r.gateStatus.answerer.status);
        }
        assert.deepEqual(guard.attempts, [], 'no network attempt');
        assert.equal(synthCalls, 0, 'synthesizer never called');
        // MCP get_dependents/get_dependencies call computeRelations with the typed question: same result.
        const lookup = await dispatcher.computeRelations(relationsQuestionText({ subject: 'toBuffer', relation: 'callers' }));
        assert.deepEqual({ ...lookup.result, timingMs: 0 }, { ...telemetry[0].answerer, timingMs: 0, indexSnapshot: lookup.result.indexSnapshot });
    } finally {
        guard.restore();
        EvidenceAnswerSynthesizer.prototype.synthesize = realSynth;
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('not_applicable re-routes once to the open path with a plan that has no answerer route', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-t021-'));
    const graph = await ws();
    const telemetry: EvidenceQueryTelemetrySnapshot[] = [];
    const realPlanner = new ExecutionPlanner(stubContext(dir), undefined, undefined, undefined, graph);
    const requests: PlanningRequest[] = [];
    const planner = {
        plan: async (req: PlanningRequest, model: string): Promise<ExecutionPlan> => {
            requests.push(req);
            if (req.constraints?.answerRouting === false) {
                // The open path: a degenerate plan so the packet builder touches no store.
                const p = await realPlanner.plan({ ...req, constraints: { ...req.constraints, allowLLMPlanning: false } }, model);
                return { ...p, evidencePlan: { ...p.evidencePlan, queryType: 'unknown', symbolHints: [], fileHints: [], phrases: [], requiredEvidence: [] } } as ExecutionPlan;
            }
            return realPlanner.plan(req, model);
        }
    };
    const realSynth = EvidenceAnswerSynthesizer.prototype.synthesize;
    let synthCalls = 0;
    EvidenceAnswerSynthesizer.prototype.synthesize = async () => { synthCalls++; return 'Open-path answer.'; };
    const unitStore = {
        searchByContent: async () => [{ id: 'u1' }],
        getUnit: async () => ({ content: 'const { GUID } = require("./constants");' })
    };
    try {
        const dispatcher = dispatcherFor(graph, dir, planner, telemetry, unitStore);
        const { answer, gateStatus } = await processAskRepoguideTokens(dispatcher.query('Where is the GUID used?'));
        assert.equal(synthCalls, 1, 'the open path ran');
        assert.match(answer, /Open-path answer/);
        assert.equal(gateStatus.computedBy, undefined);
        assert.equal(gateStatus.route?.rerouted, true, 'the open-path token reports the re-route');
        assert.deepEqual(requests.map(r => r.constraints?.answerRouting), [true, false]);
        assert.equal(telemetry.at(-1)?.executionPlan?.answerRoute?.rerouted, true);
        assert.equal(telemetry.at(-1)?.executionPlan?.answerRoute?.kind, 'open');
    } finally {
        EvidenceAnswerSynthesizer.prototype.synthesize = realSynth;
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('chip: a computed answer shows the plain label; a blocked one still shows Blocked; others unchanged', () => {
    assert.equal(GateStatusRendering.deriveGateChipInfo({ outcome: 'pass', computedBy: 'relations' }).text, 'Computed (no model)');
    assert.equal(GateStatusRendering.deriveGateChipInfo({ outcome: 'revise', computedBy: 'relations' }).text, 'Computed (no model)');
    assert.equal(GateStatusRendering.deriveGateChipInfo({ outcome: 'block', computedBy: 'relations' }).text, 'Blocked');
    assert.equal(GateStatusRendering.deriveGateChipInfo({ outcome: 'pass' }).text, 'Verified');
});
