import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { classifyFileRole } from '../indexing/fileRoleClassifier';
import { extractLogicalUnits, extractLogicalUnitsFromFile } from '../indexing/logicalUnitExtractor';

const fixturePath = 'src/test/fixtures/logical_units_python_core.py';
const fixtureAbsolutePath = path.resolve(__dirname, '../../src/test/fixtures/logical_units_python_core.py');
const tsFixturePath = 'src/test/fixtures/logical_units_typescript_core.ts';
const tsFixtureAbsolutePath = path.resolve(__dirname, '../../src/test/fixtures/logical_units_typescript_core.ts');
const jsFixturePath = 'src/test/fixtures/logical_units_javascript_core.js';
const jsFixtureAbsolutePath = path.resolve(__dirname, '../../src/test/fixtures/logical_units_javascript_core.js');
const rbFixturePath = 'src/test/fixtures/logical_units_ruby_core.rb';
const rbFixtureAbsolutePath = path.resolve(__dirname, '../../src/test/fixtures/logical_units_ruby_core.rb');
const goFixturePath = 'src/test/fixtures/logical_units_go_core.go';
const goFixtureAbsolutePath = path.resolve(__dirname, '../../src/test/fixtures/logical_units_go_core.go');

test('extractLogicalUnits extracts complete Python units and blocks without truncation', () => {
    const content = fs.readFileSync(fixtureAbsolutePath, 'utf8');
    const units = extractLogicalUnits(fixturePath, content, 'python');
    const expectedRole = classifyFileRole(fixturePath, content);

    const processUnits = units.filter(unit => unit.type === 'function' && unit.symbol === 'process_items');
    assert.equal(processUnits.length, 1);

    const processUnit = processUnits[0];
    const lines = content.split(/\r?\n/);
    const finalFallbackLine = lines.findIndex(line => line.includes('return ["final-fallback"]')) + 1;
    assert.equal(processUnit.endLine, finalFallbackLine);
    assert.match(processUnit.content, /return \["final-fallback"\]/);
    assert.ok(processUnit.endLine - processUnit.startLine + 1 > 180);
    assert.notEqual(processUnit.endLine - processUnit.startLine + 1, 50);
    assert.notEqual(processUnit.endLine - processUnit.startLine + 1, 150);

    assert.ok(units.some(unit => unit.type === 'class' && unit.symbol === 'Processor'));
    assert.ok(units.filter(unit => unit.type === 'method' && unit.parentSymbol === 'Processor').length >= 2);
    assert.ok(units.some(unit => unit.type === 'function' && unit.symbol === 'load_items' && unit.metadata.isAsync === true));

    const importBlock = units.find(unit => unit.type === 'import_block');
    assert.ok(importBlock);
    assert.match(importBlock.content, /import os/);
    assert.match(importBlock.content, /from pathlib import Path/);

    const defaultItemsBlock = units.find(unit =>
        unit.type === 'constant_block' &&
        unit.metadata.readsSymbols?.includes('DEFAULT_ITEMS')
    );
    assert.ok(defaultItemsBlock);

    const promptUnit = units.find(unit => unit.type === 'prompt_template' && unit.symbol === 'SYSTEM_PROMPT');
    assert.ok(promptUnit);
    assert.match(promptUnit.content, /helpful assistant/);

    const configUnit = units.find(unit => unit.type === 'config_block' && unit.symbol === 'API_TOKEN');
    assert.ok(configUnit);
    assert.match(configUnit.content, /os\.environ\.get/);

    assert.ok(units.length > 0);
    for (const unit of units) {
        assert.equal(unit.role, expectedRole);
        assert.equal(unit.extractionMethod, 'tree_sitter');
        assert.equal(unit.parseStatus, 'complete');
        assert.equal(unit.filePath, fixturePath);
        assert.ok(!path.isAbsolute(unit.id));
        assert.ok(unit.content.length > 0);
    }
});

