# Safe fixes bundle: #74 (type D), #76 (backticks), #78 (badge, measured and not shipped)

**Date:** 2026-10-25. Replay-first, in the fixed order 1, 2, 3. No model was run. Every validation is a
replay of the gate over stored drafts and evidence packets. Not committed.

> **Outcome.**
> - **#74 fixed.** In the 856-answer replay, 5 answers newly pass (all axios `ax_loc_11`, a correct
>   draft) and 0 newly block.
> - **#76 fixed.** No stored answer changed outcome; the evidence is the recorded urllib3 n5 quote.
> - **#78 measured, rule not shipped.** On the 30 labelled answers, no candidate rule removed `high`
>   from more wrong answers than correct ones. `confidenceFromGate` is unchanged and #78 stays open.

> **Caveat that applies to all three.** The stored sets used here shaped these gates. Phase 3 has
> informed 6e and check 1 several times, the urllib3 set produced #74-#78, and the axios set chose the
> #49 badge threshold. This is a regression check on development data, not a clean measurement. Labels
> come from one adjudicator, one model (`qwen2.5-coder:7b`), and small n.

## Stored answers and replay method

**Harness:** `scripts/replay_gate_on_stored_runs.js` (new). For each stored result it calls
`AnswerGate.verify()` with:
- the stored draft (`telemetry.synthesizedAnswer`);
- the stored packet;
- the stored plan's verification policy;
- the repo path;
- supplemental numeric facts re-fetched as `QueryDispatcher.fetchSupplementalNumericFacts` does, from
  a copy of the repo's `facts.db` (`FactStore.init` writes pragmas, so the stored DB is never opened).

The program graph, call graph, technology set and condition facts are not supplied. Both arms of every
diff use identical inputs, so a diff isolates the change to checks 1 and 3. The baseline was compiled
from the unmodified source and saved before any code change.

| Set | Answers with draft + packet | facts.db available | Note |
|---|---:|---|---|
| 43 stored eval runs (axios, yarn, mixed-fullstack, cpr, httpclient, httpx, reqwest, restsharp, resty) | **825** | yes | the "828" set; 3 answers predate the telemetry |
| Phase 3, 2026-10-21 (node-retry ×2, tenacity) | 19 | **no** (clones deleted) | old session scratchpad |
| urllib3 #77 retained runs (baseline + counterfactual) | 12 | no | `<RUNS_DIR>\2026-10-25_urllib3_77\` |
| urllib3 clean run, 2026-10-22 (14) | **0** | — | **deleted**; b2, b3, f1, n5 drafts unrecoverable |
| **Total replayed** | **856** | | |

**Replay fidelity against what the runs recorded:** numeric flags reproduce on 805 of 856 and outcomes
on 704 of 856. The differences come from older runs that predate later gate fixes and from the missing
graph and condition inputs.

**Production path, traced.** Both changed code paths sit inside `AnswerGate.verify()`.
`QueryDispatcher` constructs the gate (`queryDispatcher.ts:680`) and calls `verify()` at `:1092`,
`:1353` and `:1462`. `QueryDispatcher` is built at `src/extension.ts:782` and `src/mcp/mcpServer.ts:415`.
No parallel path was added: `findNearbyNumericFacts` is still the only pairing helper.

---

## Fix 1: #74 type D, whole-token matching in check 1

**Rule (`findNearbyNumericFacts`, `answerGate.ts`).** Before, a fact paired with a number when
`window.includes(fullPhrase)` or every word of the symbol occurred as a substring. Now:
- the full symbol name must match a **whole identifier** (no `[a-z0-9_]` on either side);
- a **single-word symbol never matches as part of a longer word or identifier**, so `redirect` does not
  match `redirects`, `redirect_location` or `REDIRECT_STATUSES`, but does match `` `redirect` ``,
  `redirect=` and a standalone "redirect";
- each word of a **compound** symbol must match a **whole word or the start of a word**, with
  identifiers split at snake_case/camelCase boundaries as `symbolProximityTokens` splits the fact. So
  `backoff` matches inside `backoff_max` and `min` matches "minimum", but `res` does not match inside
  "corresponds".

**Inflection decision, from evidence:**
- **First version: whole words only.** It passed all new tests and the 856-answer replay. It **broke a
  pinned true positive**: `answerGate.contentVerification.test.ts`, "a genuine contradiction on a
  short-prefix compound symbol (`min_words`) is still caught". That control needs `min` to match
  "minimum" in "a minimum of 30 words". **The replay did not catch this; the test suite did.**
