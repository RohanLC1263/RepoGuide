import { ChangeBase } from './changeTypes';

/**
 * The change-briefing base from its text form, shared by the command line (`--base`) and MCP
 * `get_changes` (`base`). A separate, side-effect-free module: changesCli.ts writes to stdout,
 * which the MCP server must never load (stdoutProtocolPurity.test.ts).
 *
 *   "last" or nothing -> since the last briefing marked as read
 *   "date:<iso>"      -> since a date
 *   "branch[:<name>]" -> since this branch left <name>
 *   anything else     -> a commit sha or ref
 */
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
