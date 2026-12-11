import * as crypto from 'crypto';
import * as os from 'os';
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


// ── Repo-relative paths and local-path leak guard (T-005, ledger #88/#108) ─────────────
//
// THE RULE. Every path that leaves the index for an evidence item (its id, `file`, provenance
// and canonical-source fields, and any text the product composes around it) is repo-relative,
// forward-slashed and normalised (`a/./b`, `a//b`, `a/x/../b` all become `a/b`). The prefix
// match against the repository root is case-insensitive when both are Windows-style paths
// (Windows file systems compare case-insensitively) and exact otherwise; the remainder keeps
// the case it was given -- it is never folded (folding is only for lookup keys, see
// normalizeFilePathForLookup). A path outside the root is never emitted absolute: it becomes
// `<outside-repo>/<8-hex digest>/<basename>`. The digest keeps two outside files with the
// same basename apart without revealing where either lives.
//
// Index stores may still hold absolute paths internally (symbols.json, call_graph_v1.json,
// the LanceDB and BM25 chunk rows); evidence ids are derived from them per query through
// these helpers, so every id in one answer has the same, repo-relative form whatever the
// age of the index ("re-key on load"; no rebuild needed).

/** First segment of the placeholder that replaces a path outside the repository root. */
export const OUTSIDE_REPO_PREFIX = '<outside-repo>';

function outsideRepoPlaceholder(slashedPath: string): string {
    const trimmed = slashedPath.replace(/\/+$/, '');
    const base = trimmed.split('/').pop() || 'path';
    const digest = crypto.createHash('sha256').update(trimmed).digest('hex').slice(0, 8);
    return `${OUTSIDE_REPO_PREFIX}/${digest}/${base}`;
}

/** Remainder of `slashedPath` under `repoRoot` ('' for the root itself), or null when outside. */
function stripRepoRoot(slashedPath: string, originalPath: string, repoRoot: string | undefined): string | null {
    const root = (repoRoot || '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (!root) {
        return null;
    }
    const foldCase = isWindowsStyleAbsolute(originalPath) && isWindowsStyleAbsolute(repoRoot || '');
    const target = foldCase ? slashedPath.toLowerCase() : slashedPath;
    const comparableRoot = foldCase ? root.toLowerCase() : root;
    if (target === comparableRoot) {
        return '';
    }
    if (target.startsWith(comparableRoot + '/')) {
        return slashedPath.slice(root.length + 1);
    }
    return null;
}

function normaliseRelative(relativePath: string, originalForPlaceholder: string): string {
    const normalised = path.posix.normalize(relativePath).replace(/\/+$/, '');
    if (normalised === '.' ) {
        return '';
    }
    if (normalised === '..' || normalised.startsWith('../')) {
        return outsideRepoPlaceholder(originalForPlaceholder);
    }
    return normalised;
}

/**
 * The one converter from any path to its repo-relative form (see THE RULE above). Computed
 * without the OS-native `path` module's absolute-path logic, so the answer does not depend on
 * the host (see `isAbsolutePathAnyOs`). Idempotent: a relative or placeholder input comes back
 * unchanged apart from normalisation. Returns '' for the root itself.
 */
export function toRepoRelativePath(filePath: string, repoRoot: string | undefined): string {
    if (!filePath) {
        return filePath ?? '';
    }
    if (filePath.startsWith(OUTSIDE_REPO_PREFIX + '/')) {
        return filePath;
    }
    const slashed = filePath.replace(/\\/g, '/');
    if (isAbsolutePathAnyOs(filePath)) {
        const rest = stripRepoRoot(slashed, filePath, repoRoot);
        if (rest === null) {
            return outsideRepoPlaceholder(slashed);
        }
        return rest === '' ? '' : normaliseRelative(rest, slashed);
    }
    return normaliseRelative(slashed, slashed);
}

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A regex matching `prefix` written with either separator (also doubled, as in JSON text),
 * followed by a separator or a non-name character, so `C:\ws` does not match `C:\ws-evil`.
 * Case-insensitive for a Windows-style prefix. Group 1 is the trailing separator run, if any.
 */
function prefixPattern(prefix: string): RegExp | null {
    const segments = prefix.replace(/\\/g, '/').replace(/\/+$/, '').split('/').filter((s, i) => s.length > 0 || i === 0);
    if (segments.filter(s => s.length > 0).length < 2) {
        // A bare drive or `/x` would match far too much; such a root is never the repo.
        return null;
    }
    const body = segments.map(escapeRegExp).join('[\\\\/]+');
    // Not followed by a name character, nor by `.name` (so `ws.old` is not `ws`), but a
    // sentence-ending `.` after the root still counts as the root.
    return new RegExp(`${body}(?:([\\\\/]+)|(?![A-Za-z0-9_-]|\\.[A-Za-z0-9_-]))`, isWindowsStyleAbsolute(prefix) ? 'gi' : 'g');
}

