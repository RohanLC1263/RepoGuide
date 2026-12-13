#!/usr/bin/env node
import * as path from 'path';
import { buildBriefing } from './briefingBuilder';
import { renderBriefingText } from './briefingRenderer';
import { ChangeBase } from './changeTypes';
import { markBriefingRead } from './rangeResolver';

/**
 * Command-line change briefing (T-020): works without VS Code and without any model.
 *
 *   npm run changes -- <repoPath> [--base last|<sha>|date:<iso>|branch[:<name>]] [--json] [--mark-read] [--no-working-tree]
 *
 * Reads everything from disk and git; uses `.repoguide/graph/graph.json` for callers when an
 * index exists and a text search otherwise. `--mark-read` is the only thing that moves the
 * "last briefing" marker; producing a briefing never does.
 */

const USAGE = `Usage: npm run changes -- <repoPath> [options]

  --base last           since the last briefing marked as read (default)
  --base <sha|ref>      since a commit
  --base date:<iso>     since a date (last commit before it on HEAD's history)
  --base branch[:name]  since this branch left <name> (default: the repository's default branch)
  --json                print the Briefing as JSON
  --mark-read           after printing, mark this briefing as read (moves the "last" marker)
  --no-working-tree     committed changes only (default includes staged, unstaged and untracked files)`;

export function parseBase(value: string | undefined): ChangeBase {
    if (!value || value === 'last') {
        return { kind: 'last_briefing' };
    }
    if (value.startsWith('date:')) {
        return { kind: 'date', isoDate: value.slice(5) };
    }
    if (value === 'branch') {
        return { kind: 'branch_point' };
    }
    if (value.startsWith('branch:')) {
        return { kind: 'branch_point', branch: value.slice(7) };
    }
    return { kind: 'commit', sha: value };
}

export async function main(argv: string[]): Promise<number> {
    const args = [...argv];
    if (args.includes('--help') || args.includes('-h')) {
        process.stdout.write(`${USAGE}\n`);
        return 0;
    }
    let base: string | undefined;
    const flags = new Set<string>();
    const positional: string[] = [];
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '--base') {
            base = args[++i];
        } else if (a.startsWith('--base=')) {
            base = a.slice(7);
        } else if (a.startsWith('--')) {
            flags.add(a);
        } else {
            positional.push(a);
        }
    }
    const unknown = [...flags].filter(f => !['--json', '--mark-read', '--no-working-tree'].includes(f));
    if (unknown.length > 0 || positional.length > 1) {
        process.stderr.write(`Unknown arguments: ${[...unknown, ...positional.slice(1)].join(' ')}\n${USAGE}\n`);
        return 2;
    }
    const repo = path.resolve(positional[0] ?? process.cwd());
    try {
        const briefing = await buildBriefing(repo, { base: parseBase(base), includeWorkingTree: !flags.has('--no-working-tree') });
        process.stdout.write(flags.has('--json') ? `${JSON.stringify(briefing, null, 1)}\n` : `${renderBriefingText(briefing)}\n`);
        if (flags.has('--mark-read')) {
            const r = await markBriefingRead(repo);
            const msg = `Marked as read at ${r.marker.headSha.slice(0, 7)}${r.snapshotFiles ? ` with ${r.snapshotFiles} uncommitted file${r.snapshotFiles === 1 ? '' : 's'} as they are now` : ''}.${r.snapshotSkipped ? ` (${r.snapshotSkipped})` : ''}\n`;
            (flags.has('--json') ? process.stderr : process.stdout).write(msg);
        }
        return 0;
    } catch (e) {
        process.stderr.write(`RepoGuide changes: ${(e as Error).message}\n`);
        return 1;
    }
}

if (require.main === module) {
    main(process.argv.slice(2)).then(code => { process.exitCode = code; });
}
