import test from 'node:test';
import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { buildBriefing } from '../../changes/briefingBuilder';
import { factSentence, renderBriefingText } from '../../changes/briefingRenderer';
import { Briefing, ChangeFact } from '../../changes/changeTypes';
import { parseBase } from '../../changes/changesCli';
import { diffReaderBudget, FileChange, MAX_CHANGED_FILES, MAX_HUNKS, readHunks } from '../../changes/diffReader';
import { ExternalWriteMonitor, isIgnoredPath } from '../../changes/externalWriteMonitor';
import { markBriefingRead, readMarker } from '../../changes/rangeResolver';

/**
 * T-020: the deterministic change briefing on small real git repositories built per test.
 * Both versions are parsed from disk and git; nothing here has an index unless a test writes a
 * program graph, and no test may reach the network.
 */

function git(repo: string, ...args: string[]): string {
    return execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
}

function write(repo: string, rel: string, text: string): void {
    const abs = path.join(repo, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}

function commitAll(repo: string, message: string): string {
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', message);
    return git(repo, 'rev-parse', 'HEAD').trim();
}

function newRepo(files: Record<string, string>): { repo: string; first: string } {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-briefing-'));
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.email', 'test@example.invalid');
    git(repo, 'config', 'user.name', 'Test');
    git(repo, 'config', 'core.autocrlf', 'false');
    for (const [rel, text] of Object.entries(files)) {
        write(repo, rel, text);
    }
    return { repo, first: commitAll(repo, 'initial') };
}

function cleanup(repo: string): void {
    try {
        fs.rmSync(repo, { recursive: true, force: true });
    } catch { /* Windows may hold a handle briefly */ }
}

function allFacts(b: Briefing): ChangeFact[] {
    return b.groups.flatMap(g => g.facts);
}

function find(b: Briefing, kind: string, symbol?: string): ChangeFact | undefined {
    return allFacts(b).find(f => f.kind === kind && (symbol === undefined || f.symbol === symbol));
}

const RETRY_TS = `export const MAX_RETRIES = 5;
export const TIMEOUT_MS = 30 * 1000;

export function retry(fn: () => void, n: number): void {
    if (n > MAX_RETRIES) {
        throw new Error('too many');
    }
    for (let i = 0; i < n; i++) {
        fn();
        log(i);
    }
}

export function legacyDelay(): number {
    return 100;
}

function log(i: number): void {
    console.log(i);
}
`;

const CHARGE_TS = `import { retry } from './retry';

export function chargeCard(amount: number): void {
    retry(() => send(amount), 3);
}

function send(amount: number): void {
    console.log(amount);
}
`;

const SENDER_PY = `MAX_RETRIES = 5


def send(data, attempts=3):
    if not data:
        return None
    if attempts > MAX_RETRIES:
        raise ValueError("too many")
    return post(data)


def post(data):
    return data
`;

test('committed range: value, condition, call, signature, added and removed units, file-level facts', async () => {
    const { repo, first } = newRepo({ 'payments/retry.ts': RETRY_TS, 'payments/charge.ts': CHARGE_TS, 'app/sender.py': SENDER_PY });
    try {
        write(repo, 'payments/retry.ts', RETRY_TS
            .replace('MAX_RETRIES = 5', 'MAX_RETRIES = 3')
            .replace('if (n > MAX_RETRIES)', 'if (n >= MAX_RETRIES)')
            .replace('        log(i);\n', '        backoff(i);\n')
            .replace(/export function legacyDelay[\s\S]*?\n}\n\n/, '')
            + '\nexport function backoff(attempt: number): number {\n    return 100 * 2 ** attempt;\n}\n');
        write(repo, 'app/sender.py', SENDER_PY
            .replace('def send(data, attempts=3):', 'def send(data, attempts=3, timeout=10):')
            .replace('    if not data:\n        return None\n', ''));
        write(repo, 'app/extra.py', 'def helper():\n    return 1\n');
        const head = commitAll(repo, 'change');
        const b = await buildBriefing(repo, { base: { kind: 'commit', sha: first } });
        assert.equal(b.range.baseSha, first);
        assert.equal(b.range.headSha, head);

        const v = find(b, 'value_changed', 'MAX_RETRIES');
        assert.ok(v, 'value_changed MAX_RETRIES');
        assert.equal(v.before, '5');
        assert.equal(v.after, '3');
        assert.equal(v.file, 'payments/retry.ts');
        assert.equal(v.line, 1);
        assert.equal(v.committed, true);
        assert.deepEqual(v.commits, [head]);

        const c = find(b, 'condition_changed', 'retry');
        assert.ok(c);
        assert.equal(c.before, 'n > MAX_RETRIES');
        assert.equal(c.after, 'n >= MAX_RETRIES');
        assert.ok(find(b, 'call_added', 'retry')?.after === 'backoff');
        assert.ok(find(b, 'call_removed', 'retry')?.before === 'log');
        assert.ok(find(b, 'unit_added', 'backoff'));
        const removed = find(b, 'unit_removed', 'legacyDelay');
        assert.ok(removed);
        assert.equal(removed.file, 'payments/retry.ts');
        assert.equal(removed.oldLine, 14, 'old line comes from the base version parsed from git');

        const sig = find(b, 'signature_changed', 'send');
        assert.ok(sig);
        assert.match(sig.after ?? '', /timeout=10/);
        assert.ok(find(b, 'condition_removed', 'send')?.before === 'not data');
        assert.ok(find(b, 'file_added')?.file === 'app/extra.py');
        // callers of retry() come from a text search (no index) and are labelled heuristic
        const retryBody = find(b, 'body_changed', 'retry');
        assert.ok(retryBody);
        assert.ok(retryBody.affectedCallers.some(cl => cl.file === 'payments/charge.ts' && cl.symbol === 'chargeCard' && cl.precision === 'heuristic'));
        assert.equal(b.coverage.callerSource, 'text_search');
        assert.ok(b.coverage.notes.some(n => n.includes('no RepoGuide index')));
        // unchanged units are not reported
        assert.equal(find(b, 'body_changed', 'log'), undefined);
        assert.equal(find(b, 'body_changed', 'chargeCard'), undefined);
    } finally {
        cleanup(repo);
    }
});

