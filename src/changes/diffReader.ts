import { runGit } from './gitRunner';

/**
 * Reads `git diff --name-status` and `git diff --unified=0` (ADR-009 section 2 step 1) into
 * per-file line ranges, streamed and bounded by a file and hunk budget.
 */

export const MAX_CHANGED_FILES = 2000;
export const MAX_HUNKS = 50000;
/** Mutable so tests can exercise the budgets with small numbers. */
export const diffReaderBudget = { maxFiles: MAX_CHANGED_FILES, maxHunks: MAX_HUNKS };

export type FileStatus = 'A' | 'D' | 'M' | 'R';

export interface FileChange {
    status: FileStatus;
    /** Path at the base (absent when added). */
    oldPath?: string;
    /** Path now (absent when removed). */
    newPath?: string;
    /** Changed line ranges, 1-based inclusive. */
    oldRanges: Array<[number, number]>;
    newRanges: Array<[number, number]>;
    /** Hunks were not read for this file (budget). */
    hunksOmitted?: boolean;
}

export interface DiffResult {
    files: FileChange[];
    /** Files beyond the file budget, not analysed. */
    omittedFiles: number;
    hunkBudgetHit: boolean;
}

export function diffArgs(baseSha: string, headSha: string | null): string[] {
    // headSha null: compare the base with the working tree (staged and unstaged together).
    return headSha ? [baseSha, headSha] : [baseSha];
}

export async function readNameStatus(repoRoot: string, baseSha: string, headSha: string | null): Promise<FileChange[]> {
    const out = await runGit(repoRoot, ['diff', '-z', '--name-status', '--find-renames', '--no-ext-diff', ...diffArgs(baseSha, headSha), '--']);
    const parts = out.split('\0');
    const files: FileChange[] = [];
    for (let i = 0; i < parts.length;) {
        const code = parts[i++];
        if (!code) {
            continue;
        }
        const letter = code[0];
        if (letter === 'R') {
            files.push({ status: 'R', oldPath: parts[i++], newPath: parts[i++], oldRanges: [], newRanges: [] });
        } else if (letter === 'C') {
            // copy: treat the copy as an added file
            i++;
            files.push({ status: 'A', newPath: parts[i++], oldRanges: [], newRanges: [] });
        } else if (letter === 'A') {
            files.push({ status: 'A', newPath: parts[i++], oldRanges: [], newRanges: [] });
        } else if (letter === 'D') {
            files.push({ status: 'D', oldPath: parts[i++], oldRanges: [], newRanges: [] });
        } else {
            // M, T (type change), U (unmerged): modified
            const p = parts[i++];
            files.push({ status: 'M', oldPath: p, newPath: p, oldRanges: [], newRanges: [] });
        }
    }
    return files;
}

function unquote(p: string): string {
    if (p.startsWith('"') && p.endsWith('"')) {
        return p.slice(1, -1).replace(/\\(.)/g, '$1');
    }
    return p;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** Fills `oldRanges`/`newRanges` of the given files from `git diff --unified=0`, within the hunk budget. */
export async function readHunks(repoRoot: string, baseSha: string, headSha: string | null, files: FileChange[], maxHunks = MAX_HUNKS): Promise<boolean> {
    const byNew = new Map<string, FileChange>();
    const byOld = new Map<string, FileChange>();
    for (const f of files) {
        if (f.newPath) {
            byNew.set(f.newPath, f);
        }
        if (f.oldPath) {
            byOld.set(f.oldPath, f);
        }
    }
    let current: FileChange | undefined;
    let oldName: string | undefined;
    let hunks = 0;
    let budgetHit = false;
    // Files whose hunks git has finished emitting; on a budget cut every other file is incomplete.
    const complete = new Set<FileChange>();
    await runGit(repoRoot, ['diff', '--unified=0', '--find-renames', '--no-color', '--no-ext-diff', ...diffArgs(baseSha, headSha), '--'], {
        onLine: line => {
            if (line.startsWith('diff --git ')) {
                if (current) {
                    complete.add(current);
                }
                current = undefined;
                oldName = undefined;
                return;
            }
            if (line.startsWith('--- ')) {
                const p = unquote(line.slice(4));
                oldName = p === '/dev/null' ? undefined : p.replace(/^a\//, '');
                return;
            }
            if (line.startsWith('+++ ')) {
                const p = unquote(line.slice(4));
                const newName = p === '/dev/null' ? undefined : p.replace(/^b\//, '');
                current = (newName ? byNew.get(newName) : undefined) ?? (oldName ? byOld.get(oldName) : undefined);
                return;
            }
            if (!current || !line.startsWith('@@')) {
                return;
            }
            const m = HUNK.exec(line);
            if (!m) {
                return;
            }
            if (++hunks > maxHunks) {
                budgetHit = true;
                return false;
            }
            const a = Number(m[1]);
            const b = m[2] === undefined ? 1 : Number(m[2]);
            const c = Number(m[3]);
            const d = m[4] === undefined ? 1 : Number(m[4]);
            if (b > 0) {
                current.oldRanges.push([a, a + b - 1]);
            }
            if (d > 0) {
                current.newRanges.push([c, c + d - 1]);
            }
        }
    });
    if (budgetHit) {
        // Git's file order (byte order of paths) need not match the caller's array order, so
        // mark by what was actually read, not by position: the file being read at the cut and
        // every file git had not reached yet are incomplete.
        for (const f of files) {
            if (!complete.has(f)) {
                f.hunksOmitted = true;
            }
        }
    }
    return budgetHit;
}
