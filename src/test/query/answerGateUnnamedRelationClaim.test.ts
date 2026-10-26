import test from 'node:test';
import assert from 'node:assert/strict';
import { AnswerGate } from '../../query/answerGate';
import { EvidencePacket, EvidenceItem } from '../../query/evidencePacket';
import { EvidencePlan } from '../../query/evidencePlanTypes';
import { FunctionCallGraph, FunctionNode, FunctionEdge } from '../../comprehension/types';

/**
 * End-to-end reproduction of ledger #12's unnamed relation-claim check (gate 6c2) through
 * `AnswerGate.verify()`, using the same real sqshq/sampler ground truth as
 * `callGraphRelationVerifier.test.ts` (`data/item.go`, verified live 2026-09-16): `nextValue`
 * never calls `transform` -- this is `sm_bool_3`'s exact fabrication
 * (`REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §10.2), which the gate previously passed at
 * `high` confidence because every existing check only verifies EXISTENCE, never whether an
 * asserted relationship between two named symbols is real.
 */

function basePlan(): EvidencePlan {
    return {
        originalQuery: 'q', normalizedQuery: 'q', queryType: 'architecture' as any, requiredEvidence: [],
        symbolHints: [], fileHints: [], factTypes: [], unitTypes: [], fileScope: 'workspace' as any,
        retrievalStrategy: 'hybrid' as any, mustExcludeRoles: [], diagnostics: [], confidence_mode: 'exact'
    };
}

function item(overrides: Partial<EvidenceItem>): EvidenceItem {
    return {
        id: 'item-1', file: '', startLine: 1, endLine: 1, role: 'implementation', type: 'snippet',
        content: '', retrieval_signal: 'test', score: 1, confidence: 1, extractionMethod: 'heuristic',
        ...overrides
    };
}

function baselineItems(): EvidenceItem[] {
    return [item({ id: 'baseline-1' }), item({ id: 'baseline-2' }), item({ id: 'baseline-3' })];
}

function packet(items: EvidenceItem[]): EvidencePacket {
    return {
        query: 'q', plan: basePlan(), items: [...items, ...baselineItems()], facts: [],
        coverage: [], gaps: [], diagnostics: [], coverageScore: 1, matchedEvidenceTypes: []
    };
}

function node(overrides: Partial<FunctionNode> & { id: string; functionName: string }): FunctionNode {
    return {
        filePath: 'data/item.go', startLine: 1, endLine: 10, isExported: false, isEntryPoint: false,
        outboundCalls: [], inboundCalls: [], callCount: 0, importance: 0,
        ...overrides
    };
}

function edge(from: string, to: string): FunctionEdge {
    return { from, to, callLine: 1, callExpression: `${to}()`, isResolved: true };
}

function graphOf(nodes: FunctionNode[], edges: FunctionEdge[]): FunctionCallGraph {
    const nodeMap: Record<string, FunctionNode> = {};
    for (const n of nodes) { nodeMap[n.id] = n; }
    return { version: 'call_graph_v1', generatedAt: new Date().toISOString(), projectRoot: '/repo', nodes: nodeMap, edges, entryPoints: [], unresolvedCalls: [] };
}

/** Real sampler data/item.go shape: nextValue really calls execute and initInteractiveShell,
 *  never transform (transform is only reachable from the two interactive-shell paths). */
function samplerItemGraph(): FunctionCallGraph {
    const nextValue = node({ id: 'data/item.go::Item.nextValue', functionName: 'nextValue', className: 'Item' });
    const initShell = node({ id: 'data/item.go::Item.initInteractiveShell', functionName: 'initInteractiveShell', className: 'Item' });
    const transform = node({ id: 'data/item.go::Item.transform', functionName: 'transform', className: 'Item' });
    const basicRun = node({ id: 'data/int_basic.go::BasicInteractiveShell.run', functionName: 'run', className: 'BasicInteractiveShell', filePath: 'data/int_basic.go' });
    return graphOf(
        [nextValue, initShell, transform, basicRun],
        [edge(nextValue.id, initShell.id), edge(basicRun.id, transform.id)]
    );
}

function callGraphItem(id: string, content: string): EvidenceItem {
    return item({ id, file: 'data/item.go', content });
}

// --- sm_bool_3 reproduction ----------------------------------------------------------------

