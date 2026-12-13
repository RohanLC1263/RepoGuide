import * as fs from 'fs';
import * as path from 'path';

/**
 * The snapshot an answer describes (ADR-001 `indexSnapshot`): when the call graph was built and the
 * HEAD commit now. Read from `.git` directly so an answer never spawns a process.
 */
export function readHeadSha(workspaceRoot: string): string | undefined {
    try {
        let gitDir = path.join(workspaceRoot, '.git');
        if (fs.statSync(gitDir).isFile()) {
            const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(gitDir, 'utf8'));
            if (!m) {
                return undefined;
            }
            gitDir = path.resolve(workspaceRoot, m[1].trim());
        }
        const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
        if (/^[0-9a-f]{40}$/.test(head)) {
            return head;
        }
        const ref = /^ref:\s*(.+)$/.exec(head)?.[1];
        if (!ref) {
            return undefined;
        }
        const loose = path.join(gitDir, ref);
        if (fs.existsSync(loose)) {
            return fs.readFileSync(loose, 'utf8').trim();
        }
        const packed = path.join(gitDir, 'packed-refs');
        if (fs.existsSync(packed)) {
            const line = fs.readFileSync(packed, 'utf8').split('\n').find(l => l.endsWith(` ${ref}`));
            return line?.split(' ')[0];
        }
    } catch {
        // not a git checkout
    }
    return undefined;
}

export function indexSnapshotOf(workspaceRoot: string, graphBuiltAt: string | undefined): string {
    const head = readHeadSha(workspaceRoot);
    return [graphBuiltAt ? `call graph built ${graphBuiltAt}` : 'no call graph', head ? `HEAD ${head.slice(0, 7)}` : undefined]
        .filter(Boolean).join(', ');
}
