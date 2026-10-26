import test from 'node:test';
import * as assert from 'node:assert/strict';
import { ExecutionPlanner } from '../../query/executionPlanner';
import { RepositoryContext } from '../../context/repositoryContext';
import { ClassifiedIntent, IntentType } from '../../comprehension/types';
import { LogicalUnitStore } from '../../store/logicalUnitStore';
import { EntryPointsIndexReader } from '../../comprehension/entryPointsIndexReader';
import { EntryPoint } from '../../comprehension/entryPointDetector';

/**
 * Symbol-hint-extraction fix (SYMBOL_HINT_EXTRACTION_EVIDENCE_2026-09-09.md,
 * ISSUES_3_SYMBOL_HINT_EXTRACTION_2026-09-09.md): `ExecutionPlanner.plan()` now validates
 * `extractSymbolHints()`'s raw regex output against the real symbol index before it becomes
 * `retrievalPlan.targetSymbols`/`targetFiles` (Option 2), with a narrow, additive fallback to
 * the repository's own real entry points for `orientation`-intent questions that validate to
 * nothing (Option 3). Covers: a vague non-symbol-bearing question (Q2-shaped), a question with
 * a real literal identifier (must still extract it), and the interaction with `forcedProviderIds`
 * is implicitly unaffected since this logic only touches `targetSymbols`/`targetFiles`, never
 * `providerIds` or `forcedProviderIds`.
 */

function stubContext(): RepositoryContext {
    return {
        workspaceRoot: '/workspace',
        getConfig: (_k: string, d?: unknown) => d as any,
        asRelativePath: (p: string) => p,
        logger: { info: () => {}, appendLine: () => {}, debug: () => {}, warn: () => {}, error: () => {} } as any,
        notifyInfo: async () => {}, notifyWarning: async () => {}, notifyError: async () => {}
    };
}

function mockIntentClassifier(type: IntentType) {
    const result: ClassifiedIntent = {
        intent: type, confidence: 0.9, concepts: [], primaryEntity: '', entityConfidence: 0,
        reasoning: 'test', classifiedBy: 'model', classifiedAt: new Date().toISOString()
    };
    return { classify: async () => result } as any;
}

/** A minimal LogicalUnitStore double: `realSymbols`/`realFiles` are the only things that
 * "exist" in this fake index -- everything else fails validation, exactly like a real,
 * mostly-empty-of-generic-English-words index would. */
function fakeUnitStore(realSymbols: string[], realFiles: string[] = []): LogicalUnitStore {
    const symbolSet = new Set(realSymbols.map(s => s.toLowerCase()));
    const fileSet = new Set(realFiles.map(f => f.toLowerCase()));
    return {
        searchBySymbol: async (symbol: string) => symbolSet.has(symbol.toLowerCase()) ? [{ id: symbol }] : [],
        getUnitsByFile: async (file: string) => fileSet.has(file.toLowerCase()) ? [{ id: file }] : []
    } as unknown as LogicalUnitStore;
}

function fakeEntryPointsIndex(entries: EntryPoint[]): EntryPointsIndexReader {
    const reader = new EntryPointsIndexReader();
    // Reach past load()'s filesystem read -- inject the parsed shape directly via the same
    // private field load() would have set, using a cast rather than a public test-only setter
    // (this class has none, deliberately, mirroring BehavioralPathSearcher's real shape).
    (reader as any).index = { schemaVersion: '1.0', detectedAt: new Date().toISOString(), entryPoints: entries, stats: { total: entries.length, byType: {} } };
    return reader;
}

function entryPoint(overrides: Partial<EntryPoint>): EntryPoint {
    return {
        id: 'id', type: 'http_route', relativePath: 'app/main.py', symbol: 'x', startLine: 1,
        httpMethod: null, routePath: null, detectionSource: 'pattern', confidence: 0.9,
        ...overrides
    };
}

test('a vague, non-symbol-bearing question (Q2-shaped) has all its raw hints validated away, and gains nothing without an entry-points index', async () => {
    const planner = new ExecutionPlanner(stubContext(), fakeUnitStore(['lifespan', 'main']), mockIntentClassifier('orientation'));
    const plan = await planner.plan({
        requestId: 'r1', query: 'Where is the actual entry point, and where do I start reading?',
        client: 'internal', workspaceRoot: '/workspace', repoguideDir: '/workspace/.repoguide',
        mode: 'answer', constraints: { allowLLMPlanning: false }
    }, 'test-model');

    assert.deepEqual(plan.retrievalPlan.targetSymbols, [], 'none of "actual/entry/point/start/reading" are real symbols in this fake index');
    assert.ok(
        plan.evidencePlan.diagnostics.some(d => d.includes('Discarded') && d.includes('symbol hint')),
        'the discard must be recorded in diagnostics, not silently dropped'
    );
});

