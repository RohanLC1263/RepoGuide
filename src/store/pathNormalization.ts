import * as path from 'path';

/**
 * Case+slash-folded form of a file path, for use ONLY as a lookup/matching key
 * (SQL `lower(filePath) = ?` comparisons, dedup sets like `touchedFiles`) --
 * never as a persisted value.
 *
 * Folding case for the persisted value was a real, confirmed bug (see
 * docs/engineering-log/HALLUCINATION_INVESTIGATION_REPORT.md): LogicalUnitStore/FactStore each had
 * their own copy of this function and applied it to the stored `filePath`
 * column, silently diverging it from `id` (built earlier from the real,
 * un-folded path) for any file whose real path contains uppercase letters --
 * corrupting citations on case-sensitive filesystems. Both stores now import
 * this one shared helper for matching only, so the same drift can't recur
 * under a third writer.
 */
export function normalizeFilePathForLookup(filePath: string): string {
    return filePath.replace(/\\/g, '/').toLowerCase();
}

/**
 * True when `filePath` is absolute under EITHER POSIX or Windows rules, regardless of
 * which OS this process happens to be running on.
 *
 * WHY NOT `path.isAbsolute`. Node's `path` aliases to `path.win32` on Windows and to
 * `path.posix` everywhere else, so `path.isAbsolute` answers "absolute on the CURRENT
 * host" -- not "absolute". That is correct for paths this process just built from its own
 * filesystem, and wrong for every path that arrived from somewhere else: LLM-generated
 * citations, index artifacts persisted by an earlier session (possibly on another OS), and
 * webview-supplied paths.
 *
 * Concretely, on Linux `path.isAbsolute('C:\\workspace\\src\\a.ts')` is false, so a
 * Windows-style absolute path is silently treated as RELATIVE and joined onto the
 * workspace root. That is the defect that kept CI red on ubuntu-latest for every run after
 * the real test suite was wired up, while the same tests passed on Windows.
 *
 * Recognises POSIX roots (`/x`), Windows drive roots (`C:\x`, `C:/x`) and UNC
 * (`\\server\share`, `//server/share`). Deliberately NOT drive-relative `C:x`, which
 * win32 also reports as non-absolute.
 */
export function isAbsolutePathAnyOs(filePath: string): boolean {
    if (!filePath) {
        return false;
    }
    return /^[/\\]/.test(filePath) || /^[A-Za-z]:[/\\]/.test(filePath);
}

/** True for a Windows drive-rooted or UNC path, on any host. */
export function isWindowsStyleAbsolute(filePath: string): boolean {
    return /^[A-Za-z]:[/\\]/.test(filePath) || /^\\\\/.test(filePath);
}

/**
 * True when `filePath` is absolute in a syntax the CURRENT host does not understand, AND
 * `workspaceRoot` is not written in that same syntax -- i.e. the two cannot be compared
 * meaningfully and the path cannot be inside the workspace.
 *
 * The second half matters. A bare "is this Windows-absolute while we run POSIX" test is too
 * eager: when the ROOT is Windows-shaped too (as in cross-platform fixtures, and in any
 * artifact written by a Windows session and read back on Linux), the pair is internally
 * consistent and `path.resolve` mangles both ends identically, so ordinary containment
 * still gives the right answer. Refusing there would reject legitimately-inside paths.
 * Refuse only when the styles genuinely disagree.
 */
export function isForeignAbsolutePath(filePath: string, workspaceRoot: string): boolean {
    if (!isAbsolutePathAnyOs(filePath)) {
        return false;
    }
    if (path.isAbsolute(filePath)) {
        return false;
    }
    return !(isWindowsStyleAbsolute(filePath) && isWindowsStyleAbsolute(workspaceRoot));
}

/**
 * Workspace-relative, forward-slashed form of `filePath`, computed WITHOUT the OS-native
 * `path` module so the answer cannot depend on the host (see `isAbsolutePathAnyOs`).
 *
 * Returns the slash-normalised input unchanged when it is already relative, and the
 * slash-normalised absolute form when it is absolute but NOT under `workspaceRoot` --
 * deliberately not a `../..` chain. Callers use the result as a dedup/lookup key, and a
 * fabricated relative chain for a file outside the workspace could collide with a real
 * in-workspace key, whereas an absolute form simply fails the lookup, which is what every
 * caller already handles.
 */
export function toWorkspaceRelativePath(filePath: string, workspaceRoot: string): string {
    const target = filePath.replace(/\\/g, '/');
    if (!isAbsolutePathAnyOs(filePath)) {
        return target;
    }

    const root = (workspaceRoot || '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (!root) {
        return target;
    }

    // Windows paths compare case-insensitively, POSIX paths do not. Fold according to the
    // platform the PATH belongs to, not the platform we happen to be executing on.
    const foldCase = isWindowsStyleAbsolute(filePath) && isWindowsStyleAbsolute(workspaceRoot);
    const comparableTarget = foldCase ? target.toLowerCase() : target;
    const comparableRoot = foldCase ? root.toLowerCase() : root;

    if (comparableTarget === comparableRoot) {
        return '';
    }
    if (comparableTarget.startsWith(comparableRoot + '/')) {
        return target.slice(root.length + 1);
    }
    return target;
}
