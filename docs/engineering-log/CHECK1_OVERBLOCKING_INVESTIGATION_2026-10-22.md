# Gate check 1 (numeric) over-blocking on correct answers: investigation

> **Update, same day:** type C was fixed afterwards; see `CHECK1_TYPE_C_NEAREST_BINDING_2026-10-22.md`.
> Types P and U remain open. The text below is the investigation as written, before that change.

**Status:** investigation only. **No gate code was changed.** The deliverables are this doc, a ledger row
(#72) and a pointer in `LIMITATIONS.md` §3.2. Replays used the compiled production gate (`out/`) from
a scratchpad outside the repo; the gate source file is untouched (mtime 2026-09-16).

**Prompted by:** the "unrelated, observed and not investigated" paragraph in
`6E_ANCHORING_AND_PARAPHRASE_DETECTION_2026-10-21.md`: check 1 withheld 5 of 13 answers, 4 with correct
drafts.

## Verdict

**The hypothesis is partly confirmed and partly refuted. The real picture is three mechanisms, not one.**

- **Confirmed:** 13 of 13 numbers check 1 flagged are values the *question* stated. 0 of 13 were invented
  by the model. No flagged answer misstated a code constant.
- **Refuted as stated:** it is not "question numbers compared to code defaults" in general.
  1. **U (2 numbers, `nr_bool_2`):** no code fact is involved. Check 1's *unsupported-number* branch fires
     because the hypothesized `5000`/`6000` appear nowhere in the retrieved evidence.
  2. **P (5 numbers, tenacity):** a hypothetical value for symbol X is compared with the **initial value of
     the mutable runtime field X** (`self.attempt_number: int = 1`). This is the user's hypothesis, and it
     holds.
  3. **C (6 numbers, tenacity):** the number belongs to a *different* symbol (`max_delay=10`, `exp_base=2`,
     `stop_after_delay(60)`). It is flagged only because `attempt_number`/`upcoming_sleep` is named within
     150 characters of it. This is a **proximity collision**, the known family in ledger #39. It would
     reproduce on non-hypothetical questions too.
- **A cost the fix must own:** one of the five withheld drafts (`tn_bool_3`) is *wrong*. Check 1 withheld it
  by accident, for the wrong reasons. Any fix that clears check 1 would deliver it. See "What a fix costs".

## Overlap with known issues (stated before concluding anything is new)

| Known | Relation |
|---|---|
| Ledger #39 / `LIMITATIONS.md` §3.2, proximity-collision family | **Mechanism C is a new instance of this family.** The shipped fixes (all-words match, generic-word floor, list markers) do not cover it: `attempt_number` is a compound, specific symbol, and it is genuinely named in the window. |
| §3.2's deferred `TIMEOUT_RAG`/`TIMEOUT_CLASSIFICATION` cluster | Same root (proximity cannot attribute a number to one of several symbols) but a different trigger: there, two real sibling constants; here, one symbol plus unrelated numbers. |
| Earlier "8 of 14" pass (list markers, `isListMarkerContext`) | Not this. List markers are already excluded; the flagged numbers here are real prose/code numbers. |
| Ledger #41 (packet-bound numeric check) | **Ruled out as the source.** The contradicting facts were already in the retrieved packet (e.g. `tn_bool_1` packet holds `self.attempt_number=1@__init__.py:610`), because the question names those symbols. The supplemental fetch is not the cause. |
| Ledger #64 (citation line numbers) | Ruled out. No `[id: ...]` citations are involved. |
| **New:** mechanisms U and P, and the tn_bool_2 fence block (below) | Not on the ledger. Rows added (#72, #73). |

## Part 1: reproduction

Fresh clones outside the repo: node-retry `11efd6e4e896e06b7873df4f6e187c1e6dd2cf1b`, tenacity
`3e58094d3bc414975aad9eadf343a32bdb3b89b3`. `eval:mini`-style CLI (`out/evaluation/cli.js --prepare`) with
`eval_data/phase3_node_retry_boolean.json` and `phase3_tenacity_boolean.json`, `qwen2.5-coder:7b`
(the shipped default inference model), 2026-10-22, one run each. The stored per-answer telemetry
(`synthesizedAnswer`, `answerGate.diagnostics`, `packet.facts`) supplied the draft, diagnostic and compared
fact for each block.

**The same 5 answers blocked as in the 2026-10-21 run** (`nr_bool_2`, `tn_bool_1`, `tn_bool_2`,
`tn_bool_3`, `tn_bool_7`), with the same diagnostics. Generation varies run to run; the block set did not.

**Replay validity check.** I re-ran the compiled `AnswerGate.verify()` on all 13 stored drafts (stored
packet, plan, and facts re-fetched from the clone's FactStore exactly as the dispatcher does). It
reproduced the recorded numeric flags on **13 of 13**. All later experiments rest on this.

**Compared code facts (read from the clones):**

| Fact (all `numeric_threshold`) | Where | What it is |
|---|---|---|
| `self.attempt_number = 1` | `tenacity/__init__.py:610` | `RetryCallState.__init__`: `self.attempt_number: int = 1`, the initial value of per-call mutable state |
| `retry_state.upcoming_sleep = 0` (value `0.0`) | `tenacity/__init__.py:426` | `_run_wait`, the `if not self.wait:` branch: `retry_state.upcoming_sleep = 0.0` |
| (none) | node-retry `lib/` | `5000` and `6000` do not occur in `lib/`; `maxRetryTime` comes from `options` |

Full drafts, verbatim diagnostics and extracted claims are in the appendix.

## Part 2: classification of every check-1 block

### Per answer (5 withheld)

| id | Gate | Branch | Draft correct? | Check 1 flags were... |
|---|---|---|---|---|
| nr_bool_2 | block | unsupported-number (`grounded` mode, `isLarge`) | **Yes** ("No", correct reasoning) | false positives |
| tn_bool_1 | block | contradiction (`exact`) | **Yes** | false positive |
| tn_bool_2 | block | contradiction (`exact`) | **Yes** (11 >= 10, stops) | false positives (**and a second block, see below**) |
| tn_bool_3 | block | contradiction (`exact`) | **No: wrong mechanism.** Expected: returns clamped max, `exp_base**exponent` is never evaluated. Draft says it computes `2 ** 5 = 32` then clamps (final value 10 coincides) | false positives on the numbers, but **the withhold was correct by accident** |
| tn_bool_7 | block | contradiction (`exact`) | **Yes** | false positives |

Correctness was adjudicated by hand against `PHASE3_HELD_OUT_SET_2026-09-16.md`. 4 of 5 withheld drafts are
correct, matching the 6E run. **0 of 5 blocks were caused by a number the answer got wrong.**

### Per flagged number (13 numbers)

"First appears" = the question text, the model's prose, or a quoted code block. All 13 appear in the question; "Echoed in" shows where
the answer repeats them. "Bound to" = which symbol the *question* ties the number to.

| id | Flagged number | First appears | Echoed in | Bound to (in question) | Compared fact | Type | Verdict |
|---|---|---|---|---|---|---|---|
| nr_bool_2 | 5000 | question (`maxRetryTime` set to 5000) | prose ×3 | `maxRetryTime` | none (not in evidence) | U | **False positive** |
| nr_bool_2 | 6000 | question (`T+6000`) | prose ×3 (incl. derived `6000 ms`) | elapsed time | none | U | **False positive** |
| tn_bool_1 | 3 | question | prose ×4 (`attempt_number == 3`; `max_attempt_number=3`) | `attempt_number`; `max_attempt_number` | `attempt_number=1` @`__init__.py:610` | P | **False positive** (hypothetical vs initial value) |
| tn_bool_2 | 3 | question | prose, fence | `upcoming_sleep` | `upcoming_sleep=0` @`__init__.py:426` | P | **False positive** (hypothetical vs a no-wait branch value) |
| tn_bool_2 | 10 | question | prose, fence | `max_delay` | same | C | **False positive** (wrong symbol) |
| tn_bool_2 | 8 | question | prose, fence | `seconds_since_start` | same | C | **False positive** (wrong symbol) |
| tn_bool_3 | 6 | question | prose ×2 | `attempt_number` | `attempt_number=1` @`:610` | P | **False positive** |
| tn_bool_3 | 5 | question ("exponent is 5") | prose ×3 (`6 - 1 = 5`) | derived from `attempt_number` | same | P (derived) | **False positive** |
| tn_bool_3 | 10 | question | prose ×5 | `max` | same | C | **False positive** (wrong symbol) |
| tn_bool_3 | 2 | question | prose ×3 | `exp_base` | same | C | **False positive** (wrong symbol) |
| tn_bool_7 | 3 | question | prose ×3 | `attempt_number` | `attempt_number=1` @`:610` | P | **False positive** |
| tn_bool_7 | 5 | question | prose ×5 | `stop_after_attempt(5)` | same | C | **False positive** (wrong symbol) |
| tn_bool_7 | 60 | question | prose ×6 | `stop_after_delay(60)` | same | C | **False positive** (wrong symbol) |

**Totals:** 13 flagged; 13 false positives; 0 true positives; 0 unclear. P = 5, C = 6, U = 2.

How "Type" was decided: I kept exactly one numeric occurrence of the draft at a time (all others blanked) and re-ran the production gate.
- All 4 occurrences of `3` in `tn_bool_1` flag by themselves, including `max_attempt_number=3`.
- `10` at the question echo `max=10` in `tn_bool_3` flags against `attempt_number=1`, while the same `10` in later arithmetic does not. This shows the window, not the value, drives it.
- A value is therefore C when the question binds it to a different symbol than the one in the diagnostic.

### Why the contradiction fires (code)

- `answerGate.ts:656` `findNearbyNumericFacts`: a fact is "nearby" if its symbol's words all occur within `CLAIM_SYMBOL_WINDOW_CHARS = 150` (`:157`) of the number. It does **not** require the number to be the symbol's value.
- `answerGate.ts:947-986`: a contradiction is declared when exactly one distinct value is nearby and differs from the number. Because `attempt_number` has several facts that all say `1` (`:610`, `:410`), "exactly one distinct value" is trivially satisfied. The ambiguity guard cannot help.
- The comment at `answerGate.ts:646-654` treats `numeric_threshold` as "the live value". `factExtractor` emits one for every numeric literal assignment regardless of constness, so the initial value of mutable state is treated as the authoritative value.
- Unsupported branch (`:1004-1027`): `supportedByContent` (`:903`) is a raw substring test against the evidence blob. `grounded` mode blocks any number ≥ 100 without a trailing noun like "files" (`:1017-1026`), so `5000 milliseconds` blocks. `exact` mode (tenacity) blocks any unsupported number, whatever its size.
- **A question-stated number passes only by retrieval luck.** `nr_bool_6` echoes `5000`, and it is "supported" only because retrieval happened to surface `test/integration/test-timeouts.js:9` (`var minTimeout = 5000;`). `nr_bool_2` echoes `5000`/`6000`, no evidence file contains them, and it blocks. The same kind of echo gets opposite outcomes.

Check 1 has no notion of "this number is the question's premise". The question already reaches `verify()` (as `packet.query`), but check 1 never reads it.

## Part 3: breadth beyond this set

Stored runs were used (no live re-run): 43 run JSONs with gate telemetry across `eval_repos/*/.repoguide/eval/runs`
and `test/fixtures/mixed-fullstack`, June to September 2026, **828 gated answers**.

| Measure | Count |
|---|---|
| Answers whose question text contains a number | **11** (4 distinct questions: `ax_uncert_7` ×5 runs, `hc-flow-4` ×2, `rs-flow-1` ×2, `rs-flow-3` ×2) |
| ...of which check 1 flagged anything | **0** |
| Answers with any check-1 numeric flag | 58 |
| ...of which the flagged number appears in the question text | **0** |

**Reading:** outside the Phase 3 boolean sets the question-echo mechanism (U, P) has not fired. Those sets almost never put
numbers in the question: axios 1 of 65, CraftConnect 4 of 65 (HTTP status codes 503/404/100). The "what if X is Y" shape is
what exposes it, and only the node-retry and tenacity sets use that shape. Mechanism C is a different story: the contradiction
branch fires on non-question numbers elsewhere (e.g. axios `ax_loc_11`: "300 contradicts res.statusCode=200", 4 runs). I did not adjudicate those answers here, but it confirms C is not specific to hypotheticals.

**What could not be measured:**
- CraftConnect and the sampler/Go set have no stored runs and their repos are not on disk, so neither was re-run.
- Stored runs predate several gate fixes (#64, #65) and the current pipeline, so they are an upper-bound sketch, not a rate on today's gate.
- Zero hits on 4 distinct questions is weak evidence of absence. It says the old sets cannot answer the question, not that the problem is rare in real use.

## Part 4: fix design (paper only; nothing implemented)

### Options

| | Design | Fixes | Lets through |
|---|---|---|---|
| **A. Blanket** | A number whose text appears in the question is never a check-1 claim | all 13 (U, P, C) | any fabrication that echoes a question number as a code fact |
| **B. Premise-binding** | Parse bindings from the question (`sym == N`, `sym set to N`, `N unit`). Exempt an answer occurrence only if it restates that binding and its sentence does not assert the number as a code fact (default/defined/initialized/hard-coded). Keep checking everything else | U, P (and C where the number is a premise for another symbol) | residual: an assertion with no cue wording |
| **C. Fix attribution** | Replace "any symbol within 150 chars" by nearest-binding: a number counts against a fact only if it is bound to *that* symbol | C (6 of 13), and the wider #39 family | nothing new; it removes false attributions |

**Recommendation: B + C, in that order of value.** A is the likely first instinct and I measured why not to stop there.

### Measured on the production gate (scratch simulation, labelled as such)

E0 = current gate. E1 = design A. E2 = a first-cut design B (premise numbers neutralised unless the sentence holds a cue word:
default, defined, hard-coded, constant, initialized, `starts at/with`, literal, "in the code").

| Case | E0 (today) | E1 (blanket) | E2 (cue-guarded) |
|---|---|---|---|
| nr_bool_2 (correct) | block | pass | **block** (1 flag left) |
| tn_bool_1 (correct) | block | pass | pass |
| tn_bool_2 (correct) | block | **block** (fence check) | **block** (fence check) |
| tn_bool_3 (**wrong**) | block | **pass, wrong answer delivered** | **pass, wrong answer delivered** |
| tn_bool_7 (correct) | block | pass | pass |
| Other 8 drafts | unchanged | unchanged | unchanged |
| TP1 "attempt_number is initialized to 3" | block | **pass (hole)** | block |
| TP2 "attempt_number starts at 7" (not in question) | block | block | block |
| TP3 "`maxRetryTime` defaults to 5000" | block | **pass (hole)** | block |
| TP4 "code defines `upcoming_sleep` as 3" | block | **pass (hole)** | block |
| TP5 "`upcoming_sleep` is 10 when no wait" (no cue) | block | **pass (hole)** | **pass (hole)** |

Three honest readings:
1. **A is not safe.** It lets 4 of 5 synthetic question-echo fabrications through. B closes 3 of those 4. The fourth (TP5) is the unavoidable residual: "attempt_number is 3 because it was 3" and "attempt_number is initialized to 3" differ only in wording, so no purely structural rule can separate them.
2. **B's cue list is fragile.** E2 left `nr_bool_2` blocked because the question's own phrasing is "The operation **starts at** time T..." and I had listed `starts at` as a cue. I did not re-tune. This is what a lexical guard does: each cue trades a false positive against a hole. Keep the cue list to strong code-assertion words only, and expect residual over-blocking on cue-bearing restatements.
3. **Two numbers in this run's blocks are not check 1's to fix.** See next two sections.

### What a fix costs

- **It would deliver a wrong answer.** `tn_bool_3` currently stays withheld, but the reason is a coincidence. Nothing in the gate detects its actual error (claims `exp_base ** exponent` is computed; it is not), and 6e is `not_applicable`. After B or A it is delivered with a `supported` check 1. Net effect on this set: 4 correct answers delivered, 1 wrong answer delivered. That matches the delivered-wrong rate already in the baseline (`tn_bool_5` and `tn_bool_6` were inverted and delivered). It is a **recall gap in other checks (ledger #1, #70) exposed by removing an accidental safety net**, not an argument against the fix. State it when shipping.
- **`tn_bool_2` stays withheld.** E1 and E2 both leave it `block`, from a different check: "Fenced code block does not match any evidence content -- likely fabricated illustrative code". The draft's fence is a worked substitution (`return ( 8 + 3 >= 10 )`) of the real `__call__`, which is not byte-present in evidence. That is a second over-block class (ledger #73), independent of check 1.
- **Check 1 stops guarding against prompt anchoring** on the exempted shape (a model echoing a hypothetical as a code fact). B limits this to cue-less phrasing. A removes it entirely.

### True positives that must keep blocking (regression set)

1. Question number asserted as a code fact with a cue (TP1, TP3, TP4).
2. A number *not* in the question that contradicts a real constant (TP2; also the existing contradiction tests).
3. A fabricated default for a symbol the question did not bind.
4. A premise number echoed correctly *and* a second wrong number in the same answer (the wrong one must still block).
5. A question number that appears as a line-number-shaped citation outside a verified `[id: ...]` bracket (existing behaviour, unchanged).

### Regression tests to write (one per false positive, plus true positives)

| # | Test | Kind |
|---|---|---|
| 1 | nr_bool_2 real draft: `5000`/`6000` premise echoes in `grounded` mode do not block | FP |
| 2 | tn_bool_1 real draft: `attempt_number == 3` vs initial `1` does not block | FP (P) |
| 3 | tn_bool_2 real draft: `upcoming_sleep == 3` vs `0.0` does not block *check 1* | FP (P) |
| 4 | tn_bool_2 real draft: `max_delay=10`, `seconds_since_start == 8` not attributed to `upcoming_sleep` | FP (C) |
| 5 | tn_bool_3 real draft: `6`, `5` premise/derived, `10`, `2` wrong-symbol | FP (P, C) |
| 6 | tn_bool_7 real draft: `3` premise; `5`, `60` wrong-symbol | FP (P, C) |
| 7-10 | TP1, TP3, TP4 and TP2 above must stay `block` | TP |
| 11 | "premise echoed correctly + one wrong number" still blocks the wrong number | TP |
| 12 | question-number inside a fabricated `[id: ...]`-shaped string is not exempted | TP |
| 13 | mutation check: removing the cue guard fails 7-10; removing the binding rule fails 2-6 | guard |

Real drafts and facts can be rebuilt with the production extractor from verbatim fixtures, as
`branchClaimAnchoring.test.ts` does (fixtures under `src/test/fixtures/`, excluded from lint). Test 5 is a *regression* test
only for check 1; it must **not** assert that the answer is delivered, because tn_bool_3's draft is wrong.

### Estimate (engineering time, one person, includes tests; not measured, an assumption set)

| Component | Estimate |
|---|---|
| Parse premise bindings from `packet.query` (`sym op N`, `set to`, `N unit`), unit tests | 0.5 day |
| Wire into check 1 for both the unsupported and contradiction branches, plus the cue guard | 0.5 day |
| Nearest-binding attribution (design C), replacing the 150-char "any symbol" rule | 1 day (design risk: touches the family deferred by agreement) |
| Regression tests 1-13 and mutation check | 0.5 day |
| Validation: one live run on an untouched third repo, no tuning | 0.5 day |
| Docs, ledger, `LIMITATIONS.md`, CHANGELOG | 0.25 day |
| **B only (U, P)** | **~1.75 days** |
| **B + C** | **~2.75 days** |
| Separate, not in the above: tn_bool_2 fence over-block (#73) | ~0.75 day |

## Side findings

- **#73 (new): fence check over-blocks a worked substitution.** `tn_bool_2`'s only remaining block, after check 1 is satisfied, is "Fenced code block does not match any evidence content". The model re-wrote the real `return (a + b >= c)` with the question's values substituted in. It is illustrative arithmetic, not a fabricated quote. This is a new instance in the fence/quote family (ledger #40, `LIMITATIONS.md` §3.3).
- **Withhold-by-accident is a calibration risk.** The gate's best-performing block on a wrong draft in this set (`tn_bool_3`) is a check-1 false positive. If check 1 is fixed, the 6E-style detectors and recall gaps (#1, #70) carry the load alone.

## What this set can and cannot show

- **Can show:** a concrete, replayed, mechanism-level account of why these 5 answers were withheld; that the block set is stable across two runs; and that a blanket exemption is measurably unsafe.
- **Cannot show:**
  - **13 questions, one model (`qwen2.5-coder:7b`), one run.** Generation varies; the blocks did not, but with a different model the numbers echoed would differ.
  - **The mechanism rates (U 2 / P 5 / C 6) are counts of numbers in 5 answers, not frequencies in real use.** A single answer contributes up to 4 numbers.
  - **Only 2 repos, both small retry libraries, with hypothetical-value questions written to stress numbers.** This overstates how often real users trigger it, and I have no evidence of the real rate.
  - **The simulation prototypes (E1, E2) are scratch code**, not the design of record. The 5 synthetic true positives were written by me and are illustrative, not a measured fabrication rate. E2 and its cue list were built on this same development data and should be treated as a design sketch.
  - Breadth on CraftConnect and sampler/Go was **not** measured (see Part 3).

## Cleanup

Both clones, the compiled-gate replay scripts, and the run outputs lived in the session scratchpad outside the repo and
were deleted. `npm run compile` refreshed the (git-ignored) `out/` directory only. No file under `src/` was edited.

## Appendix: the five withheld drafts

Each: question, extracted claims (`unsupported_claims`), verbatim check-1 diagnostics, then the full draft. All compared facts are
`numeric_threshold`.

### nr_bool_2 (`grounded`, unsupported branch)

**Question:** An operation has `maxRetryTime` set to 5000 milliseconds and started at time T. `retry()` is called with a real Error at T+6000. Does it schedule another attempt?
**Claims:** `Numeric: 5000`, `Numeric: 6000`. **Diagnostics:** `Unsupported numeric claim: 5000`; `Unsupported numeric claim: 6000`. **Compared fact:** none.

> No, it does not schedule another attempt.
>
> Here's how the mechanism works:
>
> 1. The operation starts at time T with `maxRetryTime` set to 5000 milliseconds.
> 2. The `retry()` function is called with a real Error at T+6000.
>
> The key part of the logic is in the `retry()` function, specifically in the condition:
>
> ```javascript
> if (err && currentTime - this._operationStart >= this._maxRetryTime) {
>   this._errors.push(err);
>   this._errors.unshift(new Error('RetryOperation timeout occurred'));
>   return false;
> }
> ```
>
> Here's what happens step-by-step:
>
> 1. `currentTime` is calculated as the current time.
> 2. The condition checks if `err` is truthy and if the time elapsed since `this._operationStart` (which is T) is greater than or equal to `this._maxRetryTime` (which is 5000 milliseconds).
>
> Since the time elapsed (T+6000 - T = 6000 milliseconds) is greater than `maxRetryTime` (5000 milliseconds), the condition evaluates to true.
>
> As a result, the function pushes the error to the `_errors` array, adds a new error indicating a timeout, and returns `false`. It does not schedule another attempt because the retry operation has exceeded the maximum allowed retry time.

### tn_bool_1 (`exact`, contradiction branch)

**Question:** Given `stop_after_attempt(max_attempt_number=3)` and `retry_state.attempt_number == 3`, does the stop condition say to stop?
**Claim:** `Numeric: 3 (contradicts self.attempt_number=1)`. **Diagnostic:** `Numeric claim 3 contradicts the actual value of "self.attempt_number" (1, from tenacity/__init__.py:610) -- likely derived from stale documentation, a comment, or a superseded value rather than the live code.` **Compared fact:** `self.attempt_number = 1`, `tenacity/__init__.py:610`.

> Yes, the stop condition `stop_after_attempt(max_attempt_number=3)` will say to stop when `retry_state.attempt_number == 3`. This is because the `stop_after_attempt` class checks if the current attempt number is greater than or equal to the `max_attempt_number` provided during initialization. In this case, since `retry_state.attempt_number` is 3 and `max_attempt_number` is also 3, the condition `retry_state.attempt_number >= self.max_attempt_number` evaluates to `True`, indicating that the stop condition is met and the retry process should cease.

### tn_bool_2 (`exact`, contradiction branch, plus fence check)

**Question:** Given `stop_before_delay(max_delay=10)`, `retry_state.seconds_since_start == 8`, and `retry_state.upcoming_sleep == 3`, does the stop condition say to stop?
**Claims:** `Numeric: 10`, `Numeric: 8`, `Numeric: 3`, each `(contradicts retry_state.upcoming_sleep=0)`. **Diagnostics:** `Numeric claim {10|8|3} contradicts the actual value of "retry_state.upcoming_sleep" (0, from tenacity/__init__.py:426) -- likely derived from stale documentation, a comment, or a superseded value rather than the live code.` (×3) and `Fenced code block does not match any evidence content -- likely fabricated illustrative code.` **Compared fact:** `retry_state.upcoming_sleep = 0.0`, `tenacity/__init__.py:426`.

> To determine if the stop condition says to stop, we need to evaluate the `__call__` method of the `stop_before_delay` class with the given parameters.
>
> The `__call__` method is defined as follows:
>
> ```python
> @override
> def __call__(self, retry_state: "RetryCallState") -> bool:
>     if retry_state.seconds_since_start is None:
>         raise RuntimeError("__call__() called but seconds_since_start is not set")
>     return (
>         retry_state.seconds_since_start + retry_state.upcoming_sleep
>         >= self.max_delay
>     )
> ```
>
> Given:
> - `stop_before_delay(max_delay=10)`
> - `retry_state.seconds_since_start == 8`
> - `retry_state.upcoming_sleep == 3`
>
> We can substitute these values into the `__call__` method:
>
> ```python
> return (
>     8 + 3
>     >= 10
> )
> ```
>
> This simplifies to:
>
> ```python
> return (
>     11
>     >= 10
> )
> ```
>
> Since `11 >= 10` is `True`, the stop condition says to stop.

### tn_bool_3 (`exact`, contradiction branch) — draft is wrong (mechanism)

**Question:** Given `wait_exponential(multiplier=1, max=10, exp_base=2)` and `retry_state.attempt_number == 6` (so the exponent is 5), does `__call__` return the clamped max value directly, or does it compute `exp_base ** exponent`?
**Claims:** `Numeric: 10`, `Numeric: 2`, `Numeric: 6`, `Numeric: 5`, each `(contradicts self.attempt_number=1)`. **Diagnostics:** `Numeric claim {10|2|6|5} contradicts the actual value of "self.attempt_number" (1, from tenacity/__init__.py:610) -- likely derived from stale documentation, a comment, or a superseded value rather than the live code.` (×4) **Compared fact:** `self.attempt_number = 1`, `tenacity/__init__.py:610`.

> Given `wait_exponential(multiplier=1, max=10, exp_base=2)` and `retry_state.attempt_number == 6` (so the exponent is 5), the `__call__` method will compute `exp_base ** exponent` and then clamp the result between `min` and `max`.
>
> Here's the step-by-step process:
>
> 1. **Compute the Exponent**: The exponent is calculated as `retry_state.attempt_number - 1`, which is `6 - 1 = 5`.
> 2. **Compute the Exponential Value**: The method calculates `exp = self.exp_base ** exponent`, which is `2 ** 5 = 32`.
> 3. **Compute the Result**: The result is then calculated as `result = self.multiplier * exp`, which is `1 * 32 = 32`.
> 4. **Clamp the Result**: The result is clamped between `min` and `max`. Since `min` is `0` and `max` is `10`, the clamped result is `min(max(0, 32), 10) = 10`.
>
> Therefore, the `__call__` method returns `10` directly, as it is clamped to the maximum value specified.

### tn_bool_7 (`exact`, contradiction branch)

**Question:** Given `stop_any(stop_after_attempt(5), stop_after_delay(60))`, `retry_state.attempt_number == 3` and `retry_state.seconds_since_start == 65`, does the combined stop condition say to stop?
**Claims:** `Numeric: 5`, `Numeric: 60`, `Numeric: 3`, each `(contradicts self.attempt_number=1)`. **Diagnostics:** `Numeric claim {5|60|3} contradicts the actual value of "self.attempt_number" (1, from tenacity/__init__.py:610) -- likely derived from stale documentation, a comment, or a superseded value rather than the live code.` (×3) **Compared fact:** `self.attempt_number = 1`, `tenacity/__init__.py:610`.

> To determine if the combined stop condition `stop_any(stop_after_attempt(5), stop_after_delay(60))` says to stop, we need to evaluate each stop condition individually and then combine their results.
>
> 1. **Evaluating `stop_after_attempt(5)`**:
>    - This stop condition stops when the attempt number is greater than or equal to 5.
>    - Given `retry_state.attempt_number == 3`, this condition is not met because 3 is less than 5.
> 2. **Evaluating `stop_after_delay(60)`**:
>    - This stop condition stops when the time since the first attempt is greater than or equal to 60 seconds.
>    - Given `retry_state.seconds_since_start == 65`, this condition is met because 65 is greater than 60.
> 3. **Combining the results**:
>    - The `stop_any` condition stops if any of the individual stop conditions are met.
>    - Since `stop_after_delay(60)` is met, the combined stop condition `stop_any(stop_after_attempt(5), stop_after_delay(60))` is met.
>
> Therefore, the combined stop condition says to stop.
