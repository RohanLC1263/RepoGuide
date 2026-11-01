#!/usr/bin/env node
/*
 * Static module reachability for docs/ARCHITECTURE_AS_BUILT.md.
 *
 * Works on the TypeScript sources under src/ (not out/): the sources are the truth the doc describes,
 * out/ can be stale or contain deleted modules, and tsc's emitted require() calls lose `import type`
 * information that we want to keep separate.
 *
 * Edges recognised (relative specifiers only; packages and `vscode` are external):
 *   import ... from '…'      import '…'      import x = require('…')
 *   export ... from '…'      export * from '…'          (re-exports)
 *   require('…')             import('…')               (dynamic, string literal)
 * `import type …` / `export type … from` edges are recorded but flagged type-only: they do not load the
 * module at runtime, so "runtime reachable" excludes them; "reachable incl. types" includes them.
 * Non-literal require()/import() calls are listed so a registry or path-built load can be checked by hand.
 *
 * Test files (*.test.ts, *.spec.ts, __tests__/, src/test/) are not roots and not counted, but their
 * imports are recorded so "imported only by tests" can be reported.
 *
 * Usage: node scripts/arch_reachability.js [--json out.json] [--list <folder>]
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const src = path.join(root, 'src');
const rel = f => path.relative(root, f).replace(/\\/g, '/');
const isTest = f => /\.(test|spec)\.ts$/.test(f) || /[\\/]__tests__[\\/]/.test(f) || rel(f).startsWith('src/test/');

function walk(dir, out = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { walk(p, out); } else if (/\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts')) { out.push(p); }
    }
    return out;
}

function resolveSpec(from, spec) {
    if (!spec.startsWith('.')) { return null; }
    const base = path.resolve(path.dirname(from), spec);
    // TypeScript resolution: a '.js' specifier means the '.ts' source. src/ also holds stale tracked .js
    // copies of some modules (not compiled: allowJs is off), so the .ts sibling must win.
    for (const c of [base.replace(/\.js$/, '.ts'), base + '.ts', base + '.tsx', path.join(base, 'index.ts'), base]) {
        if (fs.existsSync(c) && fs.statSync(c).isFile()) { return c; }
    }
    return undefined;
}

function stripComments(code) {
    return code.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

const files = walk(src);
const edges = new Map(); // file -> [{to, typeOnly, kind}]
const unresolved = [];
const dynamicNonLiteral = [];
for (const f of files) {
    const code = stripComments(fs.readFileSync(f, 'utf8'));
    const list = [];
    const add = (spec, typeOnly, kind, idx) => {
        const to = resolveSpec(f, spec);
        if (to === null) { return; }
        if (to === undefined) { unresolved.push({ from: rel(f), spec }); return; }
        list.push({ to, typeOnly, kind, line: code.slice(0, idx).split('\n').length });
    };
    const res = [
        [/\bimport\s+(type\s+)?(?:[\w*{}\s,$]+?)\s+from\s+['"]([^'"]+)['"]/g, 'import'],
        [/\bimport\s+['"]([^'"]+)['"]/g, 'side-effect'],
        [/\bimport\s+\w+\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g, 'import-require'],
        [/\bexport\s+(type\s+)?(?:\*|\*\s+as\s+\w+|\{[^}]*\})\s+from\s+['"]([^'"]+)['"]/g, 're-export'],
        [/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g, 'require'],
        [/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g, 'dynamic-import']
    ];
    for (const [re, kind] of res) {
        let m;
        while ((m = re.exec(code)) !== null) {
            if (kind === 'import' || kind === 're-export') { add(m[2], Boolean(m[1]), kind, m.index); } else { add(m[1], false, kind, m.index); }
        }
    }
    let m;
    const dyn = /\b(?:require|import)\(\s*([^'"\s)][^)]*)\)/g;
    while ((m = dyn.exec(code)) !== null) { dynamicNonLiteral.push({ from: rel(f), expr: m[1].trim().slice(0, 80), line: code.slice(0, m.index).split('\n').length }); }
    edges.set(f, list);
}

function reach(rootFile, includeTypes) {
    const seen = new Set([rootFile]);
    const stack = [rootFile];
    while (stack.length) {
        const f = stack.pop();
        for (const e of edges.get(f) || []) {
            if (!includeTypes && e.typeOnly) { continue; }
            if (!seen.has(e.to)) { seen.add(e.to); stack.push(e.to); }
        }
    }
    return seen;
}

const ext = path.join(src, 'extension.ts');
const mcp = path.join(src, 'mcp', 'mcpServer.ts');
const rExt = reach(ext, false);
const rMcp = reach(mcp, false);
const rExtT = reach(ext, true);
// Answer-path proxy: everything the one chat/MCP answer pipeline loads. QueryDispatcher gets its
// planner, retrieval orchestrator and the nine EvidenceProviders by constructor injection from
// extension.ts/mcpServer.ts, so they are NOT in its import graph; they are added as extra roots
// (the DI-hidden edges). The answer-path set is the union of their static reach.
const ANSWER_ROOTS = ['queryDispatcher', 'retrievalOrchestrator', 'executionPlanner', 'intentClassifier', 'hybridRetrievalFusion',
    'symbolIndexProvider', 'factStoreProvider', 'logicalUnitStoreProvider', 'programGraphProvider', 'hybridRetrievalProvider',
    'lanceStoreProvider', 'bm25Provider', 'repositoryBrainProvider', 'flowContextProvider'].map(n => path.join(src, 'query', n + '.ts'));
const rQd = new Set();
for (const r of ANSWER_ROOTS) { for (const f of reach(r, false)) { rQd.add(f); } }

// Harness entry points (not production): `node out/<x>.js` in package.json scripts, and any
// out/<x>.js that a scripts/*.js file requires. Mapped back to src/<x>.ts.
const harnessRoots = new Set();
const addOut = spec => { const ts = path.join(src, spec.replace(/^out\//, '').replace(/\.js$/, '.ts')); if (fs.existsSync(ts)) { harnessRoots.add(ts); } };
for (const cmd of Object.values(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts || {})) {
    for (const m of String(cmd).matchAll(/node\s+(out\/[\w/.-]+\.js)/g)) { addOut(m[1]); }
}
for (const s of fs.readdirSync(path.join(root, 'scripts')).filter(n => n.endsWith('.js'))) {
    const code = fs.readFileSync(path.join(root, 'scripts', s), 'utf8');
    for (const m of code.matchAll(/['"`](?:\.\.\/)?(out\/[\w/.-]+?)(?:\.js)?['"`]/g)) { addOut(m[1].endsWith('.js') ? m[1] : m[1] + '.js'); }
}
const rHarness = new Set();
for (const r of harnessRoots) { for (const f of reach(r, false)) { rHarness.add(f); } }
const rMcpT = reach(mcp, true);
const importers = new Map();
for (const [f, list] of edges) { for (const e of list) { (importers.get(e.to) || importers.set(e.to, []).get(e.to)).push(f); } }

const nonTest = files.filter(f => !isTest(f));
const folderOf = f => { const r = rel(f).split('/'); return r.length > 2 ? r[1] : '(root)'; };
const lines = f => fs.readFileSync(f, 'utf8').split('\n').length;
const table = {};
for (const f of nonTest) {
    const k = folderOf(f);
    const t = table[k] || (table[k] = { folder: k, files: 0, lines: 0, ext: 0, mcp: 0, either: 0, either_lines: 0, typeOnlyReach: 0, orphaned: 0, answerPath: 0, answerPath_lines: 0, orphanFiles: [] });
    const n = lines(f);
    t.files++; t.lines += n;
    if (rExt.has(f)) { t.ext++; }
    if (rQd.has(f)) { t.answerPath++; t.answerPath_lines += n; }
    if (rMcp.has(f)) { t.mcp++; }
    if (rExt.has(f) || rMcp.has(f)) { t.either++; t.either_lines += n; } else if (rExtT.has(f) || rMcpT.has(f)) { t.typeOnlyReach++; } else {
        t.orphaned++;
        const imp = (importers.get(f) || []);
        const by = imp.length === 0 ? 'nobody' : imp.every(isTest) ? 'tests only' : 'other orphaned/non-root modules';
        if (rHarness.has(f)) { t.harnessOnly = (t.harnessOnly || 0) + 1; }
        t.orphanFiles.push({ file: rel(f), lines: n, importedBy: by, harnessReachable: rHarness.has(f), importers: imp.map(rel) });
    }
}
const rows = Object.values(table).sort((a, b) => b.orphaned - a.orphaned || b.files - a.files);
const args = process.argv;
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const listFolder = args.includes('--list') ? args[args.indexOf('--list') + 1] : null;
const totals = rows.reduce((t, r) => { for (const k of ['files', 'lines', 'ext', 'mcp', 'either', 'either_lines', 'typeOnlyReach', 'orphaned', 'answerPath', 'answerPath_lines']) { t[k] = (t[k] || 0) + r[k]; } return t; }, {});

if (jsonOut) {
    fs.writeFileSync(jsonOut, JSON.stringify({ rows, totals, unresolved, dynamicNonLiteral, reachExtension: [...rExt].map(rel).sort(), reachMcp: [...rMcp].map(rel).sort(), reachAnswerPath: [...rQd].map(rel).sort() }, null, 2));
}
if (listFolder) {
    for (const o of (table[listFolder] || { orphanFiles: [] }).orphanFiles) { console.log(`${o.file} (${o.lines} lines) <- ${o.importedBy}${o.importers.length ? ': ' + o.importers.join(', ') : ''}`); }
} else {
    console.log('| folder | non-test files | lines | reachable from extension.ts | from mcpServer.ts | either | type-only reach | orphaned | lines on either | files on answer path | lines on answer path |');
    console.log('|---|---|---|---|---|---|---|---|---|---|---|');
    for (const r of rows) { console.log(`| ${r.folder} | ${r.files} | ${r.lines} | ${r.ext} | ${r.mcp} | ${r.either} | ${r.typeOnlyReach} | ${r.orphaned} | ${r.either_lines} | ${r.answerPath} | ${r.answerPath_lines} |`); }
    console.log(`| **total** | ${totals.files} | ${totals.lines} | | | ${totals.either} | ${totals.typeOnlyReach} | ${totals.orphaned} | ${totals.either_lines} | ${totals.answerPath} | ${totals.answerPath_lines} |`);
    console.log(`\nextension.ts reaches ${rExt.size} files, mcpServer.ts ${rMcp.size}, answer-path roots ${rQd.size}, harness roots (${harnessRoots.size}) ${rHarness.size}; unresolved relative specifiers: ${unresolved.length}; non-literal require/import calls: ${dynamicNonLiteral.length}`);
    const orphans = rows.flatMap(r => r.orphanFiles);
    const kinds = {};
    for (const o of orphans) { const k = o.harnessReachable ? 'reachable from a harness entry point' : o.importedBy; kinds[k] = (kinds[k] || 0) + 1; }
    console.log(`orphaned non-test files: ${orphans.length} -> ${Object.entries(kinds).map(([k, v]) => `${k}: ${v}`).join('; ')}`);
    for (const d of dynamicNonLiteral) { console.log(`  dynamic: ${d.from}:${d.line} ${d.expr}`); }
    for (const u of unresolved) { console.log(`  unresolved: ${u.from} -> ${u.spec}`); }
}
