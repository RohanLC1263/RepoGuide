import * as vscode from 'vscode';
import { escapeHtml } from './htmlUtils';

export interface StartupViewState {
    title: string;
    detail: string;
}

/** A static page (no scripts) for the chat view while there is no chat to show. */
export function buildStartupHtml(state: StartupViewState): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
    <title>RepoGuide Chat</title>
    <style>
        body { padding: 12px; color: var(--vscode-sideBar-foreground); font-family: var(--vscode-font-family); font-size: 13px; line-height: 1.5; }
        h2 { font-size: 13px; margin: 0 0 6px; }
        p { margin: 0; color: var(--vscode-descriptionForeground); }
    </style>
</head>
<body><h2>${escapeHtml(state.title)}</h2><p>${escapeHtml(state.detail)}</p></body>
</html>`;
}

/**
 * Owns the chat view from the first moment of activation (T-029).
 *
 * The chat itself can only exist once the stores, the index and the pipeline do, and a first index
 * takes seconds to minutes. VS Code draws an empty panel for a view whose provider is not
 * registered yet, so this one is registered first, says what is happening, and hands the view over
 * with `attach()` when the chat is ready.
 */
export class StartupViewProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private chat?: vscode.WebviewViewProvider;
    private resolveArgs?: [vscode.WebviewViewResolveContext, vscode.CancellationToken];
    private state: StartupViewState = {
        title: 'RepoGuide is starting',
        detail: 'The chat appears here when it is ready.'
    };

    resolveWebviewView(view: vscode.WebviewView, context: vscode.WebviewViewResolveContext, token: vscode.CancellationToken): void | Thenable<void> {
        if (this.chat) {
            return this.chat.resolveWebviewView(view, context, token);
        }
        this.view = view;
        this.resolveArgs = [context, token];
        view.onDidDispose(() => {
            if (this.view === view) {
                this.view = undefined;
            }
        });
        view.webview.html = buildStartupHtml(this.state);
    }

    setState(state: StartupViewState): void {
        this.state = state;
        if (this.view && !this.chat) {
            this.view.webview.html = buildStartupHtml(state);
        }
    }

    attach(chat: vscode.WebviewViewProvider): void {
        this.chat = chat;
        if (this.view && this.resolveArgs) {
            void chat.resolveWebviewView(this.view, ...this.resolveArgs);
        }
        this.view = undefined;
    }

    /** True once the chat owns the view; a later failure must not replace a working chat. */
    get isAttached(): boolean {
        return this.chat !== undefined;
    }
}
