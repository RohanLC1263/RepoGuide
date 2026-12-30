import * as vscode from 'vscode';

/** Contributed commands that extension.ts registers early, before anything slow is awaited. */
const REGISTERED_EARLY = new Set([
    'repoguide.whatDoesThisFileAffect',
    'repoguide.importTrace',
    'repoguide.reconcileRuntimeTraces'
]);

/**
 * Keeps the contributed commands working while RepoGuide is still starting (T-029).
 *
 * `activate()` returns before the index exists, so VS Code no longer queues commands behind it and
 * would answer "command not found". Each placeholder waits for startup and then runs the real
 * command. Dispose the result immediately before the real commands are registered.
 */
export function registerStartupCommands(contributed: string[], started: () => Promise<unknown>): vscode.Disposable {
    return vscode.Disposable.from(...contributed
        .filter(id => !REGISTERED_EARLY.has(id))
        .map(id => vscode.commands.registerCommand(id, async (...args: unknown[]) => {
            vscode.window.setStatusBarMessage('RepoGuide is still starting. The command runs when it is ready.', 5000);
            await started();
            return vscode.commands.executeCommand(id, ...args);
        })));
}
