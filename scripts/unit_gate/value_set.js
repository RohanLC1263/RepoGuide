#!/usr/bin/env node
// Re-runs the frozen T-024 value set (35 questions, eval_data/benchmark_fr/value_impact_T024_prereg.md section 2)
// through `get_value` of the real MCP server, network blocked, and scores it by section 2.7.
// The truth below is copied from that file; the file is the source.
// usage: node scripts/unit_gate/value_set.js <indexed clones dir> <out.json>
const fs = require('fs'), path = require('path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const ROOT = path.join(__dirname, '../..');
const [clones, out] = process.argv.slice(2);
const DIR = { diskcache: 'python-diskcache' };
// id, repo, get_value arguments, truth [[value as written, file, line], ...]; no values: cannot_determine at [null, file, line]
const A = 'src/requests/adapters.py', M = 'src/requests/models.py', K = 'src/constants.js', X = 'lib/defaults/index.js', P = 'lib/helpers/shouldBypassProxy.js', C = 'diskcache/core.py', N = null;
const SET = [
    ['V01', 'requests', 'DEFAULT_POOLSIZE', N, [['10', A, 80]]], ['V02', 'requests', 'DEFAULT_REDIRECT_LIMIT', N, [['30', M, 103]]],
    ['V03', 'requests', 'DEFAULT_POOL_TIMEOUT', N, [['None', A, 82]]], ['V04', 'requests', 'ITER_CHUNK_SIZE', N, [['512', M, 105]]],
    ['V05', 'diskcache', 'DBNAME', N, [["'cache.db'", C, 38]]], ['V06', 'diskcache', 'MODE_PICKLE', N, [['4', C, 46]]],
    ['V07', 'yarn', 'NETWORK_TIMEOUT', N, [['30 * 1000', K, 40]]], ['V08', 'yarn', 'SINGLE_INSTANCE_PORT', N, [['31997', K, 97]]],
    ['V09', 'axios', 'maxContentLength', N, [['-1', X, 153]]], ['V10', 'axios', 'xsrfCookieName', N, [["'XSRF-TOKEN'", X, 150]]],
    ['V11', 'ws', 'CLOSE_TIMEOUT', N, [['30000', 'lib/constants.js', 10]]], ['V12', 'axios', 'VERSION', N, [['"1.18.1"', 'lib/env/data.js', 1]]],
    ['K01', 'tinydb', 'WRITE_CACHE_SIZE', N, [['1000', 'tinydb/middlewares.py', 86]]], ['K02', 'tinydb', 'TinyDB.default_table_name', N, [["'_default'", 'tinydb/database.py', 80]]],
    ['K03', 'tinydb', 'default_query_cache_capacity', 'Table', [['10', 'tinydb/table.py', 92]]], ['K04', 'tinydb', 'Table.document_id_class', N, [['int', 'tinydb/table.py', 82]]],
    ['K05', 'tinydb', 'TinyDB.default_storage_class', N, [['JSONStorage', 'tinydb/database.py', 85]]],
    ['E01', 'yarn', 'GIT_SSH', N, [["'ssh'", 'src/util/git/git-spawn.js', 16]]], ['E02', 'yarn', 'NODE_OPTIONS', N, [["''", 'src/cli/commands/node.js', 24], ["''", 'src/util/execute-lifecycle-script.js', 233]]],
    ['E03', 'axios', 'NO_PROXY', N, [["''", P, 283]]], ['E04', 'axios', 'no_proxy', N, [["''", P, 283]]], ['E05', 'yarn', 'DESTDIR', N, [["''", K, 83]]],
    ['M01', 'ws', 'maxPayload', N, [['100 * 1024 * 1024', 'lib/websocket-server.js', 74], ['100 * 1024 * 1024', 'lib/websocket.js', 688]]],
    ['M02', 'diskcache', 'timeout', 'FanoutCache', [['0.010', 'diskcache/fanout.py', 20], ['60', 'diskcache/fanout.py', 577]]],
    ['M03', 'diskcache', 'size_limit', N, [['2**30', C, 52]]], ['M04', 'yarn', 'CHILD_CONCURRENCY', N, [['5', K, 43]]],
    ['M05', 'requests', 'chunk_size', N, [['1', M, 908], ['512', M, 982]]],
    ['C01', 'requests', 'DEFAULT_CA_BUNDLE_PATH', N, [[N, 'src/requests/utils.py', 82]]], ['C02', 'diskcache', 'ENOVAL', N, [[N, C, 39]]],
    ['C03', 'requests', 'NETRC', N, [[N, 'src/requests/utils.py', 239]]], ['C04', 'ws', 'WS_NO_BUFFER_UTIL', N, [[N, 'lib/buffer-util.js', 115]]],
    ['C05', 'yarn', 'CONFIG_DIRECTORY', N, [[N, K, 61]]], ['C06', 'diskcache', 'DEFAULT_TIMEOUT', 'djangocache', [[N, 'diskcache/djangocache.py', 8]]],
    ['C07', 'yarn', 'YARN_AUTH_TOKEN', N, [[N, 'src/cli/commands/login.js', 64]]], ['C08', 'ws', 'hasBlob', N, [[N, 'lib/constants.js', 4]]]
];
const flat = s => String(s).replace(/\s+/g, '');

async function repoRun(repo) {
    const ws = path.resolve(clones, DIR[repo] ?? repo), log = path.resolve(path.dirname(out), `net-value-${repo}.log`);
    fs.writeFileSync(log, '');
    const client = new Client({ name: 'value-set', version: '1' }, { capabilities: {} });
    await client.connect(new StdioClientTransport({
        command: process.execPath, stderr: 'ignore',
        args: ['--require', path.join(ROOT, 'scripts/claims_s5/block-network.js'), path.join(ROOT, 'out/mcp/mcpServer.js'), '--workspaceRoot', ws, '--repoguideDir', path.join(ws, '.repoguide')],
        env: { ...process.env, REPOGUIDE_EMBEDDINGS: 'off', BLOCK_LOG: log }
    }));
    const rows = [];
    for (const [id, , symbol, scope, truth] of SET.filter(q => q[1] === repo)) {
        const r = await client.callTool({ name: 'get_value', arguments: { symbol, ...(scope ? { scope } : {}) } }, undefined, { timeout: 60000 });
        const e = JSON.parse(r.content[0].text), res = e.repository_data?.result ?? {}, facts = res.facts ?? [];
        const computed = id.startsWith('C');
        const near = (f, t) => f.file === t[1] && Math.abs(f.line - t[2]) <= 2;
        const text = (res.abstention?.reasons ?? []).join('\n');
        // False value: a stated value that is not on its cited line of the clone, or any value for a computed question
        // that is given as the answer (C06 lists `300` as one of two branches under `cannot_determine`; that is not one).
        const bad = facts.filter(f => f.value !== undefined && ((computed && e.status !== 'cannot_determine') ||
            !flat(fs.readFileSync(path.join(ws, f.file), 'utf8').split('\n').slice(f.line - 1, f.line + 2).join(' ')).includes(flat(f.value))));
        const ok = computed
            ? e.status === 'cannot_determine' && truth.every(t => text.includes(`${t[1]}:${t[2]}`) || facts.some(f => near(f, t)))
            : ['complete', 'partial'].includes(e.status) && truth.every(t => facts.some(f => near(f, t) && (flat(f.value) === flat(t[0]) || flat(JSON.stringify(f)).includes(flat(t[0])))) || flat(e.repository_data.answer_text).includes(flat(t[0])) && facts.some(f => near(f, t)));
        rows.push({ id, status: e.status, ok, false_values: bad.length, facts: facts.map(f => [f.value, f.file, f.line]) });
    }
    await client.close();
    const attempts = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length;
    fs.unlinkSync(log);
    return { rows, attempts };
}

(async () => {
    const runs = await Promise.all([...new Set(SET.map(q => q[1]))].map(repoRun));
    const rows = runs.flatMap(r => r.rows).sort((a, b) => a.id.localeCompare(b.id));
    fs.writeFileSync(out, JSON.stringify(rows, null, 1));
    const tally = s => `${s.filter(r => r.ok).length}/${s.length}`;
    console.log('answerable correct', tally(rows.filter(r => !r.id.startsWith('C'))), '| computed cannot_determine', tally(rows.filter(r => r.id.startsWith('C'))),
        '| false values', rows.reduce((n, r) => n + r.false_values, 0), '| network attempts', runs.reduce((n, r) => n + r.attempts, 0));
    for (const r of rows.filter(x => !x.ok || x.false_values)) { console.log(JSON.stringify(r)); }
})().catch(e => { console.error(e); process.exit(1); });
