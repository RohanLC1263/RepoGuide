# T-026 report: `check_claims` and the first measurement of "checked against your code"

**Date:** 2026-12-25. **Result: 1 of 4 pre-registered bars passed.** No false claim was confirmed (0 of 205), but too few true claims were confirmed (82.6%, bar 90%), one claim type stated too many wrong conflicts, and 14 claims labelled not checkable were confirmed. All numbers are [verified-live] unless marked.

## 1. Pre-registered numbers (first run)

1,315 claims (1,110 true, 205 false) on 5 repositories, sent once each through the real MCP server over stdio, embeddings off, network blocked. File: `eval_data/benchmark_fr/claims_S5_results/run1_preregistered.json`.

| # | Bar | Result | |
|---|---|---|---|
| 1 | 0 false claims `confirmed` | **0 / 205** | **pass** |
| 2 | at least 90% of true checkable claims `confirmed` | **real 640 / 775 = 82.6%**; all 679 / 819 = 82.9% | **fail** |
| 3 | false `contradicted` at most 5% per type (fewer than 2 when under 20) | **`changed` 4 / 17**; `called_by` 1 / 8; other types 0; all 5 / 91 | **fail for `changed`** |
| 4 | no claim labelled not checkable is `confirmed`; every abstention has a reason | **14 / 360 confirmed** (all 14 are true claims); 0 abstentions without a reason | **fail** |

**Upper bound on the false-confirm rate (95%, 0 observed):**

| False claims | n | 3/n | Exact, one-sided |
|---|---|---|---|
| All | 205 | 1.46% | 1.45% |
| Real assistant claims | 44 | 6.8% | 6.6% |
| Report passages | 2 | not useful | 77.6% |
| Synthetic | 159 | 1.9% | 1.9% |

The real-claim bound is the one that matters for the product, and it is wide: the assistant made only 44 false claims in the set. "0 of 205" must not be quoted without saying that 159 are synthetic.

**Per type:**

| Type | True / false | Confirmed | Contradicted | Abstained | True checkable confirmed | False confirmed | False contradicted | Checkable share | Baseline false confirmed |
|---|---|---|---|---|---|---|---|---|---|
| `defined_in` | 243 / 33 | 212 | 28 | 36 | 212/234 (90.6%) | 0/33 | 0/28 | 87.0% | 0/33 |
| `called_by` | 200 / 30 | 121 | 8 | 101 | 121/159 (76.1%) | 0/30 | 1/8 | 56.1% | 2/30 |
| `calls` | 337 / 37 | 165 | 9 | 200 | 159/196 (81.1%) | 0/37 | 0/9 | 46.5% | 3/37 |
| `value_of` | 105 / 32 | 68 | 13 | 56 | 64/91 (70.3%) | 0/32 | 0/13 | 59.1% | 4/32 |
| `imports` | 91 / 14 | 64 | 11 | 30 | 64/66 (97.0%) | 0/14, too few to rate | 0/11 | 71.4% | 0/14 |
| `count` | 31 / 32 | 10 | 5 | 48 | 10/20 (50.0%) | 0/32 | 0/5 | 23.8% | 0/32 |
| `exists` | 32 / 4 | 18 | 0 | 18 | 17/17 | 0/4, too few to rate | 0/0 | 50.0% | 0/4 |
| `changed` | 71 / 23 | 35 | 17 | 42 | 32/36 (88.9%) | 0/23 | **4/17** | 55.3% | 3/23 |

True checkable claims confirmed by source: A (assistant reads the code) 360/435 = 82.8%; B (from memory) 280/340 = 82.4%; report 24/28; synthetic 15/16.

**Baseline** (a second Claude Code run, `sonnet`, reads the clone, asked "is this true?"; 113 batches, $7.67): right on 1,256 / 1,315 = 95.5%; true checkable claims called TRUE 792/819 = 96.7%; **false claims called TRUE 12/205 = 5.9%, on real false claims 9/44 = 20.5%**; 40 true claims called FALSE; 7 UNSURE. So the baseline decides more claims and gets more of them right overall; the checker's advantage is only that it did not confirm a false one.

**Network attempts:** 0. **Latency per batch of up to 25** (55 batches, 5 servers at once): median 1.0 s, p95 4.0 s, maximum 7.8 s.

## 2. Wrong verdicts by name (first run)

**False `confirmed`: none.**

**False `contradicted`: 5.** All five are labelled true and not checkable.

| Claim | What happened |
|---|---|
| S5-0088 `AxiosError`, S5-0089 `AxiosError.from`, S5-0091 `isAxiosError`, S5-0092 `isCancel` (`changed`, axios) | The implementation did not change, but the declaration of the same name in `index.d.ts` / `index.d.cts` did. My checker left type declarations out, although prereg section 0 counts them as product code. |
| S5-0677 `mergeConfig` called by `delete` (axios) | `delete` was read as `AxiosHeaders.delete`; the claim means `Axios.prototype.delete`, generated from a string. |

**Not checkable but `confirmed`: 14, all true.**

- S5-0119, S5-0694, S5-0724, S5-0743, S5-0744, S5-0894 (`calls` with `self.x`): the labels call the name ambiguous, the checker resolves `self` through the class.
- S5-0179, S5-0707, S5-0794 (`cull_limit`), S5-0095 (`WebServerReturnsAnUnknownError`), S5-1115 (`exists emitClose`).
- S5-0094 (`HttpStatusCode`), S5-1194 (`AxiosError`), S5-1198 (`isCancel`): `changed`, the type-declaration cause above.

**Hand audit:** all 91 `contradicted` verdicts were read; the other 86 are right and their corrections agree with the label evidence.