test('rename and delete: renamed function, git mv file, deleted file', async () => {
    const { repo, first } = newRepo({ 'payments/retry.ts': RETRY_TS, 'payments/charge.ts': CHARGE_TS, 'app/sender.py': SENDER_PY });
    try {
        write(repo, 'payments/charge.ts', CHARGE_TS.replace(/\bsend\b/g, 'transmit'));
        git(repo, 'mv', 'payments/retry.ts', 'payments/retrying.ts');
        fs.rmSync(path.join(repo, 'app/sender.py'));
        commitAll(repo, 'rename and delete');
        const b = await buildBriefing(repo, { base: { kind: 'commit', sha: first } });
        const renamed = allFacts(b).find(f => f.kind === 'moved' && f.symbol === 'transmit');
        assert.ok(renamed, 'send -> transmit is one moved unit');
        assert.equal(renamed.oldSymbol, 'send');
        const movedFile = allFacts(b).find(f => f.kind === 'moved' && f.symbol === 'retry');
        assert.ok(movedFile, 'units of a git-mv file are moved');
        assert.equal(movedFile.oldFile, 'payments/retry.ts');
        assert.equal(movedFile.file, 'payments/retrying.ts');
        assert.ok(find(b, 'file_removed')?.file === 'app/sender.py');
        assert.ok(allFacts(b).some(f => f.kind === 'unit_removed' && f.symbol === 'post' && f.file === 'app/sender.py'));
        assert.ok(find(b, 'body_changed', 'chargeCard'), 'its call site changed');
    } finally {
        cleanup(repo);
    }
});

