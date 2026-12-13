import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as childProcess from 'node:child_process';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { classifyAnswerRoute, isImpactQuestion, isValueQuestion } from '../../answerers/answerRoute';
import { answerImpact, IMPACT_COMPUTED_LABEL, impactQuestionText, impactSubjectOf } from '../../answerers/impact/impactAnswerer';
import { answerRelations } from '../../answerers/relations/relationsAnswerer';
import { answerValue, VALUE_COMPUTED_LABEL, valueCandidates, valueQuestionText } from '../../answerers/value/valueAnswerer';
import { findValueSites, isLiteral, readValue } from '../../answerers/value/valueSites';
import { ImpactFinder } from '../../changes/impact';
import { RepositoryContext } from '../../context/repositoryContext';
import { directCallerSites } from '../../graph/directCallers';
import { processAskRepoguideTokens } from '../../mcp/askRepoguideTokenProcessor';
import { ConversationHistory } from '../../query/conversationHistory';
import { EvidenceAnswerSynthesizer } from '../../query/evidenceAnswerSynthesizer';
import { EvidenceQueryTelemetrySnapshot } from '../../query/evidenceQueryTelemetry';
import { ExecutionPlanner } from '../../query/executionPlanner';
import { QueryDispatcher } from '../../query/queryDispatcher';
import { ProgramGraphStore } from '../../store/programGraphStore';
import { buildFixtureGraph, GRAPH_FIXTURES, storeFor, WS_FIXTURE_FILES } from '../helpers/graphFixtures';

/**
 * T-024: the `value` (Q3) and `impact` (Q8) answerers, their routes, the one shared caller lookup
 * (relations, the change briefing and impact list the same call sites) and the no-model path.
 */

/** Wording an impact or value answer must never use (pre-registration 1.3). */
const OVERCERTAIN = /safe to change|nothing depends on|\bunused\b|dead code|no callers\b/i;

let wsGraph: ProgramGraphStore | undefined;
async function graph(): Promise<ProgramGraphStore> {
    wsGraph ??= storeFor((await buildFixtureGraph('ws', WS_FIXTURE_FILES)).graph);
    return wsGraph;
}