test('extractLogicalUnits emits branch sub-units only for large Python functions', () => {
    const content = fs.readFileSync(fixtureAbsolutePath, 'utf8');
    const units = extractLogicalUnits(fixturePath, content, 'python');
    const processUnits = units.filter(unit => unit.type === 'function' && unit.symbol === 'process_items');
    assert.equal(processUnits.length, 1);

    const processUnit = processUnits[0];
    assert.match(processUnit.content, /return \["final-fallback"\]/);

    const processBranches = units.filter(unit => unit.type === 'branch' && unit.parentUnitId === processUnit.id);
    const branchKinds = new Set(processBranches.map(unit => unit.metadata.branchKind));
    for (const expectedKind of ['if', 'try', 'except', 'else', 'finally']) {
        assert.ok(branchKinds.has(expectedKind), `missing ${expectedKind} branch`);
    }

    for (const branch of processBranches) {
        assert.equal(branch.parentUnitId, processUnit.id);
        assert.equal(branch.parentSymbol, 'process_items');
        assert.equal(branch.extractionMethod, processUnit.extractionMethod);
        assert.equal(branch.parseStatus, processUnit.parseStatus);
        assert.ok(branch.startLine >= processUnit.startLine);
        assert.ok(branch.endLine <= processUnit.endLine);
        assert.ok(branch.content.length > 0);
        assertBranchStartsOnBoundary(branch.metadata.branchKind, branch.content);
        assert.doesNotMatch(branch.content.split(/\r?\n/)[0], /marker_|result = \[\]/);
    }

    const shortUnit = units.find(unit => unit.type === 'function' && unit.symbol === 'short_guard');
    assert.ok(shortUnit);
    const shortBranches = units.filter(unit => unit.type === 'branch' && unit.parentUnitId === shortUnit.id);
    assert.equal(shortBranches.length, 0);
});

test('extractLogicalUnitsFromFile reads files and keeps repo-relative ids', async () => {
    const repoRoot = path.resolve(__dirname, '../..');
    const units = await extractLogicalUnitsFromFile(fixturePath, repoRoot);
    const processUnit = units.find(unit => unit.type === 'function' && unit.symbol === 'process_items');

    assert.ok(processUnit);
    assert.equal(processUnit.filePath, fixturePath);
    assert.ok(processUnit.id.startsWith(`${fixturePath}::process_items::function::`));
    assert.ok(!path.isAbsolute(processUnit.id));
});

test('extractLogicalUnits extracts complete TypeScript units, blocks, and large-function branches', () => {
    const content = fs.readFileSync(tsFixtureAbsolutePath, 'utf8');
    const units = extractLogicalUnits(tsFixturePath, content, 'typescript');

    assert.ok(units.some(unit => unit.type === 'class' && unit.symbol === 'PrimaryService'));
    assert.ok(units.some(unit => unit.type === 'class' && unit.symbol === 'SecondaryService'));
    assert.ok(units.filter(unit => unit.type === 'method' && unit.parentSymbol === 'PrimaryService').length >= 5);
    assert.ok(units.some(unit => unit.type === 'method' && unit.symbol === 'load' && unit.metadata.isAsync === true));
    assert.ok(units.some(unit => unit.type === 'function' && unit.symbol === 'exportedHelper' && unit.metadata.isExported === true));
    assert.ok(units.some(unit => unit.type === 'function' && unit.symbol === 'arrowHelper' && unit.metadata.isAsync === true));

    const constantBlock = units.find(unit =>
        unit.type === 'constant_block' &&
        unit.metadata.readsSymbols?.includes('CONFIG_TIMEOUT')
    );
    assert.ok(constantBlock);

    assert.ok(units.some(unit => unit.type === 'prompt_template' && unit.symbol === 'SYSTEM_PROMPT'));
    assert.ok(units.some(unit => unit.type === 'config_block' && unit.symbol === 'API_URL'));

    const processUnit = units.find(unit => unit.type === 'function' && unit.symbol === 'processLargeItems');
    assert.ok(processUnit);
    assert.match(processUnit.content, /return result;/);
    assert.ok(processUnit.endLine - processUnit.startLine + 1 > 180);
    assert.notEqual(processUnit.endLine - processUnit.startLine + 1, 50);
    assert.notEqual(processUnit.endLine - processUnit.startLine + 1, 150);

    const branchKinds = new Set(
        units
            .filter(unit => unit.type === 'branch' && unit.parentUnitId === processUnit.id)
            .map(unit => unit.metadata.branchKind)
    );
    for (const expectedKind of ['if', 'else', 'try', 'catch', 'finally']) {
        assert.ok(branchKinds.has(expectedKind), `missing ${expectedKind} branch`);
    }
});

