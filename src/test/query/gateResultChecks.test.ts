import test from 'node:test';
import assert from 'node:assert/strict';
import { AnswerGate } from '../../query/answerGate';
import { EvidencePacket, EvidenceItem } from '../../query/evidencePacket';
import { EvidencePlan } from '../../query/evidencePlanTypes';
import { FunctionCallGraph, FunctionNode, FunctionEdge } from '../../comprehension/types';

/**
 * Pins `GateResult.checks` -- the structured per-check data the confidence-badge redesign
 * (ADR_2026-09-14_REASONING_VERIFICATION_ROOT_CAUSE_AND_DESIGN.md) reads instead of the old
 * outcome-only signal. Three shapes required by that task's Definition of Done: a
 * zero-applicable-checks answer, a 6c2-flagged answer, and a block.
 */

function basePlan(overrides: Partial<EvidencePlan> = {}): EvidencePlan {
    return {
        originalQuery: 'q', normalizedQuery: 'q', queryType: 'architecture' as any, requiredEvidence: [],
        symbolHints: [], fileHints: [], factTypes: [], unitTypes: [], fileScope: 'workspace' as any,
        retrievalStrategy: 'hybrid' as any, mustExcludeRoles: [], diagnostics: [], confidence_mode: 'exact',
        ...overrides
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

function packet(items: EvidenceItem[], planOverrides: Partial<EvidencePlan> = {}): EvidencePacket {
    return {
        query: 'q', plan: basePlan(planOverrides), items: [...items, ...baselineItems()], facts: [],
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

test('GateResult.checks: an answer with no claim of ANY surface-artifact shape reports every SHAPE-DEPENDENT check not_applicable (6d always applies)', () => {
    const gate = new AnswerGate();
    const answer = 'This is a short answer with no numbers, no quotes, no fences, no file paths, and no relation claims.';
    const result = gate.verify(answer, packet([]), undefined, undefined);
    assert.ok(result.checks && result.checks.length > 0, 'checks array must be populated');
    // 6d (evidence sufficiency) is deliberately always applicable -- every answer has a real
    // grounding volume to evaluate -- so it is the one check expected to appear here.
    const applicable = result.checks!.filter(c => c.applicable);
    assert.deepEqual(applicable.map(c => c.checkId), ['6d'], `expected only 6d applicable, got: ${JSON.stringify(applicable)}`);
    assert.equal(applicable[0].result, 'supported');
});

test('GateResult.checks: a 6c2-flagged answer (sm_bool_3 shape) records checkId "6c2" as applicable+flagged', () => {
    const gate = new AnswerGate();
    const nextValue = node({ id: 'data/item.go::Item.nextValue', functionName: 'nextValue', className: 'Item' });
    const transform = node({ id: 'data/item.go::Item.transform', functionName: 'transform', className: 'Item' });
    const graph = graphOf([nextValue, transform], []); // no edge -- the real sampler shape
    const answer = '`nextValue` calls `transform` on every sampled value.';
    const result = gate.verify(answer, packet([]), undefined, undefined, undefined, undefined, undefined, graph);

    const check6c2 = result.checks!.find(c => c.checkId === '6c2');
    assert.ok(check6c2, 'expected a "6c2" entry in checks');
    assert.equal(check6c2!.applicable, true);
    assert.equal(check6c2!.result, 'flagged');
});

test('GateResult.checks: a block still populates checks -- the field is not skipped on the strictest outcome', () => {
    const gate = new AnswerGate();
    const answer = 'The retry count is set to 424242 in the config.';
    const result = gate.verify(answer, packet([]), undefined, undefined);
    assert.equal(result.outcome, 'block');
    const check1 = result.checks!.find(c => c.checkId === '1');
    assert.ok(check1, 'expected a "1" (numeric) entry in checks even when the answer blocks');
    assert.equal(check1!.applicable, true);
    assert.equal(check1!.result, 'flagged');
});

test('GateResult.checks: a real, fully-clean answer with several applicable checks reports all of them supported', () => {
    const gate = new AnswerGate();
    const pkt = packet([item({ id: 'f1', file: 'lib/config.rb', content: 'TIMEOUT = 10' })]);
    const answer = 'The timeout is 10, as set in `lib/config.rb`.';
    const result = gate.verify(answer, pkt, undefined, undefined);
    assert.notEqual(result.outcome, 'block');
    const applicable = result.checks!.filter(c => c.applicable);
    assert.ok(applicable.length > 0, 'expected at least one applicable check on a real numeric+path claim');
    assert.ok(applicable.every(c => c.result === 'supported'), `expected every applicable check clean, got: ${JSON.stringify(applicable)}`);
});

test('GateResult.checks: check 6c2 is absent (not pushed) when no call graph argument is supplied at all -- backward compatible', () => {
    const gate = new AnswerGate();
    const answer = '`nextValue` calls `transform` on every sampled value.';
    const result = gate.verify(answer, packet([]), undefined, undefined); // no callGraph arg
    assert.equal(result.checks!.find(c => c.checkId === '6c2'), undefined);
});
