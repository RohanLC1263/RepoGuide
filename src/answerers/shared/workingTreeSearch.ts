import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { classifyPath } from './hitClass';
import { isPartStart, sanitizeTerm } from './questionWords';

/**
 * Working-tree text search for the `locate` and `existence` answerers (T-022; T-016 F-09: the
 * lexical tier of ADR-003 is not built, so `git grep` over the working tree gives completeness).
 *
 * Safety (pre-registration 1.3): git runs through `execFile` with an argument array, never a shell.
 * Every search term goes after `-e` and is a fixed string (`-F`), so a term can be neither an
 * option nor a regular expression; `--` ends the options before the fixed pathspecs, which never
 * contain user text. Control characters are removed from terms. Output is capped (`maxBuffer`) and
 * every call has a timeout.
 */

export const GREP_TIMEOUT_MS = 5000;
export const WIDER_TIMEOUT_MS = 4000;
const MAX_BUFFER = 8 * 1024 * 1024;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
/**
 * Hits kept per term, counted separately for product-code paths and for every other path (tests,
 * docs, …): git lists files in path order, so one shared cap could fill with docs and tests and
 * drop the code hits that decide the answer (found while timing T-022 on axios).
 */
export const MAX_HITS_PER_TERM = 400;

/** Paths never searched: RepoGuide's own index folder and git's folder. */
const EXCLUDED_PATHSPECS = [':(exclude).repoguide', ':(exclude).git'];

interface GitResult {
    stdout: string;
    /** Output cap or timeout reached: the result is partial. */
    truncated: boolean;
    /** git missing, not a work tree, or an error exit. */
    failed?: string;
}

function runGit(cwd: string, args: string[], timeoutMs: number, okCodes: number[] = [0]): Promise<GitResult> {
    return new Promise(resolve => {
        execFile('git', ['-c', 'core.quotePath=false', '-c', 'core.fsmonitor=false', '--no-optional-locks', ...args], {
            cwd,
            timeout: timeoutMs,
            maxBuffer: MAX_BUFFER,
            windowsHide: true,
            encoding: 'utf8',
            env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', PAGER: 'cat', LC_ALL: 'C' }
        }, (error, stdout, stderr) => {
            if (!error) {
                resolve({ stdout, truncated: false });
                return;
            }
            const e = error as NodeJS.ErrnoException & { code?: number | string; killed?: boolean; signal?: string };
            if (typeof e.code === 'number' && okCodes.includes(e.code)) {
                resolve({ stdout, truncated: false });
                return;
            }
            if (e.killed || e.signal || /maxBuffer/i.test(e.message)) {
                resolve({ stdout: stdout ?? '', truncated: true });
                return;
            }
            resolve({ stdout: stdout ?? '', truncated: false, failed: (String(stderr || '').trim() || e.message).slice(0, 300) });
        });
    });
}

export interface WorkingTreeFiles {
    /** Repo-relative, forward slashes: tracked plus untracked files that are not git-ignored. */
    files: string[];
    hasSubmodules: boolean;
    failed?: string;
}