let repoRoot: string | undefined;
/** A git working tree with the ws graph fixtures plus planted value definitions. */
function repo(): string {
    if (repoRoot) {
        return repoRoot;
    }
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-t024-'));
    const root = path.join(parent, 'ws');
    const write = (rel: string, content: string) => {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), content);
    };
    for (const [rel] of WS_FIXTURE_FILES) {
        write(rel, fs.readFileSync(path.join(GRAPH_FIXTURES, 'ws', rel), 'utf8'));
    }
    write('lib/constants.js', [
        "'use strict';",
        "const hasBlob = typeof Blob !== 'undefined';",
        'module.exports = {',
        '  CLOSE_TIMEOUT: 30000,',
        "  GUID: '258EAFA5-E914-47DA-95CA-C5AB0DC85B11',",
        '  hasBlob',
        '};',
        ''
    ].join('\n'));
    write('lib/env.js', [
        "const env = { ...process.env };",
        "const sshCommand = env.GIT_SSH || 'ssh';",
        "const noProxy = (process.env.no_proxy || process.env.NO_PROXY || '').toLowerCase();",
        'if (!process.env.WS_NO_BUFFER_UTIL) { noProxy.trim(); }',
        "const mode = process.env.MODE_X || 'dev';",
        'const modeNumber = Number(process.env.MODE_X);',
        'export const NETWORK_TIMEOUT = 30 * 1000; // in milliseconds',
        "export const TOKEN = process.env.YARN_AUTH_TOKEN || process.env.NPM_AUTH_TOKEN;",
        'function helper(limit = 64, { depth = 3 } = {}) {',
        '  const LOCAL_ONLY = 5;',
        '  return { maxDepth: depth, size: limit, LOCAL_ONLY };',
        '}',
        'class Box {',
        '  static CAPACITY = 7;',
        '  constructor() { this.retries = 2; }',
        '}',
        'module.exports = { sshCommand, mode, modeNumber, helper, Box };',
        ''
    ].join('\n'));
    write('pkg/settings.py', [
        'import os',
        'try:',
        '    from django.core.cache.backends.base import DEFAULT_TIMEOUT',
        'except ImportError:',
        '    DEFAULT_TIMEOUT = 300',
        '',
        'DBNAME = \'cache.db\'',
        'ENOVAL = Constant(\'ENOVAL\')',
        'DEFAULT_SETTINGS = {',
        "    'size_cap': 2**30,  # 1gb",
        "    'protocol': pickle.HIGHEST_PROTOCOL,",
        '}',
        'netrc_path = os.environ.get("NETRC")',
        'db_timeout = params.get(\'DATABASE_TIMEOUT\', 0.010)',
        '',
        '',
        'class Table:',
        '    default_cap = 10',
        '    id_class = int',
        '',
        '    def __init__(self, cache_size: int = default_cap, timeout=60):',
        '        local_thing = 3',
        '        self.timeout = timeout',
        '',
        '',
        'class Fanout:',
        '    def __init__(self, shards=8, timeout=0.010):',
        '        pass',
        '',
        '    def cache(self, name, timeout=60):',
        '        """Return a cache with `timeout = 99` in its docs."""',
        '        return name',
        ''
    ].join('\n'));
    write('pkg/other.py', 'from .settings import DBNAME\n\nLOCAL_DB = DBNAME\n');
    write('lib/spawn.js', [
        'function start() {',
        "  let nodeFlags = process.env.NODE_FLAGS || '';",
        '  return { env: { NODE_FLAGS: nodeFlags } };',
        '}',
        'module.exports = { start };',
        ''
    ].join('\n'));
    write('scripts/build.js', 'const nodeFlags = { inline: false };\nmodule.exports = nodeFlags;\n');
    write('tests/test_settings.py', 'TEST_ONLY_LIMIT = 1\n');
    write('docs/guide.md', 'DBNAME = "not code"\n');
    childProcess.execFileSync('git', ['init', '-q'], { cwd: root });
    childProcess.execFileSync('git', ['add', '.'], { cwd: root });
    repoRoot = root;
    return root;
}

function valueStores() {
    return { workspaceRoot: repo(), facts: null, indexSnapshot: 'test' };
}

async function impactStores() {
    return { workspaceRoot: repo(), graph: await graph(), indexSnapshot: 'test' };
}

// ---------------------------------------------------------------------------------------------
// Literals and sites
// ---------------------------------------------------------------------------------------------

test('value literals: numbers, strings, arithmetic of numbers, literal containers; never a call, a name expression or a built string', () => {
    for (const s of ['10', '-1', '0.010', '0x1F', '1_000', '2**30', '30 * 1000', '100 * 1024 * 1024', "'cache.db'", '"1.18.1"', 'None', 'True', '[1, 2]', "{'a': 1}", '()', "('a', 'b')"]) {
        assert.ok(isLiteral(s, 'python'), s);
    }
    for (const s of ['null', 'undefined', 'false', '`plain`', '{ a: 1, b: \'x\' }', '-1']) {
        assert.ok(isLiteral(s, 'js'), s);
    }
    for (const s of ["'a' + 'b'", "f'{x}'", 'certs.where()', 'Constant(\'X\')', 'pickle.HIGHEST_PROTOCOL', 'a * 2', '[x, 1]']) {
        assert.equal(isLiteral(s, 'python'), false, s);
    }
    for (const s of ['`${a}/b`', "typeof Blob !== 'undefined'", 'getConfigDir()']) {
        assert.equal(isLiteral(s, 'js'), false, s);
    }
    assert.deepEqual(readValue("process.env.NO_PROXY || ''", 'js'), { kind: 'chain', text: "process.env.NO_PROXY || ''", steps: ['the environment variable NO_PROXY'], literal: "''" });
    assert.equal(readValue('process.env.NPM_AUTH_TOKEN', 'js').kind, 'computed');
    assert.deepEqual(readValue('JSONStorage', 'python'), { kind: 'name', text: 'JSONStorage' });
});

