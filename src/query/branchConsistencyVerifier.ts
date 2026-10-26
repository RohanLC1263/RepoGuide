import { stripCommentsAndStrings } from './relationClaimVerifier';
import {
    CondNode,
    ParsedConditionValue,
    conditionLeaves,
    isCondBinary,
    isCondLeaf,
    isCondNot,
    renderCondition
} from '../indexing/conditionAstTypes';

/**
 * Gate check 6e: does the answer's stated conclusion about a branch actually FOLLOW from the
 * condition it is talking about?
 *
 * THE FAILURE THIS TARGETS (`LIMITATIONS.md` §1.3, ADR Phase 3). Every other AnswerGate check
 * verifies that something EXISTS -- a quote, a path, a number, a call edge. None of them can see
 * a wrong conclusion drawn from correctly-quoted code. §1.3 measured this directly: a same-tier
 * model re-asked whether an answer's own quoted condition supports its own stated conclusion
 * reproduced the identical inversion 3 times out of 3 -- and the SAME three cases, re-encoded with
 * opaque symbols (`P`/`Q`/`R`), were traced correctly 3/3. The model can evaluate the boolean;
 * real identifiers trigger a plausibility prior that overrides the evaluation. So the evaluation
 * is moved off the model entirely: parse the real condition (`parsed_condition` facts), bind its
 * leaves to values the answer or question actually states, and evaluate it arithmetically.
 *
 * THE PREMISE-COMPLETENESS GATE IS THE WHOLE SAFETY PROPERTY (§1.3 finding #3). §1.3's verifier
 * failed not only by inverting conditions but by PICKING a branch when a premise was unspecified,
 * instead of reporting that it could not tell. Evaluation here is therefore three-valued: a leaf
 * with no bound value is `unknown`, and `unknown` propagates. A claim whose condition evaluates to
 * `unknown` is reported `undetermined` and produces NO verdict -- never a guess in either
 * direction. `undetermined` is expected to be the common outcome, not the exception.
 *
 * WHY THREE-VALUED RATHER THAN "EVERY LEAF MUST BE BOUND". Kleene propagation is strictly stronger
 * in the safe direction and never weaker: it refuses to conclude anything an all-leaves-bound gate
 * would have refused, and additionally concludes the cases where the unbound leaf provably cannot
 * change the answer -- `false and <unknown>` is false whatever the unknown is. That is not a guess,
 * and it is load-bearing: the flagship negation-through-assignment case in the held-out set
 * (`tn_bool_5`, tenacity `__init__.py:451`) is exactly `fut.failed and isinstance(...)` with only
 * `fut.failed` stated, and a strict all-leaves-bound gate would abstain on it every time.
 *
 * DIRECTION OF ERROR: every ambiguity resolves toward NOT flagging. An unparsed condition, an
 * unbound leaf, an unresolvable call, an ambiguous symbol, a claim whose polarity cannot be read
 * from a closed verdict vocabulary -- all yield `undetermined` or no claim at all. This project has
 * reverted two checks for over-flagging (#14, #32) and the badge redesign (#49) is downstream of
 * this check's outcomes, so a false `flagged` is more expensive than a missed catch.
 */

/** A `parsed_condition` fact, flattened for this check. */
export interface ConditionFact {
    /** Enclosing function (kind `if`/`return`) or the assigned variable (kind `assignment`). */
    symbol: string;
    file: string;
    line: number;
    kind: ParsedConditionValue['kind'];
    ast: CondNode;
    raw: string;
    consequence?: string;
}

/** A code-side value fact (`numeric_threshold`/`constant`), the lowest-priority premise source. */
export interface ValueFact {
    symbol: string;
    value: number | string | boolean;
}

export type EvalValue =
    | { kind: 'bool'; value: boolean }
    | { kind: 'num'; value: number }
    | { kind: 'str'; value: string }
    | { kind: 'nullish' }
    | { kind: 'unknown' };

const UNKNOWN: EvalValue = { kind: 'unknown' };

/** A premise the answer or question actually states, e.g. "`attempt_number == 3`". */
export type PremiseBindings = Map<string, EvalValue>;

// --- premise extraction ------------------------------------------------------------------------

/**
 * `<identifier> is/==/= <literal>` -- the shape a real answer or question uses to pin a premise.
 *
 * Deliberately excludes `!=`, `>=`, `<=`, `>`, `<`: those are COMPARISONS being asserted, not
 * bindings of a value, and reading `attempt_number >= 3` as "attempt_number is 3" would invent a
 * premise nobody stated. The regex cannot match them because the operator alternatives are
 * anchored immediately after optional whitespace, so a leading `>`/`<`/`!` blocks the match.
 */
const BINDING_REGEX = /`?([A-Za-z_][\w.]*(?:\([^()]{0,80}\))?)`?\s*(?:===|==|=|\b(?:is\s+)?set to\b|\bis\b|\bequals\b)\s*`?(-?\d+(?:\.\d+)?|true|false|null|none|undefined|infinity|falsy|truthy|"[^"]{0,80}"|'[^']{0,80}')`?/gi;

/** The reverse phrasing: "with a falsy `err`", "a truthy `flag`". */
const REVERSE_BINDING_REGEX = /\b(falsy|truthy)\s+`?([A-Za-z_][\w.]*)`?/gi;

/**
 * An operator sitting immediately before a would-be binding means the identifier is part of an
 * EXPRESSION being discussed, not a premise being stated.
 *
 * This is load-bearing, not a nicety. Without it, the single most common sentence this check
 * reads -- an answer quoting a condition and giving a verdict on it, "`!err` is false" or
 * "`opts.minTimeout > opts.maxTimeout` is false" -- silently binds the condition's own inner
 * operand to the VERDICT's value (`err = false`, `opts.maxTimeout = false`). That inverts or
 * poisons the very evaluation the verdict is supposed to be checked against, which would make the
 * check contradict correct answers. Caught by the end-to-end tests, not by inspection.
 */
