import test from 'node:test';
import * as assert from 'node:assert/strict';
import { checkChatModels, describeChatModelState } from '../../health/chatModelStatus';
import { withDeadline } from '../../health/deadline';

const MODELS = ['qwen2.5-coder:7b', 'qwen2.5-coder:3b'];

async function withFetch<T>(handler: () => Promise<Response>, run: () => Promise<T>): Promise<T> {
    const real = globalThis.fetch;
    (globalThis as any).fetch = handler;
    try {
        return await run();
    } finally {
        (globalThis as any).fetch = real;
    }
}
const tags = (...names: string[]) => () => Promise.resolve(new Response(JSON.stringify({ models: names.map(name => ({ name })) })));

test('both models installed -> no notice', async () => {
    const state = await withFetch(tags(...MODELS), () => checkChatModels('http://x', MODELS));
    assert.deepEqual(state, { state: 'ready' });
    assert.equal(describeChatModelState(state, MODELS), null);
});

test('a missing model -> the exact pull command for that model only', async () => {
    const state = await withFetch(tags('qwen2.5-coder:7b', 'qwen2.5-coder:3b-instruct'), () => checkChatModels('http://x', MODELS));
    assert.deepEqual(describeChatModelState(state, MODELS)?.steps, ['ollama pull qwen2.5-coder:3b']);
});

test('a model named without a tag matches its :latest install', async () => {
    assert.deepEqual(await withFetch(tags('mymodel:latest'), () => checkChatModels('http://x', ['mymodel'])), { state: 'ready' });
});

test('Ollama not running -> says so, starting with ollama serve', async () => {
    const state = await withFetch(() => Promise.reject(new TypeError('fetch failed')), () => checkChatModels('http://x', MODELS));
    const notice = describeChatModelState(state, MODELS);
    assert.match(notice!.title, /not running/);
    assert.equal(notice!.steps[0], 'ollama serve');
});

test('T-029: a request that never settles is reported, not waited for', async () => {
    const state = await withFetch(() => new Promise<Response>(() => undefined), () => checkChatModels('http://x', MODELS, 50));
    assert.deepEqual(state, { state: 'no-answer' });
    assert.match(describeChatModelState(state, MODELS)!.detail, /Ctrl\+F5/);
});

test('withDeadline passes results and errors through and bounds silence', async () => {
    assert.equal(await withDeadline(Promise.resolve(1), 50, 'x'), 1);
    await assert.rejects(withDeadline(Promise.reject(new Error('boom')), 50, 'x'), /boom/);
    await assert.rejects(withDeadline(new Promise(() => undefined), 20, 'x'), /no answer within 20 ms/);
});
