import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as childProcess from 'node:child_process';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { classifyAnswerRoute, isExistenceQuestion, isLocateQuestion } from '../../answerers/answerRoute';
import { answerExistence, EXISTENCE_LABEL, existenceQuestionText, existenceTerms, existenceVerdict, GENERIC_WORDS, isDistinctive, MAX_TERMS } from '../../answerers/existence/existenceAnswerer';
import { definitionsFrom } from '../../answerers/locate/definitions';
import { answerLocate, definitionPattern, LOCATE_LABEL, locateQuestionText } from '../../answerers/locate/locateAnswerer';
import { classifyPath, commentRegions, inRegions } from '../../answerers/shared/hitClass';
import { identifierParts, stem } from '../../answerers/shared/questionWords';
import { matchPositions } from '../../answerers/shared/workingTreeSearch';
import { RepositoryContext } from '../../context/repositoryContext';
import { processAskRepoguideTokens } from '../../mcp/askRepoguideTokenProcessor';
import { ConversationHistory } from '../../query/conversationHistory';
import { EvidenceAnswerSynthesizer } from '../../query/evidenceAnswerSynthesizer';
import { EvidenceQueryTelemetrySnapshot } from '../../query/evidenceQueryTelemetry';
import { ExecutionPlanner } from '../../query/executionPlanner';
import { QueryDispatcher } from '../../query/queryDispatcher';
import { ProgramGraphStore } from '../../store/programGraphStore';
import { SymbolEntry } from '../../store/storeTypes';
import { buildFixtureGraph, GRAPH_FIXTURES, storeFor, WS_FIXTURE_FILES } from '../helpers/graphFixtures';

/**
 * T-022: the `locate` (Q1) and `existence` (Q9) answerers, their routes, and the no-model path.
 * A temporary git working tree named `ws` holds the ws graph fixtures plus files planted in the
 * places the existence answer must not count as code: docs, tests, comments, docstrings and
 * git-ignored folders.
 */

const DEAD_CODE_WORDING = /\bdead code\b|\bunused\b|\bnever used\b|\bnever called\b/i;

let wsGraph: ProgramGraphStore | undefined;
async function graph(): Promise<ProgramGraphStore> {
    wsGraph ??= storeFor((await buildFixtureGraph('ws', WS_FIXTURE_FILES)).graph);
    return wsGraph;
}

let repoRoot: string | undefined;
/** A git working tree whose folder is named `ws` (so "Does ws …" routes to existence). */
function repo(): string {
    if (repoRoot) {
        return repoRoot;
    }
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-t022-'));
    const root = path.join(parent, 'ws');
    const write = (rel: string, content: string) => {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), content);
    };
    for (const [rel] of WS_FIXTURE_FILES) {
        write(rel, fs.readFileSync(path.join(GRAPH_FIXTURES, 'ws', rel), 'utf8'));
    }
    write('lib/constants.js', "'use strict';\n\nmodule.exports = {\n  CLOSE_TIMEOUT: 30000,\n  GUID: '258EAFA5-E914-47DA-95CA-C5AB0DC85B11',\n  kStatusCode: Symbol('status-code')\n};\n");
    write('lib/notes.js', "'use strict';\n// Unlike memcached, values can be negative.\nconst url = 'http://example.com/a//b'; // a string with slashes\nmodule.exports = { url };\n");
    write('tools/helper.py', 'def incr(key):\n    """Increment a value.\n\n    Unlike Memcached, negative values are supported.\n    """\n    return key  # plain comment about redis\n');
    write('test/proxy.test.js', "const proxy = require('./proxy');\nproxy();\n");
    write('README.md', '# ws\n\nUse a heartbeat to detect broken connections.\n');
    write('.github/workflows/ci.yml', 'steps:\n  - uses: coverallsapp/github-action@v2\n');
    write('.gitignore', 'ignored/\n');
    write('ignored/vendor.js', 'exports.brotliCompress = function brotliCompress() {};\n');
    childProcess.execFileSync('git', ['init', '-q'], { cwd: root });
    childProcess.execFileSync('git', ['add', '.'], { cwd: root });
    repoRoot = root;
    return root;
}