test('value sites: module and class constants, properties, parameter defaults, keyed fallbacks, environment reads and imports; locals, docstrings, tests and docs are not sites', async () => {
    const root = repo();
    const kinds = async (name: string) => (await findValueSites(root, name)).sites.map(s => `${s.file}:${s.line} ${s.kind} ${s.reading.kind}${s.reading.kind === 'literal' || s.reading.kind === 'name' ? ' ' + s.reading.text : ''}`);
    assert.deepEqual(await kinds('DBNAME'), ['pkg/other.py:1 import computed', 'pkg/settings.py:7 module_constant literal \'cache.db\'']);
    assert.deepEqual(await kinds('CLOSE_TIMEOUT'), ['lib/constants.js:4 property literal 30000']);
    assert.deepEqual(await kinds('size_cap'), ['pkg/settings.py:10 property literal 2**30']);
    assert.equal((await findValueSites(root, 'size_cap')).sites[0].comment, '1gb');
    assert.deepEqual(await kinds('default_cap'), ['pkg/settings.py:18 class_constant literal 10']);
    assert.deepEqual(await kinds('GIT_SSH'), ["lib/env.js:2 keyed_fallback literal 'ssh'"]);
    assert.deepEqual(await kinds('NETRC'), ['pkg/settings.py:13 environment_read computed']);
    assert.deepEqual(await kinds('DATABASE_TIMEOUT'), ['pkg/settings.py:14 keyed_fallback literal 0.010']);
    assert.deepEqual(await kinds('CAPACITY'), ['lib/env.js:14 class_constant literal 7']);
    assert.deepEqual(await kinds('retries'), ['lib/env.js:15 attribute literal 2']);
    assert.deepEqual(await kinds('limit'), ['lib/env.js:9 parameter_default literal 64']);
    assert.deepEqual(await kinds('depth'), ['lib/env.js:9 parameter_default literal 3']);
    // The docstring's `timeout = 99` and the `self.timeout = timeout` attribute are not literal values.
    assert.deepEqual(await kinds('timeout'), [
        'pkg/settings.py:21 parameter_default literal 60', 'pkg/settings.py:23 attribute name timeout',
        'pkg/settings.py:27 parameter_default literal 0.010', 'pkg/settings.py:30 parameter_default literal 60'
    ]);
    assert.deepEqual(await kinds('LOCAL_ONLY'), [], 'a function-local variable and a shorthand property are not definitions');
    assert.deepEqual(await kinds('local_thing'), []);
    const testOnly = await findValueSites(root, 'TEST_ONLY_LIMIT');
    assert.deepEqual(testOnly.sites, []);
    assert.equal(testOnly.linesNotRead.test, 1);
});

// ---------------------------------------------------------------------------------------------
// The value answer
// ---------------------------------------------------------------------------------------------

test('value: one literal definition is complete, label first, the value exactly as written with its comment', async () => {
    const a = await answerValue('What is the value of NETWORK_TIMEOUT?', valueStores());
    assert.equal(a.result.status, 'complete');
    assert.equal(a.result.answerer, 'value');
    assert.ok(a.text.startsWith(VALUE_COMPUTED_LABEL));
    assert.match(a.text, /`NETWORK_TIMEOUT` is `30 \* 1000`: module-level constant \(lib\/env\.js:7\)\. Comment in the code: "in milliseconds"\./);
    assert.doesNotMatch(a.text, /30000/, 'never evaluated');
    assert.deepEqual(a.result.facts.map(f => [f.kind, f.file, f.line, f.value, f.precision]), [['value', 'lib/env.js', 7, '30 * 1000', 'precise']]);
});

test('value: an internal import is not a definition; a name is followed one step to a single literal, a builtin or a class', async () => {
    const db = await answerValue('What is DBNAME set to?', valueStores());
    assert.equal(db.result.status, 'complete');
    assert.deepEqual(db.result.facts.map(f => `${f.file}:${f.line}`), ['pkg/settings.py:7']);
    const cs = await answerValue('What is the default cache_size?', valueStores());
    assert.equal(cs.result.status, 'complete');
    assert.match(cs.text, /`cache_size` is `default_cap`, which is `10`: default of the parameter of `Table.__init__` \(pkg\/settings\.py:21\); `default_cap` is set at pkg\/settings\.py:18\./);
    const id = await answerValue('', valueStores(), { symbol: 'Table.id_class' });
    assert.match(id.text, /`int`, a built-in type/);
});

