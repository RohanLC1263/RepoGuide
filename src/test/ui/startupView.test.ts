import { describe, test, expect, jest, beforeEach } from '@jest/globals';
import { StartupViewProvider, buildStartupHtml } from '../../ui/startupViewProvider';

/** T-029: the chat view was an empty panel until the index existed, and two "Ready" items showed. */

function fakeView() {
    return { webview: { html: '' }, onDidDispose: () => ({ dispose: () => undefined }) } as any;
}

describe('StartupViewProvider', () => {
    test('shows text at once, follows state changes, then hands the same view to the chat', () => {
        const provider = new StartupViewProvider();
        const view = fakeView();
        provider.resolveWebviewView(view, {} as any, {} as any);
        expect(view.webview.html).toContain('RepoGuide is starting');

        provider.setState({ title: 'Building the index', detail: 'wait' });
        expect(view.webview.html).toContain('Building the index');

        const chat = { resolveWebviewView: jest.fn() };
        provider.attach(chat as any);
        expect(chat.resolveWebviewView).toHaveBeenCalledTimes(1);
        expect(chat.resolveWebviewView.mock.calls[0][0]).toBe(view);

        view.webview.html = 'chat';
        provider.setState({ title: 'late', detail: '' });
        expect(view.webview.html).toBe('chat');
    });

    test('a view opened after the chat is ready goes straight to the chat', () => {
        const provider = new StartupViewProvider();
        const chat = { resolveWebviewView: jest.fn() };
        provider.attach(chat as any);
        expect(chat.resolveWebviewView).not.toHaveBeenCalled();
        provider.resolveWebviewView(fakeView(), {} as any, {} as any);
        expect(chat.resolveWebviewView).toHaveBeenCalledTimes(1);
    });

    test('escapes text such as an error message', () => {
        expect(buildStartupHtml({ title: 'x', detail: '<img src=x>' })).not.toContain('<img');
    });
});

describe('activate()', () => {
    const vscode = require('vscode');
    const items: Array<{ text: string }> = [];
    const commands = new Map<string, (...args: unknown[]) => unknown>();
    let provider: any;

    beforeEach(() => {
        items.length = 0;
        commands.clear();
        vscode.window.createStatusBarItem = () => {
            const item = { text: '', show: () => undefined, hide: () => undefined, dispose: () => undefined };
            items.push(item);
            return item;
        };
        vscode.window.createTextEditorDecorationType = () => ({ dispose: () => undefined });
        vscode.window.onDidChangeActiveTextEditor = () => ({ dispose: () => undefined });
        vscode.window.onDidChangeVisibleTextEditors = () => ({ dispose: () => undefined });
        vscode.window.registerWebviewViewProvider = (_id: string, p: unknown) => { provider = p; return { dispose: () => undefined }; };
        vscode.StatusBarAlignment = { Left: 1, Right: 2 };
        vscode.commands.registerCommand = (id: string, fn: any) => {
            if (commands.has(id)) { throw new Error(`command '${id}' already exists`); }
            commands.set(id, fn);
            return { dispose: () => commands.delete(id) };
        };
        vscode.Disposable.from = (...d: any[]) => ({ dispose: () => d.forEach(x => x.dispose()) });
    });

    test('returns without waiting, shows one status bar item, and explains a window with no folder', async () => {
        const { activate } = require('../../extension');
        const context = {
            subscriptions: [],
            extension: { packageJSON: { contributes: { commands: [{ command: 'repoguide.explain' }, { command: 'repoguide.openChat' }] } } }
        };
        const api = activate(context);
        expect(typeof api.started.then).toBe('function');
        expect(api.then).toBeUndefined();
        const view = fakeView();
        provider.resolveWebviewView(view, {}, {});
        await api.started;

        expect(items.filter(i => i.text.includes('RepoGuide'))).toHaveLength(1);
        expect(items[0].text).toContain('No folder open');
        expect(view.webview.html).toContain('No folder is open');
        expect(commands.has('repoguide.explain')).toBe(true);
    });
});

describe('commands run during startup', () => {
    test('wait for startup, then run the real command', async () => {
        const vscode = require('vscode');
        const { registerStartupCommands } = require('../../ui/startupCommands');
        const registered = new Map<string, any>();
        vscode.commands.registerCommand = (id: string, fn: any) => { registered.set(id, fn); return { dispose: () => registered.delete(id) }; };
        vscode.commands.executeCommand = async (id: string, ...args: unknown[]) => registered.get(id)(...args);
        vscode.window.setStatusBarMessage = () => undefined;
        vscode.Disposable.from = (...d: any[]) => ({ dispose: () => d.forEach(x => x.dispose()) });

        let finish: () => void = () => undefined;
        const started = new Promise<void>(resolve => { finish = resolve; });
        const placeholders = registerStartupCommands(['repoguide.openChat', 'repoguide.importTrace'], () => started);
        expect([...registered.keys()]).toEqual(['repoguide.openChat']);

        const result = vscode.commands.executeCommand('repoguide.openChat', 7);
        placeholders.dispose();
        registered.set('repoguide.openChat', (n: number) => `real ${n}`);
        finish();
        expect(await result).toBe('real 7');
    });
});
