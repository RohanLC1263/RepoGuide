# Ledger #78: badge-rule predictions (written before the replay)

**Written 2026-10-25, before the candidate rules were run over the labelled set.** Not edited after.
Honest note on how blind this is: the predictions were worked out by hand from the per-answer
CheckOutcome table (`SAFE_FIXES_BUNDLE_2026-10-25.md`, Fix 3 table 1), which was already on screen. The
replay below is a mechanical confirmation of that hand count, not an independent test.

Labelled set: 30 answers with a recorded CheckOutcome list (2026-10-21 Phase 3 runs: 18; 2026-10-25
urllib3 baseline and counterfactual: 12). 18 correct, 12 wrong or partly wrong. Today 6 are `high`:
nr_bool_4 ×2 (C), nr_bool_1 (C, 17:27 run), tn_bool_4 (C), nr_bool_5 (P, 17:27 run), u3_b1
counterfactual (W).

**Non-substantive checks (from the table):** 5 and 6d. Both are supported on every correct and every
wrong answer where they apply.

## Rule R1: count only substantive applicable checks toward `MIN_APPLICABLE_CHECKS_FOR_HIGH` (= 3)

| Answer | Label | Substantive supported checks | Prediction |
|---|---|---|---|
| nr_bool_4 (17:01) | C | 6e | high -> **medium** |
| nr_bool_4 (17:27) | C | 6e | high -> **medium** |
| nr_bool_1 (17:27) | C | 3b | high -> **medium** |
| tn_bool_4 | C | 1, 3b, 4, 6a2, 6e | stays **high** |
| nr_bool_5 (17:27) | P | 1, 4, 6a2 | stays **high** |
| u3_b1 counterfactual | W | 1, 3 | high -> **medium** |

Predicted: benefit 1 wrong loses `high`; cost 3 correct lose `high`; 1 wrong keeps it. Net negative.

## Rule R2: require at least one substantive check among the 3 applicable

Every current `high` already has one. Predicted: **no change** on any of the 30.

## Rule R3: require 2 substantive checks

Predicted: the three single-substantive correct answers lose `high`; nr_bool_5 (P) and u3_b1 (W) keep
it. Benefit 0, cost 3.

## Decision rule fixed now

Ship a rule only if it removes `high` from more wrong answers than correct ones **and** leaves at least
one correct answer at `high`. If none does, ship nothing, record the measurement, and leave #78 open.
