import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { hashWorkingTree, resolveHead, workingTreeChanges } from '../changes/rangeResolver';
import { Snapshot } from './envelope';

/**
 * The envelope's `snapshot` and `stale` (ADR-010 section 3, T-025), from what exists already:
 * the index manifest's write time, the call graph's build time, HEAD, and the change briefing's
 * working-tree hash (T-020 `rangeResolver.ts`). No new index data.
 */

export async function readSnapshot(workspaceRoot: string, repoguideDir: string, graphBuiltAt?: string | null): Promise<Snapshot> {
    let indexBuiltAt: string | null = null;
    try {
        indexBuiltAt = new Date(fs.statSync(path.join(repoguideDir, 'manifest.json')).mtimeMs).toISOString();
    } catch {
        indexBuiltAt = null;
    }
    const generation = indexBuiltAt
        ? crypto.createHash('sha256').update(`${indexBuiltAt}|${graphBuiltAt ?? ''}`).digest('hex').slice(0, 16)
        : null;
    let head: string | null = null;
    let workingTreeHash: string | null = null;
    let changedFiles = 0;
    try {
        const sha = (await resolveHead(workspaceRoot)).trim();
        head = /^[0-9a-f]{40}$/.test(sha) ? sha : null;
        const changes = await workingTreeChanges(workspaceRoot);
        const paths = [...new Set([...changes.changed, ...changes.untracked])];
        changedFiles = paths.length;
        workingTreeHash = hashWorkingTree(workspaceRoot, paths) ?? null;
    } catch {
        // Not a git repository, or git is unavailable: the snapshot says so with nulls.
    }
    return { index_built_at: indexBuiltAt, index_generation: generation, head, working_tree_hash: workingTreeHash, working_tree_changed_files: changedFiles };
}

/** The per-file part of the index manifest `stale` needs. */
export interface ManifestLookup {
    getEntry(relativePath: string): { mtimeMs: number; size: number } | undefined;
}

const MAX_FILES_CHECKED = 500;

/** Repo-relative paths under any `file` key in `data` (results, briefings, evidence items). */
export function filesNamedIn(data: unknown, out = new Set<string>(), depth = 0): Set<string> {
    if (out.size >= MAX_FILES_CHECKED || depth > 30 || data === null || typeof data !== 'object') {
        return out;
    }
    if (Array.isArray(data)) {
        for (const v of data) {
            filesNamedIn(v, out, depth + 1);
        }
        return out;
    }
    for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
        if ((k === 'file' || k === 'filePath') && typeof v === 'string' && v && !path.isAbsolute(v)) {
            out.add(v.replace(/\\/g, '/'));
        } else if (typeof v === 'object') {
            filesNamedIn(v, out, depth + 1);
        }
    }
    return out;
}

/**
 * Files named in a result that changed on disk after they were indexed: the file's size or
 * modification time differs from its manifest entry, or it is gone. Files the index never held
 * (tests the indexer skips, docs) are not counted: there is nothing of theirs to be out of date.
 */
export function countStaleFiles(workspaceRoot: string, manifest: ManifestLookup | null, files: Iterable<string>): number {
    if (!manifest) {
        return 0;
    }
    let stale = 0;
    for (const rel of files) {
        const entry = manifest.getEntry(rel);
        if (!entry) {
            continue;
        }
        try {
            const st = fs.statSync(path.join(workspaceRoot, rel));
            if (st.size !== entry.size || Math.abs(st.mtimeMs - entry.mtimeMs) > 1) {
                stale++;
            }
        } catch {
            stale++;
        }
    }
    return stale;
}