test('value: a name is followed only to a definition visible from its file (same file or imported), never to a same-named constant elsewhere', async () => {
    const stores = valueStores();
    const flags = await answerValue('What is NODE_FLAGS set to?', stores);
    const prop = flags.result.facts.find(f => f.file === 'lib/spawn.js' && f.line === 3);
    assert.ok(prop, flags.text);
    assert.doesNotMatch(flags.text, /inline: false|scripts\/build\.js/);
    const local = await answerValue('What is LOCAL_DB set to?', stores);
    assert.match(local.text, /`DBNAME`, which is `'cache\.db'`/);
});

test('value: several definitions are all listed with their place; a class or file qualifier narrows them', async () => {
    const all = await answerValue('What is the default timeout?', valueStores());
    assert.equal(all.result.status, 'partial', 'the attribute set from a parameter is computed');
    assert.equal(all.result.facts.length, 4);
    const fan = await answerValue('What is the default timeout of Fanout?', valueStores());
    assert.equal(fan.result.status, 'complete');
    assert.deepEqual(fan.result.facts.map(f => [f.line, f.value]), [[27, '0.010'], [30, '60']]);
    assert.match(fan.text, /set in 2 places in the code, each with its own value/);
    assert.match(fan.text, /`0\.010`: default of the parameter of `Fanout\.__init__` \(pkg\/settings\.py:27\)/);
    const typed = await answerValue(valueQuestionText({ symbol: 'timeout', scope: 'Fanout' }), valueStores(), { symbol: 'timeout', scope: 'Fanout' });
    assert.deepEqual(typed.result.facts, fan.result.facts);
});

test('value: environment fallbacks give the literal the code falls back to, through another variable when chained', async () => {
    const np = await answerValue('What does no_proxy fall back to?', valueStores());
    assert.equal(np.result.status, 'complete');
    assert.match(np.text, /the environment variable NO_PROXY, then `''`/);
    const mode = await answerValue('What does MODE_X fall back to?', valueStores());
    assert.equal(mode.result.status, 'partial', 'one read falls back to a literal, the other has no default');
    assert.match(mode.text, /no value written here .*environment variable MODE_X, with no default here/);
});

test('value: computed, environment without a default, another variable only, or two branches -> cannot_determine with the lines and reasons, never a value', async () => {
    const cases: Array<[string, RegExp]> = [
        ['What is the value of ENOVAL?', /result of calling `Constant`/],
        ['What is hasBlob set to?', /a test evaluated when the program runs/],
        ['What does NETRC fall back to?', /environment variable NETRC, with no default/],
        ['What does YARN_AUTH_TOKEN fall back to?', /environment variable NPM_AUTH_TOKEN, with no default/],
        ['What is the value of DEFAULT_TIMEOUT?', /set 2 times in pkg\/settings\.py \(pkg\/settings\.py:3, pkg\/settings\.py:5\), so which value applies depends on which branch runs/]
    ];
    for (const [q, reason] of cases) {
        const a = await answerValue(q, valueStores());
        assert.equal(a.result.status, 'cannot_determine', q);
        assert.equal(a.result.abstention?.kind, 'cannot_determine_statically', q);
        assert.match(a.text, reason, q);
        if (!/DEFAULT_TIMEOUT/.test(q)) {
            assert.ok(a.result.facts.every(f => f.value === undefined), `${q}: no value stated`);
        }
    }
});

test('value: a code name with no definition in product code is not_found, scoped to the search; a guessed plain-word name is not_applicable', async () => {
    const nf = await answerValue('What is the value of NoSuchConstant?', valueStores());
    assert.equal(nf.result.status, 'not_found');
    assert.match(nf.text, /No definition of `NoSuchConstant` was found in the product code/);
    assert.match(nf.text, /does not show it is absent from the program/);
    const testOnly = await answerValue('What is TEST_ONLY_LIMIT set to?', valueStores());
    assert.equal(testOnly.result.status, 'not_found');
    assert.match(testOnly.text, /1 in tests/);
    const guess = await answerValue('What is the default maximum frame length?', valueStores());
    assert.equal(guess.result.status, 'not_applicable');
    assert.equal(guess.text, '');
});

