# Prompt for Claude Code: fix 6e false flag (#69), then widen claim detection (tn_bool_5 gap)

Copy-paste this into Claude Code inside the RepoGuide repo. Two changes to check 6e's claim
anchoring, in a fixed order: TIGHTEN first (#69), then WIDEN detection. Widening before tightening
would add more false flags like #69. Do not touch the boolean-AST walk, inlining, or the
premise-completeness gate; this is claim detection/anchoring only, in
`src/query/branchConsistencyVerifier.ts` (`detectBranchClaims` and its helpers).

Context: `LEDGER67_FIX_VALIDATION_2026-10-21.md` (ledger #69), `PHASE3_VALIDATION_2026-09-16.md`
(the `tn_bool_5` detection gap), `PHASE3_HELD_OUT_SET_2026-09-16.md` (13 questions, pinned commits).

## Part 1: fix #69 (tighten anchoring)

Reported cause, traced but NOT replayed: in pass 2 (lines ~604-646), a guard becomes a candidate
once its enclosing function's name (`fact.symbol`) appears in the sentence (line ~612), and for
`effect`-verb guards the outcome phrase is built from the guard's own identifiers (line ~618). When
a guard's effect identifier equals the enclosing function's name (node-retry `exports.timeouts`,
guard at `retry.js:37` pushing to `timeouts`), one passing mention of "timeouts" satisfies both
tests and the guard is treated as the claim.

1. **Replay first.** Take the real nr_bool_5 answer from the Phase 3 re-run (re-clone node-retry at
   `11efd6e4e896e06b7873df4f6e187c1e6dd2cf1b` outside the repo if needed), run it through
   `detectBranchClaims`, and confirm the actual anchoring path. If the cause differs from the report,
   say so and fix the real one.
2. **Tighten.** For `effect` guards, the effect identifier must not count as an outcome match when it
   equals (or is only a substring of) the enclosing symbol name; and a claim must be backed by the
   condition's OWN identifiers appearing in the sentence context, not just the function name plus a
   shared word. Reuse `conditionContextScore`/`pickUniqueBestCandidate` rather than adding a parallel
   scorer; if a minimum score threshold is the right tool, justify the value from data, not a guess.
3. **Regression test** built from the real nr_bool_5 answer text, asserting no claim is anchored.
   It must fail on the pre-fix code.

## Part 2: widen detection to paraphrased conditions (tn_bool_5 class)

The `tn_bool_5` answer never quoted `is_explicit_retry = fut.failed and isinstance(...)` or named
the guard's consequence text closely enough, so no claim was detected. Design a detection path for a
paraphrased description of a condition, anchored on structure (the condition's own identifiers, e.g.
`is_explicit_retry`, `fut.failed`, plus the consequence action), not on exact text.

Hard constraints:
- **Precision before recall.** Every new detection path needs a unique-best-candidate rule like the
  existing one. An ambiguous match must produce no claim, never a guess.
- Write down, before coding, 3 realistic false-flag scenarios for the new path (like #69) and add a
  test for each.
- The premise-completeness gate stays the safety net: an unresolvable leaf must still abstain.

## Validation (this is the ship gate)

1. Re-run node-retry (6 questions) and tenacity (7 questions, clone at
   `3e58094d3bc414975aad9eadf343a32bdb3b89b3`) end to end on `qwen2.5-coder:7b`, one run each.
   Report per question: gate outcome, 6e result, correctness vs the ground truth in
   `PHASE3_HELD_OUT_SET_2026-09-16.md`.
2. Report catch rate and false-flag rate with the denominators spelled out (count only answers 6e
   actually engaged with, as `PHASE3_VALIDATION_2026-09-16.md` did).
3. **State plainly that these numbers are not a clean held-out measurement.** This set has already
   informed development twice. Do not tune further in response to what this run shows. A clean
   number needs a separate, untouched third repo run exactly once; list that as a follow-up, do not
   do it here.
4. If tn_bool_5 is still not detected, or a new false flag appears, report it honestly and record it
   in the ledger. An honest negative result is acceptable; do not widen further to chase it.

## Definition of Done (per `CLAUDE.md`)

1. Part 1 root cause confirmed by replay; regression test fails pre-fix, passes post-fix.
2. Part 2 tests include the 3 false-flag scenarios plus a positive case modeled on tn_bool_5.
3. Full `npm run compile && npm run lint && npm run test:unit` green; recount test figures with
   `grep -c "^test("` before citing them.
4. `docs/ISSUE_LEDGER.md`: #69 updated (Fixed or honestly still open); #68 gets the new measured
   rates; new row if Part 2 surfaces a new gap. Update `LIMITATIONS.md` and `CHANGELOG.md` to match.
5. New write-up in `docs/engineering-log/` with the result table and the not-clean-held-out caveat.
6. No scratch files outside `test/`/`scripts/`; delete both clones. Do not commit.
