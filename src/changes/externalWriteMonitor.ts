/**
 * Detects bursts of file writes made outside the editor (for example a terminal agent such as
 * Claude Code) and marks the working tree "changed since last briefing" (T-020, T-016 F-03).
 *
 * Pure logic, fed by a file-system watcher (`externalWriteWatcher.ts`): no VS Code import, no
 * re-indexing. A write is external when the editor did not save the same file within
 * `saveGraceMs`. Events are debounced: one notification per burst, `debounceMs` after the last write.
 */

export const IGNORED_SEGMENTS = new Set([
    '.git', '.repoguide', 'node_modules', 'out', 'dist', 'build', 'target', 'coverage', '.next', '.nuxt',
    '__pycache__', '.venv', 'venv', '.tox', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.gradle', '.idea', '.vscode-test'
]);
const IGNORED_SUFFIXES = ['.pyc', '.pyo', '.class', '.o', '.obj', '.log', '.tmp', '.swp', '~', '.DS_Store'];

/** Workspace-relative path with forward slashes. */
export function isIgnoredPath(relPath: string): boolean {
    const p = relPath.replace(/\\/g, '/');
    if (p.startsWith('../') || p === '..') {
        return true;
    }
    if (p.split('/').some(seg => IGNORED_SEGMENTS.has(seg))) {
        return true;
    }
    return IGNORED_SUFFIXES.some(s => p.endsWith(s));
}

export interface ExternalChangeState {
    /** Files written outside the editor since the last "mark as read". */
    files: string[];
    bursts: number;
    lastWriteAt?: number;
}

export interface ExternalWriteMonitorOptions {
    debounceMs?: number;
    saveGraceMs?: number;
    /** Injectable timers for tests. */
    setTimer?: (fn: () => void, ms: number) => unknown;
    clearTimer?: (handle: unknown) => void;
    now?: () => number;
}

export class ExternalWriteMonitor {
    private readonly debounceMs: number;
    private readonly saveGraceMs: number;
    private readonly setTimer: (fn: () => void, ms: number) => unknown;
    private readonly clearTimer: (handle: unknown) => void;
    private readonly now: () => number;
    private timer: unknown;
    private pending = new Map<string, number>();
    private editorSaves = new Map<string, number>();
    private files = new Set<string>();
    private bursts = 0;
    private lastWriteAt?: number;

    constructor(private readonly onBurst: (state: ExternalChangeState) => void, options: ExternalWriteMonitorOptions = {}) {
        this.debounceMs = options.debounceMs ?? 1500;
        this.saveGraceMs = options.saveGraceMs ?? 3000;
        this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
        this.clearTimer = options.clearTimer ?? (h => clearTimeout(h as NodeJS.Timeout));
        this.now = options.now ?? (() => Date.now());
    }

    /** The editor saved this file (its own write, not an external one). */
    recordEditorSave(relPath: string): void {
        this.editorSaves.set(relPath.replace(/\\/g, '/'), this.now());
    }

    /** A create, change or delete seen by the file-system watcher. */
    recordWrite(relPath: string): void {
        const p = relPath.replace(/\\/g, '/');
        if (isIgnoredPath(p)) {
            return;
        }
        this.pending.set(p, this.now());
        if (this.timer !== undefined) {
            this.clearTimer(this.timer);
        }
        this.timer = this.setTimer(() => this.flush(), this.debounceMs);
    }

    /** The briefing was marked as read (the marker file changed): start counting again. */
    reset(): void {
        this.files.clear();
        this.bursts = 0;
        this.lastWriteAt = undefined;
    }

    state(): ExternalChangeState {
        return { files: [...this.files].sort(), bursts: this.bursts, lastWriteAt: this.lastWriteAt };
    }

    flush(): void {
        this.timer = undefined;
        let external = 0;
        for (const [p, at] of this.pending) {
            const saved = this.editorSaves.get(p);
            if (saved !== undefined && Math.abs(at - saved) <= this.saveGraceMs) {
                continue;
            }
            this.files.add(p);
            this.lastWriteAt = Math.max(this.lastWriteAt ?? 0, at);
            external++;
        }
        this.pending.clear();
        const cutoff = this.now() - this.saveGraceMs * 4;
        for (const [p, at] of this.editorSaves) {
            if (at < cutoff) {
                this.editorSaves.delete(p);
            }
        }
        if (external > 0) {
            this.bursts++;
            this.onBurst(this.state());
        }
    }

    dispose(): void {
        if (this.timer !== undefined) {
            this.clearTimer(this.timer);
            this.timer = undefined;
        }
    }
}
