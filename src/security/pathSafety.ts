import * as path from 'path';
import { isAbsolutePathAnyOs } from '../store/pathNormalization';

/**
 * True when `fsPath` resolves to a location inside `workspaceRoot` (including the root
 * itself). `path.relative` resolves both arguments to absolute paths before comparing, so
 * this is safe against `..` segments and mixed separators on either side -- and against the
 * classic false-positive of this check class, a workspace root that is a string PREFIX of an
 * unrelated sibling directory (`workspaceRoot=/foo/bar`, `fsPath=/foo/barbaz/file` must be
 * `false`, not `true` -- a naive `fsPath.startsWith(workspaceRoot)` gets this wrong).
 *
 * Was duplicated byte-for-byte in `comprehension/fileChangeHandler.ts` and
 * `comprehension/fileLifecycleHandler.ts`; consolidated here (P1-1) so the containment logic
 * has exactly one definition to audit, and so `answerGate.ts`'s `readFileFresh` -- which had
 * NO containment check at all, reading any absolute or `../`-escaping path an answer cited --
 * can reuse it rather than growing a third copy.
 */
export function isWithinWorkspace(fsPath: string, workspaceRoot: string): boolean {
    // A path that is absolute under the OTHER OS's rules cannot be inside this workspace.
    // Refuse it explicitly instead of letting path.relative() reinterpret it.
    //
    // `path.isAbsolute` answers "absolute on the CURRENT host", and these paths come from
    // model-authored citations, so nothing constrains them to the host's syntax. On Linux
    // `path.isAbsolute('C:\\Users\\victim\\.ssh\\id_rsa')` is false, so path.relative()
    // resolved it against process.cwd() -- and whenever cwd is inside workspaceRoot (the
    // normal case: VS Code and the MCP server both run there) the computed relative had no
    // leading '..', so this returned TRUE for a path that is plainly not in the workspace.
    // The subsequent readFileSync then failed anyway, because on POSIX that string is a
    // bogus literal filename rather than a traversal -- so this was a guard failing OPEN
    // rather than a working escape. A containment check that returns true for what it is
    // meant to reject is not a check, regardless of what saves it downstream.
    if (isAbsolutePathAnyOs(fsPath) && !path.isAbsolute(fsPath)) {
        return false;
    }
    const relative = path.relative(workspaceRoot, fsPath);
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}
