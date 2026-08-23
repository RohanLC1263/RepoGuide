import * as fs from 'fs';
import * as path from 'path';
import { isAbsolutePathAnyOs, isForeignAbsolutePath } from '../store/pathNormalization';

/**
 * Resolves a citation/note/brief-supplied file path against the workspace
 * root, refusing to honor any path (relative, or already-absolute) that
 * resolves outside the workspace boundary. These paths ultimately originate
 * from indexed repository content flowing through an LLM answer into a
 * webview's postMessage payload -- a malicious repository could embed a
 * path designed to make RepoGuide open an arbitrary local file (e.g. an SSH
 * key or credentials file) once a user clicks the resulting citation
 * button. Returns null when the path escapes the workspace, rather than
 * silently clamping it to something plausible-looking.
 *
 * On non-Windows platforms, if the naively-resolved path doesn't exist,
 * falls back to a case-insensitive directory walk to find the real file --
 * defense-in-depth for citations built with the wrong casing (see
 * docs/engineering-log/HALLUCINATION_INVESTIGATION_REPORT.md for the real, now-fixed ingestion
 * bug this was originally insurance against). Windows doesn't need this;
 * its filesystem already resolves case-insensitively.
 */
export function resolveWorkspaceFilePath(filePath: string, workspaceRoot: string): string | null {
    const resolvedRoot = path.resolve(workspaceRoot);

    // A path that is absolute under the OTHER OS's rules cannot be inside this workspace,
    // and must be refused rather than reinterpreted.
    //
    // `path.isAbsolute` answers "absolute on the CURRENT host". These paths arrive from
    // indexed repository content via an LLM answer, so nothing constrains them to the
    // host's path syntax -- a repository can embed `C:\Users\victim\.ssh\id_rsa` whatever
    // OS RepoGuide runs on. On Linux `path.isAbsolute` called that RELATIVE, so it fell
    // through to `path.resolve(root, filePath)` and got joined onto the workspace root;
    // the containment check then passed and this function returned a path instead of the
    // null its contract promises. (The joined result stays textually inside the root, so
    // this was a broken contract rather than a working escape -- but the branch that is
    // supposed to refuse never ran, which is not a property to leave resting on luck.)
    if (isForeignAbsolutePath(filePath, workspaceRoot)) {
        return null;
    }

    // isAbsolutePathAnyOs, not path.isAbsolute, for the SAME reason the guard above exists:
    // a Windows-shaped path under a Windows-shaped root (a cross-OS artifact, or a fixture)
    // is consistent and must be treated as absolute. Using path.isAbsolute here on POSIX
    // called it relative and path.resolve() DOUBLED the root onto it
    // ('/w/C:/proj' + 'C:/proj/src/a.ts'), after which the containment check saw a
    // drive-letter-leading "relative" result and refused a path that was genuinely inside.
    const resolvedTarget = isAbsolutePathAnyOs(filePath)
        ? path.resolve(filePath)
        : path.resolve(resolvedRoot, filePath);

    // Check BOTH separators, not just `path.sep`: on POSIX `path.sep` is '/', so a
    // '..\\escape' form would slip past a sep-only test.
    const relative = path.relative(resolvedRoot, resolvedTarget);
    if (relative === '..' || /^\.\.[/\\]/.test(relative) || isAbsolutePathAnyOs(relative)) {
        return null;
    }

    if (process.platform !== 'win32' && !fs.existsSync(resolvedTarget)) {
        const caseInsensitiveMatch = findCaseInsensitiveMatch(resolvedRoot, relative);
        if (caseInsensitiveMatch) {
            return caseInsensitiveMatch;
        }
    }

    return resolvedTarget;
}

/**
 * Walks down from `root` one path segment at a time, matching each segment
 * case-insensitively against the real directory entries, so a citation like
 * `app-header-component for craftconnect/app/layout.tsx` still resolves to
 * the real `.../CraftConnect/...` file on a case-sensitive filesystem.
 * Returns null (never guesses) if any segment along the way has no
 * case-insensitive match.
 */
export function findCaseInsensitiveMatch(root: string, relativePath: string): string | null {
    const segments = relativePath.split(path.sep).filter(Boolean);
    let current = root;
    for (const segment of segments) {
        let entries: string[];
        try {
            entries = fs.readdirSync(current);
        } catch {
            return null;
        }
        const match = entries.find(entry => entry.toLowerCase() === segment.toLowerCase());
        if (!match) {
            return null;
        }
        current = path.join(current, match);
    }
    try {
        fs.accessSync(current);
    } catch {
        return null;
    }
    return current;
}