const EXPRESSION_CONTEXT_REGEX = /(?:[!<>=+\-*/%&|^~]|\bnot)\s*`?\s*$/i;

function literalToValue(literal: string): EvalValue | null {
    const text = literal.trim();
    if (/^-?\d+(\.\d+)?$/.test(text)) {
        return { kind: 'num', value: Number(text) };
    }
    const lower = text.toLowerCase();
    if (lower === 'true') { return { kind: 'bool', value: true }; }
    if (lower === 'false') { return { kind: 'bool', value: false }; }
    if (lower === 'null' || lower === 'none' || lower === 'undefined') { return { kind: 'nullish' }; }
    if (lower === 'infinity') { return { kind: 'num', value: Infinity }; }
    // "falsy"/"truthy" are not values but truthiness assertions; nullish is the canonical falsy
    // stand-in and `true` the canonical truthy one -- both are only ever consumed through
    // `truthiness()` below, never compared for equality against a specific value.
    if (lower === 'falsy') { return { kind: 'nullish' }; }
    if (lower === 'truthy') { return { kind: 'bool', value: true }; }
    if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
        return { kind: 'str', value: text.slice(1, -1) };
    }
    return null;
}

/** Extracts every premise the given text states. Exported for direct testing. */
export function extractPremiseBindings(text: string): PremiseBindings {
    const bindings: PremiseBindings = new Map();
    const direct = new RegExp(BINDING_REGEX.source, 'gi');
    let m: RegExpExecArray | null;
    while ((m = direct.exec(text)) !== null) {
        if (EXPRESSION_CONTEXT_REGEX.test(text.slice(Math.max(0, m.index - 8), m.index))) {
            continue; // part of a quoted expression, not a stated premise
        }
        const value = literalToValue(m[2]);
        if (value) {
            bindings.set(m[1], value);
        }
    }
    const reverse = new RegExp(REVERSE_BINDING_REGEX.source, 'gi');
    while ((m = reverse.exec(text)) !== null) {
        const value = literalToValue(m[1]);
        if (value && !bindings.has(m[2])) {
            bindings.set(m[2], value);
        }
    }
    return bindings;
}

/** Last dotted segment: `retry_state.attempt_number` -> `attempt_number`. Questions and answers
 *  name a premise by its bare name far more often than by its full receiver path. */
function tail(name: string): string {
    const dot = name.lastIndexOf('.');
    return dot >= 0 ? name.slice(dot + 1) : name;
}

/**
 * Resolves one leaf to a value: a literal is itself; otherwise a stated premise, matched exactly
 * or -- when unambiguous -- by bare name. An ambiguous bare name resolves to `unknown` rather than
 * picking one, the same discipline 6c2 uses for ambiguous symbols.
 */
function resolveLeaf(leaf: string, bindings: PremiseBindings): EvalValue {
    const text = leaf.trim();
    const literal = literalToValue(text);
    if (literal) {
        return literal;
    }
    const exact = bindings.get(text);
    if (exact) {
        return exact;
    }
    const wanted = tail(text);
    const candidates: EvalValue[] = [];
    for (const [key, value] of bindings) {
        if (tail(key) === wanted) {
            candidates.push(value);
        }
    }
    if (candidates.length === 1) {
        return candidates[0];
    }
    return UNKNOWN;
}

// --- evaluation --------------------------------------------------------------------------------

/** Three-valued truthiness. `null` means "cannot be determined", and propagates. */
function truthiness(value: EvalValue): boolean | null {
    switch (value.kind) {
        case 'bool': return value.value;
        case 'num': return value.value !== 0 && !Number.isNaN(value.value);
        case 'str': return value.value.length > 0;
        case 'nullish': return false;
        default: return null;
    }
}

function looseEquals(left: EvalValue, right: EvalValue): boolean | null {
    if (left.kind === 'unknown' || right.kind === 'unknown') { return null; }
    if (left.kind === 'nullish' || right.kind === 'nullish') {
        return left.kind === 'nullish' && right.kind === 'nullish';
    }
    if (left.kind === 'num' && right.kind === 'num') { return left.value === right.value; }
    if (left.kind === 'bool' && right.kind === 'bool') { return left.value === right.value; }
    if (left.kind === 'str' && right.kind === 'str') { return left.value === right.value; }
    // Cross-kind (e.g. a number compared against a string premise) is not something this check
    // will adjudicate -- coercion rules differ between JS and Python and guessing one would be
    // exactly the kind of silent assumption the premise gate exists to prevent.
    return null;
}

function compareNumbers(op: string, left: EvalValue, right: EvalValue): boolean | null {
    if (left.kind !== 'num' || right.kind !== 'num') { return null; }
    switch (op) {
        case '>': return left.value > right.value;
        case '>=': return left.value >= right.value;
        case '<': return left.value < right.value;
        case '<=': return left.value <= right.value;
        default: return null;
    }
}

function arithmetic(op: string, left: EvalValue, right: EvalValue): EvalValue {
    if (left.kind !== 'num' || right.kind !== 'num') { return UNKNOWN; }
    switch (op) {
        case '+': return { kind: 'num', value: left.value + right.value };
        case '-': return { kind: 'num', value: left.value - right.value };
        case '*': return { kind: 'num', value: left.value * right.value };
        case '/': return { kind: 'num', value: left.value / right.value };
        case '%': return { kind: 'num', value: left.value % right.value };
        case '**': return { kind: 'num', value: left.value ** right.value };
        default: return UNKNOWN;
    }
}

const AND_OPS = new Set(['&&', 'and']);
const OR_OPS = new Set(['||', 'or']);
const EQ_OPS = new Set(['==', '===', 'is']);
const NEQ_OPS = new Set(['!=', '!==', 'is not']);
const REL_OPS = new Set(['>', '>=', '<', '<=']);
const ARITH_OPS = new Set(['+', '-', '*', '/', '%', '**']);

/**
 * Evaluates a parsed condition under the given premises, three-valued.
 *
 * Short-circuit is real, not cosmetic: `false and <unknown>` is `false`, and `true or <unknown>`
 * is `true`, because no value of the unknown operand can change the result. Anything else
 * involving an unknown is `unknown`. Exported for direct testing.
 */
export function evaluateCondition(node: CondNode, bindings: PremiseBindings): EvalValue {
    if (isCondLeaf(node)) {
        return resolveLeaf(node, bindings);
    }
    if (isCondNot(node)) {
        const inner = truthiness(evaluateCondition(node.operand, bindings));
        return inner === null ? UNKNOWN : { kind: 'bool', value: !inner };
    }
    if (!isCondBinary(node)) {
        return UNKNOWN;
    }

    const op = node.op;
    if (AND_OPS.has(op)) {
        const left = truthiness(evaluateCondition(node.left, bindings));
        if (left === false) { return { kind: 'bool', value: false }; }
        const right = truthiness(evaluateCondition(node.right, bindings));
        if (right === false) { return { kind: 'bool', value: false }; }
        if (left === true && right === true) { return { kind: 'bool', value: true }; }
        return UNKNOWN;
    }
    if (OR_OPS.has(op)) {
        const left = truthiness(evaluateCondition(node.left, bindings));
        if (left === true) { return { kind: 'bool', value: true }; }
        const right = truthiness(evaluateCondition(node.right, bindings));
        if (right === true) { return { kind: 'bool', value: true }; }
        if (left === false && right === false) { return { kind: 'bool', value: false }; }
        return UNKNOWN;
    }
    if (op === '??') {
        // Nullish coalescing keeps the left operand unless it is null/undefined.
        const left = evaluateCondition(node.left, bindings);
        if (left.kind === 'unknown') { return UNKNOWN; }
        return left.kind === 'nullish' ? evaluateCondition(node.right, bindings) : left;
    }

    const left = evaluateCondition(node.left, bindings);
    const right = evaluateCondition(node.right, bindings);
    if (EQ_OPS.has(op)) {
        const eq = looseEquals(left, right);
        return eq === null ? UNKNOWN : { kind: 'bool', value: eq };
    }
    if (NEQ_OPS.has(op)) {
        const eq = looseEquals(left, right);
        return eq === null ? UNKNOWN : { kind: 'bool', value: !eq };
    }
    if (REL_OPS.has(op)) {
        const cmp = compareNumbers(op, left, right);
        return cmp === null ? UNKNOWN : { kind: 'bool', value: cmp };
    }
    if (ARITH_OPS.has(op)) {
        return arithmetic(op, left, right);
    }
    return UNKNOWN;
}

// --- negation-through-assignment inlining (§1.3 finding #2) -------------------------------------

/** `foo(...)` / `self.foo(...)` -- the callee name is what a `return`-kind fact is keyed by. */
const CALL_LEAF_REGEX = /^([A-Za-z_][\w.]*)\s*\(/;

const MAX_INLINE_DEPTH = 4;

function findDefinition(leaf: string, facts: ConditionFact[]): ConditionFact | null {
    const name = leaf.trim();
    const wanted = tail(name);

    const assignments = facts.filter(f => f.kind === 'assignment' && (f.symbol === name || tail(f.symbol) === wanted));
    if (assignments.length === 1) {
        return assignments[0];
    }
    if (assignments.length > 1) {
        return null; // ambiguous definition -- abstain rather than pick one
    }

    const call = CALL_LEAF_REGEX.exec(name);
    if (call) {
        const callee = tail(call[1]);
        const returns = facts.filter(f => f.kind === 'return' && tail(f.symbol) === callee);
        if (returns.length === 1) {
            return returns[0];
        }
    }
    return null;
}

/**
 * Substitutes a leaf's own definition into the tree when that leaf is otherwise opaque.
 *
 * This is the sub-component §1.3 named as necessary and never built: without it, `q1 = !g1(p2)`
 * followed by `if (q1)` leaves `q1` unbound, so the condition is undeterminable even when the
 * answer pins `g1(p2)` -- the negation is invisible because it lives at the assignment, not at
 * the branch. Substitution follows an `assignment`-kind definition, and a resolvable CALL into
 * that callee's own `return`-kind boolean (which is how a predicate whose body is
 * `return not isinstance(...)` becomes evaluable from its call site).
 *
 * A leaf the answer/question already bound is left alone -- a stated premise outranks a
 * definition. An ambiguous or unresolvable leaf is left as-is and simply stays `unknown`, which is
 * the abstention path, never a guess. Exported for direct testing.
 */
export function inlineDefinitions(
    node: CondNode,
    facts: ConditionFact[],
    bindings: PremiseBindings,
    seen: Set<string> = new Set(),
    depth = 0
): CondNode {
    if (depth > MAX_INLINE_DEPTH) {
        return node;
    }
    if (isCondLeaf(node)) {
        if (resolveLeaf(node, bindings).kind !== 'unknown') {
            return node; // a stated premise wins over the definition
        }
        const key = node.trim();
        if (seen.has(key)) {
            return node; // cyclic definition -- stop rather than recurse forever
        }
        const definition = findDefinition(node, facts);
        if (!definition) {
            return node;
        }
        const nextSeen = new Set(seen);
        nextSeen.add(key);
        return inlineDefinitions(definition.ast, facts, bindings, nextSeen, depth + 1);
    }
    if (isCondNot(node)) {
        return { op: 'not', operand: inlineDefinitions(node.operand, facts, bindings, seen, depth) };
    }
    if (isCondBinary(node)) {
        return {
            op: node.op,
            left: inlineDefinitions(node.left, facts, bindings, seen, depth),
            right: inlineDefinitions(node.right, facts, bindings, seen, depth)
        };
    }
    return node;
}

/**
 * Identifier-shaped tokens worth looking conditions up by (the dispatcher's FIRST lookup pass).
 *
 * Generous on purpose: `FactStore.findBySymbols` scans once and matches per row against a Set, so
 * the cost is flat in the number of symbols, and a missed symbol means a condition never gets
 * fetched and the check silently cannot apply. Capped only to keep the query bounded.
 */
export function extractCandidateSymbols(text: string, limit = 200): string[] {
    const out = new Set<string>();
    const token = /[A-Za-z_][A-Za-z0-9_]{2,}/g;
    let m: RegExpExecArray | null;
    while ((m = token.exec(text)) !== null && out.size < limit) {
        out.add(m[0]);
    }
    return Array.from(out);
}

/** Leaf names whose definitions would be worth fetching before evaluating (the dispatcher's
 *  second lookup pass). Bare identifiers and call targets only -- literals are already values. */
export function definitionLookupSymbols(facts: ConditionFact[]): string[] {
    const out = new Set<string>();
    for (const fact of facts) {
        for (const leaf of conditionLeaves(fact.ast)) {
            const text = leaf.trim();
            if (literalToValue(text)) {
                continue;
            }
            const call = CALL_LEAF_REGEX.exec(text);
            if (call) {
                out.add(tail(call[1]));
                continue;
            }
            if (/^[A-Za-z_][\w.]*$/.test(text)) {
                out.add(tail(text));
            }
        }
    }
    return Array.from(out);
}

// --- claim detection ---------------------------------------------------------------------------

/** Verdict vocabulary, deliberately closed (§1.3's "classify the conclusion from a closed
 *  candidate set", made deterministic here rather than delegated to a model). FALSE is tested
 *  first so "is not true" cannot be read as a TRUE verdict. */
const FALSE_VERDICT_REGEX = /\b(?:is|are|evaluates?\s+to|resolves?\s+to|comes?\s+out)\s+(?:not\s+true|false)\b|\bdoes\s*n[o']t\s+hold\b|\bdoes\s+not\s+hold\b|\bis\s+not\s+(?:met|satisfied)\b|\bdoes\s*n[o']t\s+(?:fire|match|apply)\b|\bdoes\s+not\s+(?:fire|match|apply)\b|\bfails\s+the\s+(?:check|condition|guard)\b/i;
const TRUE_VERDICT_REGEX = /\b(?:is|are|evaluates?\s+to|resolves?\s+to|comes?\s+out)\s+true\b|\bholds\b|\bis\s+(?:met|satisfied)\b|\b(?:fires|applies|matches)\b|\bshort[-\s]?circuits?\b/i;

/** Sentence-ish split: a claim and the condition it is about have to sit together. Same clause
 *  discipline as `relationClaimVerifier.ts`'s detectors. */
function sentences(text: string): string[] {
    return text.split(/(?<=[.!?])\s+|\n+/).filter(s => s.trim().length > 0);
}

/** Whitespace- and paren-insensitive form, so a condition quoted back by the model matches the
 *  fact's raw text even when rewrapped. */
function normalizeCondition(text: string): string {
    let out = text.replace(/\s+/g, '');
    while (out.startsWith('(') && out.endsWith(')')) {
        out = out.slice(1, -1);
    }
    return out;
}

/**
 * How much of this condition's own vocabulary the claim's context actually uses: the fraction of
 * the condition's identifier leaves that appear in the sentence or the question. A sentence
 * discussing the exhausted-timeouts branch scores 0 against the `!err` guard, which is what stops
 * that guard from being mistaken for the branch under discussion.
 */
function conditionContextScore(fact: ConditionFact, context: string, excluded: ReadonlySet<string> = new Set()): number {
    const leaves = conditionLeaves(fact.ast)
        .map(l => tail(l.trim().replace(/\(.*$/, '')))
        .filter(l => /^[A-Za-z_][\w]*$/.test(l) && !literalToValue(l));
    if (leaves.length === 0) {
        return 0;
    }
    // A leaf that is also the word the claim was anchored by (the function's name, the matched
    // outcome word) cannot ALSO count as evidence the sentence is about this condition -- ledger
    // #69: one mention of `timeouts` satisfied "names the function", "names the outcome" and
    // "uses the condition's vocabulary" at once. Excluded leaves still sit in the denominator,
    // so excluding never raises a score.
    const haystack = context.toLowerCase();
    const present = leaves.filter(l => !excluded.has(l.toLowerCase()) && new RegExp(`\\b${l.toLowerCase()}\\b`).test(haystack));
    return present.length / leaves.length;
}

/**
 * The single best-matching candidate, or null when nothing matched the context at all or two
 * genuinely DIFFERENT conditions matched it equally well -- the same ambiguous-means-abstain
 * discipline check 6c2 applies to symbol resolution.
 *
 * Candidates are collapsed by (symbol, condition text) first. Two records of the SAME condition
 * are not an ambiguity: a repository can legitimately contain one condition twice -- tenacity
 * ships parallel sync and asyncio implementations, so its guards appear in duplicate -- and
 * treating that as a tie made the check abstain on a claim it had already evaluated correctly.
 * Likewise one condition at one file:line recorded under two enclosing symbols: the unit extractor
 * emits a Python class AND each of its methods, so tenacity's `_begin_iter` guards arrive once as
 * `BaseRetrying` and once as `_begin_iter`.
 */
function sameCondition(a: ConditionFact, b: ConditionFact): boolean {
    return (a.file === b.file && a.line === b.line)
        || (a.symbol === b.symbol && normalizeCondition(a.raw) === normalizeCondition(b.raw));
}

function pickUniqueBestCandidate<T extends { score: number; fact: ConditionFact }>(candidates: T[]): T | null {
    const scored = candidates.filter(c => c.score > 0).sort((a, b) => b.score - a.score);
    if (scored.length === 0) {
        return null;
    }
    const tiedDifferent = scored.filter(c => c.score === scored[0].score && !sameCondition(c.fact, scored[0].fact));
    if (tiedDifferent.length > 0) {
        return null;
    }
    return scored[0];
}

export interface BranchClaim {
    /** What the answer referred to: the quoted condition, or the named symbol. */
    subject: string;
    fact: ConditionFact;
    /** What the answer asserted about the CONDITION (an outcome-phrased claim is mapped here). */
    claimedConditionTrue: boolean;
    context: string;
}

/** `return false` / `return None` / `throw ...` / `raise ...` -- the branch outcomes an answer can
 *  restate precisely enough to map back to a claim about the condition. */
const SIMPLE_CONSEQUENCE_REGEX = /^\s*\{?\s*(?:return\s+(true|false|null|none|undefined|-?\d+(?:\.\d+)?)\s*;?|(throw|raise)\b)/i;

/** Words a branch body shares with every other branch body -- useless for telling which branch an
 *  answer is talking about. */
const CONSEQUENCE_STOPWORDS = new Set([
    'return', 'raise', 'throw', 'self', 'this', 'true', 'false', 'none', 'null', 'undefined',
    'error', 'value', 'result', 'args', 'kwargs', 'func', 'continue', 'break', 'pass', 'else'
]);

/**
 * How an answer can refer to a branch body precisely enough to be adjudicated.
 *
 * `return <literal>` / `throw` / `raise` get an exact phrase to match. Everything else -- and in
 * real code most branch bodies are "everything else"; tenacity's guard body is
 * `self._add_action_func(self._run_retry)` -- is anchored on its own distinctive identifiers
 * instead. Restricting this to returns and throws was measured, on the live held-out run, to be
 * the difference between adjudicating a claim and abstaining on it: the set's flagship
 * negation-through-assignment case was inverted by the model, fully evaluable, and skipped purely
 * because its branch body calls a function rather than returning a literal.
 */
function consequenceOutcome(consequence: string | undefined): { verb: string; literal?: string; identifiers?: string[] } | null {
    if (!consequence) { return null; }
    const m = SIMPLE_CONSEQUENCE_REGEX.exec(consequence);
    if (m) {
        if (m[2]) { return { verb: m[2].toLowerCase() }; }
        return { verb: 'return', literal: m[1].toLowerCase() };
    }
    // Strings and comments are stripped first, for the same reason `relationClaimVerifier.ts`
    // strips them before deciding whether a symbol is USED: a word inside a message is prose, not
    // an identifier that identifies this branch. Measured -- tenacity's deprecation branch is
    // `warnings.warn("The 'initial' parameter is deprecated", ...)`, and leaving the message in
    // made "initial" look like that branch's own vocabulary, which tied it against the sibling
    // guard that genuinely is about `initial` and made the check abstain on a claim it had
    // evaluated correctly.
    const identifiers = Array.from(new Set(
        (stripCommentsAndStrings(consequence).match(/[A-Za-z_][\w]{3,}/g) ?? [])
            .filter(token => !CONSEQUENCE_STOPWORDS.has(token.toLowerCase()))
    ));
    return identifiers.length > 0 ? { verb: 'effect', identifiers } : null;
}

/** A whole word in `text`, not part of a longer identifier and not a file name: `retry` in
 *  "`lib/retry.js`" is a path, not a mention of the function (ledger #69's latent second claim). */
function mentions(text: string, word: string): boolean {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\w/\\\\])${escaped}\\b(?!\\.(?:py|ts|tsx|js|jsx|java|go|rs|cs|rb)\\b)`).test(text);
}

