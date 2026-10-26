# Prompt for Claude Code: Phase 3 implementation — the §1.3 boolean/branch-consistency evaluator

Copy-paste this into Claude Code inside the RepoGuide repo. This is the real implementation, not a
proposal — it's written against real evidence: `PHASE3_SCOPING_2026-09-16_BOOLEAN_EVALUATOR_PREREQS.md`
(the design) and `PHASE3_HELD_OUT_SET_2026-09-16.md` (two real repos, pinned commits, 13 hand-graded
questions with source-cited ground truth established before either repo touched RepoGuide). Both
inputs have been independently re-verified against current source and the actual external repos — do
not re-derive them, build against them.

## What this closes

Phase 1 (#64/#65) and Phase 2 (#12, `callGraphRelationVerifier.ts`) are shipped. The confidence badge
(#49) reads `GateResult.checks` and is already schema-driven — it counts applicable checks and their
outcomes generically, so a new check slots in without touching `confidenceFromGate()`. This phase adds
that new check: **conditional-logic inversion**, the `sm_bool_3` failure class (`LIMITATIONS.md` §1.3)
where a boolean claim about branch behavior is asserted with high confidence but is traceably wrong.

## Step 1: full boolean-AST walk (TS/JS/Python)

`factExtractor.ts:171-188`'s `fallback_chain` extraction only captures a flat left/right pair from
`binary_expression` (`??`/`||`) or `boolean_operator` (`or`). Build a new, separate extraction that
recurses the **full** condition subtree rooted at the same `if_statement` condition node used for
`guard_clause` (`factExtractor.ts:226-233`):

- TS/JS: recurse `binary_expression` (all operators relevant to boolean logic, not just `??`/`||`)
  and `unary_expression` (for `!`), preserving short-circuit order (left before right).
- Python: recurse `boolean_operator` (`and`/`or`) and `not_operator`.
- Output a small internal AST shape shared across both languages: `{ op: string, left: CondNode |
  string, right?: CondNode | string }` for binary nodes, `{ op: 'not', operand: CondNode | string }`
  for negation, and a leaf string for anything that bottoms out in an identifier or literal.
- Do not touch or replace the existing `fallback_chain` extraction — this is additive, a new fact
  type (e.g. `parsed_condition`), not a rewrite of `guard_clause`/`fallback_chain`.

## Step 2: negation-through-assignment inlining

When a leaf in the parsed condition is a bare identifier, check whether an `assignment` fact
(`factExtractor.ts:83-107`, `emitValueFacts`) defines that identifier in the same logical unit or an
earlier one in the same file, and whether that assignment's right-hand side is itself a negation or
comparison. If so, inline that definition into the leaf before evaluation. This must handle the
**chained, cross-reference case** validated in `PHASE3_HELD_OUT_SET_2026-09-16.md`'s `tn_bool_6` —
`is_explicit_retry` is assigned once, read and negated, and a *second*, related field
(`retry_run_result`) is set by a call into a different module's predicate class that is itself a
negation (`retry_if_not_exception_type`'s `not isinstance(...)`) — so inlining needs to follow an
assignment's right-hand side into a called predicate's own logic when that predicate is a known,
resolvable boolean-returning construct, not just a local variable's literal value. If the call target
can't be resolved to inlineable logic, that leaf should fail the premise-completeness gate (Step 3),
not be guessed at.

## Step 3: premise-completeness gate

Before evaluating any parsed condition, every leaf must resolve to either: (a) a value the answer's
own evidence citations explicitly assert, or (b) an `assignment`/`numeric_threshold`/`constant` fact
already extracted (inlined per Step 2). Any leaf that resolves to neither → the check's outcome for
this claim is `not_applicable` or an explicit "cannot determine," never a guessed `supported`/`flagged`
verdict. This is a deterministic check, not a model call — §1.3's original failure was exactly a model
picking a branch instead of abstaining because this gate didn't exist.

## Step 4: wire into AnswerGate

Add this as a new numbered check (pick the next unused ID — `6b`/`6c`/`6c2`/`6d` are already taken;
confirm the actual next free slot against `answerGate.ts` before naming it, don't assume). Record its
outcome via the existing `CheckOutcome`/`summarizeCheck()` pattern from the badge redesign (`not_applicable`
when the answer made no boolean/branch claim the parser can parse, `supported` when the traced result
matches the answer's claim, `flagged` when it contradicts). Confirm the three real `answerGate.verify()`
call sites in `queryDispatcher.ts` all reach this check — the same "trace it, don't assume the wiring
propagates" discipline Phase 2's completion required.

## Step 5: validate against the real held-out set — this is the ship gate, not a formality

Run the evaluator against all 13 questions in `PHASE3_HELD_OUT_SET_2026-09-16.md` (`nr_bool_1`-`6` on
`tim-kos/node-retry` at `11efd6e4e896e06b7873df4f6e187c1e6dd2cf1b`, `tn_bool_1`-`7` on `jd/tenacity` at
`3e58094d3bc414975aad9eadf343a32bdb3b89b3`). For each, index the repo fresh, ask RepoGuide the question
as written, and grade the evaluator's verdict against the pre-established ground truth in that doc —
do not re-derive ground truth from the model's own output.

Report, honestly and separately:
- **Catch rate**: of the questions where a wrong/invented boolean claim would plausibly be made,
  how many did the check flag.
- **False-flag rate**: of the questions with a correct, traceable answer, how many did the check
  wrongly flag as inconsistent. This matters as much as catch rate — an evaluator that flags
  everything has a perfect catch rate and is useless.
- **The known asymmetry**: `tn_bool_5`/`tn_bool_6` are the only negation-through-assignment cases in
  this set (both on tenacity/Python) — node-retry supplies none (a real, disclosed property of that
  repo, not a gap in the validation set's construction). Report Step 2's TS/JS inlining path as
  validated only against plain conditionals in this round, not against a chained-negation case, and
  say so plainly rather than implying parity with the Python result. Do not fabricate a synthetic
  TS/JS negation case to manufacture symmetry — an honest gap here is a valid outcome, matching the
  standard the badge redesign and Phase 2 both already used.
- Re-run the full existing gate/citation/relation/badge test families with zero regressions.

## Definition of Done (per `CLAUDE.md`)

1. New tests for the boolean-AST walk, the inlining logic (including a chained cross-file case
   modeled on `tn_bool_6`'s shape), the premise-completeness gate's abstention behavior, and the new
   check's `CheckOutcome` recording — plus the full 13-question held-out run as a recorded, checked-in
   result (not just a console log), and full existing suites re-run clean.
2. Confirm the new check reaches all three real `answerGate.verify()` call sites in
   `queryDispatcher.ts` — trace it.
3. No orphaned parallel logic — this is additive to `factExtractor.ts` and `answerGate.ts`, not a
   second condition-parsing path alongside the existing `fallback_chain`/`guard_clause` extraction.
4. No scratch files, no leftover clones of either held-out repo, outside `test/`/`scripts/`.
5. Update `README.md`/`LIMITATIONS.md` if either currently overstates or understates boolean/branch
   reasoning coverage given this change — including the TS/JS negation-inlining validation gap above.
6. Update `docs/ISSUE_LEDGER.md`: close or update the row tracking §1.3's boolean-reasoning ceiling
   with the measured catch rate, false-flag rate, and the disclosed TS/JS validation asymmetry — recount
   any test figures directly (`grep -c "^test("`) before citing them, per this engagement's standing
   discipline.
