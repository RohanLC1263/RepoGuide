import test from 'node:test';
import * as assert from 'node:assert/strict';
import { extractFacts } from '../../indexing/factExtractor';
import { LogicalUnit } from '../../indexing/logicalUnitTypes';
import { ParsedConditionValue, renderCondition } from '../../indexing/conditionAstTypes';

/**
 * Phase 3, step 1: the full boolean-AST walk behind `parsed_condition` facts.
 *
 * The source snippets below are VERBATIM from the two held-out repos pinned in
 * `docs/engineering-log/PHASE3_HELD_OUT_SET_2026-09-16.md` -- tim-kos/node-retry at
 * 11efd6e4e896e06b7873df4f6e187c1e6dd2cf1b and jd/tenacity at
 * 3e58094d3bc414975aad9eadf343a32bdb3b89b3 -- not invented fixtures, so the parser is pinned
 * against the exact shapes the validation questions are asked about.
 */

function unit(overrides: Partial<LogicalUnit> & { content: string; language: string; filePath: string }): LogicalUnit {
    return {
        id: 'u:1',
        type: 'function',
        symbol: 'fn',
        startLine: 1,
        endLine: 20,
        role: 'implementation',
        parseStatus: 'complete',
        extractionMethod: 'tree_sitter',
        metadata: { confidence: 'high' },
        ...overrides
    };
}

function parsedConditions(u: LogicalUnit): Array<{ symbol?: string; value: ParsedConditionValue }> {
    return extractFacts(u)
        .filter(f => f.factType === 'parsed_condition')
        .map(f => ({ symbol: f.symbol, value: f.value as ParsedConditionValue }));
}

// --- TS/JS -------------------------------------------------------------------------------------

test('TS/JS: a lone negation is decomposed, and the branch body is carried as the consequence (node-retry retry_operation.js:48-50)', () => {
    const conditions = parsedConditions(unit({
        filePath: 'lib/retry_operation.js',
        language: 'javascript',
        symbol: 'retry',
        content: 'function retry(err) {\n  if (!err) {\n    return false;\n  }\n  return true;\n}\n'
    }));
    const ifCond = conditions.find(c => c.value.kind === 'if');
    assert.ok(ifCond, `expected an if-kind parsed_condition, got ${JSON.stringify(conditions)}`);
    assert.deepEqual(ifCond!.value.ast, { op: 'not', operand: 'err' });
    assert.ok(ifCond!.value.consequence?.includes('return false'), 'the branch body must be carried so an outcome-phrased claim can be mapped to the condition');
});

test('TS/JS: a nested comparison inside a conjunction keeps its full subtree AND its short-circuit order (node-retry retry_operation.js:52)', () => {
    const conditions = parsedConditions(unit({
        filePath: 'lib/retry_operation.js',
        language: 'javascript',
        symbol: 'retry',
        content: [
            'function retry(err) {',
            '  var currentTime = new Date().getTime();',
            '  if (err && currentTime - this._operationStart >= this._maxRetryTime) {',
            '    return false;',
            '  }',
            '  return true;',
            '}'
        ].join('\n')
    }));
    const ifCond = conditions.find(c => c.value.kind === 'if' && c.value.raw.includes('_maxRetryTime'));
    assert.ok(ifCond, 'expected the conjunction to be parsed');
    assert.equal(
        renderCondition(ifCond!.value.ast),
        '(err && ((currentTime - this._operationStart) >= this._maxRetryTime))',
        'nesting and left-to-right order must both survive -- a flat left/right pair (what fallback_chain captures) could not represent this'
    );
});

test('TS/JS: a bare-identifier condition emits NO parsed_condition (it adds nothing guard_clause does not already carry)', () => {
    const conditions = parsedConditions(unit({
        filePath: 'lib/retry_operation.js',
        language: 'javascript',
        symbol: 'stop',
        content: 'function stop() {\n  if (this._timeout) {\n    clearTimeout(this._timeout);\n  }\n}\n'
    }));
    assert.deepEqual(conditions.filter(c => c.value.kind === 'if'), []);
});

test('TS/JS: a compound OR assigned to a variable is recorded as an assignment-kind condition keyed by that variable (node-retry retry.js:6)', () => {
    const conditions = parsedConditions(unit({
        filePath: 'lib/retry.js',
        language: 'javascript',
        symbol: 'operation',
        content: 'function operation(options) {\n  var forever = options && (options.forever || options.retries === Infinity);\n  return forever;\n}\n'
    }));
    const assigned = conditions.find(c => c.value.kind === 'assignment');
    assert.ok(assigned, `expected an assignment-kind parsed_condition, got ${JSON.stringify(conditions)}`);
    assert.equal(assigned!.symbol, 'forever');
    assert.equal(
        renderCondition(assigned!.value.ast),
        '(options && (options.forever || (options.retries === Infinity)))'
    );
});

// --- Python ------------------------------------------------------------------------------------

