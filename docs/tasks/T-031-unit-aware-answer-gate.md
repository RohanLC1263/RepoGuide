# T-031: Design and implement a fix for ledger #175 (answer gate withholds correct answers on unit differences)

Time box: about 1 day. Finish by 2027-01-01 or stop and report. If the fix cannot be made safely in that time, ship only the design and leave the code unchanged.

## Problem

In T-029 a written chat answer was withheld as unverified because `30` "contradicts" `CLOSE_TIMEOUT=30000`. If the draft said "30 seconds", it was correct. The gate compares numbers without knowing units, so a correct answer was withheld. This costs usefulness and, in the opposite direction, could let a wrong number pass if a loosened rule ignores units.

## Rules

- Read CLAUDE.md, `docs/ISSUE_LEDGER.md` (#175 and related rows on the answer gate, value answerer and `check_claims`) and `docs/RESULTS.md` first. Do not push. Explicit-path commits only.
- The safety property must not weaken. A wrong value must never become "confirmed". A claim that cannot be matched with certainty stays "cannot determine", never "confirmed".
- Pre-register before changing logic: the cases, the bars and the ground truth, committed before the implementation commit. Reuse the frozen `check_claims` sets (the 0/205 false-confirmed result must not change) and the value answerer set (27/27 plus 8/8 cannot-determine). Do not edit frozen files.
- Label every claim [verified-live], [source], [ledger] or Unknown.

## Step 1: investigate

1. Find where the gate lives, and which code paths use it (chat answer gate, `check_claims`, value answerer). Trace each to a real entry point. Reproduce #175 with a minimal test.
2. List every place numbers are compared and say which ones know about units.
3. Build a case table of 40 or more number-and-unit pairs that appear in real code: milliseconds and seconds (`30000` and "30 seconds"), bytes and KB/MB, percentages and fractions, `1e3`, `30_000`, hex, durations in minutes, counts with words ("thirty"). Include pairs that must NOT match (`30` seconds against `3000` ms, `300` ms against `30000`).

## Step 2: design (commit before implementing)

Write `docs/design/UNIT_AWARE_GATE.md`. Compare at least these options and pick one with reasons and risks:

- A. Normalise numbers with a small unit table (time, size, percent) and compare in base units, only when both sides state a unit or the code identifier carries one (`_MS`, `Timeout`, `SECONDS`, `bytes`).
- B. Keep strict equality and add an "equal after unit conversion" tier that is reported as a separate verdict ("matches in other units") instead of "confirmed".
- C. Report unit mismatches as "cannot determine, units differ" rather than "contradicted".
- D. Ask the model to state units, then verify. (Probably rejected: it puts a model in the safety path.)

State the failure modes, what the wrong-confirmed risk is, how the verdict text will read for a user, and which ledger rows this touches. The decision rule: never turn a "cannot determine" or "contradicted" into "confirmed" unless the conversion is exact and the unit evidence is explicit.

## Step 3: implement

- Implement the chosen design in the shared place, so the chat gate and `check_claims` use one implementation (no duplicate logic, Definition of Done item 3).
- Add the case table as tests. Include the adversarial cases that must not match.
- Re-run: `check_claims` frozen sets, the value answerer set, the gate tests, `npm run compile && npm run lint && npm run test:unit`. Report each result with its denominator.

## Bars (pre-register these)

1. 0 new false "confirmed" on the frozen `check_claims` and value sets (must stay 0 of 205 and 0 false in the value run).
2. All adversarial no-match cases in the new table stay not confirmed.
3. At least 90% of the "should match" unit cases in the new table now give the correct verdict. Report any that do not.
4. #175 reproduction now returns the correct verdict (or the pre-registered "units differ" verdict).

If bar 1 or 2 fails, revert the logic change, keep the design doc and tests marked expected-fail, and report.

## Report

`docs/tasks/T-031-unit-aware-answer-gate.report.md`: design chosen and why, results with denominators, failed bars, Definition of Done checklist item by item, commits with short SHAs, what is uncommitted. Update the ledger (#175 and any new rows), `docs/BUILD_LOG.md` and `docs/tasks/README.md`. Do not push.