/** The working tree as git sees it (`git ls-files --cached --others --exclude-standard`). */
export async function listWorkingTreeFiles(root: string): Promise<WorkingTreeFiles> {
    const r = await runGit(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.', ...EXCLUDED_PATHSPECS], GREP_TIMEOUT_MS);
    if (r.failed) {
        return { files: [], hasSubmodules: false, failed: r.failed };
    }
    const files = Array.from(new Set(r.stdout.split('\0').filter(f => f.length > 0)));
    return { files, hasSubmodules: fs.existsSync(path.join(root, '.gitmodules')) };
}

/** Git-ignored files and folders (folders collapsed), for the "not searched" list. */
export async function countIgnored(root: string): Promise<{ count: number; examples: string[]; truncated: boolean }> {
    const r = await runGit(root, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory', '--', '.', ...EXCLUDED_PATHSPECS], WIDER_TIMEOUT_MS);
    const entries = r.stdout.split('\0').filter(f => f.length > 0 && !f.startsWith('.repoguide'));
    return { count: entries.length, examples: entries.slice(0, 3), truncated: r.truncated };
}

export type TermMatch = 'identifier' | 'literal' | 'literal_ci' | 'stem';

export interface SearchTerm {
    /** As shown to the user. */
    text: string;
    /** Strings handed to git (`-e`), each a fixed string. */
    variants: string[];
    match: TermMatch;
}

export interface GrepHit {
    file: string;
    line: number;
    /** Column (0-based) of the first accepted match on the line. */
    column: number;
    text: string;
}

export interface GrepResult {
    hits: GrepHit[];
    /** Some hits were not kept (a cap, the output limit or the timeout). */
    truncated: boolean;
    /** Product-code hits may be missing: the output limit or timeout stopped git (a full code cap does not count, it holds hits). */
    codeMayBeMissing?: boolean;
    failed?: string;
}

function identifierChar(c: string | undefined): boolean {
    return c !== undefined && /[\w$]/.test(c);
}

/** Positions on `line` where `term` matches under its rule (post-filter of git's fixed-string hits). */
export function matchPositions(line: string, term: SearchTerm): number[] {
    const out: number[] = [];
    const ci = term.match === 'literal_ci' || term.match === 'stem';
    const hay = ci ? line.toLowerCase() : line;
    for (const variant of term.variants) {
        const needle = ci ? variant.toLowerCase() : variant;
        if (!needle) {
            continue;
        }
        let i = hay.indexOf(needle);
        while (i >= 0) {
            let ok: boolean;
            if (term.match === 'identifier' || (term.match === 'literal' && /^[A-Za-z_$][\w$]*$/.test(variant))) {
                ok = !identifierChar(line[i - 1]) && !identifierChar(line[i + needle.length]);
            } else if (term.match === 'literal') {
                ok = true;
            } else {
                ok = isPartStart(line, i);
            }
            if (ok && !out.includes(i)) {
                out.push(i);
            }
            i = hay.indexOf(needle, i + 1);
        }
    }
    return out.sort((a, b) => a - b);
}

/**
 * `git grep` for one term over the working tree (tracked and untracked, not ignored), or, with
 * `ignoredOnly`, over git-ignored files too (the wider search; the caller keeps the ignored ones).
 */
export async function grepTerm(root: string, term: SearchTerm, options: { includeIgnored?: boolean } = {}): Promise<GrepResult> {
    const variants = term.variants.map(v => sanitizeTerm(v)).filter(v => v.length > 0);
    if (variants.length === 0) {
        return { hits: [], truncated: false };
    }
    const args = ['grep', '-n', '-z', '-I', '-F', '--no-color', '--untracked', '-m', '50'];
    if (options.includeIgnored) {
        args.push('--no-exclude-standard');
    }
    if (term.match === 'literal_ci' || term.match === 'stem') {
        args.push('-i');
    }
    for (const v of variants) {
        args.push('-e', v);
    }
    args.push('--', '.', ...EXCLUDED_PATHSPECS);
    const r = await runGit(root, args, options.includeIgnored ? WIDER_TIMEOUT_MS : GREP_TIMEOUT_MS, [1]);
    if (r.failed) {
        return { hits: [], truncated: false, failed: r.failed };
    }
    const hits: GrepHit[] = [];
    let truncated = r.truncated;
    let codeKept = 0;
    let otherKept = 0;
    for (const raw of r.stdout.split('\n')) {
        if (!raw) {
            continue;
        }
        // -z: "<file>\0<line>\0<text>"
        const a = raw.indexOf('\0');
        const b = a >= 0 ? raw.indexOf('\0', a + 1) : -1;
        if (a < 0 || b < 0) {
            continue;
        }
        const file = raw.slice(0, a).replace(/\\/g, '/');
        const lineNo = parseInt(raw.slice(a + 1, b), 10);
        const text = raw.slice(b + 1).replace(/\r$/, '');
        const positions = matchPositions(text, { ...term, variants });
        if (positions.length === 0 || Number.isNaN(lineNo)) {
            continue;
        }
        const isCodePath = classifyPath(file) === 'code';
        if ((isCodePath ? codeKept : otherKept) >= MAX_HITS_PER_TERM) {
            truncated = true;
            continue;
        }
        if (isCodePath) {
            codeKept++;
        } else {
            otherKept++;
        }
        hits.push({ file, line: lineNo, column: positions[0], text });
    }
    return { hits, truncated, ...(r.truncated ? { codeMayBeMissing: true } : {}) };
}

/** Source files the `value` answerer reads (T-024): tier-1 languages only. */
export const VALUE_PATHSPECS = ['*.py', '*.pyi', '*.js', '*.jsx', '*.mjs', '*.cjs', '*.ts', '*.tsx', '*.mts', '*.cts'];
export const MAX_WORD_HITS = 3000;

/**
 * Every line holding `word` as a whole word (`git grep -w -F`, no per-file cap), in `pathspecs`,
 * over the working tree (tracked and untracked, not ignored). Same safety as `grepTerm`.
 */
export async function grepWord(root: string, word: string, pathspecs: string[]): Promise<{ hits: Array<{ file: string; line: number }>; truncated: boolean; failed?: string }> {
    const term = sanitizeTerm(word);
    if (!term) {
        return { hits: [], truncated: false };
    }
    const r = await runGit(root, ['grep', '-n', '-z', '-I', '-F', '-w', '--no-color', '--untracked', '-e', term, '--', ...pathspecs, ...EXCLUDED_PATHSPECS], GREP_TIMEOUT_MS, [1]);
    if (r.failed) {
        return { hits: [], truncated: false, failed: r.failed };
    }
    const hits: Array<{ file: string; line: number }> = [];
    let truncated = r.truncated;
    for (const raw of r.stdout.split('\n')) {
        const a = raw.indexOf('\0');
        const b = a >= 0 ? raw.indexOf('\0', a + 1) : -1;
        if (a < 0 || b < 0) {
            continue;
        }
        if (hits.length >= MAX_WORD_HITS) {
            truncated = true;
            break;
        }
        const line = parseInt(raw.slice(a + 1, b), 10);
        if (!Number.isNaN(line)) {
            hits.push({ file: raw.slice(0, a).replace(/\\/g, '/'), line });
        }
    }
    return { hits, truncated };
}

/** Reads a working-tree file named by git output, refusing anything that resolves outside the root. */
export function readRepoFile(root: string, relFile: string): string | undefined {
    const abs = path.resolve(root, relFile);
    const rel = path.relative(path.resolve(root), abs);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
        return undefined;
    }
    try {
        const stat = fs.statSync(abs);
        if (!stat.isFile() || stat.size > MAX_FILE_BYTES) {
            return undefined;
        }
        return fs.readFileSync(abs, 'utf8');
    } catch {
        return undefined;
    }
}
