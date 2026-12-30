# Unit-aware number checks (T-031, ledger #175)

**Status:** design, committed before any logic change. Pre-registration: `eval_data/benchmark_fr/unit_gate_T031_prereg.md`.

## 1. The problem, reproduced

Run against the compiled gate on 2026-12-30, before any change [verified-live]:

| Sentence | Code | Result today | Right result |
|---|---|---|---|
| `CLOSE_TIMEOUT`, which is 30 seconds | `30000` | **withheld** ("30 contradicts CLOSE_TIMEOUT=30000") | not a conflict |
| `CLOSE_TIMEOUT`, which is 30,000 ms | `30000` | **withheld** (read as `30` and `000`) | supported |
| `TIMEOUT_MS` is 30 seconds | `30000` | **withheld** | supported |
| `TIMEOUT_MS` is 30000 seconds | `30000` | **passes as supported** | conflict |
| `confidence_threshold` is 5% | `0.55` | **passes as supported** (`5` is inside the text `0.55`) | conflict |
| `confidence_threshold` is 50% | `0.5` | **withheld** | not a conflict |

So the gate errs in both directions. The T-029 draft itself was not saved, so what it said is Unknown.

## 2. Where numbers are compared

| Place | Used by | Knows units? |
|---|---|---|
| `src/query/answerGate.ts`, check 1 (contradiction with `numeric_threshold` facts, then text support) | Chat, `ask_repoguide`: `extension.ts` / `mcpServer.ts` → `QueryDispatcher` → `AnswerGate.verify`; also `investigationEngine`, `planAnalyzer`, `subAnswerMerger` | No |
| `src/checker/valueCompare.ts` `compareValues` | `check_claims` (`value_of`): `mcpServer.ts` → `QueryDispatcher.computeClaims` → `checkValueOf` | No: a claim with a unit is "not comparable" |
| `src/answerers/value/` | `get_value`, chat value questions | Compares nothing: it prints the value as written |
| `src/query/branchConsistencyVerifier.ts` `literalToValue` | Gate check 6e: evaluates a condition with stated premises | No; accepts bare literals only, so `30 seconds` binds nothing |
| `src/checker/typeCheckers.ts` `count` claims | `check_claims` | Not needed: counts have no unit |
| `src/changes/` | Change briefing | Not needed: shows old and new text |

The gate and `check_claims` share no comparison code today [source].

## 3. Options

| | For | Against |
|---|---|---|
| **A.** Convert to base units when both sides state a unit | Fixes correct answers; also catches a right number with a wrong unit | A name like `Timeout` says "time", not which unit. JavaScript usually means milliseconds, Python seconds. Treating `Timeout` as a unit is a guess |
| **B.** Separate verdict "matches in other units" | Honest about the conversion | A new public verdict in the claims schema for something exact arithmetic settles |
| **C.** "Cannot determine, units differ" instead of "contradicted" | Never states a false conflict | Used alone, `TIMEOUT_MS` = 30 seconds is never confirmed, and wrong units are never caught |
| **D.** Ask the model for units | Covers any wording | Puts a model in the safety path. Rejected |

**Chosen: A when both units are explicit, C when the code does not state its unit.** B is not needed: a conversion is exact, and the evidence shows the code's own value and name.

## 4. The rule

A claimed quantity is a number followed by a unit. The code's unit comes only from the **last word of the name** (`TIMEOUT_MS`, `cacheTtlSeconds`, `MAX_BODY_BYTES`, `USAGE_PERCENT`).

| Claim | Code | Result |
|---|---|---|
| No unit | any | As today |
| Unit | explicit unit, same kind, exactly equal | **equal**: `confirmed` / supported |
| Unit | explicit unit, same kind, not equal | **different**: `contradicted` / withheld |
| Unit | no unit, name suggests this kind, equal under a usual unit (ms or s; bytes; fraction or percent) | **unit open**: `cannot_determine` / delivered with a note |
| Unit | no unit, name suggests this kind, equal under none | Gate: withheld, as today. `check_claims`: `cannot_determine`, as today |
| Unit | another kind, or a name that suggests none | As today |

- **Exact arithmetic.** Numbers are compared as whole-number ratios, not floating point. No tolerance, no rounding.
- **KB, MB, GB, TB** can mean 1000 or 1024. If only one reading is equal, the result is *unit open*. KiB, MiB and GiB are exact. `Kb` and `Mb` (bits) are not read as units.
- **Names that do not count as evidence:** a unit word that is not last, a singular (`second`, `minute`: often a date part), `min` (minimum), `ns` and `us` (namespace, country), and names with two unit words or `per` (`MS_PER_DAY`).
- **Words** ("thirty seconds") are not read. They stay `cannot_determine`.
- **Grouped digits** (`30,000`) in chat text are read as one number only when the whole equals the code's value.
- **Several facts** under one name: equal needs all of them equal. Any doubt gives *unit open* or today's result.
- **Percent against a fraction:** the gate skips whole numbers near a fraction, because they are usually line numbers. A number with `%` is not a line number, so it is now compared.

Both callers use one new module, `src/checker/quantity.ts`.

## 5. What a user reads

- **Chat, unit open:** the answer is delivered with status *revise*, and this is added at the end:
  > RepoGuide could not confirm a unit: the answer says 30 seconds, and the code sets `CLOSE_TIMEOUT` to 30000 (lib/constants.js:10) without saying the unit. They agree only if the code counts in milliseconds.

  The check counts as *skipped*, so the confidence badge cannot be "high".
- **`check_claims`, unit open:** `cannot_determine`, "the claimed `30 seconds` equals `30000` (lib/constants.js:10) only if the code counts in milliseconds, and the name does not say so".
- **Different:** the existing "contradicted" text with the code's value and line.

## 6. Risks

| Risk | Handling |
|---|---|
| **Wrong value confirmed because a name lies** (`TIMEOUT_MS` really holds seconds) | Remaining risk. The check compares with what the code *says*. It already trusts names |
| **Wrong value now delivered with a note instead of withheld** | Possible: 30 seconds against `timeout = 30000` where the code counts seconds. It is never confirmed, and the note says what is open |
| **Same number, unit not in the name** ("30 seconds", `timeout = 30`) | Unchanged: the gate supports the number, `check_claims` stays `cannot_determine`. A wrong unit is not caught in chat |
| **Rounded claims** ("about 24.9 days" for 2147483647 ms) | Contradicted, and the correction shows the exact value |
| **Numbers the gate never reads** (`300ms`, `1e3`, `30_000`) | Unchanged and unchecked. New ledger row |
| **Comments that state the unit** | Not used: comments go stale. This costs some confirmations |

## 7. Ledger rows

#175 (this one), #72 and #74 (pairing numbers with names: unchanged), #159 (`check_claims` recall: may gain a little), #49 (badge: a skipped check caps it at medium).
