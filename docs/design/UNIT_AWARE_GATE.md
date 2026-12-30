# Unit-aware number checks (T-031, ledger #175)

**Status:** implemented in T-031 (47cbeed9); section 8 in T-032 (6740ee90). Both designs were committed before their logic change. Pre-registration: `eval_data/benchmark_fr/unit_gate_T031_prereg.md`.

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

## 8. Citations are not values (T-032, ledger #176)

**Status:** implemented. Pre-registration: `eval_data/benchmark_fr/citation_gate_T032_prereg.md`.

### Cause

The gate already skips numbers inside `[id: ...]` when the id is in the evidence packet (#64). In the T-029 question **the model made the id up**: it wrote `close::method::13`, the packet has no entry for `close`, and `close` starts at line 20. The id was therefore not skipped, and `13` was compared with `CLOSE_TIMEOUT` [verified-live].

### Formats

| Format | Example | Where it comes from | Read as a value before? |
|---|---|---|---|
| Unit id | `[id: lib/connection.js::terminate::method::25]` | prompt item header | No |
| Unit id, wrong line | `[id: lib/connection.js::close::method::13]` | invented by the model | **Yes** (#176) |
| Unit id with `]` in the name | `[id: lib/core/AxiosHeaders.js::[Symbol.iterator]::method::391]` | real ids in `axios` and `ws` | **Yes**: the bracket was cut at the first `]` |
| Fact hash, `hybrid_<hash>` | `[id: 837b5d1a...]` | prompt item header | No |
| File and line | `lib/connection.js:20`, `connection.js:20-23` | prompt item header (`file:start-end`) | **Yes** |
| "line 20", "version 8.18.0" | | prose | Yes, and unchanged: these are not markers |

In 126 stored drafts: 19 `[id: ...]`, all known; 7 file-and-line; 6 "line N".

### Rule

A number is skipped only when it lies inside one of these. Everything else is checked as before.

1. **Known id:** `[id: X]` where X is exactly the id of an item or fact in the packet. The known id is matched as a whole, so a `]` inside it is fine.
2. **Near miss:** `[id: path::symbol::type::line]` that is not known, when all of these hold:
   - the packet has evidence from exactly that `path`;
   - `type` is a real unit type;
   - the packet has an id with the same `path::symbol::type`, or `symbol` is a whole word in the evidence from that file;
   - `line` is digits only and not beyond the last evidence line of that file.
3. **File and line:** `path:n` or `path:n-m`, when the lines are inside one evidence entry of that file. The path may be shortened to its last parts. A unit directly after it ("connection.js:22 seconds") disqualifies it.

**Everything else fails closed:** a missing bracket, another case (`[ID:`), several ids in one bracket, extra text, an unknown file, symbol or type, a line past the evidence. The text is kept and its numbers are checked.

### The reader is told

A near miss points at a wrong line, and the marker is shown to the user as written. So the answer is delivered as *revise* with a note, and check 1 counts as *skipped*, which keeps the badge below "high":

> RepoGuide could not match a citation: `[id: lib/connection.js::close::method::13]` is not in the evidence. The file and the name are, so check the line before you rely on it.

### Risks

- **A wrong value written as the line of a near-miss id** is not compared with anything. It must look exactly like a line number of a real symbol, it gets the note, and it never counts as supported.
- **Skipping never supports a number.** The same number in prose is a separate occurrence and is still checked.

`check_claims` takes a structured `value` and reads no answer text. A value with a marker in it is not a number, so it stays `cannot_determine`.

The rule lives in `src/query/citationIdSpans.ts`, used by check 1 and check 6a2 (cited symbols).