test('value: typed input is searched as written: empty is not_applicable, regex or option-looking text is not_found without error', async () => {
    assert.equal((await answerValue('', valueStores(), { symbol: '' })).result.status, 'not_applicable');
    for (const symbol of ['(a+)+$', '--open-files-in-pager=calc', '-e']) {
        const a = await answerValue(valueQuestionText({ symbol }), valueStores(), { symbol });
        assert.equal(a.result.status, 'not_found', symbol);
    }
});

test('value subject names: quoted, code-shaped and dotted names first, plain words joined in three spellings, qualifiers last', () => {
    assert.deepEqual(valueCandidates('What is the value of `size_limit`?').map(c => c.name), ['size_limit']);
    assert.deepEqual(valueCandidates('What is TinyDB.default_table_name set to?').map(c => [c.name, c.qualifiers]), [['default_table_name', ['TinyDB']]]);
    assert.deepEqual(valueCandidates('What is the default timeout of FanoutCache?').map(c => [c.name, c.fromPlainWords]),
        [['timeout', true], ['TIMEOUT', true], ['FanoutCache', false]]);
    assert.deepEqual(valueCandidates('What is the default size limit of a diskcache Cache?').map(c => c.name).slice(0, 3), ['size_limit', 'sizeLimit', 'SIZE_LIMIT']);
});

// ---------------------------------------------------------------------------------------------
// Impact and the one caller lookup
// ---------------------------------------------------------------------------------------------

test('one caller lookup: relations, the briefing ImpactFinder and the impact answer list the same direct call sites', async () => {
    const g = await graph();
    const root = repo();
    const node = g.getAllNodes().find(n => n.symbol === 'toBuffer' && n.type === 'function');
    assert.ok(node, 'toBuffer in the fixture graph');
    const shared = directCallerSites(g, node.id).map(s => `${s.caller.filePath}:${s.line}`).sort();
    assert.ok(shared.length > 0);
    const relations = await answerRelations('What calls toBuffer?', { graph: g, indexSnapshot: 'test' });
    const relationSites = relations.result.facts.filter(f => f.direction === 'caller').map(f => `${f.file}:${f.line}`).sort();
    const finder = new ImpactFinder(root, new Map(), g);
    await finder.init();
    const briefing = await finder.callersOf({ name: 'toBuffer', shortName: 'toBuffer', kind: 'function', startLine: node.startLine ?? 1, endLine: node.endLine ?? 1 }, node.filePath, 100);
    const briefingSites = briefing.callers.map(c => `${c.file}:${c.line}`).sort();
    const impact = await answerImpact('What is directly affected if I change toBuffer?', await impactStores());
    const impactSites = impact.result.facts.filter(f => f.kind === 'impact').map(f => `${f.file}:${f.line}`).sort();
    assert.deepEqual(relationSites, shared);
    assert.deepEqual(briefingSites, shared);
    assert.deepEqual(impactSites, shared);
});

test('impact: direct callers listed with precision, label first, says direct only, never over-certain wording', async () => {
    const a = await answerImpact('What is directly affected if I change toBuffer?', await impactStores());
    assert.ok(a.text.startsWith(IMPACT_COMPUTED_LABEL));
    assert.ok(['complete', 'partial'].includes(a.result.status));
    assert.match(a.text, /directly affects \d+ call sites? in \d+ files?/);
    assert.match(a.text, /direct impact only/i);
    assert.match(a.text, /\[precise\]|\[heuristic: matched by name\]/);
    assert.doesNotMatch(a.text, OVERCERTAIN);
    assert.ok(a.result.facts.every(f => !path.isAbsolute(f.file)));
});