test('working tree: staged, unstaged and untracked edits are included and marked uncommitted', async () => {
    const { repo, first } = newRepo({ 'payments/retry.ts': RETRY_TS, 'app/sender.py': SENDER_PY });
    try {
        write(repo, 'payments/retry.ts', RETRY_TS.replace('MAX_RETRIES = 5', 'MAX_RETRIES = 4'));
        commitAll(repo, 'committed edit');
        write(repo, 'payments/retry.ts', RETRY_TS.replace('MAX_RETRIES = 5', 'MAX_RETRIES = 4').replace('30 * 1000', '10 * 1000'));
        write(repo, 'app/sender.py', SENDER_PY.replace('return post(data)', 'return post(data, attempts)'));
        git(repo, 'add', 'app/sender.py');
        write(repo, 'app/new_mod.py', 'LIMIT = 7\n');
        write(repo, 'notes.txt', 'not a source file\n');
        const b = await buildBriefing(repo, { base: { kind: 'commit', sha: first } });
        assert.equal(find(b, 'value_changed', 'MAX_RETRIES')?.committed, true, 'committed value change');
        assert.equal(find(b, 'value_changed', 'TIMEOUT_MS')?.committed, false, 'unstaged value change');
        assert.equal(find(b, 'value_changed', 'TIMEOUT_MS')?.before, '30 * 1000');
        assert.equal(find(b, 'body_changed', 'send')?.committed, false, 'staged change');
        assert.equal(find(b, 'unit_added', 'LIMIT')?.committed, false, 'untracked file');
        assert.ok(find(b, 'file_added')?.file === 'app/new_mod.py');
        assert.ok(b.range.workingTreeHash, 'snapshot states the working tree');
        assert.equal(b.otherFiles.length, 0, 'untracked non-source files are not listed');

        const committedOnly = await buildBriefing(repo, { base: { kind: 'commit', sha: first }, includeWorkingTree: false });
        assert.equal(find(committedOnly, 'value_changed', 'TIMEOUT_MS'), undefined);
        assert.ok(find(committedOnly, 'value_changed', 'MAX_RETRIES'));
    } finally {
        cleanup(repo);
    }
});

test('ranges: date, branch point, last briefing; viewing never moves the marker, mark-read does', async () => {
    const { repo, first } = newRepo({ 'app/sender.py': SENDER_PY });
    try {
        git(repo, 'checkout', '-q', '-b', 'feature');
        write(repo, 'app/sender.py', SENDER_PY.replace('MAX_RETRIES = 5', 'MAX_RETRIES = 6'));
        commitAll(repo, 'feature edit');
        const bp = await buildBriefing(repo, { base: { kind: 'branch_point', branch: 'main' } });
        assert.equal(bp.range.baseSha, first);
        assert.ok(find(bp, 'value_changed', 'MAX_RETRIES'));
        const auto = await buildBriefing(repo, { base: { kind: 'branch_point' } });
        assert.equal(auto.range.baseSha, first, 'default branch found without a remote');

        const future = await buildBriefing(repo, { base: { kind: 'date', isoDate: new Date(Date.now() + 86_400_000).toISOString() } });
        assert.equal(future.range.baseSha, future.range.headSha);
        await assert.rejects(buildBriefing(repo, { base: { kind: 'date', isoDate: '1990-01-01' } }), /No commit/);
        await assert.rejects(buildBriefing(repo, { base: { kind: 'date', isoDate: 'yesterday-ish' } }), /not a date/);
        await assert.rejects(buildBriefing(repo, { base: { kind: 'commit', sha: 'deadbeef' } }), /not a commit/);

        // no marker yet: uncommitted work since HEAD, said plainly
        write(repo, 'app/sender.py', SENDER_PY.replace('MAX_RETRIES = 5', 'MAX_RETRIES = 8'));
        const noMarker = await buildBriefing(repo, { base: { kind: 'last_briefing' } });
        assert.match(noMarker.range.baseDescription, /no briefing has been marked as read/);
        assert.equal(find(noMarker, 'value_changed', 'MAX_RETRIES')?.after, '8');
        assert.equal(readMarker(repo), null, 'producing a briefing does not create the marker');

        const r = await markBriefingRead(repo);
        assert.equal(r.snapshotFiles, 1, 'the uncommitted file is snapshotted');
        assert.ok(fs.readFileSync(path.join(repo, '.repoguide', '.gitignore'), 'utf8').includes('*'));
        const marked = readMarker(repo);
        const afterMark = await buildBriefing(repo, { base: { kind: 'last_briefing' } });
        assert.equal(allFacts(afterMark).length, 0, 'uncommitted work already read is not shown again');
        assert.deepEqual(readMarker(repo), marked, 'viewing does not move the marker');

        write(repo, 'app/sender.py', SENDER_PY.replace('MAX_RETRIES = 5', 'MAX_RETRIES = 9'));
        const later = await buildBriefing(repo, { base: { kind: 'last_briefing' } });
        const v = find(later, 'value_changed', 'MAX_RETRIES');
        assert.equal(v?.before, '8', 'compared with what was read, not with HEAD');
        assert.equal(v?.after, '9');
        assert.equal(v?.committed, false);
        assert.equal(git(repo, 'status', '--porcelain', '--', '.repoguide'), '', '.repoguide stays out of git status');
    } finally {
        cleanup(repo);
    }
});

