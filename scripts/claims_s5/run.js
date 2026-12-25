#!/usr/bin/env node
// T-026 prereg section 0: send every S5 claim once to `check_claims` of the real MCP server over stdio.
// usage: node run.js <indexed clones dir> <out.json> [ids.json]   (one server per repository, in parallel)
const fs = require('fs'), path = require('path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const ROOT = path.join(__dirname, '../..');
const [clones, out, only] = process.argv.slice(2);
const DIR = { diskcache: 'python-diskcache' };
const BATCH = 25;
const ids = only ? new Set(JSON.parse(fs.readFileSync(only, 'utf8'))) : null;
const set = fs.readFileSync(path.join(ROOT, 'eval_data/benchmark_fr/claims_S5.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(c => !ids || ids.has(c.id));

async function repoRun(repo, claims) {
    const ws = path.resolve(clones, DIR[repo] ?? repo);
    const log = path.resolve(path.dirname(out), `net-${repo}.log`);
    fs.writeFileSync(log, '');
    const transport = new StdioClientTransport({
        command: process.execPath, stderr: 'ignore',
        args: ['--require', path.join(__dirname, 'block-network.js'), path.join(ROOT, 'out/mcp/mcpServer.js'), '--workspaceRoot', ws, '--repoguideDir', path.join(ws, '.repoguide')],
        env: { ...process.env, REPOGUIDE_EMBEDDINGS: 'off', BLOCK_LOG: log }
    });
    const client = new Client({ name: 's5', version: '1' }, { capabilities: {} });
    await client.connect(transport);
    const results = [], batches = [];
    for (let i = 0; i < claims.length; i += BATCH) {
        const part = claims.slice(i, i + BATCH);
        const t = Date.now();
        const r = await client.callTool({ name: 'check_claims', arguments: { claims: part.map(c => ({ ...c.claim, id: c.id })) } }, undefined, { timeout: 300000 });
        const ms = Date.now() - t;
        const e = JSON.parse(r.content[0].text);
        if (e.status !== 'ok') { throw new Error(`${repo}: ${e.status} ${e.message}`); }
        batches.push({ repo, n: part.length, ms, chars: r.content[0].text.length });
        part.forEach((c, k) => {
            const x = e.repository_data.results[k];
            results.push(x && x.id === c.id ? x : { id: c.id, verdict: 'missing', evidence: [] });
        });
    }
    await client.close();
    const attempts = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length;
    fs.unlinkSync(log);
    return { repo, results, batches, attempts };
}

(async () => {
    const repos = [...new Set(set.map(c => c.repo))];
    const runs = await Promise.all(repos.map(r => repoRun(r, set.filter(c => c.repo === r))));
    const byId = new Map(runs.flatMap(r => r.results).map(r => [r.id, r]));
    fs.writeFileSync(out, JSON.stringify({ network_attempts: runs.reduce((n, r) => n + r.attempts, 0), batches: runs.flatMap(r => r.batches), results: set.map(c => byId.get(c.id)) }, null, 1));
    console.log('claims', byId.size, 'network attempts', runs.reduce((n, r) => n + r.attempts, 0));
})().catch(e => { console.error(e); process.exit(1); });