const SYMBOLS: SymbolEntry[] = [];
function symbols(root: string) {
    SYMBOLS.length = 0;
    SYMBOLS.push(
        { name: 'CLOSE_TIMEOUT', filePath: path.join(root, 'lib', 'constants.js'), startLine: 3, endLine: 3, kind: 'constant' },
        // A destructuring pattern the symbol extractor stores as a constant: never a definition.
        { name: '{ Sender, toBuffer }', filePath: path.join(root, 'lib', 'websocket.js'), startLine: 0, endLine: 0, kind: 'constant' },
        // A path outside the workspace is never listed.
        { name: 'OUTSIDE_CONST', filePath: path.join(os.tmpdir(), 'elsewhere', 'x.js'), startLine: 0, endLine: 0, kind: 'constant' }
    );
    return { getAllSymbols: () => SYMBOLS };
}

async function stores() {
    const root = repo();
    return { workspaceRoot: root, definitions: definitionsFrom(root, await graph(), symbols(root)), indexSnapshot: 'test' };
}

// ---------------------------------------------------------------------------------------------
// Word rules
// ---------------------------------------------------------------------------------------------

test('existence terms: quoted text, identifiers, hyphenated and letter+digit tokens, then stems; workspace words dropped; at most 6', () => {
    const t = existenceTerms('Does ws use `toBuffer` and Sec-WebSocket-Protocol with sqlite3 and isValidUTF8 when caching expired entries?', '/x/ws');
    assert.deepEqual(t.terms.map(x => [x.text, x.match]), [
        ['toBuffer', 'literal'], ['isValidUTF8', 'identifier'], ['Sec-WebSocket-Protocol', 'literal_ci'], ['sqlite3', 'literal_ci'],
        ['cach', 'stem'], ['expir', 'stem']
    ]);
    assert.deepEqual(t.dropped, ['entr']);
    assert.deepEqual(t.terms[2].variants, ['Sec-WebSocket-Protocol', 'SecWebSocketProtocol']);
    assert.equal(MAX_TERMS, 6);
    // A capitalised word mid-sentence is a name; the first word of a sentence is not.
    assert.deepEqual(existenceTerms('Is there any code that uses Redis?').terms.map(x => [x.text, x.match]), [['Redis', 'identifier']]);
    assert.deepEqual(existenceTerms('Does ws support HTTP/2?', '/x/ws').terms.map(x => x.variants), [['HTTP/2', 'HTTP2']]);
    assert.deepEqual(existenceTerms('Is there anything?').terms, []);
});

test('stems and identifier parts', () => {
    assert.deepEqual(['policies', 'eviction', 'automatically', 'caching', 'codes', 'go'].map(stem), ['polic', 'evict', 'automatic', 'cach', 'code', 'go']);
    assert.deepEqual(identifierParts('LRUCache'), ['lru', 'cache']);
    assert.deepEqual(identifierParts('isValidUTF8'), ['is', 'valid', 'utf8']);
    assert.deepEqual(identifierParts('EVICTION_POLICY'), ['eviction', 'policy']);
});

test('match rules: whole identifiers exact case; stems at a word or identifier-part start, any case', () => {
    const id = { text: 'GUID', variants: ['GUID'], match: 'identifier' as const };
    assert.deepEqual(matchPositions('  GUID: 1, GUIDE, myGUID', id), [2]);
    const s = { text: 'cache', variants: ['cache'], match: 'stem' as const };
    assert.deepEqual(matchPositions('LRUCache cache_size mycache', s), [3, 9]);
    const lock = { text: 'lock', variants: ['lock'], match: 'stem' as const };
    assert.deepEqual(matchPositions('.. code-block:: python', lock), []);
    assert.deepEqual(matchPositions('x = threadLock()', lock), [10]);
    const lit = { text: '(a+)+$', variants: ['(a+)+$'], match: 'literal' as const };
    assert.deepEqual(matchPositions('re = /(a+)+$/', lit), [6]);
});