test('budgets: files beyond the file budget are omitted and stated; hunk budget is stated', async () => {
    const { repo, first } = newRepo({ 'a.py': 'A = 1\n', 'b.py': 'B = 1\n', 'c.py': 'C = 1\n' });
    try {
        write(repo, 'a.py', 'A = 2\n');
        write(repo, 'b.py', 'B = 2\n');
        write(repo, 'c.py', 'C = 2\n');
        commitAll(repo, 'three');
        diffReaderBudget.maxFiles = 2;
        const b = await buildBriefing(repo, { base: { kind: 'commit', sha: first } });
        assert.equal(b.omitted.files, 1);
        assert.match(b.omitted.reason, /more than 2 changed files/);
        assert.match(renderBriefingText(b), /NOT ANALYSED: 1 files/);
        diffReaderBudget.maxFiles = MAX_CHANGED_FILES;
        diffReaderBudget.maxHunks = 1;
        const h = await buildBriefing(repo, { base: { kind: 'commit', sha: first } });
        assert.ok(h.coverage.notes.some(n => n.includes('more than 1 changed regions')));
        assert.ok(find(h, 'value_changed', 'C'), 'files after the cut are still compared unit by unit');
    } finally {
        diffReaderBudget.maxFiles = MAX_CHANGED_FILES;
        diffReaderBudget.maxHunks = MAX_HUNKS;
        cleanup(repo);
    }
});

test('hunk budget: every file git had not finished is marked incomplete, whatever the caller\'s order', async () => {
    // git emits paths in byte order (B.py, a.py, c.py); the caller's array is in another order
    const { repo, first } = newRepo({ 'B.py': 'B = 1\n', 'a.py': 'A = 1\n', 'c.py': 'C = 1\n' });
    try {
        write(repo, 'B.py', 'B = 2\n');
        write(repo, 'a.py', 'A = 2\n');
        write(repo, 'c.py', 'C = 2\n');
        const mk = (p: string): FileChange => ({ status: 'M', oldPath: p, newPath: p, oldRanges: [], newRanges: [] });
        const files = [mk('c.py'), mk('B.py'), mk('a.py')];
        const hit = await readHunks(repo, first, null, files, 1);
        assert.equal(hit, true);
        const byName = new Map(files.map(f => [f.newPath, f]));
        assert.equal(byName.get('B.py')?.hunksOmitted, undefined, 'B.py was read completely');
        assert.equal(byName.get('a.py')?.hunksOmitted, true, 'a.py was being read at the cut');
        assert.equal(byName.get('c.py')?.hunksOmitted, true, 'c.py was never reached');
    } finally {
        cleanup(repo);
    }
});