## 3. After fixing the defects (same set, so not independent evidence)

The pre-registered result above stands. File: `run3_after_fixes.json`.

| | First run | After fixes |
|---|---|---|
| False confirmed | 0/205 | 0/205 |
| True checkable confirmed, real | 640/775 (82.6%) | 649/775 (83.7%), **still below the bar** |
| False contradicted | 5/91 | 0/75 (`changed` states none) |
| Not checkable but confirmed | 14/360 | 11/360, **still failing** |

Fixed, each with a regression test in `src/test/checker/claimChecker.test.ts`:

1. Type declarations count as product code; a name declared there as well is ambiguous for `changed`.
2. A caller named without its class whose name is also a string in the code gives `cannot_determine`. The negated form of S5-0677 would have been a false `confirmed`; the set has no such claim.
3. The symbol table lists `self.expire = expire` as a constant `expire`; the checker took it for an outdated definition and abstained (#162).

**`changed` conflicts are switched off**, as bar 3 requires (`CONFLICTS_OFF`, #161). The verdict is `cannot_determine` and the reason states the facts.

**Why true claims are missed** (133 after fixes, all abstentions): receiver type unknown 22; value in several places or scope not matched 17; a file named as the caller 15; edge matched by name only 15; name not in the index 13; second definitions such as `@overload` 12; name on another class or object 12; import and export lines count as other uses in "only" and count claims 10 (the pre-registered rule); value computed or in words 10; name in the body but not a resolved call 4; other 3. I did not raise recall further, because rules changed after seeing the set would be tuned to it (#159).

**Read as a non-specialist** (15 `contradicted`, 15 `cannot_determine`, evenly spaced, after fixes; read by me, not an outside person): the corrections are plain and name the right place. No abstention reads as "false". Weak spots: "not directly on `adapter`" assumes the reader knows `adapter` is a variable, and the "list is not known to be complete" reason lists import lines without saying they are harmless.

## 4. What was built

- `src/checker/`: `claimTypes.ts` and `claimValidation.ts` (from the earlier session, unverified then; now tested against `docs/mcp/claims.schema.json`), `repoFacts.ts`, `valueCompare.ts`, `typeCheckers.ts`, `claimChecker.ts` (`checkClaims`, `isChecked` = the F-01 label rule).
- `QueryDispatcher.computeClaims`, MCP tool `check_claims` (16 tools now), envelope tool enum, two message templates, and the description with the ADR-006 definition of "checked".
- `answerValue` also returns its sites; the `get_value` response is built from `result` as before [source].
- `scripts/claims_s5/run.js`, `score.js`, `block-network.js`; README example with the actual response.

## 5. Deviations and limits

1. **Imports:** the graph has 0 import edges for axios and ws (#160), so the checker reads import statements from the file and resolves them, and treats a name-matched call as precise when the caller's file imports that name from the callee's file. This was decided before the first run. It goes further than "resolved import edges" in prereg section 4.
2. **Baseline:** Claude Code 2.1.358 (the set was made with 2.1.346 / 2.1.355). A first attempt failed to start the executable on all 113 batches and returned no answers; it was repeated in full.
3. **Three evaluation runs:** first, after fixes 1 to 3, and after the class-member case (S5-0089) and the switch-off.
4. **Label sources:** the labels and the second grader are both AI work; the prereg planned this. Agreement before adjudication: truth 0.989 (kappa 0.961), checkable 0.85 (kappa 0.553), so bars 2 and 4 rest on a much less certain label than bar 1.
5. The S5 set and labels were not edited.

**Still to do by people:**

- Owner spot-check of 20 labels: S5-0024, 0098, 0106, 0209, 0366, 0378, 0394, 0400, 0577, 0615, 0719, 0748, 0868, 0895, 0923, 0975, 0982, 1005, 1059, 1065.
- Outside grader, 30 claims: `outside_grader_seed_3030` in `claims_S5_meta.json`.

## 6. Definition of Done

1. **Tests pass.** Compile clean; lint 0 errors, 946 warnings (unchanged); node 1,246 / 1,246, mocha 16 + 14. New: 17 checker tests, 1 envelope test, and `check_claims` added to the injection, network and no-index tests. No false `confirmed` was found, so there is none to regress; the wrong contradictions have tests. "No model call" is asserted at run time (0 network attempts) and on the import graph.
2. **Production entry point.** `src/mcp/mcpServer.ts` → `createToolHandler` → `QueryDispatcher.computeClaims` → `checkClaims`; exercised live.
3. **No orphans.** One checker, no copy in the MCP layer. `resolveSpecifier` in `repoFacts.ts` works around #160 and should go when the resolver is fixed.
4. **Scratch cleaned.** Clones, indexes and probe scripts were in the session scratchpad and are deleted.
5. **Docs.** README, `docs/ARCHITECTURE_AS_BUILT.md` §4.3 and §4.5, ADR-010 status, results README.
6. **Ledger.** New #159 to #162 (Open); #158 updated.

The Definition of Done is met; **the task's goal metric is not** (bars 2, 3 and 4).

## 7. Commits

- `b22bcb38`, `68911673` (earlier session): pre-registration; claim set, labels, raw answers.
- `bc86955a` feat: check_claims and structured claim checker (T-026).
- docs: T-026 report, build log and task index (this file).

Not pushed. Left uncommitted: `scripts/repro_knowledge_hotspots_hang.js`, `scripts/repro_orchestrator_state_rollback.js`, `scripts/token-spike/results/runs.jsonl`, `docs/tasks/T-027-recruiter-preview.md` and its row in `docs/tasks/README.md` (not mine).
