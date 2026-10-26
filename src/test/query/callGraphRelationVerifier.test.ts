import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateUnnamedRelationClaims, verifyUnnamedRelationClaims } from '../../query/callGraphRelationVerifier';
import { FunctionCallGraph, FunctionNode, FunctionEdge } from '../../comprehension/types';

/**
 * Ledger #12's unnamed half, graph-lookup layer. Node/edge shapes below mirror real
 * `CallGraphBuilderV2` output (`functionNodeExtractor.ts` builds ids as
 * `${filePath}::${functionName}` or `${filePath}::${className}.${functionName}`;
 * `edgeResolver.ts`'s edges reference those same ids as `from`/`to`).
 *
 * The `nextValue`/`transform` case is REAL sqshq/sampler ground truth (`data/item.go`, verified
 * live 2026-09-16): `nextValue` calls `i.execute`, `i.basicShell.execute()` and
 * `i.ptyShell.execute()` -- never `transform`. `transform` is called only from
 * `data/int_basic.go` and `data/int_pty.go` (the two interactive-shell paths). This is
 * `sm_bool_3`'s exact failure: the model claimed "`nextValue` calls `transform`," which is
 * false, but a missing edge for it must downgrade, not silently pass and not block.
 */

function node(overrides: Partial<FunctionNode> & { id: string; functionName: string }): FunctionNode {
    return {
        filePath: 'data/item.go',
        startLine: 1,
        endLine: 10,
        isExported: false,
        isEntryPoint: false,
        outboundCalls: [],
        inboundCalls: [],
        callCount: 0,
        importance: 0,
        ...overrides
    };
}

function edge(from: string, to: string): FunctionEdge {
    return { from, to, callLine: 1, callExpression: `${to}()`, isResolved: true };
}

function graphOf(nodes: FunctionNode[], edges: FunctionEdge[]): FunctionCallGraph {
    const nodeMap: Record<string, FunctionNode> = {};
    for (const n of nodes) {
        nodeMap[n.id] = n;
    }
    return {
        version: 'call_graph_v1',
        generatedAt: new Date().toISOString(),
        projectRoot: '/repo',
        nodes: nodeMap,
        edges,
        entryPoints: [],
        unresolvedCalls: []
    };
}

/** The real sampler shape: nextValue/execute/transform all defined on `*Item` in
 *  data/item.go, but nextValue's real outbound edges never reach transform. */
function samplerItemGraph(): FunctionCallGraph {
    const nextValue = node({ id: 'data/item.go::Item.nextValue', functionName: 'nextValue', className: 'Item' });
    const execute = node({ id: 'data/item.go::Item.execute', functionName: 'execute', className: 'Item' });
    const transform = node({ id: 'data/item.go::Item.transform', functionName: 'transform', className: 'Item' });
    const initShell = node({ id: 'data/item.go::Item.initInteractiveShell', functionName: 'initInteractiveShell', className: 'Item' });
    const basicExecute = node({ id: 'data/int_basic.go::BasicInteractiveShell.execute', functionName: 'execute', className: 'BasicInteractiveShell', filePath: 'data/int_basic.go' });
    const basicRun = node({ id: 'data/int_basic.go::BasicInteractiveShell.run', functionName: 'run', className: 'BasicInteractiveShell', filePath: 'data/int_basic.go' });
    return graphOf(
        [nextValue, execute, transform, initShell, basicExecute, basicRun],
        [
            edge(nextValue.id, execute.id),
            edge(nextValue.id, initShell.id),
            // transform is real, but only reachable from the interactive-shell path -- never from nextValue.
            edge(basicRun.id, transform.id)
        ]
    );
}

// --- supported (edge found) -------------------------------------------------------------------

test('supported: a real, unambiguous edge -- nextValue calls initInteractiveShell -- is confirmed, no action needed', () => {
    const answer = '`nextValue` calls `initInteractiveShell` before running the script.';
    const outcomes = evaluateUnnamedRelationClaims(answer, samplerItemGraph());
    assert.equal(outcomes.length, 1);
    assert.equal(outcomes[0].status, 'supported');
    assert.deepEqual(verifyUnnamedRelationClaims(answer, samplerItemGraph()), []);
});

// --- unconfirmed (both resolve, no edge) -- the sm_bool_3 reproduction ---------------------

test('unconfirmed: sm_bool_3 reproduction -- nextValue calls transform is claimed but no such edge exists', () => {
    const answer = 'The value is transformed on every sample because `nextValue` calls `transform` before returning.';
    const outcomes = evaluateUnnamedRelationClaims(answer, samplerItemGraph());
    assert.equal(outcomes.length, 1);
    assert.equal(outcomes[0].status, 'unconfirmed');
    const violations = verifyUnnamedRelationClaims(answer, samplerItemGraph());
    assert.equal(violations.length, 1);
    assert.equal(violations[0].symbolA, 'nextValue');
    assert.equal(violations[0].symbolB, 'transform');
});