test('Python: arithmetic inside a comparison is decomposed (tenacity stop.py:135-138, stop_before_delay)', () => {
    const conditions = parsedConditions(unit({
        filePath: 'tenacity/stop.py',
        language: 'python',
        symbol: '__call__',
        content: [
            'def __call__(self, retry_state):',
            '    return (',
            '        retry_state.seconds_since_start + retry_state.upcoming_sleep',
            '        >= self.max_delay',
            '    )'
        ].join('\n')
    }));
    const returned = conditions.find(c => c.value.kind === 'return');
    assert.ok(returned, `expected a return-kind parsed_condition, got ${JSON.stringify(conditions)}`);
    assert.equal(
        renderCondition(returned!.value.ast),
        '((retry_state.seconds_since_start + retry_state.upcoming_sleep) >= self.max_delay)'
    );
});

test('Python: `not` over an opaque call becomes a negation whose operand stays a leaf (tenacity retry.py:133-134, retry_if_not_exception_type._check)', () => {
    const conditions = parsedConditions(unit({
        filePath: 'tenacity/retry.py',
        language: 'python',
        symbol: '_check',
        content: 'def _check(self, e):\n    return not isinstance(e, self.exception_types)\n'
    }));
    const returned = conditions.find(c => c.value.kind === 'return');
    assert.ok(returned, 'expected the negated return to be parsed');
    assert.deepEqual(returned!.value.ast, { op: 'not', operand: 'isinstance(e, self.exception_types)' });
    assert.equal(returned!.symbol, '_check', 'keyed by the enclosing function, which is how the inliner resolves a call');
});

test('Python: an `and` assigned to an attribute is recorded as an assignment-kind condition (tenacity __init__.py:451, is_explicit_retry)', () => {
    const conditions = parsedConditions(unit({
        filePath: 'tenacity/__init__.py',
        language: 'python',
        symbol: '_begin_iter',
        content: [
            'def _begin_iter(self, retry_state):',
            '    fut = retry_state.outcome',
            '    self.iter_state.is_explicit_retry = fut.failed and isinstance(fut.exception(), TryAgain)',
            '    if not self.iter_state.is_explicit_retry:',
            '        self._add_action_func(self._run_retry)'
        ].join('\n')
    }));
    const assigned = conditions.find(c => c.value.kind === 'assignment');
    assert.ok(assigned, `expected an assignment-kind parsed_condition, got ${JSON.stringify(conditions)}`);
    assert.equal(assigned!.symbol, 'self.iter_state.is_explicit_retry');
    assert.deepEqual(assigned!.value.ast, { op: 'and', left: 'fut.failed', right: 'isinstance(fut.exception(), TryAgain)' });

    const ifCond = conditions.find(c => c.value.kind === 'if');
    assert.ok(ifCond, 'the negated read of that same variable must also be parsed');
    assert.deepEqual(ifCond!.value.ast, { op: 'not', operand: 'self.iter_state.is_explicit_retry' });
});

test('Python: a multi-conjunct guard keeps every conjunct in order (tenacity wait.py:229-237, wait_exponential)', () => {
    const conditions = parsedConditions(unit({
        filePath: 'tenacity/wait.py',
        language: 'python',
        symbol: '__call__',
        content: [
            'def __call__(self, retry_state):',
            '    exponent = retry_state.attempt_number - 1',
            '    if (',
            '        self.multiplier > 0',
            '        and self.max > 0',
            '        and self.exp_base > 1',
            '    ):',
            '        return self.max',
            '    return 0'
        ].join('\n')
    }));
    const ifCond = conditions.find(c => c.value.kind === 'if');
    assert.ok(ifCond, 'expected the multi-conjunct guard to be parsed');
    assert.equal(
        renderCondition(ifCond!.value.ast),
        '(((self.multiplier > 0) and (self.max > 0)) and (self.exp_base > 1))'
    );
});

// --- additive, not a rewrite -------------------------------------------------------------------

test('ADDITIVE: guard_clause and fallback_chain extraction are unchanged by the new parse', () => {
    const facts = extractFacts(unit({
        filePath: 'src/x.js',
        language: 'javascript',
        symbol: 'load',
        content: 'function load(cfg) {\n  if (!cfg) {\n    throw new Error("no cfg");\n  }\n  var v = cfg.a ?? cfg.b;\n  return v;\n}\n'
    }));
    // Note the parens: `guard_clause` stores tree-sitter's `if_statement` condition node verbatim,
    // which in the JS grammar is a `parenthesized_expression`. Unchanged by this work -- the new
    // parse unwraps parens for its own AST but does not touch what guard_clause records.
    assert.ok(facts.some(f => f.factType === 'guard_clause' && f.value === '(!cfg)'), 'guard_clause still stores the raw condition text');
    assert.ok(facts.some(f => f.factType === 'fallback_chain'), 'fallback_chain still fires on ??');
    assert.ok(facts.some(f => f.factType === 'parsed_condition'), 'and the new fact type is emitted alongside, not instead');
});