/**
 * The answer with fenced code blocks blanked out. Quoted code asserts nothing, but `sentences()`
 * splits on newlines, so every line of a fence used to be read as a "sentence" -- ledger #69's
 * false flag was anchored on the quoted line `var timeouts = exports.timeouts(options);`. Line
 * structure is kept so the prose around a fence still splits where it did.
 */
function proseOnly(answer: string): string {
    return answer.replace(/```[\s\S]*?(?:```|$)/g, block => block.replace(/[^\n]/g, ' '));
}

/**
 * Identifiers an answer can name a condition by without quoting it: each leaf's dotted path
 * (minus a `self.`/`this.` receiver) and, when distinctive enough to be code rather than English
 * (an underscore or an internal capital), its bare last segment. `fut.failed` counts; bare
 * `failed` does not -- it is an ordinary word.
 */
function conditionIdentifiers(ast: CondNode): string[] {
    const out = new Set<string>();
    for (const leaf of conditionLeaves(ast)) {
        const text = leaf.trim().replace(/\(.*$/, '').replace(/^(?:self|this)\./, '');
        if (!/^[A-Za-z_][\w.]*$/.test(text) || literalToValue(text)) {
            continue;
        }
        if (text.includes('.')) {
            out.add(text);
        }
        const last = tail(text);
        if (/_|[a-z][A-Z]/.test(last)) {
            out.add(last);
        }
    }
    return Array.from(out);
}

/**
 * Pass 3's polarity vocabulary: what the answer says HAPPENS to a branch's action. Closed and
 * verb-bearing on purpose -- a bare mention ("`_run_retry` is the method that evaluates the
 * strategy") is not a claim that it runs, and reading one in would manufacture a claim nobody made.
 */
const ACTION_VERBS = '(?:scheduled|called|added|run|executed|invoked|queued|triggered)';
const AFTER_ACTION_DENIED = new RegExp(
    `^\\s*(?:(?:is|are|gets|will|would|does|should)(?:\\s+not|n['’]t)|won['’]t|isn['’]t|never)\\s+(?:be\\s+|get\\s+)?${ACTION_VERBS}\\b` +
    `|^\\s*(?:is|are|gets)\\s+skipped\\b`, 'i');
const AFTER_ACTION_ASSERTED = new RegExp(
    `^\\s*(?:is|are|gets|will\\s+be|would\\s+be|should\\s+be|does\\s+get)\\s+(?:still\\s+)?${ACTION_VERBS}\\b`, 'i');
const BEFORE_ACTION_DENIED = /\b(?:(?:does\s+not|doesn['’]t|will\s+not|won['’]t|never|not)\s+(?:schedule|call|add|run|invoke|queue|trigger)s?|skips?|skipping)\s*$/i;
const BEFORE_ACTION_ASSERTED = /\b(?:schedules|calls|adds|runs|invokes|queues|triggers|scheduling|calling|adding|invoking)\s*$/i;

/** A hypothetical or other-branch clause: what WOULD happen under a premise the answer is not
 *  asserting. Read as a claim, "if X were true, `_run_retry` would not be scheduled" inverts a
 *  correct answer, so pass 3 makes no claim from such a sentence. */
const COUNTERFACTUAL_REGEX = /\b(?:were|had\s+been|otherwise|unless|suppose|supposing|hypothetically)\b/i;

/** The single polarity the sentence asserts about `action`; null when it asserts none, or both
 *  (ambiguous -- never resolved by guessing). */
function actionPolarity(sentence: string, action: string): boolean | null {
    const escaped = action.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const occurrence = new RegExp(`(?<![\\w])(?:(?:self|this)\\.)?${escaped}\\b(?:\\(\\))?`, 'g');
    const seen = new Set<boolean>();
    let m: RegExpExecArray | null;
    while ((m = occurrence.exec(sentence)) !== null) {
        const before = sentence.slice(Math.max(0, m.index - 40), m.index).replace(/`+\s*$/, '');
        const after = sentence.slice(m.index + m[0].length, m.index + m[0].length + 48).replace(/^`+/, '');
        if (AFTER_ACTION_DENIED.test(after) || BEFORE_ACTION_DENIED.test(before)) {
            seen.add(false);
        } else if (AFTER_ACTION_ASSERTED.test(after) || BEFORE_ACTION_ASSERTED.test(before)) {
            seen.add(true);
        }
    }
    return seen.size === 1 ? Array.from(seen)[0] : null;
}

/**
 * Finds claims this check can adjudicate. Three narrow passes over the answer's PROSE (fenced code
 * is ignored -- see `proseOnly`), each requiring the condition reference and the verdict to sit in
 * the SAME sentence:
 *
 *  1. QUOTED-CONDITION -- the answer quotes a condition that matches a real `parsed_condition`
 *     fact's own text, and states a verdict about it ("...is false", "...holds").
 *  2. NAMED-OUTCOME -- the answer names a function that has a guard whose body is a simple
 *     `return <literal>` / `throw` / `raise` (or a distinctive side effect), and asserts or denies
 *     exactly that outcome. Asserting the outcome is a claim the condition is TRUE; explicitly
 *     denying it, that it is FALSE. An ALTERNATIVE outcome ("returns true" where the guard returns
 *     false) is deliberately NOT read as a claim about this condition -- the function may return
 *     elsewhere, and inferring that would manufacture claims nobody made.
 *  3. PARAPHRASED-CONDITION -- only for a sentence passes 1-2 found no candidate in. The answer
 *     names the condition by its own identifiers (`is_explicit_retry`, `fut.failed`) instead of
 *     quoting it, and says what happens to the guard's distinctive action ("`_run_retry` is
 *     scheduled"). The `tn_bool_5` shape, invisible to passes 1-2; precision rules on
 *     `paraphrasedConditionCandidates`.
 *
 * Every pass that can match more than one condition takes a unique best candidate or nothing.
 * Exported for direct testing.
 */
export function detectBranchClaims(answer: string, facts: ConditionFact[], questionText = ''): BranchClaim[] {
    const claims: BranchClaim[] = [];
    const seen = new Set<string>();
    const add = (claim: BranchClaim) => {
        const key = `${claim.fact.file}:${claim.fact.line}:${claim.claimedConditionTrue}`;
        if (seen.has(key)) { return; }
        seen.add(key);
        claims.push(claim);
    };

    const ifFacts = facts.filter(f => f.kind === 'if');
    for (const sentence of sentences(proseOnly(answer))) {
        let anchored = false;
        const falseVerdict = FALSE_VERDICT_REGEX.test(sentence);
        const trueVerdict = !falseVerdict && TRUE_VERDICT_REGEX.test(sentence);

        // Pass 1 -- the answer quoted the condition itself.
        if (falseVerdict || trueVerdict) {
            const quoted = sentence.match(/`([^`]{3,200})`/g) ?? [];
            for (const raw of quoted) {
                const normalized = normalizeCondition(raw.slice(1, -1));
                const match = facts.find(f => normalizeCondition(f.raw) === normalized);
                if (match) {
                    anchored = true;
                    add({
                        subject: raw.slice(1, -1),
                        fact: match,
                        claimedConditionTrue: trueVerdict,
                        context: sentence.trim().slice(0, 200)
                    });
                }
            }
        }

        // Pass 2 -- the answer named a function and (de)asserted its guard's outcome.
        //
        // Candidates are collected and then DISAMBIGUATED rather than each being accepted on its
        // own. A single function routinely has several guards sharing one outcome -- node-retry's
        // `retry` returns false from three different branches -- so "names `retry`, says it
        // returns false" identifies the function, not the branch. A live dry-run against real
        // captured answers confirmed the hazard directly: a question about the exhausted-timeouts
        // path was anchored onto the unrelated `!err` guard, and only escaped becoming a false
        // flag because `err` happened to be unbound. Anchoring now requires the condition's OWN
        // identifiers to appear in the claim's context, with a unique best match.
        const candidates: Array<{ fact: ConditionFact; claimedConditionTrue: boolean; score: number }> = [];
        for (const fact of ifFacts) {
            // A fact whose enclosing unit had no name cannot anchor this pass -- an empty symbol
            // would make the "is it mentioned?" test match every sentence. Such conditions are
            // still adjudicable through pass 1, by being quoted.
            if (!fact.symbol.trim()) { continue; }
            const outcome = consequenceOutcome(fact.consequence);
            if (!outcome) { continue; }
            if (!mentions(sentence, fact.symbol)) { continue; }

            // An effect identifier that IS (or is part of) the function's own name, or is one of the
            // condition's own leaves, cannot also be the evidence that the branch's effect was
            // asserted. Ledger #69: `timeouts` (the function) and `timeouts.push(...)` (the guard's
            // effect) let one word pass both tests. Excluding condition leaves keeps them usable as
            // CONDITION evidence below: node-retry's `if (timeout === undefined)` body assigns
            // `timeout`, and a sentence naming both `timeout` and `_cachedTimeouts` is about it.
            const symbolLower = tail(fact.symbol).toLowerCase();
            const leafWords = new Set(conditionLeaves(fact.ast).map(l => tail(l.trim().replace(/\(.*$/, '')).toLowerCase()));
            const effectIdentifiers = (outcome.identifiers ?? [])
                .filter(i => !symbolLower.includes(i.toLowerCase()) && !leafWords.has(i.toLowerCase()));
            if (outcome.verb === 'effect' && effectIdentifiers.length === 0) { continue; }
            const outcomePhrase = outcome.verb === 'return'
                ? new RegExp(`\\breturn(?:s|ing|ed)?\\s+\`?${outcome.literal}\`?\\b`, 'i')
                : outcome.verb === 'effect'
                    ? new RegExp(`\`?\\b(?:${effectIdentifiers.map(i => i.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b\`?`, 'i')
                    : new RegExp(`\\b(?:${outcome.verb}s|${outcome.verb}es|${outcome.verb}|throws|raises)\\b`, 'i');
            const outcomeMatch = outcomePhrase.exec(sentence);
            if (!outcomeMatch) { continue; }

            // Denial is read from the words immediately BEFORE the outcome phrase, not from the
            // whole sentence: "`retry` returns false without scheduling anything" denies nothing
            // about the outcome -- the trailing "without" belongs to a different clause. A
            // sentence-wide scan read that as a denial and inverted the claim.
            const beforeOutcome = sentence.slice(Math.max(0, outcomeMatch.index - 28), outcomeMatch.index);
            const denied = /\b(?:does\s*n[o']t|does\s+not|never|will\s+not|won[’']?t|without)\s*$/i.test(beforeOutcome.trim() + ' ')
                || /\b(?:does\s*n[o']t|does\s+not|never|will\s+not|won[’']?t)\b/i.test(beforeOutcome);
            // The words that anchored the candidate are not also evidence it is the RIGHT condition.
            const anchorWords = new Set([symbolLower, outcomeMatch[0].replace(/`/g, '').toLowerCase()]);
            candidates.push({
                fact,
                claimedConditionTrue: !denied,
                score: conditionContextScore(fact, `${sentence} ${questionText}`, anchorWords)
            });
        }
        const best = pickUniqueBestCandidate(candidates);
        if (best) {
            anchored = true;
            add({
                subject: best.fact.symbol,
                fact: best.fact,
                claimedConditionTrue: best.claimedConditionTrue,
                context: sentence.trim().slice(0, 200)
            });
        }

        // Pass 3 -- the answer paraphrased the condition and said what happens to its action.
        // Skipped whenever pass 2 had ANY candidate here, even an ambiguous one: an abstention
        // there must not be overridden by a looser pass.
        if (!anchored && candidates.length === 0) {
            const paraphrased = pickUniqueBestCandidate(paraphrasedConditionCandidates(sentence, questionText, ifFacts, facts));
            if (paraphrased) {
                add({
                    subject: paraphrased.subject,
                    fact: paraphrased.fact,
                    claimedConditionTrue: paraphrased.claimedConditionTrue,
                    context: sentence.trim().slice(0, 200)
                });
            }
        }
    }
    return claims;
}

/**
 * Pass 3 candidates (see `detectBranchClaims`). Precision rules, each pinned by a test:
 *
 *  - The sentence names one of the condition's own identifiers (`conditionIdentifiers`): the
 *    guard's leaves, or the leaves of a leaf variable's one-level definition
 *    (`is_explicit_retry` -> `fut.failed`). Never just the enclosing function's name.
 *  - It names an ACTION identifier from the guard's body that is distinctive: not one of the
 *    condition's identifiers, not part of the function's name (FF1 -- #69's shape), and in exactly
 *    one distinct guard's body among the fetched facts. Every tenacity guard calls
 *    `_add_action_func`, so that name identifies none of them (FF3).
 *  - It says what happens to that action with an event verb, in exactly one polarity
 *    (`actionPolarity`); a bare mention or a mixed sentence yields nothing.
 *  - It is not counterfactual (FF2).
 *  - Scored with `conditionContextScore` (the guard's and its definitions') and disambiguated with
 *    `pickUniqueBestCandidate`, exactly as pass 2. The premise-completeness gate still decides
 *    whether any verdict is rendered.
 */
function paraphrasedConditionCandidates(
    sentence: string,
    questionText: string,
    ifFacts: ConditionFact[],
    allFacts: ConditionFact[]
): Array<{ fact: ConditionFact; claimedConditionTrue: boolean; score: number; subject: string }> {
    if (COUNTERFACTUAL_REGEX.test(sentence)) {
        return [];
    }
    // Owners are counted by condition text: the same guard recorded twice (class + method unit,
    // or tenacity's parallel sync/async copies) is one owner, not two.
    const identity = (f: ConditionFact) => normalizeCondition(f.raw);
    const actionOwners = new Map<string, Set<string>>();
    const actionsByFact = new Map<ConditionFact, string[]>();
    for (const fact of ifFacts) {
        const outcome = consequenceOutcome(fact.consequence);
        if (outcome?.verb !== 'effect') { continue; }
        actionsByFact.set(fact, outcome.identifiers ?? []);
        for (const id of outcome.identifiers ?? []) {
            const owners = actionOwners.get(id) ?? new Set<string>();
            owners.add(identity(fact));
            actionOwners.set(id, owners);
        }
    }

    const context = `${sentence} ${questionText}`;
    const out: Array<{ fact: ConditionFact; claimedConditionTrue: boolean; score: number; subject: string }> = [];
    for (const [fact, actions] of actionsByFact) {
        const definitions = conditionLeaves(fact.ast)
            .map(leaf => findDefinition(leaf.trim(), allFacts))
            .filter((d): d is ConditionFact => d !== null);
        const conditionIds = new Set([fact, ...definitions].flatMap(f => conditionIdentifiers(f.ast)));
        if (!Array.from(conditionIds).some(id => mentions(sentence, id))) { continue; }

        const symbolLower = tail(fact.symbol).toLowerCase();
        const conditionLower = new Set(Array.from(conditionIds).map(id => tail(id).toLowerCase()));
        const polarities = new Set<boolean>();
        let subject = '';
        for (const action of actions) {
            const lower = action.toLowerCase();
            if (conditionLower.has(lower) || (symbolLower !== '' && symbolLower.includes(lower))) { continue; }
            if ((actionOwners.get(action)?.size ?? 0) !== 1) { continue; }
            const polarity = actionPolarity(sentence, action);
            if (polarity === null) { continue; }
            polarities.add(polarity);
            subject = action;
        }
        if (polarities.size !== 1) { continue; }
        out.push({
            fact,
            claimedConditionTrue: Array.from(polarities)[0],
            score: [fact, ...definitions].reduce((sum, f) => sum + conditionContextScore(f, context), 0),
            subject
        });
    }
    return out;
}

// --- orchestration -----------------------------------------------------------------------------

export interface BranchOutcome extends BranchClaim {
    status: 'supported' | 'flagged' | 'undetermined';
    /** The condition as evaluated, after inlining -- for the caveat text and for diagnosis. */
    evaluatedCondition: string;
    /** What the condition really came out as, or null when the premise gate abstained. */
    actualConditionTrue: boolean | null;
}

/**
 * Verifies every adjudicable branch claim in the answer.
 *
 * `questionText` is a legitimate premise source alongside the answer: a boolean question states
 * the hypothetical the claim is made under ("given `attempt_number == 3` ..."), and a correct
 * answer frequently does not restate every premise it was handed. `valueFacts` are the code-side
 * defaults (`numeric_threshold`/`constant`) and rank lowest -- a premise stated for THIS question
 * always outranks a default compiled into the source.
 */
export function verifyBranchClaims(
    answer: string,
    questionText: string,
    conditionFacts: ConditionFact[],
    valueFacts: ValueFact[] = []
): BranchOutcome[] {
    if (conditionFacts.length === 0) {
        return [];
    }

    const bindings: PremiseBindings = new Map();
    for (const fact of valueFacts) {
        const value: EvalValue = typeof fact.value === 'number'
            ? { kind: 'num', value: fact.value }
            : typeof fact.value === 'boolean'
                ? { kind: 'bool', value: fact.value }
                : { kind: 'str', value: String(fact.value) };
        bindings.set(fact.symbol, value);
    }
    for (const [key, value] of extractPremiseBindings(questionText)) {
        bindings.set(key, value);
    }
    for (const [key, value] of extractPremiseBindings(answer)) {
        bindings.set(key, value);
    }

    const outcomes: BranchOutcome[] = [];
    for (const claim of detectBranchClaims(answer, conditionFacts, questionText)) {
        const inlined = inlineDefinitions(claim.fact.ast, conditionFacts, bindings);
        const evaluated = evaluateCondition(inlined, bindings);
        const actual = truthiness(evaluated);
        outcomes.push({
            ...claim,
            evaluatedCondition: renderCondition(inlined),
            actualConditionTrue: actual,
            status: actual === null
                ? 'undetermined'
                : actual === claim.claimedConditionTrue ? 'supported' : 'flagged'
        });
    }
    return outcomes;
}
