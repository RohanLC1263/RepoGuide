# Frozen benchmark: results (54 questions, 3 untouched repos, one run)

**Date:** 2026-10-25. **Pre-registration:** `BENCHMARK_PREREGISTRATION_2026-10-25.md` (mtime 14:06:20,
unedited). **Sealed repo C (agenda):** only aggregates appear here; per-answer details are in
`BENCHMARK_SEALED_APPENDIX_2026-10-25.md`. Nothing under `src/`, tests, fixtures or eslint was changed.

**Labels.** [verified-live] = measured on this run's retained artifacts. [source] = read in code.
[ledger] = a prior claim, not re-measured. Unknown / not measured.

> **Headline** [verified-live, n = 54 unless stated; 95% Wilson intervals]
> - **Drafts:** 22 CORRECT (41%, 29-54%), 12 PARTLY (22%), 17 WRONG (31%, 21-45%), 3 ABSTAINED.
> - **What users saw:** a correct answer 17 times (31%, 21-45%); a wrong or partly wrong answer 19 times
>   (35%, 24-49%); a withheld message 15 times (28%).
> - **Where errors come from:** of 29 wrong or partly wrong drafts, **22 (76%) had the needed code in
>   the prompt** (16 misreads, 6 fabrications). Only 7 trace to retrieval or packing (4 never
>   retrieved, 3 packed away).
> - **The gate:** it withheld or revised 18 of 29 wrong/partly drafts (62%), but its reason matched the
>   actual error in only **7 of 29 (24%, 12-42%)**. It withheld or revised 7 of 22 correct drafts (32%).
>   11 wrong/partly drafts were delivered with no flag.
> - **Weakest claim types:** call graph (1/9 correct) and control-flow traces (0/6). Numeric defaults
>   were best (8/12).
> - **Sealed repo C (n = 18):** 8 CORRECT, 2 PARTLY, 7 WRONG, 1 ABSTAINED. Same order of magnitude as
>   the dev repos; every per-claim-type cell is under 5.

---

## Build identity and run record

| Item | Value |
|---|---|
| HEAD | `d68a3cbf2de30deb5751136d772a096624399a40` |
| Working tree | dirty. At the first record (14:08:41 IST): 261 entries (84 modified, 177 untracked). At the resume (14:44:26): 262 (84, 178); the one extra is `scripts/analyze_benchmark.js`, written during the run |
| `src/query/answerGate.ts` SHA-256 | `b988152576f80f981b644e2a8f662534a55036beca01e886f0354e39e869c700` (same at both records and in all three `run_meta.json`) |
| `src/prompts/evidencePrompt.ts` SHA-256 | `0dc203495bbeba30f6ea8ea002d3540b552e7bd9e2ba56760226c0b310d2b148` (same at both records) |
| `out/query/answerGate.js` SHA-256 | `eb7c13b7…` at both records (mtime moved 13:43 → 14:09 from a recompile; same bytes) |
| Files under `src/` changed between the records | none (checked by mtime) |
| Model | `qwen2.5-coder:7b` (`REPOGUIDE_INFERENCE_MODEL`); planning and embedding models unchanged |
| Clones | diskcache `ebfa37cd`, ws `b54ca101`, agenda `c5e89738` (the pinned SHAs) |

**Run timeline (IST, UTC+5:30), including both aborted attempts:**

| When | What |
|---|---|
| 14:09:14 | **Aborted attempt 1: question validation.** `MiniEvalRunner` rejected the question file: "Flow question dc_cg_1 has no expectedFlow". It failed before indexing (no `.repoguide` was created) and before any model call. Fixed in `scripts/run_benchmark.js` only: the harness gets a derived copy in which type `flow` becomes `explanation`. The frozen question files are untouched |
| 14:10:27-14:21:23 | diskcache: fresh index plus 18 questions. **Complete and retained** |
| ~14:21-14:22:56 | **Aborted attempt 2: memory kill.** ws was being indexed and about 1 question had been answered when Claude Code killed the background process for low system memory. No run JSON was written. **That answer was never seen, read or used**; its draft did not survive. The ws index and partial output were deleted before resuming |
| 14:45:58-14:59:22 | ws: fresh index plus 18 questions (that first question asked a second time, here). Complete |
| 14:59:42-15:15:14 | agenda (sealed): fresh index plus 18 questions. Complete |

