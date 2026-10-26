import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { QueryDispatcher } from '../../query/queryDispatcher';
import { ConversationHistory } from '../../query/conversationHistory';
import { EvidenceAnswerSynthesizer } from '../../query/evidenceAnswerSynthesizer';
import { RepositoryContext } from '../../context/repositoryContext';
import { ExecutionPlan } from '../../query/executionPlanner';
import { EvidenceQueryTelemetrySnapshot } from '../../query/evidenceQueryTelemetry';
import { validateEvidenceContracts } from '../../evaluation/canonicalValidation';

/**
 * Ledger #26: QueryDispatcher.query() reports its evidence pipeline through telemetrySink, but
 * explainSelection() never called it, so validateEvidenceContracts() flagged "Evidence telemetry
 * was not produced" for every selection-path eval question even when retrieval returned real,
 * cited evidence. Drives the REAL explainSelection() generator with a real AnswerGate; only the
 * planner, the retrieval orchestrator (returning contract-shaped evidence) and the model call
 * are stubbed.
 */

const SELECTION = {
    file: 'lib/helpers/combineURLs.js',
    text: "export default function combineURLs(baseURL, relativeURL) {\n  return relativeURL ? baseURL.replace(/\\/?\\/$/, '') + '/' + relativeURL.replace(/^\\/+/, '') : baseURL;\n}",
    startLine: 0,
    endLine: 2
};

function stubContext(dir: string): RepositoryContext {
    const noop = () => undefined;
    return {
        workspaceRoot: dir,
        repoguideDataDir: dir,
        getConfig: (_key: string, defaultValue?: unknown) => defaultValue as any,
        asRelativePath: (p: string) => p,
        logger: {
            appendLine: noop, debug: noop, info: noop, warn: noop, error: noop, stageStart: noop,
            stageProgress: noop, stageComplete: noop, stageFailed: noop, artifactWritten: noop,
            queryLog: noop, repairLog: noop
        } as any,
        notifyInfo: noop,
        notifyWarning: noop,
        notifyError: noop
    };
}

function explainPlan(question: string): ExecutionPlan {
    return {
        planId: 'plan-explain-1',
        requestId: 'req-explain-1',
        query: question,
        category: 'explain_selection' as any,
        intent: {} as any,
        complexity: { score: 0, reasons: [] } as any,
        strategy: {} as any,
        retrievalPlan: { providerIds: ['symbol_index'] } as any,
        intelligencePlan: {} as any,
        evidenceRequirements: [],
        verificationPlan: { requireAnswerGate: true, checkNumericClaims: true, checkQuotedStrings: true, checkFilePaths: true } as any,
        confidencePolicy: {} as any,
        freshnessPolicy: {} as any,
        failurePolicy: {} as any,
        diagnostics: [],
        metadata: { planner: 'regex' } as any,
        evidencePlan: {
            originalQuery: question, normalizedQuery: '', queryType: 'unknown', requiredEvidence: [],
            symbolHints: ['combineURLs'], fileHints: [], phrases: [], factTypes: [], unitTypes: [],
            fileScope: 'both', retrievalStrategy: 'exact_match', mustExcludeRoles: [], diagnostics: [],
            confidence_mode: 'exact'
        }
    };
}

/** One evidence item in the normalized shape every real provider emits. */
function realEvidenceItem() {
    return {
        id: 'lib/helpers/combineURLs.js::combineURLs::function::1',
        file: SELECTION.file,
        startLine: 1,
        endLine: 3,
        role: 'implementation',
        symbol: 'combineURLs',
        type: 'function',
        content: SELECTION.text,
        retrieval_signal: 'symbol_match',
        score: 1,
        confidence: 1,
        extractionMethod: 'tree-sitter',
        providerId: 'symbol_index',
        evidenceType: 'code_unit',
        provenance: { providerId: 'symbol_index', sourceType: 'logical_unit' },
        canonicalSource: { file: SELECTION.file, startLine: 1, endLine: 3 },
        freshness: { status: 'fresh' }
    } as any;
}

