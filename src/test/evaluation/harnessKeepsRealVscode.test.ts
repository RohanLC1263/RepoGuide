import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as Module from 'node:module';

/**
 * T-029: extension.ts loads queryPipelineHarness (through MiniEvalRunner). The harness replaced
 * `require('vscode')` for the whole extension host, so other extensions failed to activate with
 * "EventEmitter is not a constructor". Each test file runs in its own process, so patching
 * require() here does not leak.
 */
test('loading the eval harness in an extension host leaves the real vscode API in place', () => {
    const realApi = {
        version: '1.151.1',
        EventEmitter: class {},
        workspace: { workspaceFolders: [], getConfiguration: () => ({ get: (_k: string, d: unknown) => d }) },
        window: {},
        Uri: { file: (fsPath: string) => ({ fsPath }) }
    };
    const original = (Module as any).prototype.require;
    (Module as any).prototype.require = function (id: string) {
        return id === 'vscode' ? realApi : original.apply(this, arguments);
    };
    const before = (Module as any).prototype.require;
    require('../../evaluation/queryPipelineHarness');
    assert.equal((Module as any).prototype.require, before, 'require() must not be patched again');
    assert.equal(require('vscode'), realApi);
});