test('hit classes: tests, docs, examples, vendored, other file types, code; comments and docstrings by lexing', () => {
    assert.equal(classifyPath('lib/websocket.js'), 'code');
    assert.equal(classifyPath('test/websocket.test.js'), 'test');
    assert.equal(classifyPath('tests/test_core.py'), 'test');
    assert.equal(classifyPath('src/foo_test.go'), 'test');
    assert.equal(classifyPath('docs/_themes/flask_theme_support.py'), 'docs');
    assert.equal(classifyPath('README.md'), 'docs');
    assert.equal(classifyPath('bench/speed.js'), 'examples');
    assert.equal(classifyPath('node_modules/x/index.js'), 'vendored');
    assert.equal(classifyPath('dist/app.min.js'), 'vendored');
    assert.equal(classifyPath('.github/workflows/ci.yml'), 'config');
    const py = 'def f():\n    """Docstring memcached."""\n    x = """not a docstring memcached"""\n    return 1  # memcached\n';
    const r = commentRegions(py, 'a.py');
    assert.ok(inRegions(r, py.indexOf('Docstring')));
    assert.ok(!inRegions(r, py.indexOf('not a docstring')));
    assert.ok(inRegions(r, py.lastIndexOf('memcached')));
    const js = "const u = 'http://x//y'; // memcached\n/* block\n redis */ const z = 1;\n";
    const rj = commentRegions(js, 'a.js');
    assert.ok(!inRegions(rj, js.indexOf('x//y')), 'a // inside a string is not a comment');
    assert.ok(inRegions(rj, js.indexOf('memcached')));
    assert.ok(inRegions(rj, js.indexOf('redis')));
    assert.ok(!inRegions(rj, js.indexOf('const z')));
});

// ---------------------------------------------------------------------------------------------
// existence
// ---------------------------------------------------------------------------------------------

test('existence found: product-code matches as repo-relative facts, label first, matches outside code listed separately', async () => {
    const { result, text } = await answerExistence('Is sendAfterClose used anywhere?', await stores());
    assert.equal(result.status, 'complete');
    assert.equal(text.split('\n')[0], EXISTENCE_LABEL);
    assert.ok(result.facts.length > 0);
    for (const f of result.facts) {
        assert.ok(!path.isAbsolute(f.file) && !f.file.includes('\\'), f.file);
        assert.equal(f.file, 'lib/websocket.js');
        assert.equal(f.precision, 'precise');
    }
    assert.ok(result.facts.some(f => f.kind === 'definition'), 'the index definition is a fact');
    assert.ok(!DEAD_CODE_WORDING.test(text));
});

test('existence not found: says what was searched and what was not, lists matches outside code by class, never "unused"', async () => {
    const s = await stores();
    const cases: Array<[string, string]> = [
        // T-023: one distinctive term, found only in docs (with "send" and "messages" this is partly found, below).
        ['Does ws use a heartbeat?', 'documentation'],
        ['Is there any code that handles proxies?', 'test'],
        ['Does ws use memcached?', 'comment or docstring'],
        ['Does ws use coveralls?', 'other file type'],
        ['Does ws use brotli?', 'git-ignored']
    ];
    for (const [q, cls] of cases) {
        const { result, text } = await answerExistence(q, s);
        assert.equal(result.status, 'not_found', q);
        assert.equal(result.search?.verdict, 'not_found', q);
        assert.equal(result.abstention?.kind, 'not_in_code');
        assert.match(text, /^Searched: \d+ files of the working tree/m, q);
        assert.match(text, /^Not searched: .*binary files.*other names or wordings/m, q);
        assert.match(text, /^Possible matches outside the searched area/m, q);
        assert.ok(text.includes(`[${cls}]`), `${q}: expected a ${cls} hit\n${text}`);
        assert.ok(result.search?.outside.some(o => o.hitClass === (cls === 'documentation' ? 'docs' : cls === 'comment or docstring' ? 'comment' : cls === 'other file type' ? 'config' : cls === 'git-ignored' ? 'ignored' : cls)), q);
        assert.ok(!DEAD_CODE_WORDING.test(text), q);
        assert.ok(!/^No\.?$/m.test(text));
    }
});

