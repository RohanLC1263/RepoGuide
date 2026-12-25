/**
 * `npm run index -- <repoPath>`: build <repoPath>/.repoguide without VS Code, so that
 * the MCP server has something to read (T-027). It is a thin entry over
 * prepareRepository(), the same indexing the extension and the evaluation CLI use.
 * Embeddings follow REPOGUIDE_EMBEDDINGS; without an embedding model the index is
 * still built.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as moduleObj from 'module';

// The indexer imports `vscode`, which only exists inside the editor. Same minimal
// stand-in as the MCP server's, installed before anything that needs it is loaded.
function installVscodeShim(): void {
    const originalRequire = moduleObj.Module.prototype.require;
    const shim = {
        workspace: {
            workspaceFolders: [],
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback })
        },
        window: {
            createOutputChannel: () => ({ appendLine: () => undefined, show: () => undefined, dispose: () => undefined })
        },
        Uri: {
            file: (fsPath: string) => ({ fsPath }),
            joinPath: (base: { fsPath: string }, ...parts: string[]) => ({ fsPath: path.join(base.fsPath, ...parts) })
        }
    };
    moduleObj.Module.prototype.require = function patchedRequire(id: string) {
        if (id === 'vscode') {
            return shim;
        }
        return originalRequire.apply(this, arguments as any);
    };
}

async function main(argv: string[]): Promise<void> {
    const repo = argv.find(arg => !arg.startsWith('--'));
    const verbose = argv.includes('--verbose');
    if (!repo || !fs.existsSync(repo) || !fs.statSync(repo).isDirectory()) {
        console.error('Usage: npm run index -- <repoPath> [--verbose]');
        process.exitCode = 2;
        return;
    }
    const workspaceRoot = path.resolve(repo);

    // The indexer also writes progress and internal warnings straight to the console; keep the
    // output to what a reader needs. Errors still print, and --verbose shows everything.
    const print = console.log.bind(console);
    if (!verbose) {
        console.log = () => undefined;
        console.info = () => undefined;
        console.debug = () => undefined;
        console.warn = () => undefined;
    }

    installVscodeShim();
    const { prepareRepository } = await import('./repositoryPreparation.js');
    const log = (message: string): void => { if (verbose) { print(message); } };
    const started = Date.now();
    const { readinessReport } = await prepareRepository({
        workspaceRoot,
        context: {
            workspaceRoot,
            repoguideDataDir: path.join(workspaceRoot, '.repoguide'),
            getConfig: <T>(_key: string, defaultValue?: T) => defaultValue as T,
            asRelativePath: filePath => path.relative(workspaceRoot, filePath),
            logger: {
                appendLine: log,
                debug: log,
                info: log,
                warn: log,
                error: message => console.error(message),
                stageStart: () => {},
                stageProgress: () => {},
                stageComplete: () => {},
                stageFailed: () => {},
                artifactWritten: () => {},
                queryLog: () => {},
                repairLog: () => {}
            },
            notifyInfo: async () => {},
            notifyWarning: async message => console.error(message),
            notifyError: async message => console.error(message)
        },
        statusBar: {
            setIndexing: () => {},
            setIndexingProgress: () => {},
            setReady: () => {},
            setError: message => console.error(message),
            setSynced: () => {}
        }
    });

    const count = (name: string): number => readinessReport.artifacts.find(a => a.name === name)?.recordCount ?? 0;
    print(`Indexed ${workspaceRoot} in ${((Date.now() - started) / 1000).toFixed(1)} s: `
        + `${count('logical_units')} units, ${count('facts')} facts. Index: ${path.join(workspaceRoot, '.repoguide')}`);
}

main(process.argv.slice(2)).then(
    // Indexing leaves timers running (annotation and summary follow-ups).
    () => process.exit(process.exitCode ?? 0),
    error => {
        console.error(error instanceof Error ? error.stack : String(error));
        process.exit(1);
    }
);