test('program graph present: callers carry its precision label; stale caller files are re-checked', async () => {
    const { repo, first } = newRepo({ 'payments/retry.ts': RETRY_TS, 'payments/charge.ts': CHARGE_TS });
    try {
        const graph = {
            version: '1', builtAt: new Date(Date.now() + 3_600_000).toISOString(), repoRoot: repo, nodeCount: 2, edgeCount: 1,
            nodes: {
                r: { id: 'r', type: 'function', symbol: 'retry', filePath: 'payments/retry.ts', startLine: 4, endLine: 12, role: 'implementation' },
                c: { id: 'c', type: 'function', symbol: 'chargeCard', filePath: 'payments/charge.ts', startLine: 3, endLine: 5, role: 'implementation' }
            },
            edges: [{ from: 'c', to: 'r', type: 'calls', weight: 1, metadata: { callee: 'retry', resolution: 'import', line: 4 } }]
        };
        write(repo, '.repoguide/graph/graph.json', JSON.stringify(graph));
        write(repo, 'payments/retry.ts', RETRY_TS.replace('fn();', 'fn();\n        fn();'));
        const b = await buildBriefing(repo, { base: { kind: 'commit', sha: first } });
        const f = find(b, 'body_changed', 'retry');
        assert.deepEqual(f?.affectedCallers, [{ symbol: 'chargeCard', file: 'payments/charge.ts', line: 4, precision: 'precise' }]);
        assert.equal(b.coverage.callerSource, 'program_graph');
        assert.ok(b.coverage.graphBuiltAt);

        // the caller file changed after the graph: the call moved down two lines -> re-found, heuristic
        write(repo, 'payments/charge.ts', CHARGE_TS.replace('export function chargeCard', '// note\n// note\nexport function chargeCard')
            .replace('    retry(', '\n\n    retry('));
        const stale = await buildBriefing(repo, { base: { kind: 'commit', sha: first } });
        const s = find(stale, 'body_changed', 'retry')?.affectedCallers ?? [];
        assert.equal(s.length, 1);
        assert.equal(s[0].precision, 'heuristic');
        assert.equal(fs.readFileSync(path.join(repo, 'payments/charge.ts'), 'utf8').split('\n')[s[0].line - 1].trim().startsWith('retry('), true);
        assert.ok(stale.coverage.staleCallerFiles >= 1);
    } finally {
        cleanup(repo);
    }
});

test('no model is called: no fetch and no network connection while building a briefing', async () => {
    const { repo, first } = newRepo({ 'payments/retry.ts': RETRY_TS, 'app/sender.py': SENDER_PY });
    const realFetch = globalThis.fetch;
    const realConnect = net.Socket.prototype.connect;
    let attempts = 0;
    globalThis.fetch = (async () => { attempts++; throw new Error('network blocked in test'); }) as typeof fetch;
    net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
        attempts++;
        return (realConnect as (...a: unknown[]) => net.Socket).apply(this, args);
    } as typeof net.Socket.prototype.connect;
    try {
        write(repo, 'payments/retry.ts', RETRY_TS.replace('MAX_RETRIES = 5', 'MAX_RETRIES = 3'));
        write(repo, 'app/sender.py', SENDER_PY.replace('if attempts > MAX_RETRIES', 'if attempts >= MAX_RETRIES'));
        const b = await buildBriefing(repo, { base: { kind: 'commit', sha: first } });
        renderBriefingText(b);
        assert.ok(find(b, 'value_changed', 'MAX_RETRIES'));
        assert.equal(attempts, 0);
    } finally {
        globalThis.fetch = realFetch;
        net.Socket.prototype.connect = realConnect;
        cleanup(repo);
    }
});

test('template sentences use only the fact fields', () => {
    const base = { id: 'c1', file: 'payments/retry.ts', committed: true, commits: [], affectedCallers: [] };
    assert.equal(factSentence({ ...base, kind: 'value_changed', symbol: 'MAX_RETRIES', unitSymbol: 'MAX_RETRIES', before: '5', after: '3', line: 12 }),
        'MAX_RETRIES changed from 5 to 3 (payments/retry.ts:12)');
    assert.equal(factSentence({ ...base, kind: 'unit_added', symbol: 'backoffDelay', unitKind: 'function', line: 40, committed: false }),
        'function added backoffDelay() (payments/retry.ts:40) (uncommitted)');
    assert.equal(factSentence({ ...base, kind: 'moved', symbol: 'transmit', oldSymbol: 'send', unitKind: 'function', line: 7 }),
        'function renamed send() → transmit() (payments/retry.ts:7)');
    assert.equal(factSentence({ ...base, kind: 'condition_changed', symbol: 'retry', unitSymbol: 'retry', before: 'n > 5', after: 'n >= 5', line: 5 }),
        'condition in retry: n > 5 → n >= 5 (payments/retry.ts:5)');
});

