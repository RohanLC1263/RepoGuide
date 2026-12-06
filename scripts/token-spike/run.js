#!/usr/bin/env node
/*
 * T-018 token-savings spike harness. Runs Claude Code headless on the fixed task set
 * (tasks.json) in condition A (no MCP server), B (RepoGuide MCP server only) and C (B plus a fixed tool-use hint in the prompt), and
 * records tokens, cost, time and tool calls per run. See README.md and
 * docs/design/research/TOKEN_SAVINGS_SPIKE.md (pre-registration).
 *
 * Subcommands (all foreground, sequential):
 *   plan                       write results/order.json (seeded shuffle; refuses to overwrite)
 *   backup   --clones D --work W      copy each repo's .repoguide to W/backup and hash it
 *   run      --clones D --work W [--pilot | --overhead | --next N] [--start-window S]
 *
 * Raw stream-json transcripts go to W/raw (outside the repo: they contain local paths).
 * One sanitized record per run is appended to results/runs.jsonl (or pilot.jsonl /
 * overhead.jsonl). A run already present in the target file is skipped, so `run --next N`
 * resumes where it stopped.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, execSync } = require('child_process');

const HERE = __dirname;
const RESULTS = path.join(HERE, 'results');
const TASKS = JSON.parse(fs.readFileSync(path.join(HERE, 'tasks.json'), 'utf8'));
const MODEL = 'claude-sonnet-5-5';
const SEED = 18;
// Condition C (amendment 2026-12-06): B plus this fixed hint appended to the prompt.
const HINT_C = 'For questions about callers, definitions, impact of a change, or what changed, use the RepoGuide tools first, then answer.';
const CONDS = ['A', 'B', 'C'];
const REPEATS = 3;
const RUN_TIMEOUT_MS = 9 * 60 * 1000;      // pre-registered per-run timeout
const CALL_BUDGET_MS = 9.5 * 60 * 1000;    // stay inside one 10-minute foreground tool call
const BUDGET_USD = '2';
const TOOLS = 'Bash,Read,Grep,Glob,Edit,Write,ToolSearch';
const ALLOWED = [
    'Bash(git log *)', 'Bash(git diff *)', 'Bash(git show *)', 'Bash(git grep *)', 'Bash(git tag *)',
    'Bash(git status *)', 'Bash(grep *)', 'Bash(ls *)', 'Bash(cat *)', 'Bash(head *)', 'Bash(tail *)',
    'Bash(wc *)', 'Bash(find *)', 'Bash(sed -n *)', 'mcp__repoguide'
];

function arg(name, def) {
    const i = process.argv.indexOf(name);
    return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def;
}
const has = (name) => process.argv.includes(name);

// mulberry32: small seeded PRNG so order.json is reproducible from the seed.
function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function plan() {
    const out = path.join(RESULTS, 'order.json');
    if (fs.existsSync(out)) { throw new Error('order.json exists; the order is frozen once written'); }
    const r = rng(SEED);
    const pairs = [];
    for (const t of TASKS.tasks) { for (let rep = 1; rep <= REPEATS; rep++) { pairs.push({ taskId: t.id, rep }); } }
    for (let i = pairs.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [pairs[i], pairs[j]] = [pairs[j], pairs[i]]; }
    const runs = [];
    for (const p of pairs) {
        const conds = CONDS.slice();
        for (let i = conds.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [conds[i], conds[j]] = [conds[j], conds[i]]; }
        for (const cond of conds) { runs.push({ seq: runs.length + 1, runId: `${p.taskId}-${cond}-${p.rep}`, taskId: p.taskId, cond, rep: p.rep }); }
    }
    fs.mkdirSync(RESULTS, { recursive: true });
    fs.writeFileSync(out, JSON.stringify({ seed: SEED, model: MODEL, repeats: REPEATS, conditions: CONDS, hintC: HINT_C, created: new Date().toISOString(), runs }, null, 2));
    console.log(`wrote ${runs.length} runs to ${path.relative(process.cwd(), out)}`);
}

function walk(dir, base = dir, acc = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { walk(p, base, acc); } else { acc.push(path.relative(base, p).split(path.sep).join('/')); }
    }
    return acc;
}
function hashDir(dir) {
    const m = {};
    for (const f of walk(dir).sort()) { m[f] = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex'); }
    return m;
}

function repoPaths(repoKey, clones, work) {
    const clone = path.join(clones, TASKS.repos[repoKey].cloneDir);
    return { clone, rg: path.join(clone, '.repoguide'), backup: path.join(work, 'backup', repoKey), hashes: path.join(work, 'backup', `${repoKey}.hashes.json`) };
}

function backup(clones, work) {
    for (const key of Object.keys(TASKS.repos)) {
        const p = repoPaths(key, clones, work);
        const head = execSync('git --no-optional-locks rev-parse HEAD', { cwd: p.clone }).toString().trim();
        if (head !== TASKS.repos[key].sha) { throw new Error(`${key} is at ${head}, expected ${TASKS.repos[key].sha}`); }
        if (fs.existsSync(p.backup)) { console.log(`${key}: backup exists, kept`); continue; }
        fs.cpSync(p.rg, p.backup, { recursive: true });
        fs.writeFileSync(p.hashes, JSON.stringify(hashDir(p.backup)));
        console.log(`${key}: backed up ${Object.keys(hashDir(p.backup)).length} files`);
    }
}

// Reset the clone's tracked and untracked files (keeping .repoguide), then restore
// .repoguide from the backup if any file in it changed. Returns what was found.
function resetRepo(repoKey, clones, work) {
    const p = repoPaths(repoKey, clones, work);
    const diff = execSync('git --no-optional-locks diff', { cwd: p.clone, maxBuffer: 64 << 20 }).toString();
    const untracked = execSync('git --no-optional-locks status --porcelain --untracked-files=all', { cwd: p.clone }).toString()
        .split('\n').filter((l) => l.startsWith('??') && !l.includes('.repoguide/'));
    execSync('git checkout -- .', { cwd: p.clone });
    execSync('git clean -fdq -e .repoguide', { cwd: p.clone });
    const want = JSON.parse(fs.readFileSync(p.hashes, 'utf8'));
    const have = hashDir(p.rg);
    const changed = [...new Set([...Object.keys(want), ...Object.keys(have)])].filter((f) => want[f] !== have[f]);
    if (changed.length) {
        fs.rmSync(p.rg, { recursive: true, force: true });
        fs.cpSync(p.backup, p.rg, { recursive: true });
        const again = hashDir(p.rg);
        if (Object.keys(want).some((f) => want[f] !== again[f]) || Object.keys(again).length !== Object.keys(want).length) {
            throw new Error(`${repoKey}: .repoguide restore failed`);
        }
    }
    return { diff, untracked, repoguideChanged: changed };
}

function claudeBin() {
    if (process.env.CLAUDE_BIN) { return process.env.CLAUDE_BIN; }
    const root = execSync('npm root -g').toString().trim();
    return path.join(root, '@anthropic-ai', 'claude-code', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
}

function mcpConfig(cond, repoKey, clones, work) {
    const p = repoPaths(repoKey, clones, work);
    const servers = cond === 'B' || cond === 'C' ? {
        repoguide: {
            type: 'stdio', command: process.execPath,
            args: [path.resolve(HERE, '..', '..', 'out', 'mcp', 'mcpServer.js'), '--workspaceRoot', p.clone, '--repoguideDir', p.rg],
            env: {}
        }
    } : {};
    const f = path.join(work, `mcp_${cond}_${repoKey}.json`);
    fs.writeFileSync(f, JSON.stringify({ mcpServers: servers }, null, 2));
    return f;
}

function sanitizer(clones) {
    const home = os.homedir();
    const user = path.basename(home);
    const variants = (s) => [s, s.split('\\').join('/'), s.split('\\').join('\\\\'), s.split('/').join('\\')];
    const pairs = [...variants(path.resolve(clones)).map((v) => [v, '<clones>']), ...variants(home).map((v) => [v, '~'])];
    return (text) => {
        let t = String(text ?? '');
        for (const [from, to] of pairs) { t = t.split(from).join(to); }
        return t.split(user).join('<user>');
    };
}

function parseStream(stdout) {
    const msgs = stdout.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const init = msgs.find((m) => m.type === 'system' && m.subtype === 'init') || {};
    const result = msgs.find((m) => m.type === 'result') || null;
    const toolCalls = {};
    let firstUsage = null;
    const seen = new Set();
    for (const m of msgs) {
        if (m.type !== 'assistant' || !m.message) { continue; }
        if (!firstUsage && m.message.usage) { firstUsage = m.message.usage; }
        for (const c of m.message.content || []) {
            if (c.type === 'tool_use' && !seen.has(c.id)) { seen.add(c.id); toolCalls[c.name] = (toolCalls[c.name] || 0) + 1; }
        }
    }
    const tok = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const mu = (result && result.modelUsage) || {};
    for (const u of Object.values(mu)) {
        tok.input += u.inputTokens || 0; tok.output += u.outputTokens || 0;
        tok.cacheRead += u.cacheReadInputTokens || 0; tok.cacheWrite += u.cacheCreationInputTokens || 0;
    }
    tok.total = tok.input + tok.output + tok.cacheRead + tok.cacheWrite;
    return {
        init: {
            model: init.model, permissionMode: init.permissionMode, claudeCodeVersion: init.claude_code_version,
            tools: init.tools, mcpServers: init.mcp_servers
        },
        result, toolCalls, firstUsage, tokens: tok, messages: msgs.length
    };
}

function oneRun(spec, clones, work, outFile, timeoutMs) {
    const task = TASKS.tasks.find((t) => t.id === spec.taskId) || spec.task;
    const repoKey = task.repo;
    const p = repoPaths(repoKey, clones, work);
    const sanitize = sanitizer(clones);
    const pre = resetRepo(repoKey, clones, work); // clean start, even if a previous run died mid-way
    const prompt = `${task.prompt}\n\n${TASKS.promptSuffix[task.suffix]}${spec.cond === 'C' ? `\n\n${HINT_C}` : ''}`;
    const args = [
        '-p', '--output-format', 'stream-json', '--verbose', '--model', MODEL,
        // --safe-mode was the first choice but it also drops --mcp-config servers (verified
        // 2026-12-06), so: no user/project/local settings (no plugins, hooks, permissions
        // from settings), no CLAUDE.md, no auto-memory, via the switches below.
        '--no-session-persistence', '--setting-sources', '', '--disable-slash-commands',
        '--strict-mcp-config', '--mcp-config', mcpConfig(spec.cond, repoKey, clones, work),
        '--tools', TOOLS, '--permission-mode', 'acceptEdits', '--permission-prompts', 'none',
        '--max-budget-usd', BUDGET_USD, '--allowedTools', ...ALLOWED
    ];
    const started = Date.now();
    const r = spawnSync(claudeBin(), args, { cwd: p.clone, input: prompt, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 256 << 20, windowsHide: true,
        env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1' } });
    const wallMs = Date.now() - started;
    fs.mkdirSync(path.join(work, 'raw'), { recursive: true });
    const attempt = spec.attempt || 1;
    fs.writeFileSync(path.join(work, 'raw', `${spec.runId}.${attempt}.jsonl`), r.stdout || '');
    if (r.stderr) { fs.writeFileSync(path.join(work, 'raw', `${spec.runId}.${attempt}.stderr.txt`), r.stderr); }
    const parsed = parseStream(r.stdout || '');
    const post = resetRepo(repoKey, clones, work);
    const memDir = path.join(os.homedir(), '.claude', 'projects', p.clone.replace(/[^A-Za-z0-9]/g, '-'), 'memory');
    const memoryFiles = fs.existsSync(memDir) ? walk(memDir) : [];
    const res = parsed.result || {};
    const timedOut = !!(r.error && r.error.code === 'ETIMEDOUT');
    const mcpOk = spec.cond === 'A' || (parsed.init.mcpServers || []).some((s) => s.name === 'repoguide' && s.status === 'connected');
    const apiError = !!res.is_error && /api|overloaded|rate|5\d\d|connection/i.test(`${res.subtype} ${res.result || ''} ${(res.errors || []).join(' ')}`);
    const rec = {
        seq: spec.seq, runId: spec.runId, taskId: spec.taskId, cond: spec.cond, rep: spec.rep, attempt,
        startedAt: new Date(started).toISOString(), wallMs, exitCode: r.status, timedOut,
        harnessInterrupted: timedOut && timeoutMs < RUN_TIMEOUT_MS,
        infraFailure: (timedOut && timeoutMs >= RUN_TIMEOUT_MS) || !mcpOk || apiError || !parsed.result,
        subtype: res.subtype, isError: !!res.is_error, numTurns: res.num_turns, durationMs: res.duration_ms, durationApiMs: res.duration_api_ms,
        costUsd: res.total_cost_usd, tokens: parsed.tokens, resultUsage: res.usage, modelUsage: res.modelUsage,
        firstRequestUsage: parsed.firstUsage, toolCalls: parsed.toolCalls,
        toolCallCount: Object.values(parsed.toolCalls).reduce((a, b) => a + b, 0),
        repoguideCalled: Object.keys(parsed.toolCalls).some((n) => n.startsWith('mcp__repoguide__')),
        repoguideCallCount: Object.entries(parsed.toolCalls).filter(([n]) => n.startsWith('mcp__repoguide__')).reduce((a, [, v]) => a + v, 0),
        init: { model: parsed.init.model, version: parsed.init.claudeCodeVersion, permissionMode: parsed.init.permissionMode, mcpServers: parsed.init.mcpServers, tools: parsed.init.tools },
        answer: sanitize(res.result), diff: sanitize(post.diff), untracked: post.untracked.map(sanitize),
        dirtyBefore: !!(pre.diff || pre.untracked.length), repoguideChanged: post.repoguideChanged, memoryFiles,
        stderrTail: sanitize((r.stderr || '').slice(-600))
    };
    fs.appendFileSync(outFile, JSON.stringify(rec) + '\n');
    const t = rec.tokens;
    console.log(`#${spec.seq ?? '-'} ${spec.runId} att${attempt} ${rec.subtype || 'NO-RESULT'} turns=${rec.numTurns} tools=${rec.toolCallCount} ${JSON.stringify(rec.toolCalls)} tok=${t.total} (in ${t.input} out ${t.output} cr ${t.cacheRead} cw ${t.cacheWrite}) $${rec.costUsd} ${Math.round(wallMs / 1000)}s mcp=${JSON.stringify(rec.init.mcpServers)} infra=${rec.infraFailure} rg=${rec.repoguideCallCount} rgChanged=${post.repoguideChanged.length} mem=${memoryFiles.length}`);
    return rec;
}

function readDone(file) {
    if (!fs.existsSync(file)) { return []; }
    return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

function run(clones, work) {
    const callStart = Date.now();
    const startWindow = Number(arg('--start-window', '240')) * 1000;
    let specs; let outFile;
    if (has('--pilot')) {
        outFile = path.join(RESULTS, 'pilot.jsonl');
        specs = [{ runId: 'P-L1-A', taskId: 'L1', cond: 'A', rep: 0 }, { runId: 'P-L1-B', taskId: 'L1', cond: 'B', rep: 0 }];
    } else if (has('--overhead')) {
        outFile = path.join(RESULTS, 'overhead.jsonl');
        const task = { id: 'OH', repo: 'ws', prompt: 'Reply with the single word OK.', suffix: 'question' };
        specs = [{ runId: 'OH-A', taskId: 'OH', cond: 'A', rep: 0, task }, { runId: 'OH-B', taskId: 'OH', cond: 'B', rep: 0, task }];
        TASKS.promptSuffix.none = '';
        task.suffix = 'none';
    } else {
        outFile = path.join(RESULTS, 'runs.jsonl');
        const order = JSON.parse(fs.readFileSync(path.join(RESULTS, 'order.json'), 'utf8')).runs;
        const done = readDone(outFile);
        const finished = new Set(done.filter((d) => !d.harnessInterrupted).map((d) => `${d.runId}#${d.attempt}`));
        // first pass: every run in order; second pass: one re-run of infrastructure failures
        specs = order.filter((o) => !finished.has(`${o.runId}#1`)).map((o) => ({ ...o, attempt: 1 }));
        if (!specs.length) {
            const infra = done.filter((d) => d.attempt === 1 && d.infraFailure && !d.harnessInterrupted);
            specs = infra.filter((d) => !finished.has(`${d.runId}#2`)).map((d) => ({ seq: d.seq, runId: d.runId, taskId: d.taskId, cond: d.cond, rep: d.rep, attempt: 2 }));
        }
        specs = specs.slice(0, Number(arg('--next', '1')));
    }
    const done = new Set(readDone(outFile).filter((d) => !d.harnessInterrupted).map((d) => `${d.runId}#${d.attempt || 1}`));
    for (const s of specs) {
        if (done.has(`${s.runId}#${s.attempt || 1}`)) { continue; }
        const elapsed = Date.now() - callStart;
        if (elapsed > startWindow) { console.log(`stopping: ${Math.round(elapsed / 1000)}s used in this call`); break; }
        oneRun(s, clones, work, outFile, Math.min(RUN_TIMEOUT_MS, CALL_BUDGET_MS - elapsed));
    }
    const all = readDone(path.join(RESULTS, 'runs.jsonl'));
    if (!has('--pilot') && !has('--overhead')) { console.log(`runs.jsonl: ${all.filter((d) => !d.harnessInterrupted).length} records`); }
}

const cmd = process.argv[2];
const clones = arg('--clones');
const work = arg('--work');
if (cmd === 'plan') { plan(); }
else if (cmd === 'backup') { backup(clones, work); }
else if (cmd === 'run') { if (!clones || !work) { throw new Error('--clones and --work are required'); } run(clones, work); }
else { console.error('usage: run.js plan | backup --clones D --work W | run --clones D --work W [--pilot|--overhead|--next N]'); process.exit(1); }