test('extractLogicalUnits extracts JavaScript units with the TS/JS parser path', () => {
    const content = fs.readFileSync(jsFixtureAbsolutePath, 'utf8');
    const units = extractLogicalUnits(jsFixturePath, content, 'javascript');

    assert.ok(units.some(unit => unit.type === 'import_block' && /import fs/.test(unit.content)));
    assert.ok(units.some(unit => unit.type === 'class' && unit.symbol === 'JavaScriptService'));
    assert.ok(units.some(unit => unit.type === 'method' && unit.symbol === 'load' && unit.metadata.isAsync === true));
    assert.ok(units.some(unit => unit.type === 'function' && unit.symbol === 'exportedHelper' && unit.metadata.isExported === true));
    assert.ok(units.some(unit => unit.type === 'function' && unit.symbol === 'arrowHelper'));
    assert.ok(units.some(unit => unit.type === 'prompt_template' && unit.symbol === 'SYSTEM_PROMPT'));
    assert.ok(units.some(unit => unit.type === 'config_block' && unit.symbol === 'API_URL'));
    assert.ok(units.some(unit => unit.type === 'method' && unit.symbol === 'run' && unit.parentSymbol === 'publicHandlers'));
});

test('extractLogicalUnits handles malformed Python and TypeScript without throwing', () => {
    assert.doesNotThrow(() => extractLogicalUnits('src/app/broken.py', 'def still_visible(value):\n    return value\nif ', 'python'));
    const malformedPython = extractLogicalUnits('src/app/broken.py', 'def still_visible(value):\n    return value\nif ', 'python');
    assert.ok(malformedPython.length > 0);
    assert.ok(malformedPython.every(unit => unit.parseStatus === 'partial' || unit.parseStatus === 'whole_file_fallback'));

    assert.doesNotThrow(() => extractLogicalUnits('src/app/broken.ts', 'export function stillVisible() {\n  if (true) {\n', 'typescript'));
    const malformedTs = extractLogicalUnits('src/app/broken.ts', 'export function stillVisible() {\n  if (true) {\n', 'typescript');
    assert.ok(malformedTs.length > 0);
    assert.ok(malformedTs.every(unit => unit.parseStatus === 'partial' || unit.parseStatus === 'whole_file_fallback'));
});

test('extractLogicalUnits uses safe regex for unsupported source languages', () => {
    const rubyContent = fs.readFileSync(rbFixtureAbsolutePath, 'utf8');
    const rubyUnits = extractLogicalUnits(rbFixturePath, rubyContent, 'ruby');
    assert.ok(rubyUnits.some(unit => unit.type === 'class' && unit.symbol === 'RubyWorker' && unit.extractionMethod === 'regex'));
    assert.ok(rubyUnits.some(unit => unit.type === 'function' && unit.symbol === 'top_level_task' && unit.extractionMethod === 'regex'));

    const goContent = fs.readFileSync(goFixtureAbsolutePath, 'utf8');
    const goUnits = extractLogicalUnits(goFixturePath, goContent, 'go');
    assert.ok(goUnits.some(unit => unit.type === 'function' && unit.symbol === 'ProcessItem' && unit.extractionMethod === 'regex'));
    assert.ok(goUnits.some(unit => unit.type === 'class' && unit.symbol === 'GoWorker' && unit.extractionMethod === 'regex'));
});

test('extractLogicalUnits suppresses binary and generated files and avoids noisy non-source fallback', () => {
    assert.deepEqual(extractLogicalUnits('src/app/binary.py', 'abc\u0000def', 'python'), []);
    assert.deepEqual(extractLogicalUnits('dist/generated.py', 'def generated():\n    return True\n', 'python'), []);
    assert.deepEqual(extractLogicalUnits('README.md', '# Plain docs\nNothing structured here.\n', 'markdown'), []);

    const configUnits = extractLogicalUnits('.env.example', 'API_URL=http://localhost\n', 'unknown');
    assert.ok(configUnits.some(unit => unit.type === 'config_block'));
});

test('extractLogicalUnitsFromFile rejects missing and outside-root files', async () => {
    const repoRoot = path.resolve(__dirname, '../..');
    assert.deepEqual(await extractLogicalUnitsFromFile('src/test/fixtures/missing.py', repoRoot), []);
    assert.deepEqual(await extractLogicalUnitsFromFile(path.resolve(repoRoot, '..', 'outside.py'), repoRoot), []);
});

