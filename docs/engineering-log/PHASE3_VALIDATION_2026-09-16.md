# Phase 3 validation: gate check 6e against the held-out set

> **2026-10-21 update:** ledger #67 (the indexing gap behind every node-retry miss below) is fixed.
> The node-retry half was re-run, and 6e produced its first measured false flag (ledger #69). See
> `LEDGER67_FIX_VALIDATION_2026-10-21.md`. The numbers below are the original 2026-09-16 run,
> unchanged.

**Decision:** ship as-is (Option 1). Check 6e's code — the boolean-AST walk, negation-through-
assignment inlining, the premise-completeness gate, and the gate wiring — is not modified by this
document. This is the write-up of the Step 5 measurement and the closeout of Phase 3
(`ADR_2026-09-14_REASONING_VERIFICATION_ROOT_CAUSE_AND_DESIGN.md`), not a code-fix pass.

## Headline result

**Catch rate: 0/4. False-flag rate: 0/3.**

13 questions, 2 repos (`docs/engineering-log/PHASE3_HELD_OUT_SET_2026-09-16.md`), run live against
freshly indexed clones at the pinned commits. 6e never rendered a `flagged` verdict on a real
inversion, and never rendered a `flagged` verdict on a correct answer either. Do not read this as
"the check doesn't work" — decomposed by cause below, 6e's own logic caused zero of the misses.

## Full result table

| ID | Gate outcome | Delivered? | Correctness | 6e result | Root cause |
|---|---|---|---|---|---|
| nr_bool_1 | pass | yes | correct | not_applicable | indexing gap (#67) |
| nr_bool_2 | block | no (withheld) | — | not_applicable | withheld by check 1 (unrelated numeric contradiction); condition also outside indexed range |
| nr_bool_3 | pass | yes | correct | not_applicable | indexing gap (#67) |
| nr_bool_4 | pass | yes | **INVERTED** | not_applicable | indexing gap (#67) |
| nr_bool_5 | pass | yes | **INVERTED** | not_applicable | indexing gap (#67) |
| nr_bool_6 | block | no (withheld) | — | not_applicable | withheld by check 3b (fenced code not found); condition also outside indexed range |
| tn_bool_1 | block | no (withheld) | — | not_applicable | withheld by check 1 (numeric contradiction, unrelated to the boolean claim) |
| tn_bool_2 | block | no (withheld) | — | **applicable/supported** (on the draft) | withheld by checks 1+3b (unrelated numeric/fence contradictions); 6e itself correctly evaluated the boolean claim before the block |
| tn_bool_3 | block | no (withheld) | — | not_applicable | withheld by check 1 |
| tn_bool_4 | revise | yes | correct | **applicable/SUPPORTED** | correctly adjudicated — the one case with a fully quotable, resolvable claim |
| tn_bool_5 | pass | yes | **INVERTED** | not_applicable | claim-detection gap — answer never quoted the condition |
| tn_bool_6 | pass | yes | **INVERTED** | **applicable/SKIPPED** | correct abstention — premise gate could not resolve a runtime-configured receiver |
| tn_bool_7 | block | no (withheld) | — | not_applicable | withheld by check 1 |

**Node-retry:** 6 questions. 2 withheld, 4 delivered (2 correct, 2 inverted). 6e: not_applicable on
all 6 — every one of these conditions lives in code ledger #67 found was never indexed.

**Tenacity:** 7 questions. 4 withheld, 3 delivered (1 correct, 2 inverted). 6e: applicable on 3
(1 on a withheld draft, 1 supported on the correct delivered answer, 1 skipped on an inverted
delivered answer), not_applicable on 4.

## The four real inversions, decomposed by cause

**`nr_bool_4`, `nr_bool_5` — structurally invisible to 6e, not a 6e defect.** Both conditions live
in code ledger #67 found was never indexed at all: node-retry's `lib/` is 264 lines across 13
functions and the built index contains exactly 2 logical units, covering lines 1-1 and 1-23. The
conditions these two questions turn on (the exhausted-timeouts/forever-cache branch in
`retry_operation.js`, the `forever` OR-clause in `retry.js`) are outside both units. 6e had no
`parsed_condition` fact to evaluate against either one — there was nothing to be wrong about.

**`tn_bool_5` — a claim-detection gap upstream of 6e, not a 6e defect.** The delivered answer never
quoted the condition it was reasoning about (`is_explicit_retry = fut.failed and isinstance(...)`)
and never named the guard's exact consequence text closely enough for pass 2's anchoring to fire.
`detectBranchClaims` therefore never recognized a checkable boolean claim existed, so evaluation
was never reached. This is real and worth its own future ledger row if this check is revisited —
not fixed in this pass, per the Option-1 decision, and noted below as a candidate follow-up.

**`tn_bool_6` — 6e anchored and correctly abstained. This is Step 3 working as designed, not a
miss in the sense that matters.** `retry_run_result`'s value depends on `self.retry(retry_state)`,
a call through a runtime-configured receiver the premise-completeness gate could not resolve to a
concrete boolean. Rather than guess, 6e recorded `skipped` and rendered no verdict — it did not
endorse the inverted claim, which is the entire point of the three-valued gate (§1.3's finding
#3: abstain on an unresolved premise rather than pick a branch).

**`tn_bool_4` — the one case 6e could fully adjudicate, and it got it right.** Both `initial != 1`
and `multiplier != 1` were quotable, both leaves resolved from the question's stated values, and
6e evaluated the guard correctly (`supported`), agreeing with a delivered answer that was in fact
correct.

**Net:** 0 false positives across the whole set; correct behavior on both cases where 6e had enough
to work with (one correct verdict, one correct abstention); zero cases where 6e's own reasoning
caused a miss. Every miss traces to something outside 6e — indexing (#67) or claim detection.

## A caveat on the false-flag denominator

"False-flag rate 0/3" is literally true (0 `flagged` verdicts across 3 delivered-correct answers),
but two of those three (`nr_bool_1`, `nr_bool_3`) were `not_applicable` for the same indexing-gap
reason as the inversions above — 6e never rendered any verdict on them at all. Only `tn_bool_4`
was a case where 6e actually evaluated a correct answer and correctly did not flag it. Read "0/3"
as "0 flags on 3 correct answers," not as "checked 3 correct answers and flagged none" — the
denominator includes cases 6e never engaged with.

## Honest methodology caveat: this is not a clean held-out measurement

The held-out answers were used as a debugging surface during development. Five detector defects
surfaced that way before this final run:

- **Three genuine correctness bugs** that would have been wrong on any input, not just this set:
  verdict text about a quoted condition being mined as a premise binding (`` `!err` is false ``
  silently bound `err = false`, which would have inverted evaluation against correct answers); the
  identical hole for Python's `not` keyword; and a branch claim anchoring onto an unrelated guard
  merely because it shared the same return value (`!err` vs. the exhausted-timeouts guard, both
  `return false`).
- **Two applicability widenings** driven by seeing these specific answers: generalizing which
  branch consequences count as adjudicable beyond `return <literal>`/`throw`/`raise` to arbitrary
  side-effecting statements (needed for tenacity's `self._add_action_func(self._run_retry)`-style
  guard bodies), and collapsing duplicate identical conditions (tenacity ships parallel sync/async
  implementations of the same guards) plus stripping prose out of a branch's own string literals
  before using it as a matching anchor.

All five fixes are real and defensible in isolation, and all are pinned by regression tests. But
their existence means the final numbers above come from a set that *informed* development, which
weakens the claim that this is a clean held-out measurement in the sense the ADR asked for. A
second, genuinely untouched repo — indexed and run exactly once, with no detector changes made in
response to what it showed — would be needed to quote a number without this caveat attached. That
work was not done in this pass.

## Candidate follow-ups (not implemented here)

- Detection: recognize a boolean claim from a paraphrased description of a condition, not only a
  literal backtick-quote or a named function's exact consequence text (the `tn_bool_5` gap).
- A genuinely untouched third repo, run once, to produce a number without the debugging-surface
  caveat above.
- Ledger #67 (indexing gap) is the single largest contributor to the miss count on this set — see
  that row for scope; not re-measured or re-scoped here.

## Cross-references

- `docs/engineering-log/PHASE3_SCOPING_2026-09-16_BOOLEAN_EVALUATOR_PREREQS.md` — the three
  prerequisites this phase was gated on.
- `docs/engineering-log/PHASE3_HELD_OUT_SET_2026-09-16.md` — the two repos, pinned commits, and
  full 13-question set with source-cited ground truth.
- `docs/ISSUE_LEDGER.md` #1 (the underlying boolean/branch reasoning ceiling — 6e is a detection
  layer on top of it, not a fix for it), #67 (the indexing gap), and the new row for 6e itself.