test('impact: a name with several definitions is ambiguous, each listed separately; a file picks one', async () => {
    const amb = await answerImpact('', await impactStores(), { symbol: 'ping' });
    assert.equal(amb.result.status, 'ambiguous_subject');
    assert.equal(amb.result.subjects.length, 2);
    assert.match(amb.text, /`ping` is defined 2 times/);
    assert.doesNotMatch(amb.text, OVERCERTAIN);
    const one = await answerImpact(impactQuestionText({ symbol: 'ping', file: 'sender.js' }), await impactStores(), { symbol: 'ping', file: 'sender.js' });
    assert.notEqual(one.result.status, 'ambiguous_subject');
    assert.equal(one.result.subject?.file, 'lib/sender.js');
    assert.equal(one.result.subject?.symbol, 'Sender.ping');
});

test('impact: no callers found reads "No direct callers found in the indexed code" with coverage, never "unused" or "safe"', async () => {
    const g = await graph();
    const lonely = g.getAllNodes().find(n => n.type === 'function' && n.symbol && directCallerSites(g, n.id).length === 0
        && g.getNodesBySymbol(n.symbol).length === 1 && !g.getUnresolvedCalls().some(u => u.callee.split('.').pop() === n.symbol));
    assert.ok(lonely, 'a fixture function with no callers');
    const a = await answerImpact('', await impactStores(), { symbol: lonely.symbol as string });
    assert.equal(a.result.status, 'partial');
    assert.match(a.text, /No direct callers found in the indexed code/);
    assert.match(a.text, /Coverage: Direct impact only/);
    assert.doesNotMatch(a.text, OVERCERTAIN);
});

test('impact: an unknown name or a name in an unindexed language is not_found and says what is not covered; empty is not_applicable; no graph is not_indexed', async () => {
    for (const symbol of ['fail_with_log', 'NoSuchFunction', '(a+)+$']) {
        const a = await answerImpact(impactQuestionText({ symbol }), await impactStores(), { symbol });
        assert.equal(a.result.status, 'not_found', symbol);
        assert.match(a.text, /shell scripts or other languages, were not searched/);
        assert.doesNotMatch(a.text, OVERCERTAIN);
    }
    assert.equal((await answerImpact('', await impactStores(), { symbol: '' })).result.status, 'not_applicable');
    assert.equal((await answerImpact('What breaks if I change toBuffer?', { workspaceRoot: repo(), graph: null })).result.status, 'not_indexed');
});

test('impact subject: backticks, the word after change/rename/remove, then a code-shaped name; a file narrows', () => {
    assert.deepEqual(impactSubjectOf('What is directly affected if I change `toBuffer`?'), { name: 'toBuffer', file: undefined });
    assert.deepEqual(impactSubjectOf('If I rename setCloseTimer, what breaks?'), { name: 'setCloseTimer', file: undefined });
    assert.deepEqual(impactSubjectOf('What is the impact of changing the get method?').name, 'get');
    assert.deepEqual(impactSubjectOf('What would break if I change abortHandshake in websocket.js?'), { name: 'abortHandshake', file: 'websocket.js' });
});

// ---------------------------------------------------------------------------------------------
// Routing and the no-model path
// ---------------------------------------------------------------------------------------------

test('routing: Q8 impact and Q3 value after Q2, Q9 and Q1; "If" questions only as "If I change X, what"', () => {
    for (const q of ['What is directly affected if I change toBuffer?', 'What breaks if I remove Cache.get?', 'What depends on setCloseTimer?',
        'What is the impact of changing sendAfterClose?', 'If I change setCloseTimer, what breaks?']) {
        assert.ok(isImpactQuestion(q), q);
        assert.equal(classifyAnswerRoute(q)?.answerer, 'impact', q);
    }
    for (const q of ['What is the value of DBNAME?', 'What is the default timeout of FanoutCache?', 'What is NETWORK_TIMEOUT set to?',
        'What does GIT_SSH fall back to?', 'What does MODE_PICKLE equal?', 'How many items does cull remove by default?']) {
        assert.ok(isValueQuestion(q), q);
        assert.equal(classifyAnswerRoute(q)?.answerer, 'value', q);
    }
    for (const q of ['If I create FanoutCache(shards=4) and leave size_limit at its default, what size limit does each shard get?',
        'If I call ws.close(1005), what happens?', 'What happens if I call ws.close(1005, \'bye\')?', 'How does Cache.cull() decide what and how much to remove?']) {
        assert.equal(classifyAnswerRoute(q)?.answerer, undefined, q);
    }
    // Earlier classes keep their questions.
    assert.equal(classifyAnswerRoute('What calls toBuffer?')?.answerer, 'relations');
    assert.equal(classifyAnswerRoute('Where is the default timeout defined?')?.answerer, 'locate');
});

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

