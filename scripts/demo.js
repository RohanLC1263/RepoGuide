#!/usr/bin/env node
/**
 * `npm run demo`: the whole preview in one command, on a temporary copy of
 * test/fixtures/demo-repo. It runs the same programs a user runs (the indexer, the briefing and
 * the MCP server), applies a scripted edit in place of an assistant's, and deletes the copy.
 * No model and no network.
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'demo-repo');
const OUT = path.join(ROOT, 'out');
const MCP_SERVER = path.join(OUT, 'mcp', 'mcpServer.js');

const EDITS = [
    { file: 'lib/constants.js', from: 'CLOSE_TIMEOUT: 30000', to: 'CLOSE_TIMEOUT: 10000' },
    {
        file: 'lib/connection.js',
        from: "  ping(data) {\n",
        to: "  ping(data) {\n    if (this.closed) {\n      return;\n    }\n"
    }
];

const CLAIMS = [
    { says: 'CLOSE_TIMEOUT is now 10000', claim: { type: 'value_of', subject: 'CLOSE_TIMEOUT', value: '10000' } },
    { says: 'CLOSE_TIMEOUT is still 30000', claim: { type: 'value_of', subject: 'CLOSE_TIMEOUT', value: '30000' } },
    { says: 'EMPTY_BUFFER is 0', claim: { type: 'value_of', subject: 'EMPTY_BUFFER', value: '0' } }
];

/** A problem the reader can act on; printed without a stack trace. */
class DemoError extends Error {}

const ENV = {
    ...process.env,
    NODE_NO_WARNINGS: '1',
    REPOGUIDE_EMBEDDINGS: 'off',
    // Same commit id on every machine, so the output matches docs/demo/DEMO_SCRIPT.md.
    GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
    GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z'
};

function heading(text) {
    console.log(`\n== ${text} ${'='.repeat(Math.max(3, 72 - text.length))}\n`);
}

function run(command, args, options, failure) {
    const result = spawnSync(command, args, { encoding: 'utf8', env: ENV, ...options });
    if (result.error || result.status !== 0) {
        const detail = (result.stderr || result.stdout || result.error?.message || '').trim().split('\n').slice(0, 5).join('\n');
        throw new DemoError(`${failure}\n${detail}`);
    }
    return result.stdout;
}

function newestSourceTime(dir) {
    let newest = 0;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        newest = Math.max(newest, entry.isDirectory() ? newestSourceTime(full) : fs.statSync(full).mtimeMs);
    }
    return newest;
}

function checkPrerequisites() {
    const [major, minor] = process.versions.node.split('.').map(Number);
    if (major < 22 || (major === 22 && minor < 5)) {
        throw new DemoError(`Node.js 22.5 or later is needed; this is ${process.versions.node}.`);
    }
    if (spawnSync('git', ['--version']).status !== 0) {
        throw new DemoError('Git is needed and was not found on the PATH.');
    }
    if (!fs.existsSync(path.join(ROOT, 'node_modules', 'typescript'))) {
        throw new DemoError('The dependencies are not installed. Run: npm ci');
    }
}