test('extractLogicalUnitsFromFile supports absolute paths and unsupported language detection', async () => {
    const repoRoot = path.resolve(__dirname, '../..');
    const units = await extractLogicalUnitsFromFile(rbFixtureAbsolutePath, repoRoot);
    const rubyFunction = units.find(unit => unit.type === 'function' && unit.symbol === 'top_level_task');
    assert.ok(rubyFunction);
    assert.equal(rubyFunction.filePath, rbFixturePath);
    assert.ok(rubyFunction.id.startsWith(`${rbFixturePath}::top_level_task::function::`));
    assert.ok(!path.isAbsolute(rubyFunction.id));
});

test('extractLogicalUnits returns deterministic ordering and unique ids for repeated symbols', () => {
    const content = [
        'class Alpha {',
        '  run() { return 1; }',
        '}',
        'class Beta {',
        '  run() { return 2; }',
        '}',
        'function run() { return 3; }'
    ].join('\n');
    const first = extractLogicalUnits('src/app/repeated.ts', content, 'typescript');
    const second = extractLogicalUnits('src/app/repeated.ts', content, 'typescript');
    assert.deepEqual(first.map(unit => unit.id), second.map(unit => unit.id));
    assert.equal(new Set(first.map(unit => unit.id)).size, first.length);
    assert.ok(first.some(unit => unit.type === 'method' && unit.symbol === 'run' && unit.parentSymbol === 'Alpha'));
    assert.ok(first.some(unit => unit.type === 'method' && unit.symbol === 'run' && unit.parentSymbol === 'Beta'));
    assert.ok(first.some(unit => unit.type === 'function' && unit.symbol === 'run'));
});

function assertBranchStartsOnBoundary(branchKind: string | undefined, content: string): void {
    const firstLine = content.split(/\r?\n/)[0].trim();
    switch (branchKind) {
        case 'if':
            assert.match(firstLine, /^if\b/);
            break;
        case 'try':
            assert.match(firstLine, /^try:/);
            break;
        case 'except':
            assert.match(firstLine, /^except\b/);
            break;
        case 'else':
            assert.match(firstLine, /^else:/);
            break;
        case 'finally':
            assert.match(firstLine, /^finally:/);
            break;
        default:
            break;
    }
}

// --- script-role source files -------------------------------------------------
//
// Regression guard for the recall defect recorded in ROADMAP.md's 2026-07-25 "Still open"
// entry. `scripts/`, `tools/`, `bin/` and `cli/` classify as role 'script', and 'script' was
// routed to extractUsefulNonSourceUnits -- which handles only 'config' and 'docs' and
// returns [] for everything else. Every script therefore produced ZERO logical units, so it
// had no graph nodes, no facts and no retrievable evidence. Measured on CraftConnect: 39 of
// 44 files under scripts/ were invisible, including scripts/craftconnect_cli.py, whose
// line 68 genuinely instantiates MissionOrchestratorAgent.

const SCRIPT_SOURCE = [
    '#!/usr/bin/env python3',
    '"""A CLI entry point."""',
    'import sys',
    '',
    'def run_analyze(image_path_str: str):',
    '    agent = MissionOrchestratorAgent(use_mock_llm=True)',
    '    return agent.run_mission()',
    '',
    'def main():',
    '    run_analyze(sys.argv[1])'
].join('\n');

test('script-role Python file still yields logical units (scripts/ is a role, not a parse verdict)', () => {
    assert.equal(classifyFileRole('scripts/craftconnect_cli.py'), 'script');
    const units = extractLogicalUnits('scripts/craftconnect_cli.py', SCRIPT_SOURCE, 'python');
    assert.ok(units.length > 0, 'a script-role Python file must not extract to zero units');
    assert.ok(
        units.some(u => u.symbol === 'run_analyze'),
        'expected the function containing the instantiation to be extracted'
    );
});

test('script-role units keep role=script (retrieval prioritisation is unchanged)', () => {
    const units = extractLogicalUnits('scripts/craftconnect_cli.py', SCRIPT_SOURCE, 'python');
    assert.ok(units.every(u => u.role === 'script'), 'role must still be script, only extraction changed');
});

