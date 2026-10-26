import test from 'node:test';
import * as assert from 'node:assert/strict';
import { ComprehensionQAGenerator } from '../cache/comprehensionQAGenerator';

/**
 * No test previously existed for ComprehensionQAGenerator at all (confirmed by search before
 * writing this -- same gap as QAGenerator's, per docs/engineering-log/
 * ALL_8_ISSUES_EVIDENCE_2026-09-06.md #7). Covers the one thing issue #7's fix actually
 * changed: which model name and which options land in the real Ollama request body.
 *
 * `generateQuestionsFromModel` is private; accessed via `as any` deliberately rather than
 * exporting it, since its only reason to exist as a separate method is internal decomposition,
 * not a public contract. The constructor's other dependencies (ComprehensionEngine, QACache,
 * FeedbackHandler, IdleDetector, RepositoryContext) are never touched by this method, so dummy
 * stubs are enough -- this test is intentionally narrow, not a full generateAll() integration
 * test.
 */

function dummyContext(): any {
    return { logger: { appendLine: () => {}, info: () => {}, warn: () => {}, error: () => {} } };
}

function withEnv(vars: Record<string, string | undefined>, fn: () => Promise<void>): Promise<void> {
    const previous: Record<string, string | undefined> = {};
    for (const key of Object.keys(vars)) {
        previous[key] = process.env[key];
        if (vars[key] === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = vars[key];
        }
    }
    return fn().finally(() => {
        for (const key of Object.keys(previous)) {
            if (previous[key] === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = previous[key];
            }
        }
    });
}

function makeGenerator(): ComprehensionQAGenerator {
    return new ComprehensionQAGenerator(
        {} as any, // comprehensionEngine -- untouched by generateQuestionsFromModel
        {} as any, // cache
        {} as any, // feedbackHandler
        'http://localhost:11434',
        {} as any, // idleDetector
        dummyContext()
    );
}

test('generateQuestionsFromModel sends qaGenerationModel (not inferenceModel) as the request model', async () => {
    await withEnv({ REPOGUIDE_QA_GENERATION_MODEL: undefined, REPOGUIDE_PLANNING_MODEL: undefined, REPOGUIDE_INFERENCE_MODEL: 'qwen2.5-coder:14b' }, async () => {
        let capturedBody: any = null;
        const originalFetch = global.fetch;
        global.fetch = (async (_url: any, init: any) => {
            capturedBody = JSON.parse(init.body);
            return { ok: true, json: async () => ({ response: '[]' }) } as any;
        }) as typeof fetch;

        try {
            const generator = makeGenerator();
            await (generator as any).generateQuestionsFromModel('purpose', 'arch', [], 'summary', 'flow', 3);
        } finally {
            global.fetch = originalFetch;
        }

        assert.ok(capturedBody, 'fetch was never called');
        // Unset qaGenerationModel/planningModel -> both resolve to the FAST_PROFILE default
        // (qwen2.5-coder:3b), which must NOT equal the inferenceModel override set above.
        assert.equal(capturedBody.model, 'qwen2.5-coder:3b');
        assert.notEqual(capturedBody.model, 'qwen2.5-coder:14b',
            'must not silently use inferenceModel -- that was the original bug (issue #7)');
    });
});

test('generateQuestionsFromModel honors an explicit REPOGUIDE_QA_GENERATION_MODEL override', async () => {
    await withEnv({ REPOGUIDE_QA_GENERATION_MODEL: 'custom-qa-model' }, async () => {
        let capturedBody: any = null;
        const originalFetch = global.fetch;
        global.fetch = (async (_url: any, init: any) => {
            capturedBody = JSON.parse(init.body);
            return { ok: true, json: async () => ({ response: '[]' }) } as any;
        }) as typeof fetch;

        try {
            const generator = makeGenerator();
            await (generator as any).generateQuestionsFromModel('purpose', 'arch', [], 'summary', 'flow', 3);
        } finally {
            global.fetch = originalFetch;
        }

        assert.ok(capturedBody);
        assert.equal(capturedBody.model, 'custom-qa-model');
    });
});

test('generateQuestionsFromModel requests CPU-only options (num_gpu: 0), matching the planning tier, not the GPU-resident inference tier', async () => {
    await withEnv({ REPOGUIDE_QA_GENERATION_MODEL: undefined, REPOGUIDE_PLANNING_MODEL: undefined }, async () => {
        let capturedBody: any = null;
        const originalFetch = global.fetch;
        global.fetch = (async (_url: any, init: any) => {
            capturedBody = JSON.parse(init.body);
            return { ok: true, json: async () => ({ response: '[]' }) } as any;
        }) as typeof fetch;

        try {
            const generator = makeGenerator();
            await (generator as any).generateQuestionsFromModel('purpose', 'arch', [], 'summary', 'flow', 3);
        } finally {
            global.fetch = originalFetch;
        }

        assert.ok(capturedBody);
        // This is the option that actually delivers the measured contention improvement
        // (docs/engineering-log/ISSUES_1_3_7_INVESTIGATION_2026-09-06.md): background traffic
        // on num_gpu:0 added ~0.4s to a concurrent interactive query versus ~15.6s on num_gpu:99.
        assert.equal(capturedBody.options.num_gpu, 0,
            'background generation must stay CPU-only to avoid GPU contention with interactive queries');
    });
});