test('existence verdict (T-023): found when every term is in code; partly found when a distinctive term is; generic words alone never are', () => {
    const t = (text: string, match: 'identifier' | 'literal' | 'literal_ci' | 'stem' = 'stem') => ({ text, variants: [text], match });
    assert.equal(existenceVerdict([{ term: t('cull'), codeHits: 3 }, { term: t('expir'), codeHits: 9 }]), 'found');
    // P06 of T-022: two distinctive words in code, the generic "entries" not.
    assert.equal(existenceVerdict([{ term: t('cull'), codeHits: 3 }, { term: t('expir'), codeHits: 9 }, { term: t('entr'), codeHits: 0 }]), 'partly_found');
    // Only a generic word matches: still not found.
    assert.equal(existenceVerdict([{ term: t('encrypt'), codeHits: 0 }, { term: t('valu'), codeHits: 40 }]), 'not_found');
    assert.equal(existenceVerdict([{ term: t('brotli'), codeHits: 0 }]), 'not_found');
    // Only generic words: found when all are in code, otherwise not found.
    assert.equal(existenceVerdict([{ term: t('data'), codeHits: 2 }]), 'found');
    assert.equal(existenceVerdict([{ term: t('data'), codeHits: 2 }, { term: t('entr'), codeHits: 0 }]), 'not_found');
    // Names and literals are always distinctive, even when they spell a generic word.
    assert.ok(isDistinctive(t('Data', 'identifier')) && isDistinctive(t('values', 'literal')));
    assert.equal(existenceVerdict([{ term: t('Data', 'identifier'), codeHits: 1 }, { term: t('redis'), codeHits: 0 }]), 'partly_found');
    // Every listed word, and its stem, is generic.
    for (const w of GENERIC_WORDS) {
        assert.ok(!isDistinctive(t(w)), w);
        assert.ok(!isDistinctive(t(stem(w))), `${w} -> ${stem(w)}`);
    }
    assert.ok(isDistinctive(t('messag')) && isDistinctive(t('cach')));
});