function emptyStore(): any {
    return new Proxy({}, { get: (_t, k) => (k === 'then' ? undefined : async () => []) });
}

test('no model is called for a value or an impact answer: no fetch, no socket, no synthesis; MCP typed calls give the chat result', async () => {
    const root = repo();
    const g = await graph();
    const telemetry: EvidenceQueryTelemetrySnapshot[] = [];
    let synthCalls = 0;
    const realSynth = EvidenceAnswerSynthesizer.prototype.synthesize;
    EvidenceAnswerSynthesizer.prototype.synthesize = async () => { synthCalls++; return 'model text'; };
    const attempts: string[] = [];
    const realFetch = globalThis.fetch;
    const realConnect = net.Socket.prototype.connect;
    globalThis.fetch = (async (input: unknown) => { attempts.push(`fetch ${String(input)}`); throw new TypeError('blocked'); }) as typeof fetch;
    net.Socket.prototype.connect = function (this: net.Socket, ...args: any[]) {
        attempts.push(`connect ${JSON.stringify(args[0])}`);
        process.nextTick(() => this.destroy(new Error('blocked')));
        return this;
    } as any;
    try {
        const planner = new ExecutionPlanner(stubContext(root), undefined, undefined, undefined, g);
        const dispatcher = new QueryDispatcher(new ConversationHistory(), { unitStore: emptyStore(), factStore: emptyStore(), bm25Store: emptyStore(), programGraphStore: g }, stubContext(root), {
            executionPlanner: planner, client: 'internal', telemetrySink: t => telemetry.push(t)
        });
        const cases: Array<[string, string, string, string]> = [
            ['What is the value of NETWORK_TIMEOUT?', 'value', 'Q3', 'complete'],
            ['What is hasBlob set to?', 'value', 'Q3', 'cannot_determine'],
            ['What is directly affected if I change toBuffer?', 'impact', 'Q8', ''],
            ['What breaks if I change ping?', 'impact', 'Q8', 'ambiguous_subject']
        ];
        for (const [q, answerer, cls, status] of cases) {
            const { answer, gateStatus } = await processAskRepoguideTokens(dispatcher.query(q));
            assert.ok(answer.startsWith('Computed from your code, no model used.'), `${q}: ${answer.slice(0, 200)}`);
            assert.equal(gateStatus.computedBy, answerer);
            assert.equal(gateStatus.route.questionClass, cls);
            assert.notEqual(gateStatus.outcome, 'block');
            if (status) {
                assert.equal(gateStatus.answerer.status, status, q);
            }
        }
        assert.deepEqual(attempts, [], 'no network attempt');
        assert.equal(synthCalls, 0, 'synthesizer never called');
        const typedValue = await dispatcher.computeValue(valueQuestionText({ symbol: 'NETWORK_TIMEOUT' }), { symbol: 'NETWORK_TIMEOUT' });
        assert.deepEqual(typedValue.result.facts, telemetry[0].answerer?.facts);
        const typedImpact = await dispatcher.computeImpact(impactQuestionText({ symbol: 'toBuffer' }), { symbol: 'toBuffer' });
        assert.deepEqual(typedImpact.result.facts, telemetry[2].answerer?.facts);
        assert.deepEqual(attempts, []);
        assert.equal(synthCalls, 0);
    } finally {
        globalThis.fetch = realFetch;
        net.Socket.prototype.connect = realConnect;
        EvidenceAnswerSynthesizer.prototype.synthesize = realSynth;
    }
});