function homeDirectory(): string {
    try {
        return os.homedir() || '';
    } catch {
        return '';
    }
}

/**
 * Replaces the repository root and the user's home directory inside free text: `<root>/x`
 * becomes `x`, a bare root becomes `<repo>`, `<home>/x` becomes `~/x`. Used for composed text
 * (evidence content, diagnostics, MCP responses, stored logs), never on lookup keys.
 */
export function redactLocalPaths(text: string, repoRoot: string | undefined): string {
    if (!text) {
        return text;
    }
    let out = text;
    const rootPattern = repoRoot ? prefixPattern(repoRoot) : null;
    if (rootPattern) {
        out = out.replace(rootPattern, (_m, sep: string | undefined) => (sep ? '' : '<repo>'));
    }
    const home = homeDirectory();
    const homePattern = home ? prefixPattern(home) : null;
    if (homePattern) {
        out = out.replace(homePattern, (_m, sep: string | undefined) => (sep ? '~/' : '~'));
    }
    return out;
}

// Absolute-path shapes that must never appear in a structural field (id, file, source id).
// Drive letter (`C:\`, `C:/`), UNC (`\\server\share`), and POSIX home roots.
const DRIVE_PATH = /(?:^|[^A-Za-z0-9])([A-Za-z]:[\\/][^\s"'`,;|<>()]*)/g;
const UNC_PATH = /(?:^|[^\\])(\\\\[^\\\s"'`]+\\[^\s"'`,;|<>()]*)/g;
// `_` may precede (ids join their parts with `_`); a name character or `.` may not, so a
// relative `src/home/x` or `./home/x` is not mistaken for a home directory.
const POSIX_HOME_PATH = /(?:^|[^A-Za-z0-9.-])(\/(?:Users|home)\/[^\s"'`,;|<>()]*)/g;

/**
 * Local-path leaks in `text`. Free text (`structural: false`: code content, answers, MCP JSON)
 * is checked only for the repository root and the home directory, because source code may
 * legitimately contain a literal like `C:\temp`. Structural fields (`structural: true`: ids,
 * file fields, source ids) are also checked for any drive-letter, UNC, `/Users/` or `/home/`
 * path. Returns the matched snippets; empty means clean.
 */
export function findLocalPathLeaks(text: string, repoRoot: string | undefined, structural: boolean): string[] {
    if (!text) {
        return [];
    }
    const leaks: string[] = [];
    const collect = (re: RegExp | null, group = 0) => {
        if (!re) {
            return;
        }
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(text)) !== null) {
            leaks.push(m[group] ?? m[0]);
            if (m[0].length === 0) {
                re.lastIndex++;
            }
        }
    };
    collect(repoRoot ? prefixPattern(repoRoot) : null);
    const home = homeDirectory();
    collect(home ? prefixPattern(home) : null);
    if (structural) {
        collect(DRIVE_PATH, 1);
        collect(UNC_PATH, 1);
        collect(POSIX_HOME_PATH, 1);
    }
    return Array.from(new Set(leaks));
}

/**
 * Re-keys an evidence id (or source id) to the repo-relative form: the root prefix is dropped,
 * any other absolute path becomes the outside-repo placeholder, and backslashes (which in an id
 * can only be path separators) become `/`. This is how ids built by an older index or by a
 * store that keeps absolute paths come out in the same form as new ones.
 */
export function toRepoRelativeEvidenceId(id: string, repoRoot: string | undefined): string {
    if (!id) {
        return id;
    }
    let out = id;
    const rootPattern = repoRoot ? prefixPattern(repoRoot) : null;
    if (rootPattern) {
        out = out.replace(rootPattern, (_m, sep: string | undefined) => (sep ? '' : '.'));
    }
    const toPlaceholder = (whole: string, p: string) => whole.replace(p, outsideRepoPlaceholder(p.replace(/\\/g, '/')));
    out = out.replace(DRIVE_PATH, toPlaceholder).replace(UNC_PATH, toPlaceholder).replace(POSIX_HOME_PATH, toPlaceholder);
    return out.replace(/\\/g, '/');
}

/** Thrown by the path guards in strict mode (tests): a local path reached an output. */
export class LocalPathLeakError extends Error {
    constructor(where: string, leaks: string[]) {
        // Strict mode only (tests), so naming the first match is safe and saves a debugging round.
        super(`${where}: absolute local path in output (${leaks.length} match${leaks.length === 1 ? '' : 'es'}, first: ${leaks[0]}); every path must be repo-relative (T-005).`);
        this.name = 'LocalPathLeakError';
    }
}

/**
 * 'strict' (tests: `REPOGUIDE_PATH_GUARD=strict`, set by scripts/run-tests.js) makes the guards
 * throw; anything else (production) logs and redacts.
 */
export function isPathGuardStrict(): boolean {
    return process.env.REPOGUIDE_PATH_GUARD === 'strict';
}
