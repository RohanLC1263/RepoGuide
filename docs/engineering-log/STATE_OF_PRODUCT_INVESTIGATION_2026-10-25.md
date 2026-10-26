# State of the product: what to build next, on evidence

**Date:** 2026-10-25. **Type:** investigation only. No source, test, fixture or eslint file was changed.
No model was run. Every replay below ran production code from `out/` (compiled 2026-10-22) over data
already on disk: no LLM, no embedding call.

**Labels.** **[verified-live]** = measured in this pass (a replay of production code, a DB count, a
file read). **[source]** = read in the code. **[ledger]** = taken from `docs/ISSUE_LEDGER.md` or the
dated report it cites, not re-measured here. **Unknown / not measured** = no data on disk can answer it.

> **Headline.**
> 1. **The labeled data is thin, and most of it can no longer be traced.** About 93 hand labels exist
>    across all runs, covering about 69 distinct questions. Only **27 distinct questions were labeled on
>    the current gate build**, and only **18 answers (13 distinct questions) still have their evidence
>    packets on disk**. Those packets sit in an old session's temp folder outside the repo. Every
>    conclusion below is bounded by this.
> 2. **Wrong drafts split about evenly between the model and retrieval. The gate is not the main
>    lever.** Of 27 labeled wrong or partly wrong drafts: 9 are model misreads (6 verified on the exact
>    prompt), 10 are retrieval misses or partial retrieval (5 traced, 5 inferred from structure), 2 are
>    index gaps (since fixed), 2 are fabrications and 4 have unknown causes. The gate genuinely caught 4
>    of 27.
> 3. **New, concrete retrieval mechanism (ledger #77).** urllib3's class-level defaults
>    (`DEFAULT_ALLOWED_METHODS`, `DEFAULT_BACKOFF_MAX`, `DEFAULT_RETRY_AFTER_MAX`) appear in exactly one
>    logical unit: the 19,651-character `Retry` class. The packer cuts that unit to 4,000 characters,
>    and for every one of the five questions whose wrong claim concerns those defaults, the defining line
>    is cut. This is inferred, not confirmed for the run itself, because that run's packets were deleted.
> 4. **The `high` badge rests on one real check (ledger #78).** Two checks report "applicable,
>    supported" on almost every answer: 5 (fallback-chain presence) and 6d (evidence volume). So the
>    "3 supported checks" rule for `high` usually means one substantive check. This held for 15 of 27
>    `high` badges on the badge's own ship-gate run. A user cannot tell the stored wrong answers from the
>    right ones by badge or chip.
> 5. **Pillar 3: the product does not get better with use today.** Only per-file annotations accumulate
>    and reach the prompt. They fill in over time; no use or feedback changes them. Everything else that
>    is written across sessions (feedback, the Q&A cache, notes, RepositoryBrain, community summaries)
>    either never reaches an answer or never reaches the prompt.

---

## Overlap with known ledger rows (stated before calling anything new)

| Finding in this report | Known row | New? |
|---|---|---|
| Model inverts or misreads code that was in its prompt (tn_bool_3/5/6, nr_bool_5, bl_1, bl_3) | #1 | No, re-confirmed on the exact packed prompt |
| 6e misses fall-through claims (tn_bool_6) | #70 | No |
| 6e's caveat names the action (tn_bool_5) | #71 | No |
| Check-1 type D, P, U false positives | #72, #74 | No; rates restated with denominators |
| Fence and quote false positives (n5, b2, tn_bool_2) | #73, #76 | No |
| Index gap behind nr_bool_4/5 (2026-09-16) | #67 (Fixed) | No |
| CraftConnect packing drops and retrieval misses | `LIMITATIONS.md` §3.5; CRAFTCONNECT root-cause report | No |
| `sm_dep_2` retrieval miss | "closest is #13" per capability report | No |
| RepositoryBrain empty; 13 builders, 3 receive `repositoryBrain`; output unread | #3, #23, #50 | No; 0 rows re-confirmed |
| Feedback captured, never read | #48 | No |
| Badge Spearman 0.2643 | #49 (Fixed) | Re-scoped: not current, and not computed against correctness |
| **Class-level constants lost to class-unit truncation** | none | **New, #77** |
| **`high` badge counts two near-vacuous checks** | none (#49 set the threshold) | **New, #78** |
| **Q&A cache written, never read** | none (capability report: "not measured") | **New, #79** |
| **Community summaries reach packets but never the prompt** | none | **New, #80** |
| **`NotesManager` passed to retrieval fusion, never used there** | none | **New, #81** |
| **`[id: …]` citations almost never emitted (3 of 65 axios drafts, all blocked)** | #2 (one orientation answer) | **New as a general rate, #82** |
| **Labeled-run artifacts deleted after each investigation** | #18 (methodology, different) | **New, #83** |

---

## Part 1: inventory of stored answers and labels

### 1.1 Stored run JSONs in the repo `[verified-live]`

181 run JSONs under `*/.repoguide/eval/runs/` (scanned 2026-10-25). The run JSON does not record the
model name (the field is empty in every file); the reports name `qwen2.5-coder:7b` where they say
anything. **None has a per-answer correctness label.** `scores` is the harness heuristic composite, which
the capability report showed is not a correctness measure: it gave the inverted `sm_bool_3` a 1.00
(`REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §8) [ledger].

| Repo / set | Runs | Answers | Gated (telemetry) | Dates | Gate era | Ground truth | Correctness label |
|---|---:|---:|---:|---|---|---|---|
| axios, golden scaled (65 Q) | 5 | 310 | 277 | 09-10 to 09-16 | up to #49 badge; before 6e/#67/#69/type C | `expectedAnswer` per Q | No (heuristic only) |
| axios, pilot + flow-repro + older | 10 | 184 | 144 | 07-03 to 08-29 | before #64/#65 | `expectedAnswer` | No |
| yarn | 135 | 1,055 | 112 | 05-19 to 07-03 | mostly before AnswerGate telemetry | expected answers | No |
| mixed-fullstack fixture | 18 | 180 | 87 | 06-30 to 07-24 | early | expected answers | No |
| cpr, httpclient, httpx, reqwest, restsharp, resty | 13 | 247 | 208 | 07-07 | early | expected answers | No |
| **Total** | **181** | **1,976** | **828** | | | | **0** |

The 828 gated answers match the figure in `CHECK1_OVERBLOCKING_INVESTIGATION_2026-10-22.md`.

Other files on disk: `eval_data/axios_ragas_results_pilot_nvidia.json` holds **22 answers with an
LLM-judge** `factual_correctness` (nemotron-3-super-120b). That is a judge label, not a hand label, and it
predates every gate change since 2026-08-29. The Gemini pilot's `factual_correctness` is 0.000 on every
row, a broken run, not a measurement [verified-live].

### 1.2 Hand-labeled sets (adjudicated per answer against source)

| Set | Date | Repo(s) | Model | Gate era | Labeled answers | Run JSON / packets on disk? |
|---|---|---|---|---|---:|---|
| CraftConnect manual test | 09-06 | CraftConnect | 7B (session degraded) | pre-#64 | ~16 of 27 named individually | No |
| CraftConnect root-cause reruns | 09-06 | CraftConnect | 7B | pre-#64 | 4 (×3 identical reruns) | No (traced in report) |
| axios branch-logic probe | 09-12 | axios | 7B (+ nemotron control) | pre-#64 | 4 (local) | No (SHA-verified in report) |
| sampler (Go) | 09-14 | sampler | 7B | pre-#49 badge | 16 (1 timeout) | No |
| strong_migrations (Ruby) | 09-14 | strong_migrations | 7B | pre-#49 | 6 | No |
| Phase 3, first run | 09-16 | node-retry, tenacity | 7B | 6e shipped, pre-#67 | 7 (withheld drafts unlabeled) | No |
| Phase 3, #67 re-run | 10-21 17:01 | node-retry | 7B | post-#67, pre-#69 | 5 | **Yes**, outside the repo* |
| Phase 3, 6e validation | 10-21 17:27/17:32 | node-retry, tenacity | 7B | post-#69 + pass 3, pre-type C | **13** (drafts too) | **Yes**, outside the repo* |
| Check-1 investigation | 10-22 | tenacity, node-retry | 7B | pre-type C | 5 (withheld drafts; verbatim in appendix) | No |
| Type C validation | 10-22 | same | 7B | post-type C | 3 (byte-identical to fixtures) | Fixtures only |
| urllib3 clean run | 10-22 | urllib3 | 7B | **current** | **14** | No |
| Cross-model 16-case sample | 07-14 | mixed | 7B + DeepSeek | early | 16 per `ROADMAP.md` | No [ledger] |

\* `<LOCAL_PATH>\AppData\Local\Temp\claude\C--Projects-RepoGuide\1099876a-…\scratchpad\eval_nr`,
`eval2_nr` and `eval2_tn`: full run JSONs with `retrievalResult`, `packet`, `synthesizedAnswer` and gate
checks. These are the only labeled answers whose evidence can still be traced. They are in an OS temp
directory and can disappear at any time (#83).

**How many trustworthy labels? Plainly:**
- About **93 hand labels** over about **69 distinct questions**, across nine sets, one adjudicator per
  set, nearly all on `qwen2.5-coder:7b`. The Phase 3 questions alone make up 33 of the label instances
  (13 questions labeled up to 5 times).
- **On the current gate build: 27 distinct questions** (Phase 3's 13 and urllib3's 14). That is **below
  ~50**.
- **With evidence that can still be traced: 18 answers, 13 distinct questions.**
- Ground truth without a label exists for the axios and CraftConnect golden sets (65 questions each),
  but nobody has labeled those answers.

**This bounds every later conclusion.** No rate below should be read as a frequency in real use.

---

## Part 2: error taxonomy of every wrong or partly wrong labeled draft

**How the evidence was traced.** For the 10-21 runs I rebuilt the exact prompt the model saw by running
production `buildEvidenceMessagesWithTelemetry` (`out/prompts/evidencePrompt.js`) over each stored
packet. `src/prompts/evidencePrompt.ts` was last modified 2026-09-06, before those runs. **Validity
check:** the replayed packing counts match the run log's `[PromptBudget]` lines exactly for every
question checked (for example tn_bool_1: 26 items packed, 66 dropped, 2 truncated, 31 facts; nr_bool_1:
55/0/0/37) [verified-live]. I then searched the rebuilt prompt for the truth line.

For urllib3 (packets deleted) I downloaded the five pinned source files (SHA `d07367de`; the line counts
match the pre-registration) and ran production `extractLogicalUnitsFromFile`, `extractFacts` and
`truncateItemContent` with each question's terms. This shows what the index **can** deliver. It does not
show what the run's packet contained.

### 2.1 Table

Cause codes are as in the brief (R1, R2, M1, M2, I1, Q). "Gate" = whether a numbered check applies to
that claim type, and the result.

| # | Answer (run) | Wrong claim | Claim type | Truth | Evidence the model had | Primary cause | Gate |
|---|---|---|---|---|---|---|---|
| 1 | nr_bool_4 (09-16) | inverted: "does not reuse cached timeout" | branch condition | `retry_operation.js:61-69` | the condition was not indexed: 2 units covering lines 1-1 and 1-23 [ledger, PHASE3_VALIDATION] | **I1** (#67, fixed) | 6e n/a (no fact) |
| 2 | nr_bool_5 (09-16) | inverted `forever` | branch condition | `retry.js:6` | not indexed [ledger] | **I1** (#67) | 6e n/a |
| 3 | tn_bool_5 (09-16) | inverted headline | branch condition | `__init__.py:444-455` | packet not on disk; the 10-21 prompt for the same question contained the code (#7) | M1 (inferred) | 6e applicable class; not detected |
| 4 | tn_bool_6 (09-16) | "schedules `_run_wait`/`_run_stop`" | control flow (fall-through) | `__init__.py:459-461` | packet not on disk; the 10-21 prompt contained the guard (#8) | M1 (inferred) | 6e skipped |
| 5 | **tn_bool_3 (10-21)** | "computes `exp_base ** exponent`" | control flow (early return) | `wait.py:229-238` returns before `:240` | **in prompt** [verified-live]: `> math.log(self.max, self.exp_base)` and `return max(max(0, self.min), self.max)` both present (`wait.py:226-244` packed) | **M1** | 6e n/a; withheld only by check-1 type P false positives |
| 6 | **tn_bool_5 (10-21)** | "No, `_run_retry` does not get scheduled" | branch condition | `__init__.py:451-455` | **in prompt** [verified-live]: the `is_explicit_retry = fut.failed and isinstance(`, `if not self.iter_state.is_explicit_retry:` and `self._add_action_func(self._run_retry)` lines (`_begin_iter` 441-456 packed) | **M1** | **6e flagged (caught)** |
| 7 | **tn_bool_6 (10-21)** | "If either is True, it schedules the result to be returned" (inverts `not (A or B)`) | control flow / branch | `__init__.py:459-461` | **guard and early return in prompt** [verified-live]; `retry_if_not_exception_type._check` in prompt; `_run_retry`'s `retry_run_result = self.retry(retry_state)` **in the packet but dropped by the packer** (secondary R2; the draft states that step correctly anyway) | **M1** | 6e n/a (#70) |
| 8 | **nr_bool_5 (10-21)**, partly | "the `RetryOperation` constructor checks `forever` or `retries === Infinity`" | definition location | `retry.js:6` (`exports.operation`) | **in prompt** [verified-live]: `forever: options && (options.forever \|\| options.retries === Infinity)` and the constructor | **M1** (misattribution) | 4 and 6a2 "supported" (they check paths, not who computes what) |
| 9 | u3_n1, partly | `backoff_max` "typically 60" | default value (numeric) | `DEFAULT_BACKOFF_MAX = 120`, `retry.py:216` | packet deleted. The constant lives only in the `Retry` class unit (44-574, 19,651 chars); truncated to 4,000 chars with this question's terms, line 216 is cut [verified-live]. Facts exist (`numeric_threshold`) but whether they were packed is Unknown | **R2 (inferred)** | **check 1 caught** |
| 10 | u3_n2 | cap is 120 | default value (numeric) | `DEFAULT_RETRY_AFTER_MAX = 21600`, `:220` | same mechanism: line 220 cut [verified-live] | **R2 (inferred)** | **check 1 caught** |
| 11 | u3_n4, partly | `ldexp(2, 5)` = 32 | arithmetic | 64; `:339` | `get_backoff_time` unit is 830 chars, fits whole | M1 (inferred; packet deleted) | no arithmetic check; withheld by 3b (fence mismatch), not by the error |
| 12 | u3_b1 | POST is retried | default value (set) + branch | `DEFAULT_ALLOWED_METHODS`, `:202-204`; `_is_method_retryable` `:424-430` | `:202-204` is cut from the class unit [verified-live]; `_is_method_retryable` has its own unit | **R2 (inferred)** | 6e flagged, **mis-anchored** (`retry.py:542`) |
| 13 | u3_b4 | read timeout on POST counts as a retry | branch condition | re-raise, `:516-519` + POST not allowed | `increment` unit intact (3,368 chars); the default set is cut as in #12 | **R2 (inferred)** | 6e n/a |
| 14 | u3_f3, partly | POST is among the default methods | default value (set) | `:202-204` | cut as in #12 [verified-live] | **R2 (inferred)** | none (check 1 is numbers only) |
| 15 | sm_dep_2 | omits the 4 components | call-graph edge / dependents | component files calling `HandleConsumeSuccess` | "packet never contained the component files" [ledger, capability report §5] | **R1** | none |
| 16 | sm_bool_3 | "Yes", invented `nextValue → transform` | call-graph edge (+ branch) | `data/item.go`; no such edge | packet deleted | **M2** | none then; 6c2 now revises this exact claim (pinned test) [ledger #12] |
| 17 | sm_expl_1, partly | one goroutine per item | control flow | one per sampler per tick | Unknown | Unknown | none |
| 18 | sm_dep_1, partly | read/write direction inverted; `main.go` fabricated | call-graph edge | — | Unknown | Unknown | 6c caught `main.go`; direction missed |
| 19 | sm_bool_4, partly | "evidence does not determine"; no mechanism | branch condition | "only if positions changed" | Unknown | Unknown | none |
| 20 | sm_stale_1, partly | value attributed to README | definition location / provenance | `console/console.go` | Unknown | Unknown | none |
| 21 | rb_loc_1 (draft) | presents `check_add_reference` code as `check_add_index` | quoted code | `checks.rb:172-174` | — | **M2** | **3b caught** |
| 22 | bl_1 (09-12) | inverts `buildFullPath` | branch condition | `buildFullPath.js` | **byte-identical prompt** (SHA256); nemotron got it right on the same bytes; the stale docstring was absent from the packet [ledger, MODEL_CEILING_ABLATION] | **M1** | none then |
| 23 | bl_3 (09-12) | inverts `settle.js` | branch condition | `settle.js` | same | **M1** | none then |
| 24 | CC fallback chain | "Gemini → Groq → Ollama → Mock" | ordering | `llm_router.py` `get_backend` | `get_backend` retrieved, **not packed**; stale docstring packed (3/3 reruns) [ledger] | **R1** (packing) | 5 had no fact to compare |
| 25 | CC `/api/mission` | answered `seal_mission` | wrong target | `main.py:219` | retrieved, not packed [ledger] | **R1** (packing) | none (#13) |
| 26 | CC mission ownership | "allows access" | branch condition | `verify_ownership` raises 404 | never retrieved; indexed [ledger] | **R1** | none |
| 27 | CC `GEMINI_API_KEY` | "required to boot" | control flow | `lifespan()` only warns | never retrieved [ledger] | **R1** | none |

CraftConnect rows were traced on clean reruns, not on the original degraded run, whose wrong text did not
reproduce [ledger]. `tn_bool_3`'s byte-identical repeats in the two 10-22 runs are not counted again.
`sm_num_1`'s draft (omitted the values, withheld by #65) states no wrong claim and is not counted.

### 2.2 Counts

| Primary cause | All 27 | Evidence verified (prompt replay, SHA-identical prompt, or traced rerun) | Current gate build only (rows 5-14) |
|---|---:|---:|---:|
| R1 retrieval miss (incl. packing drop) | 5 | 5 (reruns/report) | 0 |
| R2 retrieval partial | 5 | 0 (all **inferred** from structure) | 5 |
| M1 model misread | 9 | 6 | 5 |
| M2 fabrication | 2 | 1 (rb_loc_1 via gate) | 0 |
| I1 index gap | 2 | 2 (since fixed by #67) | 0 |
| Q ambiguous / disputed | 0 | — | 0 |
| Unknown | 4 | — | 0 |

| Claim type | Count |
|---|---:|
| branch condition | 10 |
| control flow (early return, fall-through, concurrency, boot path) | 5 |
| default value / constant (numeric 2, set membership 1) | 3 |
| call-graph edge / dependents | 3 |
| definition location / provenance | 2 |
| arithmetic | 1 |
| ordering | 1 |
| quoted code | 1 |
| wrong target | 1 |

**Reading.**
- **The model is the cause where evidence was verified.** On every wrong draft whose prompt could be
  rebuilt (rows 5-8, 22-23), the deciding code was in front of the model. That re-confirms #1. It is not
  a retrieval problem for those cases.
- **On the current build's one clean repo, the pattern points upstream.** 5 of 6 urllib3 wrong or partly
  wrong drafts concern class-level defaults, and the production indexer and packer cannot deliver those
  defaults' defining lines as unit text for those questions' terms. If that holds, the cause is retrieval
  (#77), and no gate check can fix it. **This is the single biggest inference in this report, and it is
  not confirmed** (Part 6 names the measurement).
- **Index gaps (I1) no longer appear** in any labeled run after #67.

---

## Part 3: gate coverage map

### 3.1 Which check can see which claim type `[source]`

Built from `AnswerGate.verify()` (`src/query/answerGate.ts`) and the check list in the ledger (#49).
"Sees" means the check can evaluate a claim of that type when the needed fact or quote exists.

| Claim type | Checks that can see it | Notes |
|---|---|---|
| numeric constant / numeric default | **1** | contradiction needs a `numeric_threshold` fact (TS/JS/Python only, #63) |
| non-numeric default (set membership, string) | none | 3 only verifies quoted strings |
| branch condition | **6e** | only when anchored to a fact; pass 3 for paraphrases |
| control flow (early return / fall-through) | 6e (partly) | fall-through is invisible (#70) |
| call-graph edge | 6b, 6c, **6c2** | one-sided; never blocks |
| definition location | 4 (path exists), 6a2 (cited file supports the claim), 3/3b (quote attribution) | none checks *which function* computes a value |
| arithmetic | none | 3b sees fences, not computations |
| ordering | 5 (fallback chains only) | 5 counts a symbol "in order" if the answer merely names it |
| quoted code | **3b** | |
| wrong target / omission | none in the gate | the dispatcher's omitted-file caveat sits outside the gate |
| volume | 6d | applies to every answer |
| 2, 3c, 6, 6a, 7 | none of the 27 claims | |

### 3.2 Outcome for each wrong claim

| Outcome | All 27 | Current build (10) | Rows |
|---|---:|---:|---|
| (c) caught, for the right reason | 4 | 3 | 6, 9, 10, 21 |
| withheld, for a wrong reason (an unrelated false positive) | 2 | 2 | 5 (check-1 type P), 11 (3b fence) |
| (a) detectable by an existing check, missed | 3 | 1 | 3 (6e at that build), 4 (6e skipped), 12 (6e mis-anchored) |
| (b) not detectable by any current check | 18 | 4 | 1, 2, 7, 8, 13-20, 22-27 (16 and 18 are partly covered now, see 2.1) |

**Current build: 6 of 10 wrong drafts reached the user** (rows 6, 7, 8, 12, 13, 14). Only row 6 carried
a caveat that describes its error. Row 12's caveat names the wrong condition.

### 3.3 Catch rate and false-block rate by claim type, current build

Current build = the 10-21 6e validation run (13) plus urllib3 (14). Every denominator below is under 5
except where marked; **none supports a rate**.

**Catch side (wrong drafts):**

| Claim type | Wrong drafts | Genuinely caught | Note |
|---|---:|---:|---|
| numeric default | 2 (n1, n2) | 2 | n < 5 |
| non-numeric default | 1 (f3) | 0 | n < 5; no check |
| branch condition | 3 (tn_bool_5, b1, b4) | 1 | n < 5; b1 coincidental, not counted |
| control flow | 2 (tn_bool_3, tn_bool_6) | 0 | n < 5; tn_bool_3 withheld by accident |
| arithmetic | 1 (n4) | 0 | n < 5; withheld by the fence check |
| definition location | 1 (nr_bool_5) | 0 | n < 5; delivered with a `high` badge |
| **All** | **10** | **3** | |

**Cost side (correct drafts the gate withheld or revised):**

| Bucket | Correct drafts | Withheld | Withheld by | Note |
|---|---:|---:|---|---|
| Question states a number | 11 | **7** | check 1 type P/U (nr_bool_2, tn_bool_1, tn_bool_2, tn_bool_7), type D (b2, b3), check 3 quote (n5); 3b co-blocks on tn_bool_2 and b2 | n ≥ 5 but one model, two domains |
| No number in the question | 6 | **1** | type D (f1) | n ≥ 5 (just) |
| **All correct drafts** | **17** | **8 (47%)** | | |
| Revised (delivered with a caveat) | — | 3 correct drafts (tn_bool_4, f2, and nr_bool_5 in the 17:01 run) | multi-hop omitted-file caveat ×2; a 6e false flag (#69, since fixed) | |

Of 12 labeled withheld drafts on the current build: **8 correct, 2 partly, 2 wrong**. By check: check 1
withheld 10 drafts, 7 of them correct, 2 true positives (n1, n2) and 1 accidental (tn_bool_3).

**What this says.** On these two sets the gate withholds about half of correct drafts and catches a
third of wrong ones. Each catch is on a numeric default or one paraphrased branch. Check 1 is both the
best catcher and the biggest over-blocker, which is why #72's P/U and #74's type D matter for cost, not
for catch.

---

## Part 4: wiring and dormant-subsystem audit

Traced from `src/extension.ts` (and `src/mcp/mcpServer.ts` where it builds the same objects).

| Subsystem | Wired? | Reaches an answer, or only a file? | Evidence |
|---|---|---|---|
| `PageRankGraphBuilder` | **Wired.** `IndexManager` constructs it (`indexManager.ts:161`), built on full index (`:656`) and on file change (`:1038-1040`); `IndexManager` is built at `extension.ts:436` | **Reaches ranking** (not visible as an item): `HybridRetrievalFusion.searchPageRank` reads `pagerank_graph.json` (`hybridRetrievalFusion.ts:891-895`) and weights chunks by file rank (`:537-541`). Fusion is built at `extension.ts:493` and feeds `HybridRetrievalProvider` (`:510`) | [source]. On disk: axios `pagerank_graph.json` 2026-09-10 [verified-live] |
| `CommunityClustering` / `community_summaries.json` | **Wired.** Constructed `indexManager.ts:164`, run 10 s after PageRank in a `setTimeout` (`:658-665`) | **Reaches packets, not the prompt.** `EvidencePacketBuilder` Step 5d adds one `community_summary` item for architecture/onboarding/explanation queries (`evidencePacketBuilder.ts:522-560`, `communityStore` set at `extension.ts:789`). On the 09-16 axios run, **8 of 65 packets had one and the packer kept 0 of 8** [verified-live, packer replay]. axios's file is dated 2026-07-03, older than its PageRank graph (09-10), so it is stale | new #80 |
| RepositoryBrain (13 builders) | **Wired, empty.** 13 builders constructed `extension.ts:531-543`; only 3 receive `repositoryBrain` (`:538, :539, :541`); orchestrator `:545`; provider registered `:572, :582` | **Neither.** axios `repository_knowledge` = **0 rows** today [verified-live, read-only `node:sqlite`]. Builder tables with rows (`author_expertise` 3,034, `logical_coupling_edges` 1,701, `drift_findings` 24, `commits` 2,033) are read by no answer path (#50) | #3, #23, #50 |
| File annotations (per-file LLM summaries) | Wired | **Reaches the prompt.** 09-16 axios run: 308 `hybrid_annotation` items in packets, **102 packed**; 862 `annotation_enrichment`, **25 packed** [verified-live] | |
| Feedback (`feedback_events.jsonl`) | Captured | **Only a file**; nothing reads it | #48 |
| Q&A cache (`qa_cache.db`) | Written: `QACache` `extension.ts:266`, filled by `QAGenerator` (`:343`) and `ComprehensionQAGenerator` (`:426`), cleared on rebuild (`indexManager.ts:372`) | **Only a file.** `searchCache` / `searchCacheEnhanced` have **no caller outside `src/cache/`** [source]. The sidebar's `cacheFeedback` handler (`sidebarProvider.ts:262`) can only fire on a cached answer that is never served | new #79 |
| Notes (`NotesManager`) | Wired: saved from `extension.ts:241, :1050, :1094` | **Not in answers.** Passed into `HybridRetrievalFusion` (`hybridRetrievalFusion.ts:187`) but `this.notesManager` is never used there; read only by the daily brief (`dailyBriefService.ts:244`) and the notes panel | new #81 |

### Pillar 3: does the product get better with use today?

**No.** [source + verified-live]
- The one accumulating artifact that reaches answers is the file annotation set. It fills in over time
  in the background, keyed by content hash, and nothing a user does changes it. That is getting more
  complete with time, not better with use. Whether annotations make answers more correct is
  **Unknown / not measured**.
- Everything that records use is never read back into an answer: feedback (#48), the Q&A cache (#79),
  notes (#81), RepositoryBrain (0 knowledge rows; #3).
- Community summaries are built but never reach the prompt (#80).

---

## Part 5: user-visible reality check

### 5.1 What the user sees `[source]`

- **Confidence badge** "High / Medium / Low" (`webviews/sidebar/sidebar.js:214-231`). It is followed by
  "Based on N chunks. Verification: gate pass." and the top three files by retrieval score.
- **Gate chip:** "Verified" on pass, "Verified with notes" on revise, "Blocked" on block
  (`gateStatusRendering.js:83-103`).
- **Caveat text:** prepended to the answer when a check revises it.
- **Citations: effectively none.** 0 of 19 stored 10-21 answers and 0 of 62 delivered axios answers
  (09-16) contain an `[id: …]` citation. Only 3 of 65 axios **drafts** did, and all 3 were blocked
  [verified-live] (#82). The "top files" list is retrieval ranking, not claim attribution.

### 5.2 Ten delivered answers, five wrong and five correct

| Answer | Truth | Badge | Chip | Caveat | Source |
|---|---|---|---|---|---|
| tn_bool_6 | **wrong** | Medium | Verified | none | stored [verified-live] |
| nr_bool_5 (17:27) | **partly wrong** | **High** | Verified | none | stored |
| tn_bool_5 | **wrong** | Medium | Verified with notes | names the inversion (wording per #71) | stored |
| u3_b4 | **wrong** | Medium | Verified (no check fired) | none | report [ledger] |
| u3_b1 | **wrong** | Medium | Verified with notes | names an unrelated condition | report [ledger] |
| nr_bool_1 (17:27) | correct | High | Verified | none | stored |
| nr_bool_4 (17:27) | correct | High | Verified | none | stored |
| nr_bool_3 (17:27) | correct | Medium | Verified | none | stored |
| nr_bool_6 (17:27) | correct | Medium | Verified | none | stored |
| tn_bool_4 | correct | High | Verified with notes | "trace may be incomplete" (unrelated) | stored |

**Could a user tell them apart from the UI alone? No, except once.**
- Badges: wrong answers got 1 High and 4 Medium; correct answers got 3 High and 2 Medium. That is a weak
  lean with n = 10.
- Chips: "Verified" appears on 3 of 5 wrong and 4 of 5 correct.
- Only tn_bool_5's caveat points at the real error.
- No answer carries a claim citation a user could follow.

### 5.3 The Spearman 0.2643 figure

- It was measured 2026-09-16 on 58 axios answers **against the harness heuristic composite**, not against
  correctness. That composite scored the inverted `sm_bool_3` 1.00 [ledger].
- It predates 6e's arrival in the check list, #67, #69, pass 3 and the type C fix.
- **It is not current for the present gate build, and it never measured badge-vs-correctness.** I did not
  recompute it: the run data is on disk, but recomputing would re-measure the same non-correctness metric.
- Against hand labels on the current build (13 delivered labeled answers, 10-21): `high` 4 correct + 1
  partly; `medium` 6 correct + 2 wrong; urllib3 adds 3 wrong or partly wrong at `medium` (the urllib3
  report does not give badges for its correct answers). Every cell is under 5.
- **Why `high` is weak (#78):** check 6d is "always applicable" by design (`answerGate.ts:1784-1787`).
  Check 5 counts as supported whenever the answer names the enclosing function of any `fallback_chain`
  fact (`:1475-1481`). On the 09-16 ship-gate run, 6d applied to 65 of 65 answers and 5 to 54 of 65, and
  **15 of 27 `high` badges rested on exactly one other check** [verified-live]. `MIN_APPLICABLE_CHECKS_FOR_HIGH
  = 3` (`queryDispatcher.ts:224`) is in effect "one substantive check".

---

## Part 6: candidate scorecard

| Candidate | Evidence for the problem | Answers affected | Risk of shipping more wrong answers | Effort | Pillar |
|---|---|---|---|---|---|
| **(a) type D whole-word fix (#74)** | Strong for its scope: 3 of 8 non-hypothetical urllib3 correct drafts withheld; 10 of 14 flagged numbers (Part 3.3) | Status-code-shaped numbers near short bare-word facts; breadth Unknown (1 older instance) | **Low**: removes spurious pairings; would have released b3 and f1 (both correct) and 0 wrong drafts | ~0.5-1 day + 828-answer replay | 4 (cost side), 1 |
| **(b) wrong drafts reaching users** (as a gate-detection project) | Strong that it happens (6 of 10 current-build wrong drafts delivered); weak for gate detection as the fix: of the 18 claims no check can see, 7 are R1/R2 (no detector can fix missing evidence), 4 are M1, 2 I1 (fixed), 1 M2, 4 Unknown; and 6e's history is 1 true catch across 3 runs | Largest harm per answer | **Medium-high**: new detectors bring false flags (#69) | High, Unknown | 2, 4 |
| **(c) retrieval completeness**, concretely **#77** | 10 of 27 drafts are R1/R2; 5 traced (old builds), 5 inferred (urllib3) | Every long class with class-level constants, in any repo; 5 of 10 current-build wrong drafts **if confirmed** | **Medium**: packing changes have regressed before (#18); an extractor change can be A/B'd like #67 (0 units changed) | ~1.5-3 days (constant units for class-body assignments + A/B + re-run) | 1 |
| **(d) #23 RepositoryBrain decision** | Strong: 0 rows; output unread | **0 answers today** | None for answer correctness | A decision; retiring ~1-2 days | 3 (nominally) |
| **(e) fence/quote false positives (#73, #76)** | Weak: 1 correct draft withheld solely by these (n5); 2 co-blocks | Small | **Medium**: n4's fence block was the only thing withholding a wrong arithmetic draft | ~0.75 day per shape | 4 |
| **New: (f) badge rule #78** | Verified in source and data (Part 5.3) | Every answer's badge | None to content; changes what users trust | ~0.5 day + re-measure against hand labels | 4 |
| **New: (g) keep labeled-run artifacts #83** | Verified: 23 of 27 wrong drafts cannot be traced | Every future investigation | None | Minutes per run | enables all |

**Ranking.**
1. **(g)**, a precondition, not a feature. Without it the next measurement repeats this one's blind
   spot.
2. **(a) and (f)**, tied. The evidence cannot rank one above the other: both are small, safe and well
   evidenced. (a) recovers withheld correct answers; (f) stops the badge overstating. They serve
   different pillars.
3. **(c)/#77**: potentially the largest effect on wrong delivered answers, but it rests on an inference.
   It moves to first place if the measurement below confirms it.
4. **(b)** as a detection project: not supported as the next investment. Part 2 says half the current
   build's wrong drafts may be upstream of the gate, and the other half are claim types 6e has caught
   once.
5. **(e)**: smallest population; its fix risks releasing wrong arithmetic.
6. **(d)**: it affects no answers. It is a product decision the evidence already informs (#23: nothing
   reads it, and pillar 3 is not served by it). It can be decided at any time and is not in competition
   with answer-quality work.

**Single best next step:** run the measurement below. If it confirms #77, build (c)/#77. If it refutes
it, build (a) and (f).

**Single largest unknown:** for wrong answers on the current build, how many are retrieval-partial (R2)
and how many are model misreads (M1). Specifically: did the model ever see urllib3's
`DEFAULT_ALLOWED_METHODS`, `DEFAULT_BACKOFF_MAX` and `DEFAULT_RETRY_AFTER_MAX`, as unit text or as a
packed fact?

**Smallest measurement that resolves it:** re-run the 6 urllib3 questions with wrong or partly wrong
drafts (n1, n2, n4, b1, b4, f3) once, on the current build at the pinned SHA, and **keep the run JSON**.
Then run the production packer replay used here (`buildEvidenceMessagesWithTelemetry` over the stored
packet) and check whether each defining line or its fact is in the prompt. That takes one index build and
6 answers (about 10-15 minutes of local model time), with no code change and no tuning. Generation
varies between runs, but the packet question does not depend on what the model writes.

---

## What the stored data cannot show

- **Small n.** 27 labeled wrong drafts in total; 10 on the current build. Every per-claim-type cell in
  Part 3 is under 5.
- **One model.** Every label is on `qwen2.5-coder:7b`, except the nemotron control in the ablation.
- **Shared domain.** The current-build sets (node-retry, tenacity, urllib3) are all retry/backoff
  libraries. The Phase 3 set has been a development surface for 6e three times and for check 1 twice.
- **Single adjudicator** per set; questions were written by the same person who graded them.
- **Untraceable evidence.** Packets exist for 18 answers only, in a temp folder outside the repo. The
  urllib3 R2 classification is structural inference, not a trace of that run.
- **Mixed builds.** Rows 1-4 and 15-27 ran on older gates. Their (a)/(b)/(c) outcome is for the gate of
  their day.
- **Not measured:** whether annotations improve correctness; how often #77 occurs outside urllib3;
  type D breadth (the 828-answer replay #74 proposes); hand-label badge calibration at any useful n.

## Cleanup

Scratch scripts (`inv.js`, `trace.js`) and the downloaded urllib3 source files lived in this session's
scratchpad, outside the repo. The older session's run files were read only, not modified or copied.
Files modified in the repo by this pass (checked by mtime, since the working tree was already dirty):
this document and `docs/ISSUE_LEDGER.md`. One side effect: the read-only `node:sqlite` open refreshed
SQLite's shared-memory sidecar `eval_repos/axios/.repoguide/repository_brain.sqlite-shm` (git-ignored;
the database file itself is untouched, mtime 2026-09-12).