test('every script-component directory is covered, not just scripts/', () => {
    for (const dir of ['scripts', 'tools', 'bin', 'cli']) {
        const units = extractLogicalUnits(`${dir}/entry.py`, SCRIPT_SOURCE, 'python');
        assert.ok(units.length > 0, `${dir}/ should extract units`);
    }
});

test('a script in an UNPARSEABLE language still takes the non-source path', () => {
    // .sh/.bat/.ps1 have no detectable source language and no structure to extract, so the
    // previous behaviour is deliberately preserved for them.
    const units = extractLogicalUnits('scripts/deploy.sh', 'echo hello\nexit 0\n', 'unknown');
    assert.equal(units.length, 0);
});

test('docs and config roles are unaffected by the script carve-out', () => {
    const docUnits = extractLogicalUnits('docs/guide.md', '# Title\n\nSome prose.\n', 'markdown');
    const cfgUnits = extractLogicalUnits('config/settings.py', 'API_KEY = os.getenv("API_KEY")\n', 'python');
    assert.equal(classifyFileRole('docs/guide.md'), 'docs');
    assert.ok(Array.isArray(docUnits) && Array.isArray(cfgUnits));
});

// --- assignment-style and anonymous-export definitions (ledger #67) -----------
//
// `exports.x = fn`, `X.prototype.y = fn`, `module.exports = {...}`, `export default {...}`
// and anonymous `export default function/class` matched none of the four declaration shapes
// extractTsJsTreeUnits dispatched on, and produced no unit. Measured: node-retry's lib/ (13
// functions, all assignment-style) indexed as 2 units; 0% of these shapes were covered in
// axios, yarn and medusa. Snippets below are trimmed from those repos at the pinned commits
// in docs/engineering-log/LEDGER67_SCOPING_2026-09-16.md.

const unitKey = (unit: { type: string; symbol?: string; parentSymbol?: string; startLine: number }) =>
    `${unit.type}:${unit.parentSymbol ? `${unit.parentSymbol}.` : ''}${unit.symbol}:${unit.startLine}`;

// tim-kos/node-retry lib/retry_operation.js + lib/retry.js
const RETRY_OPERATION_SOURCE = [
    'function RetryOperation(timeouts, options) {',
    '  this._timeouts = timeouts;',
    '  this._options = options || {};',
    '  if (this._options.forever) {',
    '    this._cachedTimeouts = this._timeouts.slice(0);',
    '  }',
    '}',
    'module.exports = RetryOperation;',
    '',
    'RetryOperation.prototype.retry = function(err) {',
    '  var timeout = this._timeouts.shift();',
    '  if (timeout === undefined) {',
    '    if (this._cachedTimeouts) {',
    '      timeout = this._cachedTimeouts.slice(-1);',
    '    } else {',
    '      return false;',
    '    }',
    '  }',
    '  return true;',
    '};',
    '',
    'exports.operation = function(options) {',
    '  return new RetryOperation(exports.timeouts(options), {',
    '      forever: options && (options.forever || options.retries === Infinity)',
    '  });',
    '};',
    '',
    'exports.createTimeout = async (attempt, opts) => attempt * opts.factor;'
].join('\n');

