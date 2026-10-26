# Prompt for Claude Code: confidence-badge redesign using real per-check signal

Copy-paste this into Claude Code inside the RepoGuide repo. This is the ADR's confidence-badge
redesign step (`ADR_2026-09-14_REASONING_VERIFICATION_ROOT_CAUSE_AND_DESIGN.md`), sequenced ahead
of Phase 3 per `PHASE3_SCOPING_2026-09-16_BOOLEAN_EVALUATOR_PREREQS.md`'s recommendation. Phase 1
(#64/#65) and Phase 2 (#12's unnamed-call check, `callGraphRelationVerifier.ts`) are both shipped
and independently verified — this uses their output as real input for the first time.

## What's actually there today (read this before designing anything)

`src/query/queryDispatcher.ts:219-242`, `confidenceFromGate()` — the real, current logic:
```
block            -> low
revise, or any unsupported_claims -> medium
clean pass       -> evidenceCount >= 3 ? high : medium
```
That's it. The badge is the gate's three-way outcome plus one evidence-count threshold. Ledger #49
measured this at Spearman 0.076 against graded correctness on axios, and on the sampler run `high`
held all 8 fully-correct answers **and both wrong ones**.

**The blocking discovery for this task**: `AnswerGate.verify()`'s return type
(`GateResult`, `answerGate.ts:16-24`) has no structured per-check data. `diagnostics` is a flat
`string[]` of human-readable log lines; `unsupported_claims`/`removed_or_rewritten_claims` are
flat string arrays with no record of which check produced them or whether a given check even had
anything to evaluate for this answer. **There is currently no way to compute "fraction of
applicable checks that passed" because the raw per-check applicability/outcome data doesn't
exist.** This task has two real steps, not one — instrument first, then redesign the badge from
what instrumentation produces.

## Step 1: structured per-check outcomes on `GateResult`

Add a new, additive field — do not remove or restructure the existing ones; other code depends on
them (`renderWithheldAnswer`, the eval harness, `reportWriter.ts`'s gate-derived confidence
detection). Something in this shape:

```ts
interface CheckOutcome {
    checkId: string;   // '1' | '3' | '3b' | '4' | '5' | '6' | '6a' | '6a2' | '6b' | '6c' | '6c2' | '6d'
    applicable: boolean;  // did this check find anything relevant to evaluate in this answer?
    result: 'supported' | 'flagged' | 'skipped' | 'not_applicable';
}
// GateResult gains: checks: CheckOutcome[]
```

Walk each check site in `answerGate.ts`'s `verify()` (the numbered-check structure is already
documented in `docs/engineering-log/REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §7.1 if you want
the full list with line-level context) and record, for each one:
- **`not_applicable`**: the check found nothing of its shape in the answer at all (no numeric
  claims, no fenced code, no unnamed relation claims, etc.) — this is the common case per-check,
  per-answer, and it must be distinguishable from a check that ran and found everything clean.
- **`applicable, supported`**: the check found something to verify and it checked out.
- **`applicable, flagged`**: the check found something and downgraded/caveated/removed it
  (covers `revise`-tier outcomes) or blocked on it (covers `block`-tier outcomes) — record which,
  the composite in Step 2 needs to distinguish a block-worthy finding from a caveat-worthy one.

This is mechanical but touches most of a large file — do it check by check, and after each one add
or run its existing test file before moving to the next, rather than one large diff at the end.

## Step 2: the composite badge

Replace `confidenceFromGate()`'s level computation (keep the function signature and its other
return fields — `topFiles`, `chunkCount`, `explanation`, etc. — unchanged) with one built from
`GateResult.checks`:

- **`block` is still an unconditional floor → `low`.** A block means a check found and confirmed a
  real fabrication; nothing about per-check counting should ever override that.
- **Avoid the vacuous-pass trap the ADR names explicitly (its rejected Option D).** An answer with
  **zero applicable checks** — no numeric claims, no fenced code, no relation claims, nothing any
  check had material to evaluate — has provided **no evidence either way**, and must not default
  to `high` just because nothing failed. Land this case at `medium` at best, not `high`, regardless
  of evidence volume.
- **`high` should require some minimum number of checks to have actually applied and all of them
  to have come back `supported`** — not "all checks that ran, ran clean" when "ran" might mean one
  thin numeric check on an otherwise unverifiable prose answer. Pick a concrete minimum (2 is a
  reasonable starting point given how many checks now exist post-Phase-1/2) and justify it against
  the measurement in Step 3, not by assumption.
- **`medium`** covers: at least one applicable check `flagged` at the caveat tier (not block), or
  zero applicable checks at all (per the vacuous-pass point above).
- Keep `evidenceCount`/retrieval volume as a tiebreaker or secondary signal if useful, but it must
  not be able to promote an answer to `high` on its own the way it currently can.

This is a design, not a formula to copy verbatim — the shape above is a floor, not a spec. Whatever
you land on, it must satisfy: (a) it uses `GateResult.checks` from Step 1 as its primary signal,
not a re-derivation of the old outcome-only logic; (b) it cannot output `high` from zero applicable
checks; (c) `block` is always `low`.

## Step 3: remeasure — this is the ship gate, not a formality

- Re-run the same axios question set ledger #49 was measured on (`2026-09-13T17-29-58-285Z.json`
  is the recorded run referenced in the capability report) through the new composite and compute
  Spearman against the same manually-graded correctness labels used there.
- Also re-score the sampler run from `REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §10.2 by hand
  against its already-published grades (C/P/W per question) — confirm the two wrong answers
  (`sm_bool_3`, `sm_dep_2`) no longer land at `high` now that Phase 2's check has real material to
  flag on `sm_bool_3` specifically, and report honestly if `sm_dep_2` (a retrieval miss, not a
  verification-catchable error) still does, since no check in this pipeline is designed to catch a
  missing retrieval.
- **Ship only if the new Spearman beats 0.076.** If it doesn't clear that bar, say so plainly in
  the ledger rather than shipping a differently-computed badge that isn't actually more calibrated
  — an honest negative result here is a valid outcome, not a failure of the task.

## Definition of Done (per `CLAUDE.md`)

1. Tests: new tests for `GateResult.checks` on representative answers (an answer with zero
   applicable checks, one with a `6c2`-flagged claim, one with a `block`), and for the composite
   badge's level computation across the same cases. Full existing gate/citation/relation test
   families re-run with zero regressions (the same discipline Phase 1 and Phase 2 both used).
2. Confirm `confidenceFromGate()`'s two real call sites in `queryDispatcher.ts` (chat/single-shot,
   the decomposed-answer path) both receive and use the new `GateResult.checks` data — trace it,
   don't assume the signature change propagates cleanly.
3. No orphaned old badge logic left running in parallel — the old outcome-only computation should
   be gone from the live path, not kept alongside the new one "just in case."
4. No scratch files outside `test/`/`scripts/`.
5. Update `README.md` if it currently describes the confidence badge's meaning inaccurately given
   this change.
6. Update `docs/ISSUE_LEDGER.md` #49 with the new measured Spearman (both axios and sampler),
   whether it cleared the 0.076 bar, and the exact composite rule shipped — recount any test
   figures directly (`grep -c "^test("`) before citing them, per the discipline the #64 ledger
   correction and Phase 2's clean count both established.
