# Prompt for Claude Code: Phase 3 closeout — write-up, ledger, docs, cleanup

Copy-paste this into Claude Code inside the RepoGuide repo. Steps 1-4 of Phase 3 are built, wired,
and tested (41 new tests, full suite was 1026/1026 before the final measurement). The final held-out
run is complete on both repos, both runs finished, nothing still running. This is the decision from
that result: **finish as-is (option 1)** — ship check 6e's code, write up the honest result, do not
reopen the evaluator logic. This is a documentation, ledger, and cleanup pass, not a code-fix pass.

## The decision and why, so the write-up reflects it accurately

Final measured result: 13 questions, 2 repos. Withheld by the gate: 2 (node-retry) + 4 (tenacity).
Delivered: 4 + 3. Delivered correct: 2 + 1. Delivered inverted: 2 + 2. 6e adjudicated 0 of the
node-retry cases and 2 of the tenacity cases (1 `supported`, 1 `skipped`). **Catch rate: 0/4. False-flag
rate: 0/3.**

Do not write this up as a flat "0/4, the check doesn't work." Decomposed by cause, across the 4 real
inversions:
- **`nr_bool_4`, `nr_bool_5`** — structurally invisible to 6e. Both conditions live in code that
  ledger #67 found was never indexed at all (node-retry's `lib/` produces 2 logical units for 264
  lines across 13 functions). 6e had no fact to evaluate against either one. Not a 6e defect.
- **`tn_bool_5`** — a claim-detection gap upstream of 6e. The delivered answer never quoted the
  condition it was reasoning about, so the claim-extraction step that feeds 6e never recognized a
  checkable boolean claim existed. Also not a 6e defect — a separate, smaller, and more tractable gap
  worth its own future ledger row if this is revisited (do not fix it in this pass).
- **`tn_bool_6`** — 6e *did* anchor on this one and correctly abstained (`skipped`) rather than
  endorse the inverted claim, because `retry_run_result`'s value depends on a runtime-configured
  receiver the premise-completeness gate correctly could not resolve. This is Step 3 working exactly
  as designed — abstain rather than guess — not a miss in the sense that matters (it did not produce
  a false `supported`).
- **`tn_bool_4`** — the one case 6e could fully adjudicate, and it got it right (`supported`, and the
  delivered answer was in fact correct).

So: 0 false positives across the whole set, correct behavior on both cases where 6e actually had
enough to work with (one correct verdict, one correct abstention), and zero cases where 6e's own logic
caused a miss — every miss traces to something outside 6e (indexing, or claim detection). That is the
finding to report, not "the evaluator failed."

## Step 1: write `docs/engineering-log/PHASE3_VALIDATION_2026-09-16.md`

Include, at minimum:
- The full 2-repo/13-question result table (withheld / delivered / delivered-correct /
  delivered-inverted / 6e-adjudicated, per repo).
- Catch rate 0/4 and false-flag rate 0/3, stated plainly, not buried.
- The four-case root-cause breakdown above, each tied to its actual case ID and the specific reason
  (indexing gap / detection gap / correct abstention / correct adjudication).
- **The honest methodology caveat**: the held-out answers were used as a debugging surface during
  development — five detector defects surfaced that way (three genuine correctness bugs that would be
  wrong on any input, two applicability widenings driven by seeing these specific answers). State
  plainly that this weakens the final numbers' claim to be a clean held-out measurement, and that a
  second, genuinely untouched repo would be needed for a number that can be quoted without that
  caveat. Do not omit this to make the result look cleaner.
- A one-line pointer to ledger #67 as the largest single contributor to the miss count, without
  re-scoping or re-measuring it here.

## Step 2: ledger updates

- Add a new row (next available ID) for check 6e itself: what it does, that it shipped, and the
  measured 0/4 catch / 0/3 false-flag result with a link to `PHASE3_VALIDATION_2026-09-16.md`. Cross-
  reference ledger #1 (the underlying boolean/branch reasoning-ceiling item) — 6e is a detection layer
  on top of that ceiling, not a fix for it; #1 should note 6e's existence and its measured limits, not
  be marked resolved.
- Fix #67's citation now that `PHASE3_VALIDATION_2026-09-16.md` actually exists (it was written
  referencing that file before the file existed — confirm the reference now resolves correctly).
- Recount any test figures directly (`grep -c "^test("`) before citing them anywhere, per this
  engagement's standing discipline — do not carry forward a remembered count.

## Step 3: docs

Update `README.md`/`LIMITATIONS.md` to describe what 6e does and does not cover, honestly: it detects
conditional-logic inversion when a boolean claim is quotable and its leaves are resolvable, it never
false-flags in this measurement, and its current real-world catch rate is limited primarily by
indexing coverage (#67) and claim-detection (paraphrase vs. quote), not by its own reasoning. Do not
describe it as "catches inverted boolean logic" without that qualification — that would overstate it
past what was measured.

## Step 4: full regression + cleanup

- Re-run `npm run compile && npm run lint` and the full `npm run test:unit` — this has not been
  re-run since the last three detector fixes landed; confirm clean, not just the Phase 3 subsets.
- Remove both cloned held-out repos from `eval_repos/` (node-retry, tenacity) — the pinned commits and
  full question set already live in `PHASE3_HELD_OUT_SET_2026-09-16.md`, so the clones are not needed
  after this write-up lands.
- No other scratch files outside `test/`/`scripts/`.

## What NOT to do in this pass

Do not modify the boolean-AST walk, the inlining logic, the premise-completeness gate, or check 6e's
wiring. The code is done and shipping as-is per the option-1 decision — this pass is write-up, ledger,
docs, and cleanup only. If something looks tempting to tweak while writing this up, note it as a
candidate follow-up in the ledger instead of touching it now.

## Definition of Done (per `CLAUDE.md`)

1. `PHASE3_VALIDATION_2026-09-16.md` exists with the full result table, the root-cause breakdown, and
   the debugging-surface caveat — not a console log, a checked-in doc.
2. Ledger has a new row for 6e with the measured rates, #1 cross-referenced (not marked resolved), and
   #67's citation now resolves to a real file.
3. README/LIMITATIONS accurately scope what 6e covers, with no overclaiming.
4. Full `npm run compile && npm run lint && npm run test:unit` green, not just Phase 3's subsets.
5. Both cloned repos removed from `eval_repos/`; no other scratch files outside `test/`/`scripts/`.
6. No evaluator code touched in this pass — confirm the diff is docs/ledger/cleanup only.