test('command-line base parsing', () => {
    assert.deepEqual(parseBase(undefined), { kind: 'last_briefing' });
    assert.deepEqual(parseBase('last'), { kind: 'last_briefing' });
    assert.deepEqual(parseBase('abc123'), { kind: 'commit', sha: 'abc123' });
    assert.deepEqual(parseBase('date:2026-12-01'), { kind: 'date', isoDate: '2026-12-01' });
    assert.deepEqual(parseBase('branch'), { kind: 'branch_point' });
    assert.deepEqual(parseBase('branch:develop'), { kind: 'branch_point', branch: 'develop' });
});

test('external write monitor: ignores build output, tells editor saves apart, one notice per burst, reset on mark-read', () => {
    assert.equal(isIgnoredPath('node_modules/x/index.js'), true);
    assert.equal(isIgnoredPath('.git/index'), true);
    assert.equal(isIgnoredPath('.repoguide/meta.json'), true);
    assert.equal(isIgnoredPath('out/extension.js'), true);
    assert.equal(isIgnoredPath('src/a/__pycache__/m.pyc'), true);
    assert.equal(isIgnoredPath('src/payments/retry.ts'), false);

    let clock = 1000;
    const timers: Array<() => void> = [];
    const bursts: number[] = [];
    const m = new ExternalWriteMonitor(s => bursts.push(s.files.length), {
        debounceMs: 100, saveGraceMs: 500, now: () => clock,
        setTimer: fn => { timers.push(fn); return timers.length; }, clearTimer: () => { timers.length = 0; }
    });
    m.recordEditorSave('src/edited.ts');
    m.recordWrite('src/edited.ts');
    m.recordWrite('src/a.ts');
    m.recordWrite('src\\b.py');
    m.recordWrite('node_modules/x.js');
    assert.equal(timers.length, 1, 'debounced to one pending flush');
    timers.pop()?.();
    assert.deepEqual(bursts, [2]);
    assert.deepEqual(m.state().files, ['src/a.ts', 'src/b.py']);
    clock += 10_000;
    m.recordWrite('src/edited.ts');
    timers.pop()?.();
    assert.deepEqual(m.state().files, ['src/a.ts', 'src/b.py', 'src/edited.ts'], 'a later write is external');
    m.reset();
    assert.deepEqual(m.state(), { files: [], bursts: 0, lastWriteAt: undefined });
    m.recordEditorSave('src/only-editor.ts');
    m.recordWrite('src/only-editor.ts');
    timers.pop()?.();
    assert.equal(bursts.length, 2, 'editor-only writes give no notice');
    m.dispose();
});

test('TypeScript interfaces, type aliases, enums and generator functions are briefing units (ledger #133)', async () => {
    const src = 'export interface Info {\n    age: number;\n}\n\nexport type Mode = \'a\' | \'b\';\n\nenum Level { Low, High }\n\nexport async function* stream(n: number) {\n    yield n;\n}\n';
    const { repo, first } = newRepo({ 'src/types.ts': src });
    try {
        write(repo, 'src/types.ts', src.replace('age: number;', 'age: number;\n    name: string;').replace("'a' | 'b'", "'a' | 'b' | 'c'")
            .replace('Low, High', 'Low, Mid, High').replace('yield n;', 'yield n + 1;'));
        const b = await buildBriefing(repo, { base: { kind: 'commit', sha: first } });
        for (const name of ['Info', 'Mode', 'Level', 'stream']) {
            assert.ok(find(b, 'body_changed', name), `${name} changed`);
        }
    } finally {
        cleanup(repo);
    }
});

test('since the last briefing: an edit committed after the mark is reported as committed', async () => {
    const { repo } = newRepo({ 'app/sender.py': SENDER_PY });
    try {
        write(repo, 'app/sender.py', SENDER_PY.replace('MAX_RETRIES = 5', 'MAX_RETRIES = 6'));
        await markBriefingRead(repo); // the file is dirty when marked: its text is snapshotted
        write(repo, 'app/sender.py', SENDER_PY.replace('MAX_RETRIES = 5', 'MAX_RETRIES = 7'));
        commitAll(repo, 'agent commits');
        write(repo, 'app/sender.py', SENDER_PY.replace('MAX_RETRIES = 5', 'MAX_RETRIES = 7').replace('return data\n', 'return data or None\n'));
        const b = await buildBriefing(repo, { base: { kind: 'last_briefing' } });
        const v = find(b, 'value_changed', 'MAX_RETRIES');
        assert.equal(v?.before, '6');
        assert.equal(v?.after, '7');
        assert.equal(v?.committed, true, 'committed after the mark');
        assert.equal(find(b, 'body_changed', 'post')?.committed, false, 'still uncommitted');
    } finally {
        cleanup(repo);
    }
});

