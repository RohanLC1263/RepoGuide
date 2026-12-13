import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { ensureRepoguideDirIgnored } from '../store/repoguideDirIgnore';
import { ChangeBase } from './changeTypes';
import { runGit, runGitRaw } from './gitRunner';

/**
 * Range resolution and the "last briefing" marker (ADR-009 section 1, T-020).
 *
 * The marker is moved only by an explicit "mark as read" (`markBriefingRead`); producing or
 * viewing a briefing never moves it. It records HEAD and a copy of every working-tree file that
 * differed from HEAD at that moment, so uncommitted work that was already read is not reported
 * again ("since last briefing" means since that snapshot, not since that commit).
 */

export interface BriefingMarker {
    version: 1;
    headSha: string;
    markedAt: string;
    /** path -> snapshot file name under `snapshot/`, or null when the path did not exist then. */
    snapshot: Record<string, string | null>;
}

export const MARKER_DIR = path.join('.repoguide', 'briefing');
const MARKER_FILE = 'marker.json';
const SNAPSHOT_DIR = 'snapshot';
/** A snapshot larger than this is not stored; the marker then records HEAD only and says so. */
const SNAPSHOT_MAX_FILES = 2000;
const SNAPSHOT_MAX_BYTES = 50 * 1024 * 1024;

export function markerPath(repoRoot: string): string {
    return path.join(repoRoot, MARKER_DIR, MARKER_FILE);
}

export function readMarker(repoRoot: string): BriefingMarker | null {
    try {
        const m = JSON.parse(fs.readFileSync(markerPath(repoRoot), 'utf8')) as BriefingMarker;
        return m && m.version === 1 && typeof m.headSha === 'string' ? m : null;
    } catch {
        return null;
    }
}

/** Content of a working-tree file as it was when the marker was set; null = did not exist then. */
export function readSnapshotFile(repoRoot: string, marker: BriefingMarker, relPath: string): string | null | undefined {
    if (!(relPath in marker.snapshot)) {
        return undefined;
    }
    const name = marker.snapshot[relPath];
    if (name === null) {
        return null;
    }
    try {
        return fs.readFileSync(path.join(repoRoot, MARKER_DIR, SNAPSHOT_DIR, name), 'utf8');
    } catch {
        return undefined;
    }
}