test('sm_bool_3 reproduction: "nextValue calls transform" now downgrades instead of passing at high confidence', () => {
    const gate = new AnswerGate();
    const answer = 'Yes, `transform` runs on every sampled value because `nextValue` calls `transform` before the value is emitted.';
    const pkt = packet([callGraphItem('nv', 'func (i *Item) nextValue(variables []string) (string, error) { ... }')]);
    const result = gate.verify(answer, pkt, undefined, undefined, undefined, undefined, undefined, samplerItemGraph());

    assert.notEqual(result.outcome, 'pass', 'must no longer pass silently at high confidence');
    assert.notEqual(result.outcome, 'block', 'one-sided design: a missing edge must never block');
    assert.equal(result.outcome, 'revise');
    assert.ok(
        result.unsupported_claims.some(c => c.includes('nextValue') && c.includes('transform')),
        `expected an unsupported-claim entry naming nextValue/transform, got: ${JSON.stringify(result.unsupported_claims)}`
    );
    assert.ok(result.finalAnswer.includes('nextValue'), 'the caveat prepended to the answer must name the specific unconfirmed call');
});

// --- real, correct claim: must not be downgraded --------------------------------------------

test('a real, correct unnamed relation claim (nextValue calls initInteractiveShell) is not downgraded', () => {
    const gate = new AnswerGate();
    const answer = 'Before running the script, `nextValue` calls `initInteractiveShell` to set up the shell if one is needed.';
    const pkt = packet([callGraphItem('nv', 'func (i *Item) nextValue(variables []string) (string, error) { ... }')]);
    const result = gate.verify(answer, pkt, undefined, undefined, undefined, undefined, undefined, samplerItemGraph());

    assert.notEqual(result.outcome, 'block');
    assert.ok(
        !result.unsupported_claims.some(c => c.includes('nextValue') && c.includes('initInteractiveShell')),
        `a real edge must not be reported as unconfirmed, got: ${JSON.stringify(result.unsupported_claims)}`
    );
});

// --- ambiguous symbol: skipped, not guessed at ----------------------------------------------

test('an ambiguous symbol name is skipped -- no caveat, no downgrade from this check', () => {
    const gate = new AnswerGate();
    // "run" only exists on BasicInteractiveShell in this fixture, so add a second "run" node to
    // make it genuinely ambiguous for this test.
    const graph = samplerItemGraph();
    graph.nodes['data/other.go::Other.run'] = node({ id: 'data/other.go::Other.run', functionName: 'run', className: 'Other', filePath: 'data/other.go' });
    const answer = '`nextValue` calls `run` internally to execute the configured script.';
    const pkt = packet([callGraphItem('nv', 'func (i *Item) nextValue(variables []string) (string, error) { ... }')]);
    const result = gate.verify(answer, pkt, undefined, undefined, undefined, undefined, undefined, graph);

    assert.ok(
        !result.unsupported_claims.some(c => c.includes('nextValue') && c.includes('run')),
        `an ambiguous callee must be skipped, not flagged, got: ${JSON.stringify(result.unsupported_claims)}`
    );
});

// --- framework-wiring validation case (a real relationship the call graph cannot see) --------

test('framework-wiring case (app.add_middleware(ObservabilityMiddleware) shape): downgrades with an honest caveat, never silently asserts the call does not exist', () => {
    const gate = new AnswerGate();
    const configureApp = node({ id: 'app/main.py::configureApp', functionName: 'configureApp', filePath: 'app/main.py' });
    const middleware = node({ id: 'app/middleware/observability.py::ObservabilityMiddleware', functionName: 'ObservabilityMiddleware', filePath: 'app/middleware/observability.py' });
    const graph = graphOf([configureApp, middleware], []); // no edge -- passed as a value, never literally invoked
    const answer = 'Request tracing is enabled because `configureApp` calls `ObservabilityMiddleware` during startup.';
    const pkt = packet([item({ id: 'ca', file: 'app/main.py', content: 'def configureApp(app):\n    app.add_middleware(ObservabilityMiddleware)\n' })]);
    const result = gate.verify(answer, pkt, undefined, undefined, undefined, undefined, undefined, graph);

    assert.notEqual(result.outcome, 'block', 'a real, graph-invisible relationship must never be treated as refuted');
    assert.equal(result.outcome, 'revise', 'it should still downgrade -- one-sided means uncertain, not silently passed');
    const caveat = result.finalAnswer.slice(0, 400);
    assert.ok(caveat.includes('could not confirm'), `caveat must read as uncertainty, not refutation: ${caveat}`);
    assert.ok(!/does not exist|is fabricated|never (?:calls|happens)/i.test(caveat), `caveat must not assert the call is false: ${caveat}`);
});