function makeDispatcher(dir: string, sink: (t: EvidenceQueryTelemetrySnapshot) => void): QueryDispatcher {
    const item = realEvidenceItem();
    const retrievalOrchestrator = {
        execute: async (plan: ExecutionPlan) => ({
            planId: plan.planId,
            items: [item],
            providerResults: [{ providerId: 'symbol_index', status: 'success', items: [item], diagnostics: [], metadata: { latencyMs: 1 } }],
            gaps: [],
            coverage: {} as any,
            diagnostics: [],
            metadata: { latencyMs: 1, providersInvoked: ['symbol_index'], providersSkipped: [], providersFailed: [], providerTimings: [] }
        })
    } as any;
    return new QueryDispatcher(
        new ConversationHistory(),
        { unitStore: {} as any, factStore: undefined as any, bm25Store: {} as any },
        stubContext(dir),
        {
            executionPlanner: { plan: async (request: { query: string }) => explainPlan(request.query) } as any,
            retrievalOrchestrator,
            client: 'internal',
            telemetrySink: sink
        }
    );
}

async function runExplain(draft: string): Promise<{ snapshots: EvidenceQueryTelemetrySnapshot[]; tokens: string[] }> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'explain-telemetry-'));
    const original = EvidenceAnswerSynthesizer.prototype.synthesizeExplainSelection;
    EvidenceAnswerSynthesizer.prototype.synthesizeExplainSelection = async () => draft;
    const snapshots: EvidenceQueryTelemetrySnapshot[] = [];
    try {
        const dispatcher = makeDispatcher(dir, s => snapshots.push(s));
        const tokens: string[] = [];
        for await (const t of dispatcher.explainSelection(
            SELECTION.file, SELECTION.text, SELECTION.startLine, SELECTION.endLine, 'javascript', undefined, 'What does combineURLs do?'
        )) {
            tokens.push(t);
        }
        return { snapshots, tokens };
    } finally {
        EvidenceAnswerSynthesizer.prototype.synthesizeExplainSelection = original;
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

test('explainSelection emits ONE evidence telemetry snapshot, and it passes contract validation with real evidence', async () => {
    const { snapshots } = await runExplain('`combineURLs` joins a base URL and a relative URL, trimming the slashes between them.');

    assert.equal(snapshots.length, 1, 'exactly one snapshot per explainSelection call');
    const [telemetry] = snapshots;
    assert.equal(telemetry.question, 'What does combineURLs do?');
    assert.equal(telemetry.executionPlan?.planId, 'plan-explain-1');
    assert.equal(telemetry.retrievalResult?.items.length, 1);
    assert.equal(telemetry.packet?.items[0]?.file, SELECTION.file, 'the packet must carry the real retrieved evidence');
    assert.ok(telemetry.synthesizedAnswer?.includes('combineURLs'));
    assert.ok(telemetry.answerGate, 'the gate result must be recorded');
    for (const stage of ['planningMs', 'retrievalMs', 'packetMs', 'synthesisMs', 'answerGateMs', 'totalMs'] as const) {
        assert.equal(typeof telemetry.timings[stage], 'number', `${stage} must be timed`);
    }

    const contractValidation = validateEvidenceContracts(telemetry);
    assert.deepEqual(contractValidation.violations, []);
    assert.equal(contractValidation.passed, true);
});

test('telemetry is emitted on a gate-BLOCKED explanation too, before the withheld answer', async () => {
    const { snapshots, tokens } = await runExplain('It returns "definitelyNotInEvidenceAnywhere987" from src/made/up/path.ts.');
    assert.equal(snapshots.length, 1);
    assert.equal(snapshots[0].answerGate?.outcome, 'block', 'this draft must actually be blocked for the test to mean anything');
    assert.ok(tokens.some(t => /could not verify|don't have enough evidence/i.test(t)));
    assert.equal(validateEvidenceContracts(snapshots[0]).passed, true);
});
