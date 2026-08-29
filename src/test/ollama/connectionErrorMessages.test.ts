import test from 'node:test';
import * as assert from 'node:assert/strict';
import { streamChat } from '../../ollama/inferencer';

/**
 * Production-readiness §6 (error surfaces): Ollama not running is the single most likely
 * failure this product has, and it used to surface to the user as the words "fetch failed".
 *
 * Measured 2026-08-29 against a closed port: Node's undici raises
 * `TypeError: fetch failed` and puts the only useful detail (ECONNREFUSED, and which URL)
 * on `error.cause`. `SidebarProvider` renders `e.message` verbatim into the chat panel and
 * never looks at `cause`, so a first-time user whose Ollama simply was not started got two
 * words and no way to recover.
 *
 * These drive the REAL `streamChat` against a real closed port rather than mocking fetch --
 * the whole point is what Node actually produces, which a mock would have to assume.
 */

function ctx(ollamaUrl: string): any {
    return {
        workspaceRoot: '/fake',
        getConfig: (key: string, dflt?: unknown) => {
            if (key === 'ollamaUrl') { return ollamaUrl; }
            if (key === 'allowRemoteOllama') { return false; }
            // Keep the model-state reset out of it; this test is about transport errors.
            if (key === 'determinism.resetModelBeforeSynthesis') { return false; }
            return dflt;
        },
        logger: { appendLine: () => undefined }
    };
}

async function drain(gen: AsyncGenerator<string>): Promise<void> {
    for await (const _ of gen) { /* consume */ }
}

test('a refused Ollama connection produces an actionable message, not "fetch failed"', async () => {
    // Port 59999: nothing listens there, so this is a genuine ECONNREFUSED.
    const url = 'http://127.0.0.1:59999';
    let caught: Error | undefined;
    try {
        await drain(streamChat(ctx(url), [{ role: 'user', content: 'hi' }], 'some-model'));
    } catch (e) {
        caught = e as Error;
    }

    assert.ok(caught, 'a dead endpoint must still raise');
    assert.notEqual(caught!.message, 'fetch failed', 'the raw undici message is not actionable');
    assert.ok(caught!.message.includes(url), 'the message must name the URL that failed');
    assert.ok(caught!.message.includes('ollama serve'), 'the message must say how to fix it');
    assert.ok(
        caught!.message.includes('repoguide.ollamaUrl'),
        'and must mention the setting, for the case where Ollama runs somewhere else'
    );
});

test('the original transport error is preserved as `cause` for logs', async () => {
    let caught: Error | undefined;
    try {
        await drain(streamChat(ctx('http://127.0.0.1:59999'), [{ role: 'user', content: 'hi' }], 'm'));
    } catch (e) {
        caught = e as Error;
    }

    // Rewriting the user-facing string must not destroy the diagnosis: the stack/errno the
    // original carried is what a maintainer needs out of a bug report.
    assert.ok(caught!.cause, 'cause must be retained');
    assert.equal((caught!.cause as Error).message, 'fetch failed');
});

test('an aborted request still raises AbortError, not the connection message', async () => {
    // Regression guard for the P1-3/P1-4 abort plumbing: Stop must stay distinguishable
    // from a connection failure, because SidebarProvider branches on `name === AbortError`
    // to post `cancelled` instead of `error`.
    const controller = new AbortController();
    controller.abort();

    let caught: Error | undefined;
    try {
        await drain(streamChat(ctx('http://127.0.0.1:59999'), [{ role: 'user', content: 'hi' }], 'm', controller.signal));
    } catch (e) {
        caught = e as Error;
    }

    assert.ok(caught, 'an aborted request must raise');
    assert.equal(caught!.name, 'AbortError', 'abort must not be rewritten into the connection message');
});