test('existence partly found (T-023): names the terms with and without code matches, never "not in the code" or "unused"', async () => {
    const s = await stores();
    const { result, text } = await answerExistence('Does ws send heartbeat messages?', s);
    assert.equal(result.search?.verdict, 'partly_found');
    assert.equal(result.status, 'partial');
    assert.equal(result.abstention, undefined);
    assert.equal(text.split('\n')[0], EXISTENCE_LABEL);
    assert.match(text.split('\n')[1], /^Partly found in the code: .*`send`.* text matches in product code, but `heartbeat` has none\. The code may use other words for that part/);
    assert.match(text, /^- \*\*`heartbeat`\*\* \(word start, any case; lower confidence\): no match in code; 1 outside product code/m);
    assert.match(text, /^- \*\*`send`\*\* .*matches? in code: lib\//m);
    assert.ok(text.includes('[documentation]'), 'the README hit is listed with its class');
    assert.match(text, /^Searched: \d+ files/m);
    assert.match(text, /^Not searched: .*other names or wordings/m);
    assert.ok(!/not in the code|Not found in the code/i.test(text), text);
    assert.ok(!DEAD_CODE_WORDING.test(text));
    const heartbeat = result.search?.terms.find(x => x.text === 'heartbeat');
    assert.deepEqual([heartbeat?.codeHits, heartbeat?.distinctive], [0, true]);
    assert.ok(result.facts.length > 0 && result.facts.every(f => f.subject !== 'heartbeat'));
});

test('existence (T-023): a generic word in code does not turn an absence into partly found, and is labelled as a common word', async () => {
    const { result, text } = await answerExistence('Is there any code that encrypts data?', await stores());
    const data = result.search?.terms.find(x => x.text === 'data');
    assert.ok(data && data.codeHits > 0 && data.distinctive === false, JSON.stringify(result.search?.terms));
    assert.equal(result.search?.verdict, 'not_found');
    assert.equal(result.status, 'not_found');
    assert.match(text, /^Not found in the code that was searched: no product-code line matches `encrypt`\./m);
    assert.match(text, /^- \*\*`data`\*\* \(word start, any case; lower confidence; a common word, not counted on its own\): \d+ match/m);
});

test('existence: a docstring-only and a comment-only word is not found in code (both languages)', async () => {
    const { result } = await answerExistence('Does ws use redis?', await stores());
    assert.equal(result.status, 'not_found');
    assert.ok(result.search?.outside.some(o => o.file === 'tools/helper.py' && o.hitClass === 'comment'));
});

test('existence: no search term is not_applicable; a folder that is not a git working tree is not_indexed, never not_found', async () => {
    const s = await stores();
    const none = await answerExistence('Is there anything?', s);
    assert.equal(none.result.status, 'not_applicable');
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-t022-nogit-'));
    try {
        const r = await answerExistence('Does it use zlib at all?', { workspaceRoot: plain });
        assert.equal(r.result.status, 'not_indexed');
        assert.ok(!/Not found in the code/.test(r.text));
    } finally {
        fs.rmSync(plain, { recursive: true, force: true });
    }
});

test('git grep safety: execFile with an argument array, every term after -e as a fixed string, -- before pathspecs, control characters removed', async () => {
    const s = await stores();
    const calls: Array<{ file: string; args: string[] }> = [];
    // The CommonJS module object (the one the compiled answerer calls through), not the ES namespace.
    const cp = require('child_process') as Record<string, unknown>;
    const real = cp.execFile;
    cp.execFile = function (file: string, args: string[], ...rest: unknown[]) {
        calls.push({ file, args: [...args] });
        return (real as (...a: unknown[]) => unknown).call(this, file, args, ...rest);
    };
    try {
        for (const q of [existenceQuestionText({ symbol: '--open-files-in-pager=calc' }), existenceQuestionText({ symbol: 'caf\u00e9\u0000\n-e' }), 'Is `$(whoami); rm -rf ~` used anywhere?']) {
            const { result } = await answerExistence(q, s);
            assert.equal(result.status, 'not_found', q);
        }
    } finally {
        cp.execFile = real;
    }
    const greps = calls.filter(c => c.args.includes('grep'));
    assert.ok(greps.length > 0);
    for (const c of calls) {
        assert.equal(c.file, 'git');
    }
    for (const g of greps) {
        assert.ok(g.args.includes('-F'), 'fixed strings');
        const dd = g.args.indexOf('--');
        assert.ok(dd > 0, 'pathspecs after --');
        for (let i = 0; i < dd; i++) {
            if (!g.args[i].startsWith('-') || ['-c', '-n', '-z', '-I', '-F', '-i', '-m', '-e', '--no-color', '--untracked', '--no-exclude-standard', '--no-optional-locks'].includes(g.args[i])
                || g.args[i - 1] === '-e' || g.args[i - 1] === '-c') {
                continue;
            }
            assert.fail(`unexpected option ${g.args[i]}`);
        }
        // Every user term follows -e; no argument holds a control character.
        assert.ok(g.args.every(a => !/[\u0000-\u001f]/.test(a)));
        assert.deepEqual(g.args.slice(dd + 1, dd + 2), ['.']);
    }
    assert.ok(greps.some(g => g.args[g.args.indexOf('-e') + 1] === '--open-files-in-pager=calc'));
    assert.ok(greps.some(g => g.args.includes('café-e')));
});

test('existence: hundreds of doc hits listed first by git never push the code hit out (separate caps)', async () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-t022-cap-'));
    const root = path.join(parent, 'proj');
    fs.mkdirSync(path.join(root, 'lib'), { recursive: true });
    // git grep keeps at most 50 matches per file (-m 50), so 9 doc files of 50 lines: 450 hits, all listed before lib/.
    for (let f = 0; f < 9; f++) {
        fs.writeFileSync(path.join(root, `aaa${f}.md`), Array.from({ length: 50 }, (_, i) => `zetaword line ${i}`).join('\n'));
    }
    fs.writeFileSync(path.join(root, 'lib', 'zz.js'), 'const zetaword = 1;\nmodule.exports = zetaword;\n');
    try {
        childProcess.execFileSync('git', ['init', '-q'], { cwd: root });
        childProcess.execFileSync('git', ['add', '.'], { cwd: root });
        const { result } = await answerExistence('Is `zetaword` used anywhere?', { workspaceRoot: root });
        assert.equal(result.status, 'complete');
        assert.ok(result.facts.some(f => f.file === 'lib/zz.js'));
        assert.equal(result.search?.truncated, true, 'the doc hits over the cap are reported as not all listed');
    } finally {
        try { fs.rmSync(parent, { recursive: true, force: true }); } catch { /* Windows may hold a handle */ }
    }
});