test('assignment-to-function: prototype and exports assignments become function/method units', () => {
    const units = extractLogicalUnits('lib/retry_operation.js', RETRY_OPERATION_SOURCE, 'javascript');

    const retry = units.find(unit => unit.symbol === 'retry');
    assert.ok(retry, 'RetryOperation.prototype.retry must be extracted');
    assert.equal(retry.type, 'method');
    assert.equal(retry.parentSymbol, 'RetryOperation');
    assert.equal(retry.metadata.className, 'RetryOperation');
    assert.equal(retry.metadata.isExported, false);
    assert.deepEqual(retry.metadata.parameters, ['err']);
    assert.equal(retry.startLine, 10);
    assert.equal(retry.endLine, 20);
    // Content spans the whole assignment so a verbatim quote of the defining line is in evidence.
    assert.match(retry.content, /^RetryOperation\.prototype\.retry = function\(err\) \{/);
    assert.match(retry.content, /return false;/);

    const operation = units.find(unit => unit.symbol === 'operation');
    assert.ok(operation, 'exports.operation must be extracted');
    assert.equal(operation.type, 'function', 'an unowned exports.x assignment is a function, not a method');
    assert.equal(operation.parentSymbol, undefined);
    assert.equal(operation.metadata.isExported, true);
    assert.match(operation.content, /^exports\.operation = function\(options\)/);

    const createTimeout = units.find(unit => unit.symbol === 'createTimeout');
    assert.ok(createTimeout, 'an arrow-valued exports assignment must be extracted');
    assert.equal(createTimeout.metadata.isAsync, true);

    // The ordinarily-declared constructor is unchanged, and `module.exports = RetryOperation`
    // (an identifier, not a function) produces nothing.
    assert.ok(units.some(unit => unit.type === 'function' && unit.symbol === 'RetryOperation' && unit.startLine === 1 && unit.endLine === 7));
    assert.ok(!units.some(unit => unit.symbol === 'module.exports'));
    assert.ok(!units.some(unit => unit.type === 'whole_file_fallback'));
});

test('assignment-to-function: owner names strip .prototype and module.exports prefixes', () => {
    const content = [
        'axios.all = function all(promises) { return Promise.all(promises); };',
        'module.exports.helper = function() { return 1; };',
        'module.exports = function resolveSync(x) { return x; };',
        'handler = function() { return 2; };',
        'a.b.prototype.c = function() { return 3; };'
    ].join('\n');
    const keys = extractLogicalUnits('lib/owners.js', content, 'javascript').map(unitKey);
    assert.deepEqual(keys, [
        'method:axios.all:1',
        'function:helper:2',
        'function:module.exports:3',
        'function:handler:4',
        'method:a.b.c:5'
    ]);
});

// medusajs/medusa integration-tests/environment-helpers/use-api.js
const USE_API_SOURCE = [
    'const ServerTestUtil = {',
    '  port_: null,',
    '  setPort: function (port) {',
    '    this.client_ = axios.create({ baseURL: `http://localhost:${port}` })',
    '  },',
    '  reset() {',
    '    this.client_ = null',
    '  },',
    '}',
    '',
    'module.exports = {',
    '  setPort: function (port) {',
    '    instance.setPort(port)',
    '  },',
    '  useApi() {',
    '    return instance.client_',
    '  },',
    '  useExpressServer: () => instance.expressServer_,',
    '  "quoted-key": async function () {},',
    '  name: "not a function",',
    '}'
].join('\n');

test('assignment-to-object: module.exports = {...} extracts method_definition and function-valued pairs', () => {
    const units = extractLogicalUnits('integration-tests/environment-helpers/use-api.js', USE_API_SOURCE, 'javascript');
    const exported = units.filter(unit => unit.type === 'method' && unit.startLine >= 11);
    assert.deepEqual(exported.map(unitKey), [
        'method:setPort:12',
        'method:useApi:15',
        'method:useExpressServer:18',
        'method:quoted-key:19'
    ]);
    assert.ok(exported.every(unit => unit.metadata.isExported === true && unit.parentSymbol === undefined));
    assert.match(exported[0].content, /^setPort: function \(port\)/);
    assert.ok(!units.some(unit => unit.symbol === 'name' || unit.symbol === 'port_'), 'non-function pairs are not units');
});

test('const-declared object: function-valued pairs are now extracted alongside method_definition', () => {
    const units = extractLogicalUnits('integration-tests/environment-helpers/use-api.js', USE_API_SOURCE, 'javascript');
    const owned = units.filter(unit => unit.type === 'method' && unit.parentSymbol === 'ServerTestUtil');
    assert.deepEqual(owned.map(unitKey), ['method:ServerTestUtil.setPort:3', 'method:ServerTestUtil.reset:6']);
    // The method_definition unit keeps its pre-#67 shape (content starts at the method itself).
    assert.match(owned[1].content, /^reset\(\) \{/);
});

test('X.prototype = {...} assigns the owner class name to each member', () => {
    const content = 'Parser.prototype = {\n  parse: function (input) { return input; },\n  reset() {}\n};';
    const keys = extractLogicalUnits('lib/parser.js', content, 'javascript').map(unitKey);
    assert.deepEqual(keys, ['method:Parser.parse:2', 'method:Parser.reset:3']);
});

test('ESM export default {...} extracts its function-valued members', () => {
    const content = [
        "import { defineConfig } from 'vite';",
        'export default {',
        '  name: "plugin",',
        '  transform(code) { return code; },',
        '  load: (id) => null,',
        '};'
    ].join('\n');
    const units = extractLogicalUnits('src/plugin.ts', content, 'typescript');
    const methods = units.filter(unit => unit.type === 'method');
    assert.deepEqual(methods.map(unitKey), ['method:transform:4', 'method:load:5']);
    assert.ok(methods.every(unit => unit.metadata.isExported === true));
});

test('anonymous default-export functions get the "default" placeholder symbol, flagged in metadata', () => {
    // axios examples/*/server.js, medusa packages/medusa/src/commands/*.ts
    const cases: Array<[string, boolean]> = [
        ['export default function (req, res) {\n  res.end();\n}', false],
        ['export default async function ({ directory }) {\n  return directory;\n}', true],
        ['export default (x) => x;', false]
    ];
    for (const [source, isAsync] of cases) {
        const units = extractLogicalUnits('src/commands/develop.ts', source, 'typescript');
        assert.equal(units.length, 1, source);
        assert.equal(units[0].type, 'function');
        assert.equal(units[0].symbol, 'default');
        assert.equal(units[0].metadata.anonymousDefaultExport, true);
        assert.equal(units[0].metadata.isExported, true);
        assert.equal(units[0].metadata.isAsync, isAsync);
        assert.match(units[0].content, /^export default /);
    }
    // An arrow's sole parameter is not mistaken for its name.
    assert.equal(extractLogicalUnits('src/id.ts', 'export default x => x;', 'typescript')[0].symbol, 'default');

    // A NAMED default export is the pre-existing function_declaration path: real name, no flag.
    const named = extractLogicalUnits('src/named.ts', 'export default function develop() {\n  return 1;\n}', 'typescript');
    assert.equal(named.length, 1);
    assert.equal(named[0].symbol, 'develop');
    assert.equal(named[0].metadata.anonymousDefaultExport, undefined);
});

test('anonymous default-export class gets the "default" placeholder and owns its methods', () => {
    const content = 'export default class {\n  start() { return 1; }\n  async stop() { return 2; }\n}';
    const units = extractLogicalUnits('src/service.ts', content, 'typescript');
    assert.deepEqual(units.map(unitKey), ['class:default:1', 'method:default.start:2', 'method:default.stop:3']);
    assert.equal(units[0].metadata.anonymousDefaultExport, true);
    assert.equal(units[0].metadata.isExported, true);
    assert.equal(units[2].metadata.className, 'default');
    assert.equal(units[2].metadata.isAsync, true);
});

test('combined forms: every shape in one file yields exactly its own units with no collisions', () => {
    const content = [
        "const fs = require('fs');",                                     // 1
        'function load(file) { return fs.readFileSync(file); }',         // 2
        'const helper = (x) => x + 1;',                                  // 3
        'class Store {',                                                 // 4
        '  get(key) { return key; }',                                    // 5
        '}',                                                             // 6
        'Store.prototype.put = function(key, value) { return value; };', // 7
        'exports.load = load;',                                          // 8
        'exports.run = function run() { return helper(1); };',          // 9
        'module.exports.table = {',                                      // 10
        '  get(key) { return key; },',                                   // 11
        '  put: function(key) { return key; },',                         // 12
        '};',                                                            // 13
        'const handlers = { get: () => 1 };'                             // 14
    ].join('\n');
    const units = extractLogicalUnits('lib/combined.js', content, 'javascript');
    const keys = units.filter(unit => unit.type === 'function' || unit.type === 'method' || unit.type === 'class').map(unitKey);
    assert.deepEqual(keys, [
        'function:load:2',
        'function:helper:3',
        'class:Store:4',
        'method:Store.get:5',
        'method:Store.put:7',
        'function:run:9',
        'method:table.get:11',
        'method:table.put:12',
        'method:handlers.get:14'
    ]);
    assert.equal(new Set(units.map(unit => unit.id)).size, units.length);

    // The ordinarily-shaped declarations produce byte-identical units to a file containing only
    // them at the same lines -- the new branches neither duplicate nor perturb existing ones.
    const ordinaryOnly = content.split('\n').map((line, index) => index < 6 ? line : '').join('\n');
    const baseline = extractLogicalUnits('lib/combined.js', ordinaryOnly, 'javascript')
        .filter(unit => unit.type !== 'constant_block');
    assert.ok(baseline.length >= 4);
    for (const unit of baseline) {
        assert.deepEqual(units.find(candidate => candidate.id === unit.id), unit, unit.id);
    }
});