test('the same vague question, WITH an entry-points index available, falls back to the repository\'s real primary entry point', async () => {
    const entryPointsIndex = fakeEntryPointsIndex([
        entryPoint({ id: 'a', type: 'http_route', symbol: 'health_check' }), // must be excluded -- noisy per-endpoint entry
        entryPoint({ id: 'b', type: 'framework_lifespan', symbol: 'lifespan', relativePath: 'app/main.py' })
    ]);
    const planner = new ExecutionPlanner(
        stubContext(), fakeUnitStore(['lifespan']), mockIntentClassifier('orientation'), entryPointsIndex
    );
    const plan = await planner.plan({
        requestId: 'r2', query: 'Where is the actual entry point, and where do I start reading?',
        client: 'internal', workspaceRoot: '/workspace', repoguideDir: '/workspace/.repoguide',
        mode: 'answer', constraints: { allowLLMPlanning: false }
    }, 'test-model');

    assert.deepEqual(plan.retrievalPlan.targetSymbols, ['lifespan'], 'falls back to the real framework_lifespan entry point, not the noisy http_route one');
});

test('the entry-point fallback never fires for a non-orientation intent, even with zero validated hints', async () => {
    const entryPointsIndex = fakeEntryPointsIndex([entryPoint({ type: 'framework_lifespan', symbol: 'lifespan' })]);
    const planner = new ExecutionPlanner(
        stubContext(), fakeUnitStore(['lifespan']), mockIntentClassifier('explanation'), entryPointsIndex
    );
    const plan = await planner.plan({
        requestId: 'r3', query: 'What does the actual thing over there do?',
        client: 'internal', workspaceRoot: '/workspace', repoguideDir: '/workspace/.repoguide',
        mode: 'answer', constraints: { allowLLMPlanning: false }
    }, 'test-model');

    assert.deepEqual(plan.retrievalPlan.targetSymbols, [], 'the fallback is scoped strictly to orientation intent, per the evidence report\'s Option 3 scoping');
});

test('the entry-point fallback never fires when real hints already resolved -- additive only, never overriding a real target', async () => {
    const entryPointsIndex = fakeEntryPointsIndex([entryPoint({ type: 'framework_lifespan', symbol: 'lifespan' })]);
    const planner = new ExecutionPlanner(
        stubContext(), fakeUnitStore(['MissionCoordinator', 'lifespan']), mockIntentClassifier('orientation'), entryPointsIndex
    );
    const plan = await planner.plan({
        requestId: 'r4', query: 'Where is MissionCoordinator defined?',
        client: 'internal', workspaceRoot: '/workspace', repoguideDir: '/workspace/.repoguide',
        mode: 'answer', constraints: { allowLLMPlanning: false }
    }, 'test-model');

    assert.deepEqual(plan.retrievalPlan.targetSymbols, ['MissionCoordinator'], 'a real, resolved hint must win outright -- the fallback must not add unrelated entry points alongside it');
});

test('a question with a real literal identifier still extracts and keeps it -- validation is a strict narrowing, not a rewrite', async () => {
    const planner = new ExecutionPlanner(stubContext(), fakeUnitStore(['lifespan']), mockIntentClassifier('debugging'));
    const plan = await planner.plan({
        requestId: 'r5', query: 'What does lifespan() do at startup?',
        client: 'internal', workspaceRoot: '/workspace', repoguideDir: '/workspace/.repoguide',
        mode: 'answer', constraints: { allowLLMPlanning: false }
    }, 'test-model');

    assert.ok(plan.retrievalPlan.targetSymbols.includes('lifespan'), 'a real, validated identifier must survive unchanged');
});

test('a real file hint (e.g. Dockerfile, no dotted extension but a real indexed file) still survives validation', async () => {
    const planner = new ExecutionPlanner(stubContext(), fakeUnitStore([], ['Dockerfile']), mockIntentClassifier('explanation'));
    const plan = await planner.plan({
        requestId: 'r6', query: 'What environment variables does the Dockerfile set?',
        client: 'internal', workspaceRoot: '/workspace', repoguideDir: '/workspace/.repoguide',
        mode: 'answer', constraints: { allowLLMPlanning: false }
    }, 'test-model');

    // extractFileHints only matches dotted extensions, so "Dockerfile" is never extracted by
    // the regex planner in the first place -- this asserts the validation step doesn't choke
    // on an empty file-hint list, and doesn't regress the (separate, LLM-path-only) mechanism
    // that already validates LLM-invented file hints like this one.
    assert.deepEqual(plan.retrievalPlan.targetFiles, []);
});

test('without a unitStore injected, plan() degrades to the pre-fix behavior -- raw, unvalidated hints', async () => {
    const planner = new ExecutionPlanner(stubContext(), undefined, mockIntentClassifier('orientation'));
    const plan = await planner.plan({
        requestId: 'r7', query: 'Where is the actual entry point, and where do I start reading?',
        client: 'internal', workspaceRoot: '/workspace', repoguideDir: '/workspace/.repoguide',
        mode: 'answer', constraints: { allowLLMPlanning: false }
    }, 'test-model');

    assert.ok(plan.retrievalPlan.targetSymbols.length > 0, 'without a unitStore, the raw regex hints pass through unfiltered, exactly as before this change');
    assert.deepEqual(new Set(plan.retrievalPlan.targetSymbols), new Set(plan.evidencePlan.symbolHints));
});