function buildIfNeeded() {
    if (fs.existsSync(MCP_SERVER) && fs.statSync(MCP_SERVER).mtimeMs >= newestSourceTime(path.join(ROOT, 'src'))) {
        return;
    }
    console.log('Building RepoGuide (first run, or its source changed) ...');
    run(process.execPath, [path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', ROOT], { cwd: ROOT }, 'The build failed.');
}

function git(repo, ...args) {
    // Independent of the reader's git settings: identity, signing, hooks and line endings.
    return run('git', [
        '-c', 'user.name=demo', '-c', 'user.email=demo@example.com', '-c', 'commit.gpgsign=false',
        '-c', 'core.autocrlf=false', '-c', 'core.hooksPath=.no-hooks', ...args
    ], { cwd: repo }, `git ${args[0]} failed.`);
}

function applyEdits(repo) {
    for (const { file, from, to } of EDITS) {
        const target = path.join(repo, file);
        const before = fs.readFileSync(target, 'utf8');
        if (!before.includes(from)) {
            throw new DemoError(`The demo repository does not contain the text to edit in ${file}.`);
        }
        fs.writeFileSync(target, before.replace(from, to));
    }
}

async function checkClaims(repo) {
    const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
    const client = new Client({ name: 'repoguide-demo', version: '1.0.0' }, { capabilities: {} });
    await client.connect(new StdioClientTransport({
        command: process.execPath,
        args: [MCP_SERVER, '--workspaceRoot', repo, '--repoguideDir', path.join(repo, '.repoguide')],
        env: ENV,
        stderr: 'ignore'
    }));
    try {
        const reply = await client.callTool({ name: 'check_claims', arguments: { claims: CLAIMS.map(c => c.claim) } });
        const results = JSON.parse(reply.content[0].text).repository_data?.results;
        if (!Array.isArray(results) || results.length !== CLAIMS.length) {
            throw new DemoError('check_claims did not return one result per claim.');
        }
        return results;
    } finally {
        await client.close();
    }
}

function printClaim({ says }, result) {
    const where = result.evidence?.[0];
    const why = result.verdict === 'confirmed' && where
        ? `Matches ${where.file}:${where.line}.`
        : result.correction || result.reason || '';
    console.log(`  "${says}"`);
    console.log(`    ${result.verdict.toUpperCase().replace(/_/g, ' ')}  ${why}\n`);
}

function remove(dir) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

async function main() {
    checkPrerequisites();
    console.log('RepoGuide demo: what did the assistant change, and is what it says true?');
    buildIfNeeded();

    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'repoguide-demo-'));
    const interrupted = () => { remove(temp); process.exit(130); };
    process.once('SIGINT', interrupted);
    try {
        const repo = path.join(temp, 'demo-repo');
        fs.cpSync(FIXTURE, repo, { recursive: true });
        // A Windows checkout may have CRLF; the edits and the commit id need one form.
        for (const file of fs.readdirSync(repo, { recursive: true, withFileTypes: true }).filter(e => e.isFile())) {
            const full = path.join(file.parentPath, file.name);
            fs.writeFileSync(full, fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n'));
        }
        git(repo, 'init', '-q', '-b', 'main');
        git(repo, 'add', '.');
        git(repo, 'commit', '-q', '-m', 'demo repository');

        heading('1. Index a small repository (no model, no network)');
        const indexed = run(process.execPath, [path.join(OUT, 'preparation', 'indexCli.js'), repo], {}, 'Indexing failed.');
        const counts = /: (\d+ units, \d+ facts)\./.exec(indexed);
        if (!counts) {
            throw new DemoError('Indexing finished without reporting what it found.');
        }
        console.log(`  demo-repo: ${counts[1]}`);

        heading('2. An assistant edits two files (scripted here)');
        applyEdits(repo);
        console.log(git(repo, 'diff', '--unified=0', '--no-color', '--no-ext-diff').split('\n')
            .filter(l => /^[+-]/.test(l) && !l.startsWith('---'))
            .map(l => l.startsWith('+++ b/') ? `  ${l.slice(6)}` : `    ${l}`).join('\n'));

        heading('3. What changed: npm run changes');
        console.log(run(process.execPath, [path.join(OUT, 'changes', 'changesCli.js'), repo, '--base', 'HEAD'], {}, 'The briefing failed.')
            .trimEnd().replace(/^(?=.)/gm, '  '));

        heading('4. Is what the assistant says true? MCP tool check_claims');
        const results = await checkClaims(repo);
        results.forEach((result, i) => printClaim(CLAIMS[i], result));
        console.log('"Confirmed" means the statement matches the code, not that the code is right.');
    } finally {
        process.removeListener('SIGINT', interrupted);
        remove(temp);
    }
}

main().catch(error => {
    console.error(`\nThe demo stopped: ${error instanceof DemoError ? error.message : `unexpected error: ${error.message}`}`);
    process.exitCode = 1;
});
