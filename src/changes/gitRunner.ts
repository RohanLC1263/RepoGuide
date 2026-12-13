import { spawn } from 'child_process';

/**
 * Runs git without a shell (arguments are passed as an array, never interpolated into a command
 * line) and streams stdout. Used by the change briefing (T-020); `onLine` lets callers stop
 * early when a budget is reached.
 */
export class GitError extends Error {
    constructor(message: string, readonly exitCode: number | null, readonly stderr: string) {
        super(message);
    }
}

export interface GitRunOptions {
    /** Called per line (without the newline); return false to stop reading (the process is killed). */
    onLine?: (line: string) => boolean | void;
    /** Raw output cap when collecting; default 64 MiB. */
    maxBytes?: number;
    /** Treat these exit codes as success (git diff --no-index exits 1 on differences). */
    okExitCodes?: number[];
    /** Return the raw bytes as a Buffer (for `git show` of file contents). */
    binary?: boolean;
}

export function runGit(cwd: string, args: string[], options: GitRunOptions = {}): Promise<string> {
    return runGitRaw(cwd, args, options).then(b => b.toString('utf8'));
}

export function runGitRaw(cwd: string, args: string[], options: GitRunOptions = {}): Promise<Buffer> {
    const maxBytes = options.maxBytes ?? 64 * 1024 * 1024;
    const ok = new Set([0, ...(options.okExitCodes ?? [])]);
    return new Promise((resolve, reject) => {
        const child = spawn('git', ['-c', 'core.quotePath=false', '--no-optional-locks', ...args], {
            cwd, shell: false, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
        });
        const chunks: Buffer[] = [];
        let size = 0;
        let stopped = false;
        let pending = '';
        let stderr = '';
        child.stdout.on('data', (chunk: Buffer) => {
            if (stopped) {
                return;
            }
            if (options.onLine) {
                pending += chunk.toString('utf8');
                let idx: number;
                while ((idx = pending.indexOf('\n')) >= 0) {
                    const line = pending.slice(0, idx).replace(/\r$/, '');
                    pending = pending.slice(idx + 1);
                    if (options.onLine(line) === false) {
                        stopped = true;
                        child.kill();
                        return;
                    }
                }
                return;
            }
            size += chunk.length;
            if (size > maxBytes) {
                stopped = true;
                child.kill();
                reject(new GitError(`git ${args[0]} output exceeded ${maxBytes} bytes`, null, ''));
                return;
            }
            chunks.push(chunk);
        });
        child.stderr.on('data', (d: Buffer) => { stderr += d.toString('utf8'); });
        child.on('error', err => reject(new GitError(`git could not be started: ${err.message}`, null, '')));
        child.on('close', code => {
            if (options.onLine && !stopped && pending.length > 0) {
                options.onLine(pending.replace(/\r$/, ''));
            }
            if (stopped || ok.has(code ?? -1)) {
                resolve(Buffer.concat(chunks));
            } else {
                reject(new GitError(`git ${args.join(' ')} failed (exit ${code}): ${stderr.trim()}`, code, stderr));
            }
        });
    });
}

/**
 * Reads many `<rev>:<path>` blobs with one `git cat-file --batch` process (one `git show` per file
 * costs tens of milliseconds on Windows). Missing objects map to null.
 */
export function catFileBatch(cwd: string, specs: string[]): Promise<Map<string, Buffer | null>> {
    const result = new Map<string, Buffer | null>();
    if (specs.length === 0) {
        return Promise.resolve(result);
    }
    return new Promise((resolve, reject) => {
        const child = spawn('git', ['--no-optional-locks', 'cat-file', '--batch'], { cwd, shell: false, windowsHide: true });
        let buf: Buffer = Buffer.alloc(0);
        let index = 0;
        let stderr = '';
        const parse = () => {
            while (index < specs.length) {
                const nl = buf.indexOf(10);
                if (nl < 0) {
                    return;
                }
                const header = buf.subarray(0, nl).toString('utf8');
                if (header.endsWith(' missing') || header.endsWith(' ambiguous')) {
                    result.set(specs[index++], null);
                    buf = buf.subarray(nl + 1);
                    continue;
                }
                const m = /^\S+ (\w+) (\d+)$/.exec(header);
                if (!m) {
                    reject(new GitError(`unexpected git cat-file output: ${header.slice(0, 80)}`, null, stderr));
                    child.kill();
                    return;
                }
                const size = Number(m[2]);
                if (buf.length < nl + 1 + size + 1) {
                    return;
                }
                result.set(specs[index++], m[1] === 'blob' ? Buffer.from(buf.subarray(nl + 1, nl + 1 + size)) : null);
                buf = buf.subarray(nl + 1 + size + 1);
            }
        };
        child.stdout.on('data', (d: Buffer) => {
            buf = Buffer.concat([buf, d]);
            parse();
            if (index >= specs.length) {
                child.stdin.end();
            }
        });
        child.stderr.on('data', (d: Buffer) => { stderr += d.toString('utf8'); });
        child.on('error', err => reject(new GitError(`git could not be started: ${err.message}`, null, '')));
        child.on('close', () => {
            parse();
            for (; index < specs.length; index++) {
                result.set(specs[index], null);
            }
            resolve(result);
        });
        child.stdin.on('error', () => { /* closed early */ });
        for (const s of specs) {
            child.stdin.write(`${s.replace(/\n/g, '')}\n`);
        }
    });
}
