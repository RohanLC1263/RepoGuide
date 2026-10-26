# Ledger #84 scoping: does the packer drop decisive, highly ranked evidence?

**Date:** 2026-10-25. **Type:** scoping investigation. No file under `src/`, tests, fixtures or eslint
changed. No model was run. Every replay re-ran only the packer (production `out/` code, or a patched
copy of it outside the repo) over packets already on disk.

**Labels.** [verified-live] = measured in this pass by replaying production code over stored packets;
[source] = read in the code; [ledger] = from the ledger or the 77 confirmation report; Unknown / not
measured.

> **Verdict: defer #84 as a standalone fix; fold its fact half into the #77 class-constant design.**
> - **It does not generalise on the data we have.** The packer dropped needed text only on urllib3. On
>   every labelled node-retry and tenacity answer with a packet (18 answers, 13 distinct questions), every
>   truth span was in the prompt.
> - **It explains little of the wrong-draft population.** Of 9 traceable wrong or partly wrong drafts, 3
>   had a needed item in the packet and not packed (b1, b4, n2). In n2 the value reached the prompt
>   anyway, and b1 stayed wrong when everything was packed (77 counterfactual). 5 of the 9 had every
>   needed line in the prompt (model misreads, #1).
> - **The 77 report's description of #84 was partly wrong.** The `DEFAULT_ALLOWED_METHODS` value fact
>   (b1, b4, f3) was **never in the packet**. That is a retrieval gap, not a packer drop. Only the
>   `DEFAULT_BACKOFF_MAX` facts were dropped by the packer (n1).
> - **Two concrete packer rules cause the drops, and both are cheap to change.** Facts have no per-fact
>   size cap (#85), and lexical relevance is scored on full, untruncated content, which favours big
>   containers (#86). Changing either changes many packed sets on other repos (up to 22 of 65 axios
>   questions), and none of those answers is labelled. That is the unmeasured risk.

---

## The packer, as it actually works `[source]`

**Call chain.** `EvidenceAnswerSynthesizer` (`src/query/evidenceAnswerSynthesizer.ts:46`) calls
`buildEvidenceMessages(packet, history)` → `buildEvidenceMessagesWithTelemetry`
(`src/prompts/evidencePrompt.ts:125`), which logs `[PromptBudget]` (`:168-172`) after `formatPacket`
(`:408-552`).

**Budget.** `deriveEvidenceBudgetChars` (`:183-187`) gives (num_ctx 16,384, `inferencer.ts:19`, minus
`OUTPUT_RESERVE_TOKENS` 2,048, `:26`) × `CHARS_PER_TOKEN` 3.2 (`:24`), minus rules, question and history.
That is 43,398 chars for these questions. Floor: `MIN_EVIDENCE_BUDGET_CHARS` 8,000 (`:36`).

**Order and rules inside `formatPacket`:**

| Step | Rule | file:line |
|---|---|---|
| 1 | Stale warning, the file-attribution rule, known gaps: always first | `:425-450` |
| 2 | **Facts first**, ranked by `blendedScore` = retrieval score + 0.75 × `lexicalRelevance` | `:460`; `blendedScore` `:234-236` |
| 3 | Facts get at most `FACTS_BUDGET_SHARE` = **30%** of the remaining budget and `MAX_FACTS` = 50; greedy skip-and-continue when one does not fit; **no per-fact size cap** | `:456`, `:462-476`; constants `:30`, `:34` |
| 4 | Items: gap items, then orientation containers, then at most `MAX_ANNOTATION_ITEMS` = 2 annotations, then code items | `:485-509`; `:32` |
| 5 | Code items ranked by `packingScore`: blended, plus **+1000 if score > 0.95 and lexRel > 0** (`HIGH_SCORE_PACKING_FLOOR`) | `:262-277`, `:260`, `:506` |
| 6 | Each item truncated to `MAX_ITEM_CHARS` = 4,000 (`truncateItemContent`), then greedy skip-and-continue if it does not fit the remaining budget; `MAX_ITEMS` = 60 | `:510-530`; `:28-29` |
| — | `lexicalRelevance` = distinct question terms found + 0.1 × occurrences (capped at 3 per term), counted over **file + symbol + the full item content**: not normalised by length, and computed **before** truncation | `:210-226` |

No per-type quota other than annotations, no dedup and no score floor exist in the packer itself.

**Replay validity.** I re-implemented the item and fact ranking in a scratch script and checked it
against production `buildEvidenceMessagesWithTelemetry` on all six urllib3 packets. The production
packed order equals the ranked order filtered to packed ids in 6 of 6 [verified-live]. The patched
scratch copy with no rule change reproduces the production packed items and facts exactly in 6 of 6.

## Part 1: how often a decisive, highly ranked item is dropped

**Packets on disk with labels** [verified-live]: four runs, 24 labelled answers on **19 distinct
questions**:
- node-retry ×2 runs, 2026-10-21 (11 labelled answers on 6 questions);
- tenacity, 2026-10-21 (7);
- urllib3 baseline, 2026-10-25 (6).

The 77 counterfactual is excluded (non-production packer). The axios run (65 packets) has no
correctness labels, so it is used only for the collateral count in Part 3.

Ground truth spans are from `PHASE3_HELD_OUT_SET_2026-09-16.md` and
`THIRD_REPO_PREREGISTRATION_2026-10-22.md`. "Truth text in prompt" = every source line of the span that
is at least 12 characters long appears verbatim in the rebuilt prompt.

| Repo × label | Answers | All truth text in prompt | Truth spans fully present | Top-10 items (by retrieval score) packed | Top-10 facts packed | Items packed / in packet |
|---|---:|---:|---:|---:|---:|---:|
| node-retry, correct | 10 | **10/10** | 16/16 | 100/100 | 19/100 | 481/500 |
| node-retry, wrong/partly | 1 ⚠ | 1/1 | 1/1 | 10/10 | 1/10 | 50/64 |
| tenacity, correct | 4 ⚠ | **4/4** | 6/6 | 30/40 | 25/40 | 108/380 |
| tenacity, wrong/partly | 3 ⚠ | **3/3** | 4/4 | 14/30 | 9/30 | 66/396 |
| urllib3, correct | 1 ⚠ | **0/1** | 1/2 | 5/10 | 0/10 | 11/147 |
| urllib3, wrong/partly | 5 | **1/5** | 5/13 | 25/50 | 6/50 | 62/695 |

⚠ = cell under 5.

**Where the needed item ranked, for each wrong or partly wrong draft:**

| Draft | Needed span | Best covering item's retrieval-score rank | Narrow unit packed? | Fact packed? | Truth text in prompt | Why missing |
|---|---|---:|---|---|---|---|
| nr_bool_5 (P) | `retry.js:6` | 2 | yes | yes | 100% | — (model misread) |
| tn_bool_3 (W) | `wait.py:226-244` | 1 | yes | yes | 100% | — |
| tn_bool_5 (W) | `__init__.py:451-455` | 1 | yes | yes | 100% | — |
| tn_bool_6 (W) | `__init__.py:451-461`, `retry.py:122-134` | 10, 2 | yes | partly | 100% | — |
| u3_n4 (P) | `retry.py:339`, `:344` | 1, 3 | yes | yes | 100% | — |
| u3_n2 (W) | `:220`; `:346-368` | 10; 4 | `parse_retry_after` **no** (packing rank 14) | `:220` **yes** (rank 1-2) | value present; method 29% | **#84** (method), but the value was there |
| u3_b1 (W) | `:202-204`; `:424-430`; `:441-445` | 8 (class); 8; 4 | `is_retry` (score 0.928) **no**, packing rank 31; `_is_method_retryable` **no**, rank 50 | set fact **not in packet** | 0%, 20%, 33% | #77 truncation + **#84** + retrieval |
| u3_b4 (W) | `:516-519`; `:424-430` | 1; 6 | `_is_method_retryable` **no** (rank 92, score 0.199) | set fact not in packet | 100%; 0% | **#84** + retrieval |
| u3_f3 (P) | `:202-204` | 3 (class) | class only (truncated) | set fact **not in packet** (only a `call_site` fact) | 0% | #77 truncation + retrieval |

Among correct drafts, a needed item was dropped by the packer in **1 of 15** (u3_n1: the
`DEFAULT_BACKOFF_MAX` facts, fact rank 311 of 510). The draft said the value was not in the evidence and
was otherwise right, so the drop did no harm.

**Reading.**
- On the two small repos the packer fits nearly everything that matters. node-retry packs 481 of 500
  items, and every truth span reached the prompt on 18 of 18 node-retry and tenacity answers.
- The drops appear on urllib3, where packets hold 97-161 items and 482-583 facts against about 12 items
  and 6-25 facts packed.
- **#84 is real on urllib3 and absent on node-retry and tenacity, but every cell for it is under 5.**
  The set is too small to say whether it generalises. What can be said is that it scales with packet
  size, not with question type.

## Part 2: what the packer picks instead (urllib3) `[verified-live]`

Per question, about 30,000 of the 43,398 chars go to items and about 12,700 to facts.

| Q | Items packed | Truncated >4,000-char units packed (chars; how many score < 0.7) | Facts packed (chars) | Largest packed facts |
|---|---|---|---|---|
| n1 | 11/147 | 5 (19,988; 4) | 14/510 (12,813) | 2,296, 2,296, 1,982 |
| n2 | 13/144 | 6 (21,860; 5) | 25/494 (12,830) | 4,290, 2,473 |
| n4 | 12/97 | 5 (20,009; 5) | 16/482 (12,599) | **6,847**, 1,769 |
| b1 | 12/159 | 5 (19,480; 3) | **6**/523 (12,739) | 4,050, 4,050, 1,667, 1,667 |
| b4 | 12/161 | 5 (20,332; 2) | 8/496 (12,635) | 4,050, 2,296, 2,296 |
| f3 | 13/134 | 4 (16,010; 2) | 18/583 (12,743) | 4,050, 1,671, 1,667 |

**b1, the clearest case.** The packed items in order (packing score; retrieval score; lexRel;
chars) are:

1. 2 annotations;
2. `__init__` (floor tier; 1.000);
3. `Retry.DEFAULT` (floor; 0.960);
4. `Retry` class (7.51; 0.835; 8.9; 4,089, cut from 20,181);
5. `increment` (7.09; 0.865);
6. `HTTPConnectionPool` (6.16; **0.384**; 7.7; 4,122, cut from 34,318);
7. `request` (0.850);
8. `_make_request` (0.697, truncated);
9. `RequestMethods` (0.620, truncated);
10. `BaseHTTPResponse` (0.809, truncated).

The budget is spent there. `is_retry` (0.928, 1,006 chars) ranks **31st** with lexRel 3.6 against
`HTTPConnectionPool`'s 7.7.

**Rule behind each decisive drop:**

| Drop | Budget- or rule-driven | Rule |
|---|---|---|
| b1 `is_retry`, n2 `parse_retry_after` | **Rule-driven ordering, budget-driven cut.** They lose on `packingScore`, so the greedy loop runs out of budget first | lexRel is counted over the full untruncated content and not normalised by length (`:210-226`, `:262-277`), so a 34k-char class shown as 4k outranks a 1k method with a higher retrieval score (#86). 0.928 is just under the 0.95 floor (`:260`) |
| b4 `_is_method_retryable` | Rule-driven (low retrieval score 0.199, reached by graph expansion) | blended ordering; it would need a fix in retrieval scoring, not packing |
| n1 `DEFAULT_BACKOFF_MAX` facts (118 chars, score 0.950) | **Budget-driven inside the fact share**, set up by ordering | the 30% fact share is used up by a few multi-thousand-char `guard_clause`/`fallback_chain` facts: **no per-fact cap**, unlike items' 4,000 (#85). The fact ranks 311th by blended score (lexRel 2.2) |
| b1, b4, f3 method set | **Neither: not in the packet** | retrieval: the `DEFAULT_ALLOWED_METHODS` assignment fact exists in the extractor's output but was not fetched into the packet |

## Part 3: counterfactual design and a packer-only test

Predictions were written before any replay: `84_PACKER_PREDICTIONS_2026-10-25.md` (mtime
2026-10-25 13:20:08, unedited). It cites the floor constant at `:250`; the correct line is `:260`. That file is left unedited by rule.

**Rule A, cut-constant fact reserve.** For each packed, truncated item, add `constant` and
`numeric_threshold` facts from its line range that the excerpt lost, into a 1,200-char reserve taken
from the item budget.

**Rule B.** Lower `HIGH_SCORE_PACKING_FLOOR` from 0.95 to 0.90.

Both were tested on a patched copy of the compiled packer outside the repo. No model.

| Q | Rule A | Rule B |
|---|---|---|
| n1 | **adds 120 and 21600 facts** (predicted); items reshuffled +4/-1 (predicted -1 tail item: **miss**) | no change (predicted 0-2) |
| n2 | adds no fact (predicted `:216`: **miss**; my rule's "is the value in the excerpt" check matched `120` elsewhere, a test artifact); **gains `parse_retry_after`** through budget reshuffle (unpredicted) | no change (predicted) |
| n4 | adds 120/21600 (irrelevant, predicted); 1 item swap | no change |
| b1 | adds 120/21600 only, **not the method set** (predicted); drops `BaseHTTPResponse` | **packs `is_retry` and `_is_method_retryable`** (predicted `is_retry`; the second is unpredicted: freed budget let a small item in); drops `BaseHTTPResponse` (predicted) |
| b4 | adds 120/21600 only (predicted) | no change (predicted) |
| f3 | adds 120/21600 only (predicted) | no change |

No falsifier listed in the predictions file triggered. **Prediction misses: 3** (n1's displacement, n2's
fact, n2's unit gain). All three come from the greedy skip-and-continue loop, where a small budget change
reshuffles the tail.

**Collateral, same packer-only replay over other stored packets** [verified-live]:

| Rule | axios 09-16 (65, unlabelled) | node-retry (6) | tenacity (7) | Truth lines lost on labelled answers |
|---|---|---|---|---|
| A (reserve held back always) | **58** packed sets changed (items +81/-119) | 0 | 7 changed (items -17) | **tn_bool_6** lost a truth line |
| A2 (post-prediction variant: reserve only what cut constants need) | 22 changed (items +17/-19, facts +22) | 0 | 3 changed (items -3, facts +4) | none |
| B (floor 0.90) | 11 changed (items +30/-29) | 0 | 0 | none |

A2 is a variant I made **after** the predictions, because A's cost was visible. It is labelled as such:
under it, urllib3 gets 120 and 21600 into 5 of 6 prompts (n2 already had them). The method set still
cannot be added by any packer rule, because it is not in the packet.

## Part 4: risk and verdict

- **Share of the wrong-draft population #84 could explain:**
  - Of the 27 labelled wrong drafts (state-of-product report), 9 have packets. Of those 9, **3** have
    a needed item in the packet that was not packed (n2, b1, b4).
  - Counting the two historical CraftConnect "retrieved, not packed" drops (rerun-traced, pre-floor
    fix, no packets), the upper bound is **5 of 27**.
  - The realistic number is lower: n2's value was in the prompt, and b1 stayed wrong with every line
    present (77 counterfactual, one sample). Only **b4** remains a plausible #84-decisive case, and it
    is untested.
- **What it would not help:** 5 of 9 traceable wrong drafts had every needed line in the prompt (nr_bool_5,
  tn_bool_3, tn_bool_5, tn_bool_6, u3_n4), plus b1 in the counterfactual. These are #1-type misreads.
- **Risk of displacement.**
  - Both rules displace large truncated containers (`BaseHTTPResponse`, `poolmanager.urlopen`,
    `_HTTP2ProbeCache`).
  - The most exposed questions are broad orientation and flow questions that rest on those containers.
    The axios orientation question `ax_orient_6` changed by +5/-1 items under A2.
  - None of the 22 (A2) or 11 (B) changed axios answers is labelled, so whether they get better or worse
    is **Unknown / not measured**. Rule A as designed lost a truth line on a labelled tenacity answer.
- **Build, defer, or fold?**
  - **Defer #84 as a packer project.**
  - **Fold the fact half** (A2's "constants cut from a truncated item") **into the #77 class-constant
    design.** The extractor option there (one unit per class-body constant) would supersede A2 if built,
    and either needs a retrieval fix for facts never fetched (the method set).
  - **Do not build Rule B on this evidence.** It helps exactly one question, and that question stayed
    wrong when fully packed.
  - The two rule defects (#85, #86) are worth recording. Fixing them is a ranking change with collateral
    on every large repo, and needs labelled answers before shipping.
- **Smallest further measurement:**
  1. Benefit side: one model run of the six urllib3 questions through a scratch packer with A2 (and
     separately B), about 4 minutes, to see whether any draft changes from wrong to right. b4 is the one
     to watch.
  2. Risk side: hand-label the 22 axios questions whose packed set A2 changes, before and after (one
     model run of 22 questions).
  3. Until (2) exists, no rate of harm can be quoted.

## What this data cannot show

- **One repo shows the effect.** Retained urllib3 packets come from one run of six questions; the other
  packets are from two small repos where the packer fits nearly everything.
- **One model** (`qwen2.5-coder:7b`), and **every question set has been in the development loop**
  (Phase 3 several times; urllib3 produced #74-#77 and #84).
- **Small n.** 24 labelled answers on 19 distinct questions; most cells under 5. node-retry questions
  appear twice (two runs of the same 6).
- **Packer replays measure what the prompt contains, not what the model would answer.** No correctness
  claim about A, A2 or B is made.
- My Rule A test had an artifact: its "value already in the excerpt" check used a substring match, which
  suppressed n2's `:216` fact.

## Artifacts and cleanup

Analysis scripts (ranking replay, rule A/A2/B patched packers) and downloaded pinned source files lived
in this session's scratchpad and were deleted. The stored packets are unchanged:
`<RUNS_DIR>\2026-10-25_urllib3_77\`, the 2026-10-21 runs in the older session's
scratchpad, and `eval_repos/axios/.repoguide/eval/runs/2026-09-16T08-25-28-120Z.json`. Files changed in
the repo: this document, `84_PACKER_PREDICTIONS_2026-10-25.md` and `docs/ISSUE_LEDGER.md`.
