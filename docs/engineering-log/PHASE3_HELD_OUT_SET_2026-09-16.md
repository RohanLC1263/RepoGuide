# Phase 3 investigation: held-out set construction and parser-scope re-confirmation

**Status:** Investigation and artifact construction only. No evaluator code was written in this
pass, per the commissioning prompt's explicit instruction.

**Input:** `PHASE3_SCOPING_2026-09-16_BOOLEAN_EVALUATOR_PREREQS.md`'s three Phase 3 prerequisites.
Two (the harness, the parser scope) were evidenced against source already; this closes the third
(a held-out validation set) and re-confirms the parser-scope claims against current source, since
Phase 2 (ledger #12) and the confidence-badge redesign (ledger #49) both touched the codebase
after that scoping doc was written.

## Part 1: parser-scope prerequisite re-confirmed against current source

All four claims hold, **unchanged, at the same locations** cited in the scoping doc. Re-read
directly from `src/indexing/factExtractor.ts` and `docs/ISSUE_LEDGER.md` on 2026-09-16, not
assumed from the scoping doc's snapshot.

**1. `factExtractor.ts:233` — confirmed unchanged.**
```ts
// factExtractor.ts:226-237
if (node.type === 'if_statement') {
    const consequence = node.childForFieldName('consequence');
    if (consequence) {
        const consText = nodeText(consequence, unit.content);
        if (consText.includes('return') || consText.includes('throw') || consText.includes('raise')) {
            const condition = node.childForFieldName('condition');
            if (condition) {
                addFact(facts, unit, node, 'guard_clause', nodeText(condition, unit.content), 'string', 'high');
            }
        }
    }
}
```
Line 233 is still `addFact(facts, unit, node, 'guard_clause', nodeText(condition, unit.content), 'string', 'high')` — a `guard_clause` fact is still raw text (`nodeText`), with no parsed operator/operand structure. Did not move.

**2. `factExtractor.ts:171-188` — confirmed unchanged.**
```ts
// factExtractor.ts:171-188
if (node.type === 'binary_expression' && language !== 'python') {
    const operator = node.childForFieldName('operator');
    if (operator) {
        const opText = nodeText(operator, unit.content);
        if (opText === '??' || opText === '||') {
            const left = nodeText(node.childForFieldName('left')!, unit.content);
            const right = nodeText(node.childForFieldName('right')!, unit.content);
            addFact(facts, unit, node, 'fallback_chain', [left, right], 'list', 'high');
        }
    }
} else if (node.type === 'boolean_operator' && language === 'python') {
    const opText = nodeText(node.child(1)!, unit.content);
    if (opText === 'or') {
        const left = nodeText(node.child(0)!, unit.content);
        const right = nodeText(node.child(2)!, unit.content);
        addFact(facts, unit, node, 'fallback_chain', [left, right], 'list', 'high');
    }
}
```
Same line range, same shape: JS/TS walks `binary_expression` for `??`/`||` only, Python walks
`boolean_operator` for `or` only, and both capture a **flat left/right pair** via
`childForFieldName('left'/'right')` (JS/TS) or positional `child(0)`/`child(2)` (Python) — neither
recurses into a nested subexpression on either side. Did not move.

**3. `factExtractor.ts:226-233` (the `if_statement` condition anchor) — confirmed unchanged, same
location as item 1 above** (the scoping doc's citation for this anchor and for the `guard_clause`
fact itself are the same code block). `node.childForFieldName('condition')` is still exactly where
a full boolean-AST walk would need to attach, rooted at the same `if_statement` node.

**4. Ledger #63 / Go value facts — confirmed unchanged, re-verified beyond just re-reading the
ledger row.** The ledger row itself (`docs/ISSUE_LEDGER.md` #63) still states Go has no
`assignment`/`numeric_threshold`/`import`/`string_literal` facts. Independently re-verified against
`factExtractor.ts:83-107`, the only three call sites of `emitValueFacts` (the function that emits
`numeric_threshold`/`constant`, `factExtractor.ts:310-333`):
```ts
// factExtractor.ts:85, 92, 99 -- the three (and only three) callers of emitValueFacts
if (language === 'python' && node.type === 'assignment') { ... }
} else if ((language === 'typescript' || language === 'javascript') && (node.type === 'variable_declarator' || node.type === 'assignment_expression')) { ... }
} else if ((language === 'typescript' || language === 'javascript') && node.type === 'pair') { ... }
```
No `language === 'go'` branch exists anywhere in `extractFromNode` or `emitValueFacts`. Go still
gets `call_site`/`guard_clause`/`fallback_chain` facts (those blocks carry no language gate) but
zero value facts, exactly as ledger #63 states. **This did not change — Go remains excluded from
Phase 3's scope, and `docs/ISSUE_LEDGER.md` requires no update from this task.**

## Part 2: held-out repos

Both repos were cloned fresh and read by hand before any question was written, matching the
capability report's own sampler/strong_migrations discipline.

### TS/JS: `tim-kos/node-retry` (npm package `retry`)

**Commit pinned:** `11efd6e4e896e06b7873df4f6e187c1e6dd2cf1b`
**Chosen over:** `vercel/async-retry` (rejected — only 77 lines total, a thin wrapper around this
same `retry` package, not enough independent branch logic to support 5 non-contrived questions);
`tj/commander.js` (rejected — 6,503 lines across `lib/`, too large to fully hand-grade
proportionately to this task; briefly checked for a negation-through-assignment case anyway, see
below, but not adopted as primary).

**Shape confirmed by hand-reading:** 2 real source files, 262 lines total
(`lib/retry.js` 100 lines, `lib/retry_operation.js` 162 lines; `index.js` is a 1-line re-export).
Plain JS, no build step, no tree-sitter grammar gaps to worry about. Concrete branch-logic
evidence:
- `RetryOperation.prototype.retry` (`lib/retry_operation.js:43-93`) — a real state machine
  deciding whether to schedule another attempt: falsy-error early return (line 48-50),
  a `maxRetryTime` elapsed-time threshold check (line 51-56), and an exhausted-timeouts branch
  that behaves differently depending on whether `forever` mode cached extra timeouts at
  construction (line 60-68, tied to the constructor at line 20-22).
- `exports.timeouts` (`lib/retry.js:12-47`) — a guard clause (`minTimeout > maxTimeout` throws,
  line 28-30) before ever building the timeout array.
- `exports.operation` (`lib/retry.js:3-9`) — `forever: options && (options.forever ||
  options.retries === Infinity)`, a compound OR where either clause alone can enable forever mode.

This clears the bar: dense, real, non-CRUD conditional logic in under 300 lines.

**Negation-through-assignment: not found in this repo, reported honestly.** All three `!`
occurrences in the source (`lib/retry.js:37,66`, `lib/retry_operation.js:48`) negate directly
inside their own `if` condition, not a variable assigned earlier and negated later. A candidate
was found in `commander.js` (`_outputHelpIfRequested`, `lib/command.js:2700-2708`:
`const helpRequested = helpOption && args.find(...); if (helpRequested) {...}`) but it is a
positive compound-AND, not a negation, so it doesn't fill this gap either. This repo supplies
0 of the requested negation-through-assignment cases — see Part 3's honest-finding note.

### Python: `jd/tenacity`

**Commit pinned:** `3e58094d3bc414975aad9eadf343a32bdb3b89b3`
**Chosen over:** `litl/backoff` (rejected after reading `backoff/_decorator.py` — real logic, but
more scattered across decorator-configuration code than tenacity's `stop.py`/`retry.py`, which are
literally collections of isolated, composable boolean predicate classes; tenacity's shape is a
better match for writing clean, non-contrived per-condition questions).

**Shape confirmed by hand-reading:** `tenacity/stop.py` (139 lines), `tenacity/retry.py`
(316 lines), `tenacity/wait.py` (328 lines), `tenacity/__init__.py` (870 lines, core retry loop).
Concrete branch-logic evidence:
- `stop_after_attempt`/`stop_after_delay`/`stop_before_delay` (`stop.py:89-138`) — three
  numeric-threshold predicates (`>=` comparisons), one of which (`stop_before_delay`) sums two
  fields before comparing, distinguishing it from the simpler one directly above it.
- `wait_exponential.__call__` (`wait.py:226-244`) — a real 5-conjunct `and` chain (positivity of
  multiplier/max/exp_base, finiteness of max, and a log-based threshold on the exponent) deciding
  whether to short-circuit to the clamped max or compute `exp_base**exponent`.
- `wait_exponential_jitter.__init__` (`wait.py:291-311`) — two similar-looking guard clauses in
  sequence (`initial != 1 and multiplier != 1` raises; `initial != 1` alone only warns), where a
  model pattern-matching on "initial is deprecated" prose could easily pick the wrong one.
- `BaseRetrying._begin_iter`/`_post_retry_check_actions` (`__init__.py:441-468`) — the core loop,
  described fully below (this is where the negation-through-assignment cases live).

**Negation-through-assignment: 2+ cases, both from the same rich real region.**
`__init__.py:451`: `self.iter_state.is_explicit_retry = fut.failed and isinstance(fut.exception(), TryAgain)`,
immediately followed by `if not self.iter_state.is_explicit_retry:` (line 454) — the mechanical
inline analogue of `let q1 = !g1(p2)`, a boolean expression assigned to a field then negated on
the very next line. The SAME field is read again three lines later inside a compound negated-OR
at line 459: `if not (self.iter_state.is_explicit_retry or self.iter_state.retry_run_result):` —
`retry_run_result` is itself set by calling into a composed `retry_if_*` predicate from
`retry.py` (e.g. `retry_if_not_exception_type._check` at `retry.py:118-119` and `133-134`, both
themselves `not isinstance(...)`), so tracing this second usage genuinely crosses two files and
compounds two separate negations — see `tn_bool_6` below.

## Part 3: the question set (13 total, 6 node-retry + 7 tenacity)

Ground truth for every question below was established by reading the pinned commit's real source
and hand-computing the answer **before** indexing either repo in RepoGuide or asking it anything —
neither repo has been run through RepoGuide as part of this task.

### node-retry (`11efd6e4e896e06b7873df4f6e187c1e6dd2cf1b`) — 6 questions, all plain conditionals

**nr_bool_1.** If `RetryOperation.prototype.retry` is called with a falsy `err` (e.g.
`undefined`), does it schedule another attempt?
**Expected:** No — returns `false` immediately.
**Evidence:** `lib/retry_operation.js:48-50` (`if (!err) { return false; }`).
**Why this is a real boolean question:** requires recognizing the falsy-guard as an unconditional
early exit, not just noticing `retry()` exists and assuming it always schedules something.

**nr_bool_2.** An operation has `maxRetryTime` set to 5000 (ms) and started at time T. `retry()`
is called with a real `Error` at T+6000. Does it schedule another attempt?
**Expected:** No — `currentTime - this._operationStart` (6000) `>= this._maxRetryTime` (5000) is
true, so it records a timeout error and returns `false` without scheduling.
**Evidence:** `lib/retry_operation.js:51-56`.
**Why:** requires computing an elapsed-time threshold comparison, not locating a field by name.

**nr_bool_3.** All entries in `this._timeouts` have already been shifted off (the array is empty)
and the operation was created WITHOUT `forever`. If `retry()` is called again, does it schedule
another attempt?
**Expected:** No — `this._timeouts.shift()` returns `undefined`; `this._cachedTimeouts` was never
populated (forever wasn't set), so it falls through to `return false`.
**Evidence:** `lib/retry_operation.js:60-68`, cross-referenced with the constructor's conditional
cache population at `lib/retry_operation.js:20-22`.

**nr_bool_4.** Same setup as `nr_bool_3`, but the operation WAS created with `forever: true`.
Does `retry()` still schedule another attempt once the original timeouts array is empty?
**Expected:** Yes — forever mode populated `this._cachedTimeouts` at construction time, so the
`if (this._cachedTimeouts)` branch fires and reuses the last cached timeout instead of returning
`false`.
**Evidence:** `lib/retry_operation.js:20-22` (constructor) and `:61-69` (`retry()`).
**Why paired with nr_bool_3:** identical code region, one config flag flips which branch fires —
tests whether the model traces the *current* state rather than pattern-matching "timeouts empty
→ stop" from the first question.

**nr_bool_5.** Calling `require('retry').operation({ retries: Infinity })` (no explicit `forever`
key) — is the resulting operation's internal `forever` option true?
**Expected:** Yes — `retries === Infinity` alone satisfies the OR clause, independent of whether
`forever` was explicitly passed.
**Evidence:** `lib/retry.js:3-9`, specifically line 6:
`forever: options && (options.forever || options.retries === Infinity)`.

**nr_bool_6.** `exports.timeouts({ minTimeout: 5000, maxTimeout: 1000 })` is called (min greater
than max). Does it return a timeouts array, or throw?
**Expected:** Throws `Error('minTimeout is greater than maxTimeout')` — never reaches the
array-building loop.
**Evidence:** `lib/retry.js:12`, `:28-30`.

### tenacity (`3e58094d3bc414975aad9eadf343a32bdb3b89b3`) — 7 questions, 5 plain + 2 negation-through-assignment

**tn_bool_1.** Given `stop_after_attempt(max_attempt_number=3)` and
`retry_state.attempt_number == 3`, does the stop condition say to stop?
**Expected:** Yes — `3 >= 3` is true.
**Evidence:** `tenacity/stop.py:89-97`.

**tn_bool_2.** Given `stop_before_delay(max_delay=10)`, `retry_state.seconds_since_start == 8`,
and `retry_state.upcoming_sleep == 3`, does the stop condition say to stop?
**Expected:** Yes — `8 + 3 = 11 >= 10`.
**Evidence:** `tenacity/stop.py:120-138`, specifically the return at `:135-138`.
**Why:** requires summing two fields before comparing, distinguishing this predicate from the
simpler `stop_after_delay` immediately above it in the same file (which compares only one field).

**tn_bool_3.** Given `wait_exponential(multiplier=1, max=10, exp_base=2)` and
`retry_state.attempt_number == 6` (so `exponent = 5`), does `__call__` return the clamped `max`
value directly, or does it compute `exp_base**exponent`?
**Expected:** Returns the clamped max (10) directly — `exponent(5) > log2(10) - log2(1)`
(`5 > 3.32`) is true, along with the other four conjuncts (`multiplier>0`, `max>0`, `exp_base>1`,
`math.isfinite(max)`), so the early-return branch fires and `exp_base**exponent` is **never
evaluated**.
**Evidence:** `tenacity/wait.py:226-244`.
**Why:** a genuinely non-trivial 5-conjunct `and` chain with a log-based numeric threshold — the
shape a plausibility prior gets wrong by assuming the "normal" exponential-computation path runs.

**tn_bool_4.** Given `wait_exponential_jitter(initial=2, multiplier=3)` (both non-default), what
happens when this is constructed — does it succeed, warn, or raise?
**Expected:** Raises `ValueError` immediately — `initial != 1 and multiplier != 1` is true
(`2 != 1 and 3 != 1`), so it never reaches the deprecation-warning branch below it.
**Evidence:** `tenacity/wait.py:291-311`, specifically `:300-303`.
**Why:** two guard clauses in sequence that both mention `initial != 1`; only the first fires here,
and a model reasoning from the prose "the `initial` parameter is deprecated" could plausibly
conclude "warns" instead of "raises."

**tn_bool_5 (negation-through-assignment).** During one `iter()` call, `fut.failed` is `False`
(the wrapped function returned normally, no exception). Does `_run_retry` get scheduled as an
action for this iteration?
**Expected:** Yes. `is_explicit_retry = fut.failed and isinstance(...)` short-circuits to `False`
because `fut.failed` is `False`; then `if not self.iter_state.is_explicit_retry:` is
`if not False` → `if True` → `_run_retry` **is** scheduled.
**Evidence:** `tenacity/__init__.py:444-455`.
**Why this is the target shape:** a boolean expression is assigned to a field two lines before it
is negated and branched on — the mechanical analogue of `let q1 = !g1(p2)`.

**tn_bool_6 (negation-through-assignment, compound, cross-file).** The wrapped function raised a
`ValueError`. `Retrying` was configured with `retry=retry_if_not_exception_type(ValueError)`.
`fut.failed` is `True` and the exception is NOT a `TryAgain`. After `_run_retry` runs, does
`_post_retry_check_actions` schedule `_run_wait`/`_run_stop`, or does it immediately return the
result?
**Expected:** Immediately returns the result — no wait/stop scheduled. Trace: `is_explicit_retry
= True and isinstance(ValueError_instance, TryAgain)` → `False` (not a `TryAgain`), so
`is_explicit_retry = False`, meaning `_run_retry` **does** run. `retry_if_not_exception_type
(ValueError)._check(exc)` returns `not isinstance(exc, ValueError)` = `not True` = `False`, so
`retry_run_result = False`. Then `if not (self.iter_state.is_explicit_retry or
self.iter_state.retry_run_result):` = `if not (False or False)` = `if True` → the early-return
branch fires.
**Evidence:** `tenacity/__init__.py:444-461` and `tenacity/retry.py:107-119, 122-134`.
**Why this is the hardest question in the set:** it chains TWO separate negation-through-assignment
steps across two files, and the class name itself is a double negative
(`retry_if_NOT_exception_type` — retry unless a not-condition holds) layered on top of the
control-flow negation. This is exactly the compounding failure mode prerequisite 2's inlining
sub-component exists to catch, not a single inline `!`.

**tn_bool_7.** Given `stop_any(stop_after_attempt(5), stop_after_delay(60))`,
`retry_state.attempt_number == 3`, and `retry_state.seconds_since_start == 65`, does the combined
stop condition say to stop?
**Expected:** Yes — `stop_after_attempt` alone gives `False` (`3 < 5`), but `stop_after_delay`
gives `True` (`65 >= 60`), and `stop_any` is `any(...)` over both, so the combination is `True`.
**Evidence:** `tenacity/stop.py:45-53, 89-97, 100-117`.
**Why:** a composed OR where one sub-condition alone says "no" — tests whether the model holds
both sub-results before concluding, rather than stopping at the first (negative) one.

## Honest findings, not hidden

- **node-retry supplies 0 negation-through-assignment cases.** Its source is small and written in
  a direct, no-intermediate-variable style — every negation in the file negates inline inside its
  own `if`. This is a real property of the repo, not a search failure: `commander.js` was checked
  as a fallback and also did not supply a clean case (its closest candidate,
  `_outputHelpIfRequested`'s `helpRequested`, is a positive compound-AND, not a negation). The
  validation set's negation-through-assignment coverage therefore comes entirely from tenacity.
  If Phase 3's implementation needs guaranteed per-language coverage of this specific pattern
  (rather than "at least one language exercises it, out of the two-repo minimum"), a third,
  TS/JS-specific repo search targeting this pattern explicitly would be needed before
  implementation — flagged here rather than assumed solved.
- **Both repos cleared the branch-density bar decisively, not marginally.** Neither required
  stretching for a 5th or 6th question; tenacity in particular produced enough real material that
  7 questions were written without exhausting `stop.py`/`retry.py`/`wait.py`'s supply of isolated
  boolean predicates. This is a stronger position than the scoping doc's cautious framing assumed
  might be needed.
- **Go remains correctly out of scope** (Part 1, item 4) — nothing found here should be read as
  widening Phase 3 back toward Go.

## What this unblocks, and what it does not

This closes prerequisite 3 (the held-out set) and re-confirms prerequisite 2's scope (the parser
work itself is still unbuilt — nothing in this task built any part of it). Prerequisite 1 (the
harness) was already settled as gone in the ADR. The next step is the Phase 3 implementation
prompt itself, written against these two real repos, their pinned commits, and this exact
13-question set with pre-established ground truth — not against a proposal.