// ---------------------------------------------------------------------------------------------
// locate
// ---------------------------------------------------------------------------------------------

test('locate: an index definition is complete, label first, repo-relative', async () => {
    const { result, text } = await answerLocate('Where is sendAfterClose defined?', await stores());
    assert.equal(result.status, 'complete');
    assert.equal(text.split('\n')[0], LOCATE_LABEL);
    assert.equal(result.subject?.file, 'lib/websocket.js');
    assert.match(text.split('\n')[1], /^`sendAfterClose` is defined at lib\/websocket\.js:\d+/);
    assert.equal(result.facts[0].kind, 'definition');
    assert.equal(result.facts[0].precision, 'precise');
});

test('locate: a constant comes from the symbol index (lines made 1-based); a destructuring pattern and a path outside the folder never appear', async () => {
    const s = await stores();
    const { result } = await answerLocate('Where is CLOSE_TIMEOUT defined?', s);
    assert.equal(result.status, 'complete');
    assert.deepEqual([result.subject?.file, result.subject?.line], ['lib/constants.js', 4]);
    const all = s.definitions.all();
    assert.ok(!all.some(d => d.symbol.includes('{')));
    assert.ok(!all.some(d => d.symbol === 'OUTSIDE_CONST'));
});

test('locate: a name the index lacks is found by the working-tree definition search, labelled lower confidence', async () => {
    const { result, text } = await answerLocate('Where is the GUID constant defined?', await stores());
    assert.equal(result.status, 'partial');
    assert.deepEqual([result.subject?.file, result.subject?.line], ['lib/constants.js', 5]);
    assert.equal(result.facts[0].precision, 'heuristic');
    assert.match(text, /lower confidence/);
    assert.ok(definitionPattern('GUID').test("  GUID: '258'"));
    assert.ok(!definitionPattern('GUID').test('.update(key + GUID)'));
    assert.ok(!definitionPattern('GUID').test('const { GUID } = require(1)'));
});

test('locate: a bare name with several definitions is ambiguous, every definition listed, no single subject', async () => {
    const { result, text } = await answerLocate('Where is close defined?', await stores());
    assert.equal(result.status, 'ambiguous_subject');
    assert.equal(result.subject, null);
    assert.ok(result.candidates.length >= 2);
    assert.match(text, /is defined \d+ times, and the question does not say which/);
    // A generic verb in the subject position is still a name (T-022 hand case H10).
    const send = await answerLocate(locateQuestionText({ symbol: 'send' }), await stores());
    assert.notEqual(send.result.status, 'not_applicable');
});

