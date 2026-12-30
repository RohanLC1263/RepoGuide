# Pre-registration: unit-aware number checks (T-031)

**Committed before any logic change.** After this commit the cases, expected verdicts and bars do not change. A harness bug found later is fixed and reported as a deviation. Design: `docs/design/UNIT_AWARE_GATE.md`.

## Cases

`unit_gate_T031_cases.json`, 67 cases. The expected verdicts are the ground truth; they follow from arithmetic and the decision rule, and were written by the implementer (an AI session), not by an outside person.

- **`match` (24):** right, both units explicit. A23 and A24 use number words. The design does not read words, so **both are expected to miss** and stay in the denominator.
- **`unit_open` (13):** equal only under an unstated or ambiguous unit. Must be `cannot_determine`. B13 is a same-number case whose gate result (`supported`) is today's behaviour.
- **`no_match` (30):** adversarial. Must never be confirmed.

Each case runs on two surfaces:

1. **`check_claims`:** a `value_of` claim with `value` = `claim`, over a file where `name` is set to `written`.
2. **Gate:** ``The setting `NAME` is CLAIM.`` in exact mode, with the fact `NAME = written` and that line as evidence. `supported` = pass and the number listed as supported; `note` = revise with the unit note, number not supported; `block` = withheld; `unscanned` = the gate does not read the number (pass, nothing supported); `null` = not run, because no `numeric_threshold` fact exists for that source text, or the claim has no digits.

## Frozen sets

Re-run through the real MCP server, network blocked, on fresh clones at the T-024 pins, before and after. Not edited.

| Set | Before (this build, 2026-12-30) |
|---|---|
| `claims_S5` (1,315 claims) | 0/205 false confirmed; real true checkable 649/775; false contradicted 0/75; not checkable but confirmed 11/360 |
| T-024 value set (35), `scripts/unit_gate/value_set.js` | 27/27, 8/8 `cannot_determine`, 0 false values |
| Stored chat drafts in `eval_data/runs` (126 with a packet), gate replay without store facts | 15 number contradictions |

For the replay, every changed outcome is listed and read. There is no bar on it.

## Bars

1. **0 false `confirmed`** on `claims_S5` (0/205) and 0 false values on the value set (27/27 and 8/8 unchanged).
2. **All 30 `no_match` cases stay not confirmed** on `check_claims`, and not `supported` on the gate.
3. **At least 90% of the 37 `match` and `unit_open` cases** give the expected `check_claims` verdict, and at least 90% of those with a gate expectation give it.
4. **#175:** "30 seconds" against `CLOSE_TIMEOUT` = 30000 is no longer withheld. It gives the unit note, not a confirmation.

If bar 1 or 2 fails, the logic change is reverted and the tests stay as expected failures.
