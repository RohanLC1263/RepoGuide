/**
 * The parsed shape of a boolean condition, shared by the extractor that BUILDS it
 * (`factExtractor.ts`, from tree-sitter nodes) and the evaluator that READS it
 * (`src/query/branchConsistencyVerifier.ts`, gate check 6e).
 *
 * WHY THIS EXISTS AT ALL. `guard_clause` facts store a condition as raw text
 * (`factExtractor.ts:233`, `nodeText(condition, ...)`) and `fallback_chain` captures only a flat
 * left/right pair for `??`/`||`/`or` (`factExtractor.ts:171-188`). Neither preserves nesting or
 * short-circuit order, so neither can be evaluated -- which is why AnswerGate could verify that a
 * condition EXISTS but never whether a stated conclusion about it follows
 * (`LIMITATIONS.md` §1.3; `ADR_2026-09-14_REASONING_VERIFICATION_ROOT_CAUSE_AND_DESIGN.md`
 * Phase 3). This is the structure that gap needed, kept deliberately small.
 *
 * Deliberately NOT a general expression AST: it carries operators, operands and nesting, and
 * bottoms out in the raw source text of anything it does not decompose (a call, a subscript, an
 * attribute chain, a literal). Those leaf strings are what the premise-completeness gate then has
 * to bind to real values before any evaluation is allowed -- an unbound leaf is the signal to
 * abstain, so leaving them opaque is the point, not a shortcut.
 *
 * Kept in `src/indexing/` (with the extractor that produces it) but free of any `node-tree-sitter`
 * import, so the query layer can depend on the type without pulling a native module into its
 * import graph.
 */

/** A subexpression this parser did not decompose, kept as its raw source text. */
export type CondLeaf = string;

/** `left <op> right`, with short-circuit order preserved (left really is the left operand). */
export interface CondBinary {
    op: string;
    left: CondNode;
    right: CondNode;
}

/** `!operand` (JS/TS) or `not operand` (Python). */
export interface CondNot {
    op: 'not';
    operand: CondNode;
}

export type CondNode = CondLeaf | CondBinary | CondNot;

/** Which construct a `parsed_condition` fact came from. All three are produced by the SAME walk
 *  in `factExtractor.ts`; the kind only records where it was rooted, because the evaluator treats
 *  them differently:
 *   - `if`         -- an `if_statement` condition. The claim-side anchor: has a `consequence`.
 *   - `assignment` -- a variable assigned a boolean/comparison/negation expression. This is what
 *     negation-through-assignment inlining substitutes in (§1.3 finding #2).
 *   - `return`     -- a `return <boolean expression>`. Lets inlining follow a resolvable call
 *     into the callee's own boolean logic rather than abstaining at the call leaf. */
export type ParsedConditionKind = 'if' | 'assignment' | 'return';

/** The `value` payload of a `parsed_condition` fact. */
export interface ParsedConditionValue {
    kind: ParsedConditionKind;
    ast: CondNode;
    /** Raw source text of the condition, for diagnostics and for matching a condition the answer
     *  quoted back. */
    raw: string;
    /** For `kind: 'if'` only: the truncated source of the branch body, so a claim phrased as an
     *  OUTCOME ("returns false", "throws") can be mapped to a claim about the CONDITION. */
    consequence?: string;
}

export function isCondLeaf(node: CondNode): node is CondLeaf {
    return typeof node === 'string';
}

export function isCondNot(node: CondNode): node is CondNot {
    return typeof node === 'object' && node !== null && node.op === 'not' && 'operand' in node;
}

export function isCondBinary(node: CondNode): node is CondBinary {
    return typeof node === 'object' && node !== null && 'left' in node && 'right' in node;
}

/** Every leaf, in left-to-right order, duplicates included -- the premise-completeness gate's
 *  input. */
export function conditionLeaves(node: CondNode): string[] {
    if (isCondLeaf(node)) {
        return [node];
    }
    if (isCondNot(node)) {
        return conditionLeaves(node.operand);
    }
    if (isCondBinary(node)) {
        return [...conditionLeaves(node.left), ...conditionLeaves(node.right)];
    }
    return [];
}

/** True when the parse found real boolean structure. A bare `if (x)` yields a lone leaf and is
 *  NOT emitted as a `parsed_condition` fact: it carries nothing `guard_clause` doesn't already
 *  record, and emitting one per bare-identifier `if` would multiply fact volume for no
 *  verification gain. */
export function hasOperator(node: CondNode): boolean {
    return !isCondLeaf(node);
}

/** Readable round-trip of a parsed condition, for caveat text and test assertions. */
export function renderCondition(node: CondNode): string {
    if (isCondLeaf(node)) {
        return node;
    }
    if (isCondNot(node)) {
        return `not (${renderCondition(node.operand)})`;
    }
    if (isCondBinary(node)) {
        return `(${renderCondition(node.left)} ${node.op} ${renderCondition(node.right)})`;
    }
    return '';
}