test('text-search callers: a bare call or super() in another file is not a caller of a method', async () => {
    const q = 'class Query:\n    def __init__(self):\n        self.x = 1\n\n    def any(self, items):\n        return items\n';
    const other = 'from app.q import Query\n\nclass Store(Base):\n    def __init__(self):\n        super().__init__()\n        if any([1, 2]):\n            pass\n\n    def run(self, query: Query):\n        return query.any([1])\n';
    const { repo } = newRepo({ 'app/q.py': q, 'app/store.py': other });
    try {
        write(repo, 'app/q.py', q.replace('return items', 'return list(items)').replace('self.x = 1', 'self.x = 2'));
        const b = await buildBriefing(repo, { base: { kind: 'commit', sha: 'HEAD' } });
        const callersOfAny = find(b, 'body_changed', 'Query.any')?.affectedCallers ?? [];
        assert.deepEqual(callersOfAny.map(c => c.line), [10], 'only query.any(...)');
        const callersOfInit = find(b, 'body_changed', 'Query.__init__')?.affectedCallers ?? [];
        assert.deepEqual(callersOfInit, [], 'super().__init__() is the base class, not Query');
    } finally {
        cleanup(repo);
    }
});

test('program graph: a name-only edge from super().__init__() or a bare call elsewhere is not listed as a caller', async () => {
    const q = 'class Query:\n    def __init__(self):\n        self.x = 1\n';
    const other = 'class Store(Base):\n    def __init__(self):\n        super().__init__()\n\n    def run(self, query):\n        return query.__init__()\n';
    const { repo, first } = newRepo({ 'app/q.py': q, 'app/store.py': other });
    try {
        const graph = {
            version: '1', builtAt: new Date(Date.now() + 3_600_000).toISOString(), repoRoot: repo, nodeCount: 3, edgeCount: 2,
            nodes: {
                qi: { id: 'qi', type: 'method', symbol: '__init__', className: 'Query', filePath: 'app/q.py', startLine: 2, endLine: 3, role: 'implementation' },
                si: { id: 'si', type: 'method', symbol: '__init__', className: 'Store', filePath: 'app/store.py', startLine: 2, endLine: 3, role: 'implementation' },
                sr: { id: 'sr', type: 'method', symbol: 'run', className: 'Store', filePath: 'app/store.py', startLine: 5, endLine: 6, role: 'implementation' }
            },
            edges: [
                { from: 'si', to: 'qi', type: 'calls', weight: 1, metadata: { callee: '__init__', resolution: 'name_only', line: 3 } },
                { from: 'sr', to: 'qi', type: 'calls', weight: 1, metadata: { callee: '__init__', resolution: 'name_only', line: 6 } }
            ]
        };
        write(repo, '.repoguide/graph/graph.json', JSON.stringify(graph));
        write(repo, 'app/q.py', q.replace('self.x = 1', 'self.x = 2'));
        write(repo, 'app/store.py', other + '\n\ndef extra():\n    return any([1])\n'); // a changed caller file is scanned too
        const b = await buildBriefing(repo, { base: { kind: 'commit', sha: first } });
        const callers = find(b, 'body_changed', 'Query.__init__')?.affectedCallers ?? [];
        assert.deepEqual(callers.map(c => c.line), [6], 'query.__init__() stays; super().__init__() is dropped');
        assert.equal(callers[0].precision, 'heuristic');
    } finally {
        cleanup(repo);
    }
});

const CONSTANTS_JS = `'use strict';

module.exports = {
  parse(text) {
    return text.trim();
  },
  CLOSE_TIMEOUT: 30000,
  limits: { maxPayload: 1024 },
  EMPTY: Buffer.alloc(0)
};
`;