test('unconfirmed never means refuted -- both nodes exist, they are just not connected', () => {
    // Sanity check that both symbols genuinely resolve (this is not secretly an "unresolved" skip).
    const graph = samplerItemGraph();
    const names = Object.values(graph.nodes).map(n => n.functionName);
    assert.ok(names.includes('nextValue') && names.includes('transform'));
});

// --- skipped (unresolved or ambiguous) ----------------------------------------------------

test('skipped: a symbol absent from the graph entirely is not enough to check either way', () => {
    const answer = '`nextValue` calls `totallyMadeUpFunction` somewhere in there.';
    const outcomes = evaluateUnnamedRelationClaims(answer, samplerItemGraph());
    assert.equal(outcomes.length, 1);
    assert.equal(outcomes[0].status, 'skipped');
    assert.deepEqual(verifyUnnamedRelationClaims(answer, samplerItemGraph()), []);
});

test('skipped: an ambiguous symbol name (matches multiple nodes) is not guessed at', () => {
    // execute is genuinely ambiguous in this fixture: Item.execute AND BasicInteractiveShell.execute.
    const answer = '`nextValue` calls `execute` first, then something else entirely.';
    const graph = samplerItemGraph();
    const executeNodes = Object.values(graph.nodes).filter(n => n.functionName === 'execute');
    assert.equal(executeNodes.length, 2, 'fixture sanity: execute must be ambiguous for this test to mean anything');
    const outcomes = evaluateUnnamedRelationClaims(answer, graph);
    assert.equal(outcomes.length, 1);
    assert.equal(outcomes[0].status, 'skipped', 'an ambiguous callee name must be skipped, not guessed at');
});

test('skipped: no call graph available for this repo (e.g. Ruby, which builds zero call-graph functions) never asserts anything', () => {
    const answer = '`nextValue` calls `transform` before returning.';
    const outcomes = evaluateUnnamedRelationClaims(answer, null);
    assert.equal(outcomes.length, 1);
    assert.equal(outcomes[0].status, 'skipped');
    assert.deepEqual(verifyUnnamedRelationClaims(answer, null), []);
});

// --- framework-wiring-shaped case (validation step 3): a real relationship the call graph -----
// --- cannot see because the callee is passed as a VALUE, never literally invoked -------------

/** Mirrors `app.add_middleware(ObservabilityMiddleware)` -- the case that forced the earlier
 *  symbol-scoped usage check to be withdrawn (LIMITATIONS.md §2.1, relationClaimVerifier.ts's
 *  header). `configureApp` really does wire up `ObservabilityMiddleware` (it is passed by
 *  reference to a registration call), but nothing in the source LITERALLY CALLS it, so no edge
 *  connects them in a static call graph -- the exact shape this check must downgrade honestly
 *  on, never refute. */
function frameworkWiringGraph(): FunctionCallGraph {
    const configureApp = node({ id: 'app/main.py::configureApp', functionName: 'configureApp', filePath: 'app/main.py' });
    const addMiddleware = node({ id: 'app/main.py::add_middleware', functionName: 'add_middleware', filePath: 'app/main.py' });
    const middlewareClass = node({ id: 'app/middleware/observability.py::ObservabilityMiddleware', functionName: 'ObservabilityMiddleware', filePath: 'app/middleware/observability.py' });
    return graphOf(
        [configureApp, addMiddleware, middlewareClass],
        [
            edge(configureApp.id, addMiddleware.id)
            // No edge configureApp -> ObservabilityMiddleware, and none add_middleware -> ObservabilityMiddleware:
            // it is passed as an argument value, never invoked, so the resolver never sees a call site.
        ]
    );
}

test('framework-wiring case: a real registration relationship with no call edge downgrades honestly, is never silently treated as false', () => {
    const answer = 'Observability is wired in because `configureApp` calls `ObservabilityMiddleware` during startup.';
    const graph = frameworkWiringGraph();
    const outcomes = evaluateUnnamedRelationClaims(answer, graph);
    assert.equal(outcomes.length, 1);
    assert.equal(outcomes[0].status, 'unconfirmed', 'a real but graph-invisible relationship must downgrade (honest uncertainty), not pass silently');
    const violations = verifyUnnamedRelationClaims(answer, graph);
    assert.equal(violations.length, 1);
    assert.equal(violations[0].symbolA, 'configureApp');
    assert.equal(violations[0].symbolB, 'ObservabilityMiddleware');
    // The critical property: this is a DOWNGRADE (caveat), not a refutation. verifyUnnamedRelationClaims's
    // caller (AnswerGate) must render this as "could not confirm," never as "this call does not exist" --
    // pinned end-to-end in answerGateUnnamedRelationClaim.test.ts.
});