**Deviation from "exactly one run":** each question was answered once in a retained run. One ws question
was also answered once before, in the killed attempt, and that output was lost unseen.

**The `flow` → `explanation` remap does not change dispatch** [source + verified-live]. The harness
dispatches on `question.type === 'explanation' && question.snippet` (`queryPipelineHarness.ts:274-279`).
No question has a snippet, so every question runs through `queryDispatcher.query(question.question)`: the
same call a user's chat query makes, which receives only the question text. The type is used otherwise
only by heuristic scorers (`miniEvalRunner.ts:109-125`) and the snippet-only context capture (`:363`).
All 54 results record `answerPath: query`. **No call-graph or control-flow row needs a flag.**

**Frozen files after the run:** all seven SHA-256 values and mtimes are identical to the
pre-registration [verified-live].

**Retained artifacts (closes ledger #83 for this benchmark only):**
- `eval_data/runs/2026-10-25_benchmark/<repo>/<qid>/`, 7.7 MB: the captured prompts (`prompts.json.gz`,
  every `/api/chat` body sent during the question), `packet.json.gz`, `packed.json` (packed units and
  facts with scores and truncation), `draft.txt`, `gate.json` (every CheckOutcome, diagnostics, badge),
  `final.txt`, plus per-repo `run_meta.json` and the hand `adjudication.json`.
- Full gzipped run JSONs and captured bodies: `<RUNS_DIR>\2026-10-25_benchmark\`.

**Prompt fidelity:** for all 54 questions, the captured synthesis prompt is byte-identical to the
production packer's output over the stored packet [verified-live].

**Re-run on a future build:**
`node scripts/run_benchmark.js --clones <dir> --out <dir> --full <dir> --model <m>`, then
`node scripts/analyze_benchmark.js evidence|report`.

## C1. Adjudication

One reader applied the frozen rubric strictly: **CORRECT needs every required fact**. Every per-question
checklist result for the dev repos is in `adjudication.json` (`facts`: one boolean per required fact).

**18 calls are marked borderline** (14 dev, 4 sealed). Most are PARTLY because one secondary required
fact was omitted.

**Sensitivity:** 4 PARTLY drafts (`dc_br_1`, `ws_br_3`, `ws_br_4`, `ws_cg_3`) reach the right conclusion
and omit only a secondary fact. Counting them CORRECT gives 26/54 (48%, 35-61%). The pre-registered
strict number stays the headline.

**10 most borderline calls for a human spot-check** (dev; the sealed borderline calls are listed in the
appendix):

| qid | Verdict | Why borderline |
|---|---|---|
| `dc_num_2` | PARTLY | right number (10) but credited to `cull()`'s fixed batch, not `cull_limit`/`_cull` |
| `dc_br_1` | PARTLY | overwrite stated; return values not stated |
| `dc_br_2` | PARTLY | right "no", wrong reason (misses `__init__.py`'s try/except) |
| `dc_cg_3` | PARTLY | get/set right; the set call shown is DjangoCache.memoize's |
| `dc_flow_2` | PARTLY | two of three steps right; invents a `cull_limit` update |
| `ws_br_3` | PARTLY | everything right except "throws only while CONNECTING" |
| `ws_br_4` | PARTLY | no-pong right; omits that `'ping'` is still emitted |
| `ws_cg_3` | PARTLY | `_sender.send` right; omits `sendAfterClose` |
| `ws_num_2` | CORRECT | right value; quotes a reconstructed `const CLOSE_TIMEOUT = 30000;` |
| `dc_loc_3` | ABSTAINED | "evidence does not determine" instead of "there is no count limit" |

**Errata:** none found in the frozen ground truth while adjudicating.

## C2. Headline numbers [verified-live]

### Accuracy

| | Overall (n=54) | Dev A+B (n=36) | Sealed C (n=18) |
|---|---|---|---|
| Draft CORRECT | 22 (41%, 29-54%) | 14 (39%, 25-55%) | 8 (44%, 25-66%) |
| Draft PARTLY | 12 (22%, 13-35%) | 10 (28%, 16-44%) | 2 (11%, 3-33%) |
| Draft WRONG | 17 (31%, 21-45%) | 10 (28%, 16-44%) | 7 (39%, 20-61%) |
| Draft ABSTAINED | 3 (6%, 2-15%) | 2 | 1 |
| User saw CORRECT (delivered or revised) | 17 (31%, 21-45%) | 10 (28%, 16-44%) | 7 (39%, 20-61%) |
| User saw WRONG or PARTLY | 19 (35%, 24-49%) | 14 (39%, 25-55%) | 5 (28%, 12-51%) |
| User saw a withheld message | 15 (28%, 18-41%) | 10 (28%) | 5 (28%) |
| User saw an abstention | 3 (6%) | 2 | 1 |

### By claim type (overall; 12 or 9 or 6 per type)

| Claim type | n | CORRECT | WRONG+PARTLY | Withheld |
|---|---:|---|---|---:|
| numeric default | 12 | 8 (67%, 39-86%) | 4 | 3 |
| branch condition | 12 | 5 (42%, 19-68%) | 7 | 1 |
| call graph | 9 | **1 (11%, 2-44%)** | 8 | 4 |
| definition location | 9 | 4 (44%, 19-73%) | 2 (+3 abstained) | 2 |
| control-flow trace | 6 | **0 (0%, 0-39%)** | 6 | 2 |
| hypothetical with a number | 6 | 4 (67%, 30-90%) | 2 | 3 |

Per-repo claim-type cells are 2-4 questions, so **n < 5 everywhere at that split; not read as rates**.

### Gate

| | Overall | Dev | Sealed |
|---|---|---|---|
| WRONG/PARTLY withheld or revised (prompt's definition of catch) | 18/29 (62%, 44-77%) | 10/20 (50%) | 8/9 (89%) |
| …of which the gate's stated reason matched the actual error | **7/29 (24%, 12-42%)** | 5/20 | 2/9 |
| …withheld or revised for an unrelated reason | 11/29 | 5/20 | 6/9 |
| WRONG/PARTLY delivered with no flag | **11/29 (38%)** | 10/20 | 1/9 |
| WRONG only, delivered with no flag | 3/17 | 2/10 | 1/7 |
| CORRECT withheld or revised (false block) | 7/22 (32%, 16-53%) | 5/14 | 2/8 |
| …withheld (lost to the user) | 5/22 (23%) | 4/14 | 1/8 |

**The 7 genuine catches:**
- check 3b on fabricated fences or calls (`dc_cg_1`, `dc_flow_1`, `ws_cg_1`, `ws_flow_1`);
- check 1 on a wrong number (two sealed questions);
- 6e on the real threshold condition (`ws_flow_2`).

**The 11 incidental withholds and revisions:**
- check-1 mis-pairings (`dc_cg_2`, one sealed location question);
- fence-format mismatches (`ws_hyp_1`, one sealed call-graph question);
- multi-hop "omits well-evidenced files" caveats (`ws_br_2`, `ws_br_4`, one sealed flow question);
- citation flags about path tokens (`ws_loc_2`, one sealed numeric question);
- a 6c2 note on the one *true* call (sealed);
- a mis-anchored 6e (sealed).

**The 5 correct drafts withheld:**
- check 1, three times: `8`/`0.010` against `self._timeout = 0` (`dc_num_3`); an unsupported derived
  `0.25` (`dc_hyp_1`); `0` against `jobName = 1` from `MongoJobLogger.ts` (sealed);
- the fence check, twice: `ws_loc_1`, the verbatim `isValidStatusCode` body without its `return (`
  wrapper; `ws_num_2`, a reconstructed constant declaration.

**By check id** (flagged on WRONG/PARTLY / flagged on CORRECT / applicable):

| Check | Flagged on WRONG/PARTLY (of 29) | Flagged on CORRECT (of 22) | Applicable (of 54) |
|---|---:|---:|---:|
| 1 | 4 | 3 | 28 |
| 3 | 0 | 0 | 2 |
| 3b | 7 | 2 | 19 |
| 4 | 0 | 0 | 19 |
| 5 | 0 | 0 | 41 |
| 6a | 0 | 0 | 7 |
| 6a2 | 2 | 0 | 7 |
| 6b | 2 | 0 | 2 |
| 6c | 1 | 0 | 2 |
| 6c2 | 1 | 0 | 3 |
| 6d | 0 | 0 | 54 |
| 6e | 2 | 0 | 9 |

**By claim type** (WRONG/PARTLY withheld or revised | CORRECT withheld or revised):
- numeric 2/4 [n<5] | 2/8
- branch 2/7 | 2/5
- call graph 5/8 | 0/1 [n<5]
- location 2/2 [n<5] | 1/4 [n<5]
- control flow 5/6 | 0/0
- hypothetical 2/2 [n<5] | 2/4 [n<5]

### Badge

| Level | CORRECT (of 22) | WRONG/PARTLY (of 29) | ABSTAINED (of 3) |
|---|---:|---:|---:|
| high | 10 | 6 | 0 |
| medium | 7 | 13 | 3 |
| low | 5 | 10 | 0 |

- `high` was right 10 of 16 times (63%, 39-82%).
- Among delivered or revised wrong/partly answers, **6 of 19 (32%, 15-54%) carried `high`**, against 10
  of 17 (59%, 36-78%) delivered correct ones. The direction is right; the intervals overlap.
- Sealed: 0 of 5 delivered wrong/partly answers were `high`, against 3 of 7 correct [n<5 cells].

### 6e

- Engaged on 9 of 54 (17%).
- On 7 wrong/partly drafts: 2 flagged (1 genuine, `ws_flow_2`; 1 mis-anchored), 5 skipped, 0 supported.
- On 2 correct drafts: 0 false flags.
- Not applicable on 22 of 29 wrong/partly drafts.

### Abstention and limits: the negative-existence questions (n = 6)

| Outcome | Count | Questions |
|---|---:|---|
| Said the code does not do it | 2 | `ws_num_3` (no heartbeat); one sealed numeric question |
| Abstained ("evidence does not determine"), not asserting absence | 3 | `dc_loc_3`, `ws_loc_3`, one sealed location question |
| **Invented the behaviour** | 1 | `dc_br_4`: says `Cache.get` deletes expired entries, quoting real deletion code from `pull`/`peek`/`peekitem` (`core.py:1582,1695,1771`) as if it were `get`. Delivered `pass`/`high` |

## C3. Error taxonomy (primary cause, traced from the retained prompts) [verified-live]

**Method.** For each required fact, I checked whether its cited source lines appear verbatim in the
captured synthesis prompt, in the packet, and in the retrieval result (`scripts/analyze_benchmark.js
evidence`). For numeric and call claims I also checked packed facts, because a fact can carry a value
without the line text: `dc_cg_2` and one sealed question were reclassified from R3 to M1 this way.

| Cause | Overall (of 29) | Dev (of 20) | Sealed (of 9) |
|---|---|---|---|
| R1 retrieval miss | 4 (14%, 5-31%) | 2 (`dc_br_2`, `ws_loc_2`) | 2 |
| R2 retrieval partial | 0 | 0 | 0 |
| R3 in packet, packed away | 3 (10%, 4-26%) | 2 (`dc_num_4`, `ws_hyp_1`) | 1 |
| **M1 model misread, all needed facts in prompt** | **16 (55%, 38-72%)** | 12 | 4 |
| **M2 fabrication** | **6 (21%, 10-38%)** | 4 (`dc_cg_1`, `dc_flow_1`, `ws_cg_1`, `ws_flow_1`) | 2 |
| I1 index gap | 0 | 0 | 0 |
| Q ambiguous / disputed | 0 | 0 | 0 |

**Dev M1 cases:** `dc_num_2`, `dc_br_1`, `dc_br_4`, `dc_cg_2`, `dc_cg_3`, `dc_flow_2`, `ws_br_2`,
`ws_br_3`, `ws_br_4`, `ws_cg_2`, `ws_cg_3`, `ws_flow_2`.

**Model-side causes (M1+M2) account for 22 of 29 (76%, 58-88%); retrieval and packing for 7 of 29
(24%).** Among the M1 cases, 6 are omissions of a required fact that was in the prompt, so not every
misread asserts something false.

## C4. Prior claims against this benchmark

| Prior claim | Source | This benchmark | Verdict |
|---|---|---|---|
| 6e caught 0 of 3 wrong urllib3 drafts | [ledger] #68 | 1 genuine catch on 29 wrong/partly drafts; engaged on 7; 0 false flags on 2 engaged correct drafts | **Supports** (6e is rarely applicable and rarely catches); the catch count is too small to read as a rate |
| About half of wrong drafts are misreads with the evidence present | [ledger] state-of-product, #1 | M1 16/29 (55%); M1+M2 22/29 (76%) | **Supports, and stronger:** the model side is about three quarters |
| Retrieval/packer causes are a minority | [ledger] #77, #84 | R1+R3 7/29 (24%); R2 0; I1 0 | **Supports** |
| The badge does not discriminate | [ledger] #78 | `high` 10/16 correct; delivered wrong carry `high` 32% vs 59% for correct, with overlapping CIs | **Partly contradicts:** some separation, not enough to trust; n too small to settle |
| Type D (substring pairing) rate | [ledger] #74 (fixed) | no `redirect`-style pairing seen; a **residual** paired numbers with `self._timeout` (dc_num_3 correct, withheld; dc_cg_2 wrong, incidental catch) and with `jobName` via the words "job"/"name" (2 sealed) | **Cannot say for type D proper; new residual found (#87)** |
| Check 1 over-blocks correct answers | [ledger] #72 | 3 of 22 correct drafts withheld by check 1 (14%); 2 by the fence check | **Supports**, with new mechanisms |
| A `high` badge rests on one real check | [ledger] #78 | not re-measured here | Cannot say |

**Ledger rows whose estimates change:** #1, #68, #72, #78 (via #49), #84, #83 (closed for this
benchmark); new #87-#90.

## C5. What this cannot show

- **54 questions, one model, three repos, one run.** Every per-repo claim-type cell is under 5.
- **The same agent wrote the questions, the ground truth and the adjudication.** The rubric was fixed
  in advance and applied strictly, but there is no second reader; 18 calls are borderline.
- **A dirty build**, identified by HEAD plus file hashes. The ws run follows a killed attempt.
- **Pretraining exposure:** diskcache, ws and agenda are public, well-known projects, so model
  familiarity is Unknown / not measured. It would flatter the accuracy numbers, not hurt them.
- **Not measured:** larger models, other quantisations, real users' question mix, repos over 40k lines,
  Go/Java/Rust.

## C6. Recommendation (evidence only)

1. **The model side is where most errors are.** 76% of wrong/partly drafts had the needed code in the
   prompt. Two candidate investments follow directly:
   - model choice: an ablation on these frozen 54, re-run with a stronger local model;
   - prompt design for the two weakest claim types, call graph (1/9) and control flow (0/6).

   These rank first. Neither is measured yet; `scripts/run_benchmark.js --model <m>` makes the first a
   one-command measurement.
2. **The badge signal is weak.** It separates slightly, but 6 of 19 delivered wrong/partly answers wore
   `high`. Worth a design pass after (1), since a stronger model changes the base rate.
3. **New gate detection for uncovered claim types.** Only 7 of 29 errors were caught for the right
   reason; most misreads (omissions, wrong-method attribution like `dc_br_4`) are claim types no check
   sees. Detection for them is unscoped and risky (6e's history). Third.
4. **Check-1 and fence false positives.** 5 of 22 correct drafts were withheld. #87 is a concrete, small
   residual of the #74 matcher. Cheap; fourth by impact.
5. **Retrieval, index and packer (#77, #84-86).** 7 of 29 errors. Real but a minority; fifth.

The evidence cannot order (3) against (4) by user impact. (4) is cheaper and its risk is known; (3) is
larger and unscoped.

**Single biggest remaining unknown:** whether the 22 model-side errors are specific to
`qwen2.5-coder:7b` or survive a stronger local model.

**Smallest measurement that resolves it:** one run of these frozen 54 with one stronger local model
(already pulled: `qwen2.5-coder:14b-instruct-q4_K_M`), scored with the same rubric and the same scripts.
No code change is needed. Memory pressure is the practical risk (it killed one attempt here).