test('locate: an unknown code-shaped name is not_found with similar names and the search stated; a file outside the folder is not found', async () => {
    const s = await stores();
    const { result, text } = await answerLocate('Where is sendAfterClos defined?', s);
    assert.equal(result.status, 'not_found');
    assert.ok(result.candidates.some(c => c.symbol === 'sendAfterClose'));
    assert.match(text, /a text search of the working tree \(\d+ files\) found no definition-like line/);
    for (const q of [locateQuestionText({ symbol: '../../../../Windows/win.ini' }), 'Where is C:/Windows/win.ini?']) {
        const r = await answerLocate(q, s);
        assert.equal(r.result.status, 'not_found', q);
        assert.equal(r.result.facts.length, 0);
    }
});

test('locate: a file name resolves against the working tree; feature words rank names and label them as name matches', async () => {
    const s = await stores();
    const file = await answerLocate('Where is the buffer-util.js file?', s);
    assert.equal(file.result.status, 'complete');
    assert.equal(file.result.subject?.file, 'lib/buffer-util.js');
    const feature = await answerLocate('Where does ws add an event listener?', s);
    assert.equal(feature.result.status, 'partial');
    assert.equal(feature.result.subject?.symbol.split('.').pop(), 'addEventListener');
    assert.match(feature.text, /matches on names only/);
    const none = await answerLocate('Where does ws implement automatic reconnection?', s);
    assert.equal(none.result.status, 'not_found');
    assert.match(none.text, /does not show that the code lacks this behaviour/);
});

// ---------------------------------------------------------------------------------------------
// Routing and the no-model path
// ---------------------------------------------------------------------------------------------

