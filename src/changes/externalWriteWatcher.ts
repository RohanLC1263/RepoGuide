import * as path from 'path';
import * as vscode from 'vscode';
import { ExternalWriteMonitor } from './externalWriteMonitor';
import { markerPath } from './rangeResolver';

/**
 * VS Code side of the external-write monitor (T-020): a workspace file-system watcher feeds
 * `ExternalWriteMonitor`, editor saves are told apart, and a status-bar item says how many files
 * were written outside the editor since the briefing was last marked as read. It never starts
 * indexing; the briefing reads changed files from disk when it is produced.
 */
export function registerExternalWriteWatcher(workspaceRoot: string, logger?: { appendLine(line: string): void }): vscode.Disposable {
    const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 98);
    const marker = path.resolve(markerPath(workspaceRoot));
    const rel = (uri: vscode.Uri) => path.relative(workspaceRoot, uri.fsPath).replace(/\\/g, '/');
    const monitor = new ExternalWriteMonitor(state => {
        const n = state.files.length;
        item.text = `$(git-compare) ${n} changed outside the editor`;
        item.tooltip = [
            `RepoGuide: ${n} file${n === 1 ? '' : 's'} written outside VS Code since the last briefing (for example by a terminal agent):`,
            ...state.files.slice(0, 10).map(f => `  ${f}`),
            ...(n > 10 ? [`  … ${n - 10} more`] : []),
            '',
            'See what changed: npm run changes -- <this folder>   (in a RepoGuide checkout)',
            'Mark as read: add --mark-read'
        ].join('\n');
        item.show();
        logger?.appendLine(`[Changes] ${n} files written outside the editor since the last briefing (burst ${state.bursts}).`);
    });
    const onFs = (uri: vscode.Uri) => {
        if (uri.scheme !== 'file') {
            return;
        }
        if (path.resolve(uri.fsPath) === marker) {
            monitor.reset();
            item.hide();
            return;
        }
        monitor.recordWrite(rel(uri));
    };
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(workspaceRoot, '**/*'));
    const markerWatcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(path.dirname(marker), path.basename(marker)));
    return vscode.Disposable.from(
        item,
        watcher,
        markerWatcher,
        watcher.onDidCreate(onFs),
        watcher.onDidChange(onFs),
        watcher.onDidDelete(onFs),
        markerWatcher.onDidCreate(onFs),
        markerWatcher.onDidChange(onFs),
        vscode.workspace.onDidSaveTextDocument(doc => {
            if (doc.uri.scheme === 'file') {
                monitor.recordEditorSave(rel(doc.uri));
            }
        }),
        { dispose: () => monitor.dispose() }
    );
}
