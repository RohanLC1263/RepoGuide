#!/usr/bin/env node
/**
 * Parser equality snapshot (T-017). Records, per file, what the production extractors produce,
 * so two parser builds can be compared file by file.
 *
 *   node scripts/compare_parser_equality.js snapshot --out <file.json> <repoDir> [<repoDir> ...]
 *   node scripts/compare_parser_equality.js diff <before.json> <after.json>
 *
 * `snapshot` needs a compiled tree (`npm run compile`). For every git-tracked file that
 * `detectLanguage` maps to a language, it records:
 *   - units:      number of logical units (extractLogicalUnitsFromFile, the indexManager path)
 *   - facts:      number of facts per fact type (extractFacts over those units)
 *   - idHash:     sha256 of the sorted unit ids
 *   - unitHash:   sha256 of the sorted units (id, type, lines, parseStatus, extractionMethod, content)
 *   - factHash:   sha256 of the sorted facts (full JSON)
 *   - treeHash:   sha256 of the raw tree-sitter S-expression for files with a grammar
 *                 (covers every other parser consumer: semantic providers, graphs, chunker)
 * Everything parses through out/indexing/treeSitter.js, the module every extractor imports. To
 * snapshot another binding, run in a process where `tree-sitter-runtime` resolves to it, e.g. a
 * `node -r <preload>` that maps the name in Module._resolveFilename. Do not load two bindings in
 * one process: they share the grammar objects, and nodes from one throw in the other.
 * `diff` prints the totals and every file whose record differs; exit code 1 on any difference.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

function stableJson(v) {
    if (Array.isArray(v)) { return '[' + v.map(stableJson).join(',') + ']'; }
    if (v && typeof v === 'object') {
        return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stableJson(v[k])).join(',') + '}';
    }
    return JSON.stringify(v === undefined ? null : v);
}


async function snapshot(outFile, repos) {
    const { extractLogicalUnitsFromFile } = require(path.join(ROOT, 'out/indexing/logicalUnitExtractor.js'));
    const { extractFacts } = require(path.join(ROOT, 'out/indexing/factExtractor.js'));
    const { detectLanguage, getTreeSitterLanguage } = require(path.join(ROOT, 'out/indexing/languageDetector.js'));
    const Parser = require(path.join(ROOT, 'out/indexing/treeSitter.js'));
    const source = require.resolve('tree-sitter-runtime', { paths: [ROOT] });
    const parsers = new Map();
    const parserFor = lang => {
        if (!parsers.has(lang)) {
            const grammar = getTreeSitterLanguage(lang);
            let p = null;
            if (grammar) { p = new Parser(); p.setLanguage(grammar); }
            parsers.set(lang, p);
        }
        return parsers.get(lang);
    };

    const result = { parserModule: source, createdAt: new Date().toISOString(), repos: {} };
    for (const repoDir of repos) {
        const repoRoot = path.resolve(repoDir);
        const head = execFileSync('git', ['--no-optional-locks', '-C', repoRoot, 'rev-parse', 'HEAD']).toString().trim();
        const tracked = execFileSync('git', ['--no-optional-locks', '-C', repoRoot, 'ls-files', '-z'], { maxBuffer: 1 << 28 })
            .toString().split('\0').filter(Boolean).sort();
        const files = {};
        const started = Date.now();
        for (const rel of tracked) {
            const lang = detectLanguage(rel);
            if (!lang) { continue; }
            const abs = path.join(repoRoot, rel);
            let st;
            try { st = fs.statSync(abs); } catch { continue; }
            if (!st.isFile()) { continue; }
            const units = await extractLogicalUnitsFromFile(rel, repoRoot);
            const facts = [];
            for (const u of units) { facts.push(...extractFacts(u)); }
            const factCounts = {};
            for (const f of facts) { factCounts[f.factType] = (factCounts[f.factType] || 0) + 1; }
            const rec = {
                language: lang,
                units: units.length,
                facts: Object.fromEntries(Object.entries(factCounts).sort()),
                idHash: sha(units.map(u => u.id).sort().join('\n')),
                unitHash: sha(units.map(u => stableJson({
                    id: u.id, type: u.type, symbol: u.symbol, startLine: u.startLine, endLine: u.endLine,
                    parseStatus: u.parseStatus, extractionMethod: u.extractionMethod,
                    parentUnitId: u.parentUnitId, content: u.content
                })).sort().join('\n')),
                factHash: sha(facts.map(stableJson).sort().join('\n')),
                treeHash: null
            };
            const p = parserFor(lang);
            if (p) {
                const content = fs.readFileSync(abs, 'utf8');
                // Same bufferSize as production's parseSourceSafely (src/indexing/treeSitterParse.ts): without it
                // the binding's string-input path throws on files over 32 KB.
                try { rec.treeHash = sha(p.parse(content, undefined, { bufferSize: content.length + 1024 }).rootNode.toString()); }
                catch (e) { rec.treeHash = 'ERROR: ' + (e && e.message); }
            }
            files[rel] = rec;
        }
        result.repos[path.basename(repoRoot)] = { path: repoRoot, head, ms: Date.now() - started, files };
        console.log(`[snapshot] ${path.basename(repoRoot)} @ ${head.slice(0, 8)}: ${Object.keys(files).length} files, ${Date.now() - started} ms`);
    }
    fs.writeFileSync(outFile, JSON.stringify(result));
    console.log(`[snapshot] parser module: ${source}; wrote ${outFile}`);
}

function totals(files) {
    const t = { files: 0, treeFiles: 0, units: 0, facts: 0 };
    for (const r of Object.values(files)) {
        t.files++; t.units += r.units;
        if (r.treeHash) { t.treeFiles++; }
        for (const n of Object.values(r.facts)) { t.facts += n; }
    }
    return t;
}

function diff(beforeFile, afterFile) {
    const a = JSON.parse(fs.readFileSync(beforeFile, 'utf8'));
    const b = JSON.parse(fs.readFileSync(afterFile, 'utf8'));
    console.log(`before: ${a.parserModule}  after: ${b.parserModule}`);
    let differing = 0;
    for (const repo of new Set([...Object.keys(a.repos), ...Object.keys(b.repos)])) {
        const ra = a.repos[repo], rb = b.repos[repo];
        if (!ra || !rb) { console.log(`${repo}: present in only one snapshot`); differing++; continue; }
        if (ra.head !== rb.head) { console.log(`${repo}: HEAD differs ${ra.head} vs ${rb.head}`); differing++; }
        const ta = totals(ra.files), tb = totals(rb.files);
        const bad = [];
        for (const f of new Set([...Object.keys(ra.files), ...Object.keys(rb.files)])) {
            const fa = ra.files[f], fb = rb.files[f];
            if (!fa || !fb) { bad.push(`${f}: only in ${fa ? 'before' : 'after'}`); continue; }
            const fields = ['units', 'facts', 'idHash', 'unitHash', 'factHash', 'treeHash']
                .filter(k => stableJson(fa[k]) !== stableJson(fb[k]));
            if (fields.length) { bad.push(`${f}: ${fields.join(', ')}`); }
        }
        differing += bad.length;
        console.log(`${repo}: files ${ta.files}/${tb.files}, with tree ${ta.treeFiles}/${tb.treeFiles}, units ${ta.units}/${tb.units}, facts ${ta.facts}/${tb.facts}, differing files ${bad.length}`);
        for (const line of bad) { console.log('  ' + line); }
    }
    console.log(differing === 0 ? 'RESULT: zero differences' : `RESULT: ${differing} differences`);
    process.exitCode = differing === 0 ? 0 : 1;
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'snapshot') {
    const i = rest.indexOf('--out');
    if (i === -1 || !rest[i + 1]) { console.error('snapshot needs --out <file>'); process.exit(2); }
    const out = rest[i + 1];
    const repos = rest.filter((_, j) => j !== i && j !== i + 1);
    snapshot(out, repos).catch(e => { console.error(e); process.exit(1); });
} else if (cmd === 'diff' && rest.length === 2) {
    diff(rest[0], rest[1]);
} else {
    console.error('usage: compare_parser_equality.js snapshot --out <file> <repo>... | diff <before> <after>');
    process.exit(2);
}
