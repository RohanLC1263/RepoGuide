import test, { after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as net from 'node:net';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { checkClaims, isChecked } from '../../checker/claimChecker';
import { ClaimResult, Verdict } from '../../checker/claimTypes';
import { checkerRepo, CheckerRepo } from '../helpers/checkerRepo';

/**
 * T-026: every claim type's verdicts on small real repositories, indexed by the real extractors.
 * The traps are the ways a checker can say `confirmed` for a false claim or `contradicted` for a
 * true one: ambiguous names, same-named locals, heuristic edges, callbacks, aliases, stale lines.
 */

const JS: Record<string, string> = {
    'lib/util.js': [
        "'use strict';",                                                   // 1
        'function toBytes(value) {',                                       // 2
        '  return Buffer.from(value);',
        '}',
        'function mask(source) {',                                         // 5
        '  return toBytes(source);',                                       // 6
        '}',
        'function listener(event) {',                                      // 8
        '  return event;',
        '}',
        'function orphan() {',                                             // 11
        '  return 1;',
        '}',
        'module.exports = { toBytes, mask, listener };',                   // 14
        ''
    ].join('\n'),
    'lib/sender.js': [
        "'use strict';",
        "const { mask, listener } = require('./util');",                   // 2
        "const other = require('./other.js');",                            // 3
        'class Sender {',                                                  // 4
        '  constructor(socket) {',
        '    this.socket = socket;',
        "    socket.on('data', listener);",                                // 7
        '  }',
        '  send(data) {',                                                  // 9
        '    this.frame(data);',                                           // 10
        '    return mask(data);',                                          // 11
        '  }',
        '  frame(data) {',                                                 // 13
        '    return data;',
        '  }',
        '  hidden(mask) {',                                                // 16
        '    return mask(1);',
        '  }',
        '  idle() {',                                                      // 19
        '    return other.VALUE;',
        '  }',
        '}',
        'module.exports = Sender;',
        ''
    ].join('\n'),
    'lib/other.js': "'use strict';\nconst VALUE = 5;\nfunction twin() {\n  return 1;\n}\nmodule.exports = { VALUE, twin };\n",
    'lib/twin.js': "'use strict';\nfunction twin() {\n  return 2;\n}\nfunction dispatch(table, key) {\n  return table[key]();\n}\nmodule.exports = { twin, dispatch };\n",
    'test/util.test.js': "const { orphan } = require('../lib/util');\nfunction helperInTest() {\n  return orphan();\n}\nhelperInTest();\n",
    'extra/plugin.js': 'function onlyInPlugin() {\n  return 1;\n}\n'
};

const PY_BEFORE: Record<string, string> = {
    'pkg/__init__.py': 'from .core import Cache\n',
    'pkg/core.py': [
        'import functools',
        'LIMIT = 2 ** 30',                                                 // 2
        "MODE = 'fast'",
        '',
        'def helper(value=10):',                                           // 5
        '    return value',
        '',
        'class Cache:',                                                    // 8
        '    timeout = 60',
        '',
        '    @functools.lru_cache',                                        // 11
        '    def get(self, key):',                                         // 12
        '        return self.load(key)',
        '',
        '    def load(self, key):',                                        // 15
        '        return helper(key)',                                      // 16
        '',
        '    def close(self):',                                            // 18
        '        return None',
        '',
        'def only_once():',                                                // 21
        '    return 1',
        '',
        'def caller_of_once():',                                           // 24
        '    return only_once()',
        ''
    ].join('\n'),
    'pkg/util.py': 'LIMIT = 5\n\ndef untouched():\n    return 1\n'
};
const PY_AFTER = { 'pkg/core.py': PY_BEFORE['pkg/core.py'].replace('        return None', '        return True') };

let repos: { js: CheckerRepo; py: CheckerRepo } | undefined;
async function repo(which: 'js' | 'py'): Promise<CheckerRepo> {
    repos ??= {
        js: await checkerRepo([JS], { notIndexed: ['extra/plugin.js'], constants: [{ name: 'VALUE', kind: 'constant', filePath: 'lib/other.js', startLine: 1, endLine: 1 } as never] }),
        py: await checkerRepo([PY_BEFORE, PY_AFTER])
    };
    return repos[which];
}
after(() => { repos?.js.dispose(); repos?.py.dispose(); });

async function check(which: 'js' | 'py', claim: unknown): Promise<ClaimResult> {
    return (await checkClaims([claim], (await repo(which)).stores))[0];
}

/** [repository, claim, verdict, text the reason or correction must hold] */
type Row = ['js' | 'py', Record<string, unknown>, Verdict, RegExp?];
const ROWS: Record<string, Row[]> = {
    exists: [
        ['js', { type: 'exists', subject: 'mask' }, 'confirmed'],
        ['js', { type: 'exists', subject: 'Sender.send', kind: 'method' }, 'confirmed'],
        ['js', { type: 'exists', subject: 'Sender', kind: 'function' }, 'cannot_determine', /as a class, not a function/],
        ['js', { type: 'exists', subject: 'fetchMask' }, 'not_found', /not proof of absence/],
        ['js', { type: 'exists', subject: 'fetchMask', negated: true }, 'not_found', /not proof of absence/],
        ['js', { type: 'exists', subject: 'mask', negated: true }, 'contradicted', /lib\/util\.js:5/],
        ['js', { type: 'exists', subject: 'onlyInPlugin' }, 'not_indexed', /1 matching line/],
        ['js', { type: 'exists', subject: 'helperInTest' }, 'cannot_determine', /outside product code/],
        ['js', { type: 'exists', subject: 'Buffer' }, 'cannot_determine', /no product-code definition/]
    ],
    defined_in: [
        ['js', { type: 'defined_in', subject: 'mask', file: 'lib/util.js' }, 'confirmed'],
        ['js', { type: 'defined_in', subject: 'mask', file: 'lib/util.js', line: 5 }, 'confirmed'],
        ['js', { type: 'defined_in', subject: 'mask', file: 'lib/util.js', line: 6 }, 'contradicted', /lib\/util\.js:5, not at line 6/],
        ['js', { type: 'defined_in', subject: 'mask', file: 'lib/other.js' }, 'contradicted', /not in lib\/other\.js/],
        ['js', { type: 'defined_in', subject: 'mask', file: 'lib/gone.js' }, 'contradicted', /no such file/],
        ['js', { type: 'defined_in', subject: 'VALUE', file: 'lib/other.js', line: 2 }, 'confirmed'],
        ['py', { type: 'defined_in', subject: 'Cache.get', file: 'pkg/core.py', line: 12 }, 'confirmed'],
        // the decorator line is not the definition line
        ['py', { type: 'defined_in', subject: 'Cache.get', file: 'pkg/core.py', line: 11 }, 'contradicted', /pkg\/core\.py:12/],
        // a path tail that names one file
        ['py', { type: 'defined_in', subject: 'Cache', file: 'core.py' }, 'confirmed']
    ],
    calls: [
        ['js', { type: 'calls', subject: 'Sender.send', object: 'mask' }, 'confirmed'],
        ['js', { type: 'calls', subject: 'Sender.send', object: 'this.frame' }, 'confirmed'],
        ['js', { type: 'calls', subject: 'Sender.send', object: 'orphan' }, 'contradicted', /No call to `orphan` is written in `Sender\.send`/],
        ['js', { type: 'calls', subject: 'Sender.send', object: 'orphan', negated: true }, 'confirmed'],
        ['js', { type: 'calls', subject: 'Sender.send', object: 'mask', negated: true }, 'contradicted', /lib\/sender\.js:11/],
        // the parameter `mask` hides the imported function
        ['js', { type: 'calls', subject: 'Sender.hidden', object: 'mask' }, 'cannot_determine', /heuristic/],
        ['js', { type: 'calls', subject: 'Sender.send', object: 'twin' }, 'cannot_determine', /2 definitions/],
        ['js', { type: 'calls', subject: 'dispatch', object: 'orphan' }, 'cannot_determine', /run time/],
        ['js', { type: 'calls', subject: 'toBytes', object: 'Buffer.from' }, 'cannot_determine', /no product-code definition/],
        ['js', { type: 'calls', subject: 'Sender.idle', object: 'noSuchName' }, 'not_found'],
        // handed over as a listener: "not called by" is a run-time question
        ['js', { type: 'calls', subject: 'Sender.idle', object: 'listener', negated: true }, 'cannot_determine', /passed as a value/],
        ['js', { type: 'calls', subject: 'Sender', object: 'orphan', file: 'extra/plugin.js' }, 'not_indexed'],
        ['py', { type: 'calls', subject: 'Cache.load', object: 'helper' }, 'confirmed'],
        ['py', { type: 'calls', subject: 'Cache.get', object: 'self.load' }, 'confirmed']
    ],
    called_by: [
        ['js', { type: 'called_by', subject: 'mask', object: 'Sender.send' }, 'confirmed'],
        ['js', { type: 'called_by', subject: 'toBytes', object: 'Sender.send' }, 'contradicted'],
        ['js', { type: 'called_by', subject: 'mask', object: 'Sender.idle', only: true }, 'contradicted', /`Sender\.send` \(lib\/sender\.js:11\)/],
        // the import and export lines are occurrences the rule does not account for
        ['js', { type: 'called_by', subject: 'mask', object: 'Sender.send', only: true }, 'cannot_determine', /not known to be complete/],
        ['py', { type: 'called_by', subject: 'only_once', object: 'caller_of_once', only: true }, 'confirmed'],
        ['py', { type: 'called_by', subject: 'only_once', object: 'Cache.close', only: true }, 'contradicted', /caller_of_once/]
    ],
    imports: [
        ['js', { type: 'imports', subject: 'lib/sender.js', object: 'lib/util.js' }, 'confirmed'],
        ['js', { type: 'imports', subject: 'lib/sender.js', object: './util', names: ['mask'] }, 'confirmed'],
        ['js', { type: 'imports', subject: 'lib/sender.js', object: 'lib/util.js', names: ['orphan'] }, 'cannot_determine', /does not name/],
        ['js', { type: 'imports', subject: 'lib/sender.js', object: 'lib/other.js' }, 'confirmed'],
        ['js', { type: 'imports', subject: 'lib/sender.js', object: 'lib/twin.js' }, 'contradicted', /lib\/util\.js \(line 2\)/],
        ['js', { type: 'imports', subject: 'lib/sender.js', object: 'lib/twin.js', negated: true }, 'confirmed'],
        ['js', { type: 'imports', subject: 'lib/sender.js', object: 'zlib' }, 'cannot_determine', /not a file of this repository/],
        ['py', { type: 'imports', subject: 'pkg/__init__.py', object: 'pkg.core', names: ['Cache'] }, 'confirmed'],
        ['py', { type: 'imports', subject: 'pkg/__init__.py', object: '.util' }, 'contradicted', /pkg\/core\.py/]
    ],
    value_of: [
        ['py', { type: 'value_of', subject: 'MODE', value: '"fast"' }, 'confirmed'],
        ['py', { type: 'value_of', subject: 'MODE', value: "'slow'" }, 'contradicted', /pkg\/core\.py:3/],
        ['py', { type: 'value_of', subject: 'LIMIT', value: '1073741824', scope: 'pkg/core.py' }, 'confirmed'],
        ['py', { type: 'value_of', subject: 'LIMIT', value: '5' }, 'cannot_determine', /different values/],
        ['py', { type: 'value_of', subject: 'LIMIT', value: '1 GB', scope: 'pkg/core.py' }, 'cannot_determine', /only if the code counts in bytes and GB means 1073741824 bytes/],
        ['py', { type: 'value_of', subject: 'Cache.timeout', value: '60' }, 'confirmed'],
        ['py', { type: 'value_of', subject: 'timeout', value: '60', scope: 'Disk' }, 'cannot_determine', /`Disk`/],
        ['py', { type: 'value_of', subject: 'value', value: '10', scope: 'helper' }, 'confirmed']
    ],
    count: [
        ['py', { type: 'count', subject: 'only_once', relation: 'callers', count: 1 }, 'confirmed'],
        ['py', { type: 'count', subject: 'only_once', relation: 'callers', count: 0 }, 'contradicted', /at least 1/],
        ['py', { type: 'count', subject: 'only_once', relation: 'callers', count: 2 }, 'cannot_determine'],
        ['js', { type: 'count', subject: 'twin', relation: 'definitions', count: 2 }, 'confirmed'],
        ['js', { type: 'count', subject: 'twin', relation: 'definitions', count: 1 }, 'contradicted', /2 definitions/],
        ['py', { type: 'count', subject: 'Cache.load', relation: 'callees', count: 1 }, 'confirmed'],
        ['py', { type: 'count', subject: 'Cache.load', relation: 'callees', count: 2 }, 'cannot_determine'],
        ['js', { type: 'count', subject: 'Sender.send', relation: 'callees', count: 1 }, 'contradicted', /at least 2/]
    ],
    changed: [
        ['py', { type: 'changed', subject: 'Cache.close', base: 'HEAD~1' }, 'confirmed'],
        ['py', { type: 'changed', subject: 'Cache', base: 'HEAD~1' }, 'confirmed'],
        ['py', { type: 'changed', subject: 'pkg/core.py', base: 'HEAD~1', head: 'HEAD' }, 'confirmed'],
        ['py', { type: 'changed', subject: 'untouched', base: 'HEAD~1' }, 'cannot_determine', /point the other way: `untouched` did not change/],
        ['py', { type: 'changed', subject: 'untouched', base: 'HEAD~1', negated: true }, 'confirmed'],
        ['py', { type: 'changed', subject: 'Cache.close', base: 'HEAD~1', negated: true }, 'cannot_determine', /point the other way.*body_changed/],
        // the file changed, this function did not: no guess either way
        ['py', { type: 'changed', subject: 'only_once', base: 'HEAD~1' }, 'cannot_determine', /no change was attributed/],
        ['py', { type: 'changed', subject: 'Cache.close', base: 'HEAD~1', head: 'HEAD~1' }, 'cannot_determine', /current HEAD/],
        ['py', { type: 'changed', subject: 'Cache.close', base: 'no-such-rev' }, 'cannot_determine', /not a commit/],
        ['py', { type: 'changed', subject: 'Cache.close', base: '--output=x' }, 'cannot_determine', /not a commit/]
    ]
};

for (const [type, rows] of Object.entries(ROWS)) {
    test(`${type}: verdict, reason and evidence per case`, async () => {
        const byRepo = { js: [] as ClaimResult[], py: [] as ClaimResult[] };
        for (const which of ['js', 'py'] as const) {
            byRepo[which] = await checkClaims(rows.filter(r => r[0] === which).map(r => r[1]), (await repo(which)).stores);
        }
        for (const [which, claim, verdict, text] of rows) {
            const r = byRepo[which].shift()!;
            assert.deepEqual(r.claim, claim); // results keep the order of the input
            const label = `${JSON.stringify(claim)} -> ${JSON.stringify(r)}`;
            assert.equal(r.verdict, verdict, label);
            assert.equal(r.checked, verdict === 'confirmed', label);
            if (text) {
                assert.match(`${r.correction ?? ''} ${r.reason ?? ''}`, text, label);
            }
            if (verdict === 'confirmed') {
                assert.ok(r.evidence.length > 0 && r.evidence.every(e => e.precision === 'precise'), label);
            } else {
                assert.ok((r.reason ?? '').trim().length > 10, label);
            }
            assert.equal(verdict === 'contradicted', r.correction !== undefined, label);
            for (const e of r.evidence) {
                assert.ok(!path.isAbsolute(e.file) && !e.file.includes('\\'), label);
            }
        }
    });
}

test('a sentence is not_checkable with the structure to use, and a malformed claim names the field', async () => {
    const sentence = await check('js', '`mask` is only called from `Sender.send`');
    assert.equal(sentence.verdict, 'not_checkable');
    assert.match(sentence.reason!, /^Release 0 checks structured claims; here is the structure for this kind of claim/);
    assert.match(sentence.reason!, /"type":"called_by"/);
    const bad = await check('js', { type: 'count', subject: 'mask', relation: 'callers', count: 'two' });
    assert.equal(bad.verdict, 'not_checkable');
    assert.match(bad.reason!, /`count` must be a whole number/);
});

test('the label rule (F-01): only a confirmed structured claim is checked', async () => {
    for (const verdict of ['contradicted', 'not_found', 'not_indexed', 'cannot_determine', 'not_checkable'] as Verdict[]) {
        assert.equal(isChecked({ type: 'calls', verdict }), false);
    }
    assert.equal(isChecked({ type: 'calls', verdict: 'confirmed' }), true);
    assert.equal(isChecked({ verdict: 'confirmed' }), false);
    // every name in it resolves, and it is still not checked
    assert.equal((await check('js', { type: 'called_by', subject: 'toBytes', object: 'Sender.send' })).checked, false);
});

test('a file edited after indexing never confirms from the old lines', async () => {
    const r = await checkerRepo([{ 'a.py': 'def one():\n    return two()\n\ndef two():\n    return 1\n' }]);
    try {
        const claims = [{ type: 'calls', subject: 'one', object: 'two' }, { type: 'defined_in', subject: 'two', file: 'a.py', line: 4 }];
        assert.deepEqual((await checkClaims(claims, r.stores)).map(x => x.verdict), ['confirmed', 'confirmed']);
        fs.writeFileSync(path.join(r.root, 'a.py'), '\n\n\ndef one():\n    return 3\n\ndef two():\n    return 1\n');
        for (const x of await checkClaims(claims, r.stores)) {
            assert.equal(x.verdict, 'cannot_determine', JSON.stringify(x));
        }
    } finally {
        r.dispose();
    }
});

/** Found by the first S5 run (T-026): the claims it got wrong, as small repositories. */
test('regressions: type declarations, generated methods and attribute "constants"', async () => {
    const before = {
        'index.d.ts': 'export function isCancel<T>(value: any): value is T;\nexport class Failure<T> extends Error {\n  code: T;\n}\n',
        'lib/cancel.js': "'use strict';\nfunction isCancel(v) {\n  return !!v;\n}\nclass Failure {\n  wrap() {\n    return isCancel(1);\n  }\n}\nmodule.exports = { isCancel, Failure };\n",
        'lib/client.js': [
            "'use strict';", 'function merge(a) {', '  return a;', '}', 'class Headers {', '  delete(name) {', '    return name;', '  }', '}', 'class Client {}',
            "['delete', 'get'].forEach(function each(method) {", '  Client.prototype[method] = function () {', '    return merge(method);', '  };', '});', 'module.exports = { Client, Headers };', ''
        ].join('\n'),
        'lock.py': 'class Lock:\n    def __init__(self, expire):\n        self.expire = expire\n\n\nclass Box:\n    def expire(self):\n        return 1\n'
    };
    const attribute = { name: 'expire', kind: 'constant', filePath: 'lock.py', startLine: 2, endLine: 2 } as never;
    const r = await checkerRepo([before, { 'index.d.ts': before['index.d.ts'].replace(/<T>/g, '<T, P>') }], { constants: [attribute] });
    try {
        const expected: Array<[unknown, Verdict]> = [
            // S5-0088, -0092: the implementation is unchanged, the declaration of the same name changed
            [{ type: 'changed', subject: 'isCancel', base: 'HEAD~1' }, 'cannot_determine'],
            [{ type: 'changed', subject: 'isCancel', base: 'HEAD~1', negated: true }, 'cannot_determine'],
            [{ type: 'changed', subject: 'Failure', base: 'HEAD~1', negated: true }, 'cannot_determine'],
            [{ type: 'changed', subject: 'Failure.wrap', base: 'HEAD~1', negated: true }, 'cannot_determine'], // S5-0089
            [{ type: 'changed', subject: 'isCancel', file: 'lib/cancel.js', base: 'HEAD~1', negated: true }, 'confirmed'],
            [{ type: 'changed', subject: 'index.d.ts', base: 'HEAD~1' }, 'confirmed'],
            // S5-0677: `delete` is also generated from a string; only Headers.delete is in the index
            [{ type: 'called_by', subject: 'merge', object: 'delete' }, 'cannot_determine'],
            [{ type: 'called_by', subject: 'merge', object: 'delete', negated: true }, 'cannot_determine'],
            [{ type: 'called_by', subject: 'merge', object: 'Headers.delete' }, 'contradicted'],
            // `self.expire = expire` is listed as a constant: it does not make the real definition stale
            [{ type: 'defined_in', subject: 'Box.expire', file: 'lock.py', line: 7 }, 'confirmed']
        ];
        const results = await checkClaims(expected.map(e => e[0]), r.stores);
        results.forEach((x, i) => assert.equal(x.verdict, expected[i][1], JSON.stringify(x)));
    } finally {
        r.dispose();
    }
});

test('the checker makes no model call and no network attempt, and imports no model client', async () => {
    let attempts = 0;
    const connect = net.Socket.prototype.connect;
    const realFetch = globalThis.fetch;
    net.Socket.prototype.connect = function () { attempts++; throw new Error('network used'); } as typeof connect;
    globalThis.fetch = (async () => { attempts++; throw new Error('network used'); }) as typeof fetch;
    try {
        for (const which of ['js', 'py'] as const) {
            const claims = Object.values(ROWS).flat().filter(r => r[0] === which).map(r => r[1]);
            const results = await checkClaims([...claims, 'a sentence'], (await repo(which)).stores);
            assert.equal(results.length, claims.length + 1);
            assert.ok(!results.some(r => /could not be compared|network used/.test(r.reason ?? '')));
        }
    } finally {
        net.Socket.prototype.connect = connect;
        globalThis.fetch = realFetch;
    }
    assert.equal(attempts, 0);
    // Statically: nothing reachable from the checker is a model client.
    const src = path.resolve(__dirname, '../../../src');
    const seen = new Set<string>();
    const visit = (file: string) => {
        if (seen.has(file)) { return; }
        seen.add(file);
        for (const m of fs.readFileSync(file, 'utf8').matchAll(/from '(\.[^']+)'/g)) {
            const next = path.resolve(path.dirname(file), m[1].replace(/\.js$/, '')) + '.ts';
            if (fs.existsSync(next)) { visit(next); }
        }
    };
    visit(path.join(src, 'checker/claimChecker.ts'));
    const names = [...seen].map(f => path.relative(src, f).replace(/\\/g, '/'));
    assert.ok(names.length > 10);
    assert.deepEqual(names.filter(n => /ollama|inferenc|embedder|synthes|intentClassifier/i.test(n)), []);
});
