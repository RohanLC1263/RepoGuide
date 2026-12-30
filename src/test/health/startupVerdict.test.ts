import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as Module from 'node:module';

// startupCheck.ts imports `vscode`; this shim records every notification so the tests can check
// that the verdict refactor kept the existing user-facing warnings.
const warnings: string[] = [];
const configValues: Record<string, unknown> = { embeddings: 'on' };
(function installVscodeShim() {
    const originalRequire = (Module as any).prototype.require;
    const shim = {
        workspace: { getConfiguration: () => ({ get: (k: string, fallback: unknown) => (k in configValues ? configValues[k] : fallback) }) },
        window: {
            showWarningMessage: (message: string) => { warnings.push(message); return Promise.resolve(undefined); },
            showInformationMessage: () => Promise.resolve(undefined)
        },
        env: { clipboard: { writeText: () => Promise.resolve() } }
    };
    (Module as any).prototype.require = function (id: string) {
        if (id === 'vscode') return shim;
        return originalRequire.apply(this, arguments);
    };
})();

import { startupCheck } from '../../health/startupCheck';
import { decideStartupIndexAction, describeSetupNeeded } from '../../health/startupGate';
import { getProfile } from '../../config/performanceConfig';

/**
 * Ledger #19 (gating half): startupCheck() only showed messages and activation proceeded to
 * auto-index unconditionally. It now returns a verdict from the checks it already ran, and
 * activation's decision is made by decideStartupIndexAction().
 */

const logger = { info() {}, warn() {}, error() {}, debug() {} } as any;
const realFetch = globalThis.fetch;

function stubFetch(handler: (url: string) => Promise<Response>) {
    (globalThis as any).fetch = (input: any) => handler(String(input));
}

async function runCheck(handler: (url: string) => Promise<Response>) {
    warnings.length = 0;
    stubFetch(handler);
    try {
        return await startupCheck({} as any, logger);
    } finally {
        (globalThis as any).fetch = realFetch;
    }
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

test('Ollama unreachable -> ollama-down, and the existing "Cannot connect" warning is still shown', async () => {
    const verdict = await runCheck(() => Promise.reject(new TypeError('fetch failed')));
    assert.equal(verdict, 'ollama-down');
    assert.ok(warnings.some(w => w.includes('Cannot connect to Ollama')));
});

test('Ollama answers non-OK -> ollama-down, with the existing "may not be healthy" warning', async () => {
    const verdict = await runCheck(() => Promise.resolve(new Response('', { status: 503 })));
    assert.equal(verdict, 'ollama-down');
    assert.ok(warnings.some(w => w.includes('may not be healthy')));
});

test('Ollama up but the embedding model is not pulled -> models-missing, with the existing pull hint', async () => {
    const { inferenceModel, embeddingModel } = getProfile();
    const verdict = await runCheck(url => Promise.resolve(
        url.endsWith('/api/tags') ? json({ models: [{ name: inferenceModel }] }) : new Response('Ollama is running', { status: 200 })
    ));
    assert.equal(verdict, 'models-missing');
    assert.ok(warnings.some(w => w.includes(`ollama pull ${embeddingModel}`)));
});

test('Ollama up but the inference model is not pulled -> also models-missing', async () => {
    const { embeddingModel } = getProfile();
    const verdict = await runCheck(url => Promise.resolve(
        url.endsWith('/api/tags') ? json({ models: [{ name: `${embeddingModel}:latest` }] }) : new Response('ok', { status: 200 })
    ));
    assert.equal(verdict, 'models-missing');
});

test('Ollama up with both models -> ready, and no Ollama warning is shown', async () => {
    const { inferenceModel, embeddingModel } = getProfile();
    const verdict = await runCheck(url => Promise.resolve(
        url.endsWith('/api/tags')
            ? json({ models: [{ name: `${embeddingModel}:latest` }, { name: inferenceModel }] })
            : new Response('ok', { status: 200 })
    ));
    assert.equal(verdict, 'ready');
    assert.equal(warnings.filter(w => /Ollama|ollama pull/.test(w)).length, 0);
});

test('with repoguide.embeddings "on", activation skips auto-index when a rebuild is needed but the verdict is not ready', () => {
    for (const verdict of ['ollama-down', 'models-missing'] as const) {
        assert.equal(decideStartupIndexAction({ verdict, indexValid: false, rebuildSymbols: false, embeddingSetting: 'on' }), 'skip-setup-needed');
        assert.equal(decideStartupIndexAction({ verdict, indexValid: true, rebuildSymbols: true, embeddingSetting: 'on' }), 'skip-setup-needed');
    }
    assert.equal(decideStartupIndexAction({ verdict: 'ready', indexValid: false, rebuildSymbols: false, embeddingSetting: 'on' }), 'rebuild');
    assert.equal(decideStartupIndexAction({ verdict: 'ready', indexValid: true, rebuildSymbols: true, embeddingSetting: 'on' }), 'rebuild');
});

test('T-019: with "auto" (the default) or "off", a needed rebuild runs without a model', () => {
    for (const embeddingSetting of [undefined, 'auto', 'off'] as const) {
        for (const verdict of ['ready', 'ollama-down', 'models-missing'] as const) {
            assert.equal(decideStartupIndexAction({ verdict, indexValid: false, rebuildSymbols: false, embeddingSetting }), 'rebuild');
        }
    }
});

test('T-019: with "auto", an unreachable Ollama is logged, not shown as a warning on every activation', async () => {
    configValues.embeddings = 'auto';
    try {
        const verdict = await runCheck(() => Promise.reject(new TypeError('fetch failed')));
        assert.equal(verdict, 'ollama-down');
        assert.equal(warnings.filter(w => /Ollama/.test(w)).length, 0);
    } finally {
        configValues.embeddings = 'on';
    }
});

test('a valid existing index still loads whatever the verdict -- reading it needs no model', () => {
    for (const verdict of ['ready', 'ollama-down', 'models-missing'] as const) {
        assert.equal(decideStartupIndexAction({ verdict, indexValid: true, rebuildSymbols: false }), 'load-existing');
    }
});

test('the setup-needed chat message names the cause and the recovery command', () => {
    assert.match(describeSetupNeeded('ollama-down'), /Ollama is not reachable.*RepoGuide: Rebuild Index/);
    assert.match(describeSetupNeeded('models-missing'), /model is not installed.*RepoGuide: Rebuild Index/);
});

test('T-029: a request that never settles and ignores its abort signal does not block activation', async () => {
    const startedAt = Date.now();
    assert.equal(await runCheck(() => new Promise<Response>(() => undefined)), 'ollama-down');
    assert.ok(Date.now() - startedAt < 5000);
});