- **Final version:** prefixes allowed for compound-symbol words, where requiring every word is the
  safety net; no inflection for single-word symbols, where one word decides alone. Type D is a
  single-word failure, so it stays fixed.
- **Replay evidence on plurals:** no flag in the 856 answers changed between the two versions, so no
  stored true positive depended on a plural or prefix match beyond the pinned one.

**Tests** (`src/test/query/numericWholeTokenMatching.test.ts`, 9, `grep -c "^test("`):

| Test | Pre-fix | Post-fix |
|---|---|---|
| TP `redirect=5` attached to the exact symbol | pass | pass |
| TP standalone word "the redirect counter is 3" | pass | pass |
| TP compound via identifier segment (`backoff_max` vs `DEFAULT_BACKOFF_MAX`) | pass | pass |
| TP whole compound identifier (`samplesCount` default 50, real 10) | pass | pass |
| TP compound in prose words ("the max delay is 60") | pass | pass |
| type D, urllib3 f1 shape (**reconstructed**) | **fail** | pass |
| type D, urllib3 b3 shape (**reconstructed**) | **fail** | pass |
| type D, urllib3 b2 shape incl. RFC numbers (**reconstructed**) | **fail** | pass |
| axios `ax_loc_11`, **verbatim stored draft** (`src/test/fixtures/check1-type-d/`) | **fail** | pass |

The urllib3 drafts were deleted with the 2026-10-22 run, so those three cases follow the shape the
clean-run report describes; they are not the real drafts. `numericNearestBinding.test.ts` 20/20 and
`answerGate.contentVerification.test.ts` 78/78 pass unchanged, including the #39 instances and the
type C true positives.

**Replay diff, final version against the baseline (856 answers):** 851 unchanged, **5 newly passing, 0
newly blocking.**

| Run | Answer | Before | After | Removed flag | Draft correct? |
|---|---|---|---|---|---|
| axios 2026-09-10T09-10 | ax_loc_11 | block | pass | `Numeric: 300 (contradicts res.statusCode=200)` | yes: validateStatus is `status >= 200 && status < 300` in `lib/defaults/index.js` |
| axios 2026-09-10T14-36 | ax_loc_11 | block | pass | same | yes |
| axios 2026-09-13T15-30 | ax_loc_11 | block | pass | same | yes |
| axios 2026-09-13T17-29 | ax_loc_11 | block | pass | same | yes |
| axios 2026-09-16T08-25 | ax_loc_11 | block | pass | same | yes |

These are one question in five runs, not five independent cases. `ax_flow_12`'s true positive (`50` vs
`samplesCount`) still blocks in all 4 runs. No other flag moved.

**Residual:** a compound fact named only in an unsplittable lowercase spelling (`maxdelay` for
`max_delay`) pairs only if each of its words begins a window word.

## Fix 2: #76, backtick-run normalisation in check 3

**Rule.** In check 3 only, `normalizeBacktickRuns` collapses each run of one or two backticks to one,
on the quote and on the evidence or claimed-file text it is compared with. Runs of three or more
(fences) are left alone. Whitespace, case and punctuation handling are unchanged
(`normalizeCodeForComparison` as before). Checks 3b and 4 still compare against the unnormalised
`normalizedAllContent`.

**Tests** (`src/test/query/quoteBacktickNormalization.test.ts`, 5). The evidence is `retry.py:81-89`
verbatim (urllib3 @ d07367de, MIT).

| Test | Pre-fix | Post-fix |
|---|---|---|
| TP fabricated quote fails | pass | pass |
| TP one changed word ("second" for "first") fails, even with only-backtick differences otherwise | pass | pass |
| TP quote with the backticks dropped entirely still fails | pass | pass |
| TP exact double-backtick quote passes | pass | pass |
| #76 n5: "Set to `0` to fail on the first retry of this type." passes | **fail** | pass |

The n5 draft was not retained; the quote is the one the clean-run report records verbatim.

**Replay diff against Fix 1's state (856 answers): 856 unchanged, no flag changed.** No stored answer
quotes RST-marked text. This fix rests on the n5 case alone.

## Fix 3: #78 badge calibration, measured, not shipped