// --- corpus-scan validation: sm_orient_2's shape (§10.2, graded fully correct) ---------------
// "Exact 9-step main() sequence" -- a multi-step flow description is exactly the shape this
// check targets, so it is the sampler answer most likely to trip a false positive. The real
// call chain below (main.go, verified live 2026-09-16) is genuine sqshq/sampler structure, not
// invented: main really does reach `startAll`, which really does call `NewComponent`, `NewItems`
// and `NewSampler` while building each configured chart.

function samplerMainFlowGraph(): FunctionCallGraph {
    const main = node({ id: 'main.go::main', functionName: 'main', filePath: 'main.go' });
    const startAll = node({ id: 'main.go::Starter.startAll', functionName: 'startAll', className: 'Starter', filePath: 'main.go' });
    const start = node({ id: 'main.go::Starter.start', functionName: 'start', className: 'Starter', filePath: 'main.go' });
    const newComponent = node({ id: 'component/component.go::NewComponent', functionName: 'NewComponent', filePath: 'component/component.go' });
    const newItems = node({ id: 'data/item.go::NewItems', functionName: 'NewItems', filePath: 'data/item.go' });
    const newSampler = node({ id: 'data/sampler.go::NewSampler', functionName: 'NewSampler', filePath: 'data/sampler.go' });
    return graphOf(
        [main, startAll, start, newComponent, newItems, newSampler],
        [
            edge(main.id, startAll.id),
            edge(startAll.id, start.id),
            edge(start.id, newComponent.id),
            edge(start.id, newItems.id),
            edge(start.id, newSampler.id)
        ]
    );
}

test('corpus scan (sm_orient_2 shape): a real, fully-correct multi-step startup description produces zero downgrades', () => {
    const gate = new AnswerGate();
    const answer = [
        '`main` calls `startAll` to build every configured component.',
        '`startAll` calls `start` once for each chart.',
        '`start` calls `NewComponent` to wrap the drawable widget.',
        '`start` also calls `NewItems` to build the sampled items.',
        '`start` finally calls `NewSampler` to begin the sampling loop.'
    ].join(' ');
    const pkt = packet([item({ id: 'main', file: 'main.go', content: 'func main() { ... }' })]);
    const result = gate.verify(answer, pkt, undefined, undefined, undefined, undefined, undefined, samplerMainFlowGraph());

    assert.notEqual(result.outcome, 'block');
    assert.deepEqual(
        result.unsupported_claims.filter(c => c.includes('call graph does not confirm')),
        [],
        `a real, fully-correct 5-step call chain must produce zero unnamed-relation downgrades, got: ${JSON.stringify(result.unsupported_claims)}`
    );
});

// --- backward compatibility: existing callers that never pass a call graph are unaffected ----

test('backward compatible: a caller that omits the call graph argument entirely sees no change from this check', () => {
    const gate = new AnswerGate();
    const answer = 'Yes, `transform` runs on every sampled value because `nextValue` calls `transform` before the value is emitted.';
    const pkt = packet([callGraphItem('nv', 'func (i *Item) nextValue(variables []string) (string, error) { ... }')]);
    const result = gate.verify(answer, pkt, undefined, undefined); // no callGraph argument at all
    assert.ok(
        !result.unsupported_claims.some(c => c.includes('call graph does not confirm')),
        'check 6c2 must not run at all when no call graph is supplied, matching every pre-existing call site before this change'
    );
});

// --- Ruby-shaped case: no call graph available for the repo (graph explicitly null) ----------

test('a repo with no call graph functions (graph explicitly null, e.g. Ruby) never downgrades from this check', () => {
    const gate = new AnswerGate();
    const answer = '`check_enabled?` calls `developer_env?` to decide whether to skip the check.';
    const pkt = packet([item({ id: 'sm', file: 'lib/strong_migrations.rb', content: 'def self.check_enabled?\nend' })]);
    const result = gate.verify(answer, pkt, undefined, undefined, undefined, undefined, undefined, null);
    assert.ok(
        !result.unsupported_claims.some(c => c.includes('call graph does not confirm')),
        'no graph for this repo means every claim is skipped, never downgraded'
    );
});
