#!/usr/bin/env node
/**
 * T-028: values inside exported JS/TS object literals (ledger #163). The reproduction case and the
 * 10 cases pre-registered in eval_data/benchmark_fr/briefing_T028_prereg.md, run through the real
 * CLI. Each case gets its own throwaway clone, so the cases run at the same time.
 *
 *   node scripts/briefing-eval/object_literal_cases.js <dir with ws and axios clones> <scratch dir> [<dir holding out/>]
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const run = promisify(execFile);

const REPOS = {
    ws: '3a8b9b9eda836eeaf96149b123d6fae52eec4bb0',
    axios: 'e9c14fc86c19d0ae803f6b4f0cb318e6c94b1787'
};
const CONST = 'lib/constants.js';
const TRANS = 'lib/defaults/transitional.js';
const CODEC = `'use strict';

module.exports = {
  parse(text) {
    const parts = text.split(',');
    return parts;
  },
  limits: {
    maxPayload: 1048576
  }
};
`;
const RETRY = `export default {
  attempts: 3,
  backoff: {
    baseMs: 250,
    jitter: true
  }
} as const;
`;

/** `expect`: every value_changed fact, exactly: [symbol, before, after, line]. `seed`: files committed first. */
const CASES = [
    { id: 'R', repo: 'ws', file: CONST, edit: [['CLOSE_TIMEOUT: 30000', 'CLOSE_TIMEOUT: 10000']], expect: [['module.exports.CLOSE_TIMEOUT', '30000', '10000', 10]] },
    { id: 'C1', repo: 'ws', file: CONST, edit: [["GUID: '258EAFA5", "GUID: '358EAFA5"]],
        expect: [['module.exports.GUID', "'258EAFA5-E914-47DA-95CA-C5AB0DC85B11'", "'358EAFA5-E914-47DA-95CA-C5AB0DC85B11'", 12]] },
    { id: 'C2', repo: 'axios', file: TRANS, edit: [['clarifyTimeoutError: false', 'clarifyTimeoutError: true']], expect: [['default.clarifyTimeoutError', 'false', 'true', 6]] },
    { id: 'C3', repo: 'axios', file: 'lib/helpers/HttpStatusCode.js', edit: [['  Ok: 200,', '  Ok: 299,']], expect: [['HttpStatusCode.Ok', '200', '299', 6]] },
    { id: 'C4', repo: 'ws', file: 'lib/codec.js', seed: CODEC, edit: [['maxPayload: 1048576', 'maxPayload: 65536']], expect: [['module.exports.limits.maxPayload', '1048576', '65536', 9]] },
    { id: 'C5', repo: 'axios', file: 'lib/retry.ts', seed: RETRY, edit: [['baseMs: 250', 'baseMs: 500']], expect: [['default.backoff.baseMs', '250', '500', 4]] },
    { id: 'C6', repo: 'ws', file: CONST, edit: [
        ["  GUID: '258EAFA5-E914-47DA-95CA-C5AB0DC85B11',\n", ''],
        ['  CLOSE_TIMEOUT: 30000,\n', "  // moved up\n  GUID: '258EAFA5-E914-47DA-95CA-C5AB0DC85B11',\n  CLOSE_TIMEOUT: 30000,\n"]], expect: [] },
    { id: 'C7', repo: 'axios', file: TRANS, edit: [['silentJSONParsing: true,', 'silentJSONParsing:   true, // default']], expect: [] },
    { id: 'C8', repo: 'axios', file: 'lib/platform/node/index.js', edit: [['size = 16', 'size = 32']], expect: [] },
    { id: 'C9', repo: 'ws', file: CONST, edit: [['Buffer.alloc(0)', 'Buffer.alloc(1)']], expect: [] },
    { id: 'C10', repo: 'axios', file: TRANS, edit: [['silentJSONParsing: true', "silentJSONParsing: process.env.STRICT_JSON !== '1'"]], expect: [] }
];

async function runCase(c, clones, scratch, build) {
    const dir = path.join(scratch, `case-${c.id}`);
    const git = (...a) => run('git', ['-C', dir, '-c', 'user.name=eval', '-c', 'user.email=eval@example.invalid', ...a]);
    await run('git', ['clone', '-q', '--no-checkout', '-c', 'core.autocrlf=false', path.join(clones, c.repo), dir]);
    await git('checkout', '-q', REPOS[c.repo]);
    const abs = path.join(dir, c.file);
    if (c.seed) {
        fs.writeFileSync(abs, c.seed);
        await git('add', c.file);
        await git('commit', '-q', '-m', 'seed');
    }
    let text = fs.readFileSync(abs, 'utf8');
    for (const [from, to] of c.edit) {
        if (text.split(from).length !== 2) {
            throw new Error(`${c.id}: "${from}" does not occur exactly once`);
        }
        text = text.replace(from, () => to);
    }
    fs.writeFileSync(abs, text);
    const { stdout } = await run(process.execPath, [path.join(build, 'out/changes/changesCli.js'), dir, '--base', 'HEAD', '--json'], { maxBuffer: 1 << 26 });
    const facts = JSON.parse(stdout).groups.flatMap(g => g.facts);
    const values = facts.filter(f => f.kind === 'value_changed');
    const got = values.map(f => [f.symbol, f.before, f.after, f.line]);
    const pass = JSON.stringify(got) === JSON.stringify(c.expect) && values.every(f => f.file === c.file && f.committed === false);
    return { id: c.id, pass, got, others: facts.filter(f => f.kind !== 'value_changed').map(f => `${f.kind} ${f.symbol ?? f.file}`) };
}

async function main() {
    const [clones, scratch, build = path.join(__dirname, '..', '..')] = process.argv.slice(2);
    if (!clones || !scratch) {
        console.error('usage: object_literal_cases.js <clones dir> <scratch dir> [<build dir>]');
        process.exit(2);
    }
    const root = fs.mkdtempSync(path.join(path.resolve(scratch), 't028-'));
    const results = await Promise.all(CASES.map(c => runCase(c, path.resolve(clones), root, path.resolve(build))
        .catch(e => ({ id: c.id, pass: false, got: `ERROR ${e.message}`, others: [] }))));
    for (const r of results) {
        console.log(`${r.pass ? 'PASS' : 'FAIL'} ${r.id.padEnd(3)} values=${JSON.stringify(r.got)} other=${JSON.stringify(r.others)}`);
    }
    const passed = results.filter(r => r.pass).length;
    console.log(`${passed}/${results.length} passed`);
    process.exit(passed === results.length ? 0 : 1);
}
main();