**1. Labelled set with a recoverable CheckOutcome list: n = 30.**
- 2026-10-21 node-retry ×2 (11 labels) and tenacity (7).
- 2026-10-25 urllib3 baseline (6) and counterfactual (6; production gate, non-production packer).
- 18 correct, 12 wrong or partly wrong.
- The recorded checks were used (full production inputs). Recomputing today's `confidenceFromGate` from
  them reproduces all 30 recorded badges, and Fixes 1-2 changed no check on these 30.

**2. Discrimination per check** (applicable / answers; supported / applicable).

| Check | Applicable, correct | Applicable, wrong | Supported, correct | Supported, wrong | Note |
|---|---|---|---|---|---|
| 1 | 11/18 | 8/12 | 5/11 | 6/8 | |
| 3 | 0/18 | 1/12 | — | 1/1 | n < 5 |
| 3b | 6/18 | 2/12 | 4/6 | 0/2 | n < 5 (wrong) |
| 4 | 2/18 | 1/12 | 2/2 | 1/1 | n < 5 |
| **5** | 16/18 | 12/12 | **16/16** | **12/12** | non-discriminating |
| 6a2 | 2/18 | 1/12 | 2/2 | 1/1 | n < 5 |
| **6d** | 18/18 | 12/12 | **18/18** | **12/12** | non-discriminating |
| 6e | 8/18 | 4/12 | 4/8 | 0/4 | wrong n < 5; skipped 3/8 and 2/4 |

Checks 5 and 6d are confirmed non-substantive: supported on every correct and every wrong answer where
they apply. Every other cell is too small to call any check discriminating.

**3. Candidate rules, predicted before the replay** (`78_BADGE_RULE_PREDICTIONS_2026-10-25.md`, mtime
13:40:51). The predictions were worked out by hand from the per-answer table, so they confirm a
calculation rather than testing it blind. The decision rule was fixed in advance: ship only if the rule
removes `high` from more wrong answers than correct ones and leaves at least one correct answer at
`high`.

**4. Replay**, production `confidenceFromGate` with checks 5 and 6d filtered out for R1, which is exactly
"count only substantive checks". Today 6 answers are `high`: 4 correct, 2 wrong.

| Rule | Correct keeping `high` | Wrong keeping `high` | Wrong losing `high` (benefit) | Correct losing `high` (cost) | Meets bar? |
|---|---:|---:|---:|---:|---|
| today | 4 | 2 | — | — | — |
| R1 count only substantive checks (≥ 3) | 1 | 1 | **1** (u3_b1 counterfactual) | **3** (nr_bool_4 ×2, nr_bool_1) | **no** |
| R2 require ≥ 1 substantive check | 4 | 2 | 0 | 0 | no (no change) |
| R3 require ≥ 2 substantive checks | 1 | 2 | 0 | 3 | no |

All predictions held. The two wrong answers that reach `high` (nr_bool_5 partly wrong, via 1, 4, 6a2;
u3_b1 wrong, via 1, 3) have as many substantive supported checks as the correct ones. The checks that
apply confirm literals; the errors are in reasoning, so recounting the same checks cannot separate them.

**5. Decision: not shipped.** `confidenceFromGate` and `MIN_APPLICABLE_CHECKS_FOR_HIGH` are unchanged,
and no confidence test was added or changed (the existing `confidenceFromGate.test.ts` 9 tests pass).
For scale only: on the unlabelled 2026-09-16 axios run, R1 would demote 15 of 27 `high` badges, with
no way to tell which were wrong. I do not quote a Spearman figure: 0.2643 was measured against the
heuristic composite and is stale.

## Definition of Done

1. `npm run compile && npm run lint && npm run test:unit`: **green**. node 1085/1085, mocha-tdd 16/16,
   mocha-bdd 14/14, lint 0 errors (981 warnings, all pre-existing). New tests recounted with
   `grep -c "^test("`: 9 + 5.
2. Changed functions are reached from `src/extension.ts:782` and `src/mcp/mcpServer.ts:415` (traced
   above). No orphaned or parallel code.
3. Ledger: #74 and #76 moved to Fixed with these numbers; #78 updated with the table and "not shipped".
   `LIMITATIONS.md` §3.2 and §3.3 and `CHANGELOG.md` [Unreleased] updated. No doc states a changed badge
   rule, because none changed.
4. This document.
5. New files: `scripts/replay_gate_on_stored_runs.js`, the two test files,
   `src/test/fixtures/check1-type-d/draft_ax_loc_11.txt`, and the #78 predictions doc. Source changed:
   `src/query/answerGate.ts` only. Scratch replay outputs were outside the repo and deleted. Not
   committed.