test('exported object literals: a changed literal property is a value change, with no unit made for the object (ledger #163)', async () => {
    const { repo } = newRepo({
        'lib/constants.js': CONSTANTS_JS,
        'lib/user.js': `const { CLOSE_TIMEOUT } = require('./constants');\nmodule.exports = { wait: () => CLOSE_TIMEOUT };\n`,
        'lib/defaults.ts': 'export default {\n  strict: false,\n  retry: { baseMs: 250 }\n} as const;\n',
        'lib/named.js': 'exports.limits = {\n  depth: 3\n};\n',
        'conf.py': 'settings.DEFAULTS = {\n    "timeout": 30,\n}\n'
    });
    try {
        write(repo, 'lib/constants.js', CONSTANTS_JS.replace('30000', '10000').replace('1024', '4096').replace('alloc(0)', 'alloc(1)'));
        write(repo, 'lib/defaults.ts', 'export default {\n  strict: true,\n  retry: { baseMs: 500 }\n} as const;\n');
        write(repo, 'lib/named.js', 'exports.limits = {\n  depth: 4\n};\n');
        write(repo, 'conf.py', 'settings.DEFAULTS = {\n    "timeout": 10,\n}\n');
        const b = await buildBriefing(repo, { base: { kind: 'commit', sha: 'HEAD' } });
        const values = allFacts(b).filter(f => f.kind === 'value_changed');
        assert.deepEqual(values.map(f => [f.file, f.line, f.symbol, f.before, f.after, f.committed]).sort(), [
            ['conf.py', 2, 'settings.DEFAULTS.timeout', '30', '10', false], // Python: a unit already, unchanged
            ['lib/constants.js', 7, 'module.exports.CLOSE_TIMEOUT', '30000', '10000', false],
            ['lib/constants.js', 8, 'module.exports.limits.maxPayload', '1024', '4096', false],
            ['lib/defaults.ts', 2, 'default.strict', 'false', 'true', false],
            ['lib/defaults.ts', 3, 'default.retry.baseMs', '250', '500', false],
            ['lib/named.js', 2, 'exports.limits.depth', '3', '4', false]
        ].sort());
        assert.deepEqual(allFacts(b).filter(f => f.file === 'lib/constants.js').map(f => f.kind), ['value_changed', 'value_changed'], 'no unit change is reported for module.exports');
        assert.deepEqual(find(b, 'value_changed', 'module.exports.CLOSE_TIMEOUT')?.affectedImporters?.map(i => i.file), ['lib/user.js']);
        const text = renderBriefingText(b);
        assert.match(text, /module\.exports\.CLOSE_TIMEOUT changed from 30000 to 10000 \(lib\/constants\.js:7\) \(uncommitted\)/);
        assert.match(text, /6 values/);
    } finally {
        cleanup(repo);
    }
});

test('exported object literals: moved, reformatted, added and removed properties are not value changes', async () => {
    const { repo } = newRepo({ 'a.js': `module.exports = {\n  A: 1,\n  B: 'x',\n  C: true\n};\n` });
    try {
        write(repo, 'a.js', `// note\nmodule.exports = {\n  B:   'x', // kept\n  A: 1,\n  D: 9\n};\n`);
        const b = await buildBriefing(repo, { base: { kind: 'commit', sha: 'HEAD' } });
        assert.deepEqual(allFacts(b), []);
    } finally {
        cleanup(repo);
    }
});

test('exported object literals: committed and uncommitted value changes in one file are told apart', async () => {
    const { repo, first } = newRepo({ 'a.js': 'module.exports = {\n  A: 1,\n  B: 1\n};\n' });
    try {
        write(repo, 'a.js', 'module.exports = {\n  A: 2,\n  B: 1\n};\n');
        commitAll(repo, 'A');
        write(repo, 'a.js', 'module.exports = {\n  A: 2,\n  B: 2\n};\n');
        const b = await buildBriefing(repo, { base: { kind: 'commit', sha: first } });
        assert.equal(find(b, 'value_changed', 'module.exports.A')?.committed, true);
        assert.equal(find(b, 'value_changed', 'module.exports.B')?.committed, false);
        const committedOnly = await buildBriefing(repo, { base: { kind: 'commit', sha: first }, includeWorkingTree: false });
        assert.deepEqual(allFacts(committedOnly).map(f => [f.symbol, f.committed]), [['module.exports.A', true]]);
    } finally {
        cleanup(repo);
    }
});