test('routing: Q2 first, then Q9 existence, then Q1 locate; the 20 T-022 regression questions get no route (T-024: four default-value ones are Q3)', async () => {
    assert.equal(classifyAnswerRoute('What calls toBuffer?')?.answerer, 'relations');
    assert.equal(classifyAnswerRoute('Is isValidUTF8 used anywhere?')?.answerer, 'existence');
    assert.equal(classifyAnswerRoute('Is there any code that uses Redis?')?.answerer, 'existence');
    assert.equal(classifyAnswerRoute('Does the code use zlib at all?')?.answerer, 'existence');
    assert.equal(classifyAnswerRoute('Does tinydb use SQLite?', undefined, { workspaceRoot: '/x/tinydb' })?.answerer, 'existence');
    assert.equal(classifyAnswerRoute('Does tinydb use SQLite?', undefined, { workspaceRoot: '/x/other' }), undefined);
    assert.equal(classifyAnswerRoute('Where is the throttle decorator implemented?')?.answerer, 'locate');
    assert.equal(classifyAnswerRoute('Which file defines GUID?')?.questionClass, 'Q1');
    assert.ok(isExistenceQuestion('Do we ever retry?') && isLocateQuestion('Find the definition of Sender'));
    const regression = [
        'When the cache is over its size limit, how many items will a single write evict at most by default?',
        'What happens when an incoming message is larger than maxPayload?',
        'If FanoutCache.set hits a SQLite database timeout and retry is left False, what happens?',
        'Walk me through what Cache.set does when the key already exists, from the call down to the database update and any eviction.',
        'How large does a bytes value have to be before diskcache stores it in a separate file instead of inside SQLite?',
        'What is the default maximum message size that a ws WebSocket client or server accepts?',
        'Trace what happens when close() is called on an open WebSocket, up to the point where the socket is torn down.',
        'How does Cache.cull() decide what and how much to remove?',
        'What happens if I call ws.send() after the connection has already closed?',
        'What does Cache.add do if the key is already in the cache but its entry has expired?',
        'How often does ws send heartbeat pings by default to detect dead connections?',
        'If a persistent Deque has maxlen=3 and already holds 3 items, what happens when I append a fourth?',
        'After calling close(), how long does ws wait for the closing handshake before it destroys the underlying socket by default?',
        'What is the default size limit of a diskcache Cache?',
        'If autoPong is set to false, what happens when the WebSocket receives a ping?',
        'If Django is not installed, is DjangoCache still available when I import diskcache?',
        'What happens if a client sends the WebSocket upgrade request with POST instead of GET?',
        'If I create FanoutCache(shards=4) and leave size_limit at its default, what size limit does each shard get?',
        'What shard count and SQLite database timeout does the Django cache backend use if they are not configured?',
        'How does ws decide whether to compress an outgoing message?'
    ];
    // T-024: four of them are default-value questions and now route to Q3 (value); none is Q1 or Q9.
    const nowValue = new Set([
        'When the cache is over its size limit, how many items will a single write evict at most by default?',
        'What is the default maximum message size that a ws WebSocket client or server accepts?',
        'After calling close(), how long does ws wait for the closing handshake before it destroys the underlying socket by default?',
        'What is the default size limit of a diskcache Cache?'
    ]);
    for (const root of ['/x/ws', '/x/python-diskcache']) {
        for (const q of regression) {
            assert.equal(classifyAnswerRoute(q, undefined, { workspaceRoot: root })?.answerer, nowValue.has(q) ? 'value' : undefined, q);
        }
    }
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

test('no model is called for a locate or an existence answer (found, partly found, not found): no fetch, no socket, no synthesis; MCP token path and typed tools agree', async () => {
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
            executionPlanner: planner, client: 'internal', telemetrySink: t => telemetry.push(t), symbolIndex: symbols(root)
        });
        const cases: Array<[string, string, string, string]> = [
            ['Where is sendAfterClose defined?', 'locate', 'Q1', LOCATE_LABEL],
            ['Where is the GUID constant defined?', 'locate', 'Q1', LOCATE_LABEL],
            ['Is sendAfterClose used anywhere?', 'existence', 'Q9', EXISTENCE_LABEL],
            ['Does ws use brotli?', 'existence', 'Q9', EXISTENCE_LABEL],
            // T-023: a partly found answer takes the same no-model path.
            ['Does ws send heartbeat messages?', 'existence', 'Q9', EXISTENCE_LABEL]
        ];
        for (const [q, answerer, cls, label] of cases) {
            const { answer, gateStatus } = await processAskRepoguideTokens(dispatcher.query(q));
            assert.ok(answer.startsWith(label), `${q}: ${answer.slice(0, 160)}`);
            assert.equal(gateStatus.computedBy, answerer);
            assert.equal(gateStatus.route.questionClass, cls);
            assert.equal(gateStatus.route.answerer, answerer);
            assert.notEqual(gateStatus.outcome, 'block');
        }
        assert.deepEqual(attempts, [], 'no network attempt');
        assert.equal(synthCalls, 0, 'synthesizer never called');
        // The MCP tools ask the typed question through the same dispatcher methods: same result.
        const typed = await dispatcher.computeLocate(locateQuestionText({ symbol: 'sendAfterClose' }));
        assert.deepEqual({ ...typed.result, timingMs: 0 }, { ...telemetry[0].answerer, timingMs: 0 });
        const typedExistence = await dispatcher.computeExistence(existenceQuestionText({ symbol: 'sendAfterClose' }));
        assert.equal(typedExistence.result.status, 'complete');
        assert.deepEqual(typedExistence.result.facts.map(f => `${f.file}:${f.line}`), telemetry[2].answerer?.facts.map(f => `${f.file}:${f.line}`));
        const typedPartly = await dispatcher.computeExistence(existenceQuestionText({ description: 'sends heartbeat messages' }));
        assert.equal(typedPartly.result.search?.verdict, 'partly_found');
        assert.equal(telemetry[4].answerer?.status, 'partial');
        assert.deepEqual(attempts, [], 'no network attempt from the typed calls');
        assert.equal(synthCalls, 0);
    } finally {
        globalThis.fetch = realFetch;
        net.Socket.prototype.connect = realConnect;
        EvidenceAnswerSynthesizer.prototype.synthesize = realSynth;
    }
});

test.after(() => {
    if (repoRoot) {
        try { fs.rmSync(path.dirname(repoRoot), { recursive: true, force: true }); } catch { /* Windows may hold a handle */ }
    }
});