export async function resolveHead(repoRoot: string): Promise<string> {
    return (await runGit(repoRoot, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
}

export async function revParse(repoRoot: string, rev: string): Promise<string | null> {
    try {
        return (await runGit(repoRoot, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`])).trim() || null;
    } catch {
        return null;
    }
}

export async function defaultBranch(repoRoot: string): Promise<string | null> {
    try {
        const ref = (await runGit(repoRoot, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])).trim();
        if (ref) {
            return ref;
        }
    } catch { /* no origin HEAD */ }
    for (const candidate of ['main', 'master', 'origin/main', 'origin/master']) {
        if (await revParse(repoRoot, candidate)) {
            return candidate;
        }
    }
    return null;
}

export interface ResolvedBase {
    baseSha: string;
    description: string;
    marker: BriefingMarker | null;
}

export async function resolveBase(repoRoot: string, base: ChangeBase, headSha: string): Promise<ResolvedBase> {
    switch (base.kind) {
        case 'last_briefing': {
            const marker = readMarker(repoRoot);
            if (marker && await revParse(repoRoot, marker.headSha)) {
                return { baseSha: marker.headSha, marker, description: `since the last briefing marked as read (${marker.markedAt})` };
            }
            return {
                baseSha: headSha, marker: null,
                description: marker
                    ? `the last briefing's commit ${marker.headSha.slice(0, 7)} no longer exists; showing uncommitted work since HEAD`
                    : 'no briefing has been marked as read yet; showing uncommitted work since HEAD (use --base to choose another start)'
            };
        }
        case 'commit': {
            const sha = await revParse(repoRoot, base.sha);
            if (!sha) {
                throw new Error(`"${base.sha}" is not a commit in this repository.`);
            }
            return { baseSha: sha, marker: null, description: `since commit ${sha.slice(0, 7)}` };
        }
        case 'date': {
            if (Number.isNaN(Date.parse(base.isoDate))) {
                throw new Error(`"${base.isoDate}" is not a date (use ISO 8601, for example 2026-12-01 or 2026-12-01T09:00).`);
            }
            if (Date.parse(base.isoDate) > Date.now()) {
                return { baseSha: headSha, marker: null, description: `since ${base.isoDate} (in the future: uncommitted work since HEAD)` };
            }
            const sha = (await runGit(repoRoot, ['rev-list', '-1', '--first-parent', `--before=${base.isoDate}`, headSha])).trim();
            if (!sha) {
                throw new Error(`No commit on HEAD's history is older than ${base.isoDate}.`);
            }
            return { baseSha: sha, marker: null, description: `since ${base.isoDate} (last commit before it: ${sha.slice(0, 7)})` };
        }
        case 'branch_point': {
            const branch = base.branch ?? await defaultBranch(repoRoot);
            if (!branch) {
                throw new Error('No default branch found (no origin/HEAD, main or master); name one with --base branch:<name>.');
            }
            if (!await revParse(repoRoot, branch)) {
                throw new Error(`"${branch}" is not a branch or commit in this repository.`);
            }
            const sha = (await runGit(repoRoot, ['merge-base', branch, headSha])).trim();
            return { baseSha: sha, marker: null, description: `since this branch started (merge-base with ${branch}: ${sha.slice(0, 7)})` };
        }
    }
}

/** Paths that differ between HEAD and the working tree (staged, unstaged, deleted) plus untracked files. */
export async function workingTreeChanges(repoRoot: string): Promise<{ changed: string[]; untracked: string[] }> {
    const changedOut = await runGit(repoRoot, ['diff', '--name-only', '-z', '--no-renames', 'HEAD']);
    const untrackedOut = await runGit(repoRoot, ['ls-files', '--others', '--exclude-standard', '-z']);
    const split = (s: string) => s.split('\0').filter(Boolean);
    return { changed: split(changedOut), untracked: split(untrackedOut).filter(p => !isRepoguidePath(p)) };
}

export function isRepoguidePath(p: string): boolean {
    return p === '.repoguide' || p.startsWith('.repoguide/');
}

export function hashWorkingTree(repoRoot: string, paths: string[]): string | undefined {
    if (paths.length === 0) {
        return undefined;
    }
    const h = crypto.createHash('sha256');
    for (const p of [...paths].sort()) {
        h.update(p).update('\0');
        try {
            h.update(crypto.createHash('sha256').update(fs.readFileSync(path.join(repoRoot, p))).digest('hex'));
        } catch {
            h.update('deleted');
        }
        h.update('\n');
    }
    return h.digest('hex');
}

export interface MarkResult {
    marker: BriefingMarker;
    snapshotFiles: number;
    snapshotSkipped?: string;
}

/** "Mark as read": the only operation that moves the marker. */
export async function markBriefingRead(repoRoot: string, now = new Date()): Promise<MarkResult> {
    const headSha = await resolveHead(repoRoot);
    const { changed, untracked } = await workingTreeChanges(repoRoot);
    const paths = [...new Set([...changed, ...untracked])];
    const dir = path.join(repoRoot, MARKER_DIR);
    const snapDir = path.join(dir, SNAPSHOT_DIR);
    fs.mkdirSync(path.join(repoRoot, '.repoguide'), { recursive: true });
    ensureRepoguideDirIgnored(path.join(repoRoot, '.repoguide'));
    fs.rmSync(snapDir, { recursive: true, force: true });
    fs.mkdirSync(snapDir, { recursive: true });
    const snapshot: Record<string, string | null> = {};
    let bytes = 0;
    let skipped: string | undefined;
    if (paths.length > SNAPSHOT_MAX_FILES) {
        skipped = `${paths.length} uncommitted files exceed the ${SNAPSHOT_MAX_FILES}-file snapshot budget; they will be shown again next time`;
    } else {
        for (const p of paths) {
            const abs = path.join(repoRoot, p);
            if (!fs.existsSync(abs)) {
                snapshot[p] = null;
                continue;
            }
            const content = fs.readFileSync(abs);
            bytes += content.length;
            if (bytes > SNAPSHOT_MAX_BYTES) {
                skipped = `uncommitted files exceed the ${SNAPSHOT_MAX_BYTES / 1024 / 1024} MB snapshot budget; they will be shown again next time`;
                break;
            }
            const name = crypto.createHash('sha256').update(p).digest('hex');
            fs.writeFileSync(path.join(snapDir, name), content);
            snapshot[p] = name;
        }
    }
    const marker: BriefingMarker = { version: 1, headSha, markedAt: now.toISOString(), snapshot: skipped ? {} : snapshot };
    const tmp = path.join(dir, `${MARKER_FILE}.tmp-${process.pid}`);
    fs.writeFileSync(tmp, JSON.stringify(marker, null, 1));
    fs.renameSync(tmp, markerPath(repoRoot));
    return { marker, snapshotFiles: Object.keys(marker.snapshot).length, snapshotSkipped: skipped };
}

/** File text at a commit, or null when the path does not exist there. */
export async function showFileAt(repoRoot: string, sha: string, relPath: string): Promise<string | null> {
    try {
        return (await runGitRaw(repoRoot, ['show', `${sha}:${relPath}`])).toString('utf8');
    } catch {
        return null;
    }
}
