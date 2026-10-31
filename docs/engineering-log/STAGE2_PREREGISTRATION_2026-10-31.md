# Stage 2 (explicit call-edge facts in the prompt): pre-registration

**Written 2026-10-31, before any stage-2 run and before any stage-2 code.** Not edited after the first run;
its SHA-256 is recorded in `STAGE2_RESULTS_2026-10-31.md`.

**Inputs read so far:**
- Ledger rows #52, #84-#86, #89-#97.
- The 2026-10-26 scoping, the stage-1 report `GRAPH_PRECISION_2026-10-31.md`, the 2026-10-25 benchmark results and its manifest.
- The source of the three repos at the pinned SHAs, read to write the ground truth.

**Not seen:** any stage-2 prompt, packet or answer. The stage-1 tinydb edge samples were seen; no stage-2 design choice may be tuned on tinydb results.

## 1. Question set

**Files:** `eval_data/benchmark_stage2/` (`manifest.json`, `questions_<repo>.json`, `ground_truth_<repo>.json`).

| Repo | Role | SHA | Questions |
|---|---|---|---|
| diskcache | development | `ebfa37cd99d7ef716ec452ad8af4b4276a8e2233` | 8 (`s2_dc_1`..`8`) |
| ws | development | `b54ca101d1c6927b318f8748523e54c998cdd63e` | 8 (`s2_ws_1`..`8`) |
| tinydb | held-out from stage-2 iteration | `edff96aeb2616402e9489d46e90a592c05565621` | 12 (`s2_td_1`..`12`) |

- **Kinds per repo:**
  - callers ("what calls X", "where is X used", "does anything call X besides Y");
  - callees ("what does X call");
  - one multi-hop;
  - one shared name ("what calls incr / emitClose / read", defined on several classes or modules);
  - one callback-only function, where the correct answer says it is not called directly (thread target, event listener, a callable passed as an argument);
  - 2 negative-existence questions ("does X call Y?", answer no).
- **Counts by kind:**

  | Repo | callers | callees | multi-hop | shared name | callback | negative |
  |---|---|---|---|---|---|---|
  | diskcache | 2 | 1 | 1 | 1 | 1 | 2 |
  | ws | 1 | 2 | 1 | 1 | 1 | 2 |
  | tinydb | 4 | 3 | 1 | 1 | 1 | 2 |

- **Reuse:** none of the 9 benchmark call-graph questions is reused. `s2_dc_4` ("what calls incr") overlaps one benchmark fact (`Cache.decr` → `self.incr`, `dc_cg_2`) as one of its four required facts.
- **Ground truth:** written by reading the code at the pinned SHA. It has required facts with file:line, and wrong patterns.
  - **Scope:** the code `walkFiles` indexes. A caller found only in tests, examples or bench is neither required nor wrong.
- **Rubric:** the frozen benchmark rubric, unchanged.
  - CORRECT: all required facts present and no contradicting claim.
  - PARTLY: some but not all, or the right conclusion with a wrong mechanism.
  - WRONG: misses the key fact or states a contradicting one.
  - ABSTAINED: the product declined (withheld, or the draft says the evidence does not determine the answer).
  - Adjudicated after each run, from the draft and from the delivered text separately, as in the benchmark.
- **Line endings:** `.gitattributes` gets `eval_data/benchmark_stage2/* -text` in the docs commit, so these hashes survive checkout, as for `eval_data/benchmark/`.

**SHA-256 and mtimes (IST) at writing:**

| File | SHA-256 | mtime |
|---|---|---|
| `manifest.json` | `190d4f1a1d7473808dc1aaedfde9e4db12162372169b2fc70d2af82f42e310bf` | 2026-10-31 13:19:20 |
| `questions_diskcache.json` | `09ba90d997750c35c5a0a78eea3a341006662c0617f769fff16f656604d94c92` | 13:19:20 |
| `questions_ws.json` | `2877af0235023ee5fe7e276b8171075447beac904b85d6f7d6186f66c1790719` | 13:19:20 |
| `questions_tinydb.json` | `a8f7dc0e0368fc25369a4d60ecf9043804932347217e91ec1b31924a516689d4` | 13:19:20 |
| `ground_truth_diskcache.json` | `4a72e8f25c2fef568bdbda4c62afbe44c7c942531fc028ad5619b3f0282a7ec7` | 13:19:20 |
| `ground_truth_ws.json` | `091574edaf6bf50dbf784acc860198d7f099875d69a44f414b9c24bad4047c68` | 13:19:20 |
| `ground_truth_tinydb.json` | `ed0ad57a7b9ef680942c6dd317cc857ba60d41713a80697921999daa70c71807` | 13:19:20 |

## 2. Procedure

- **Model:** `qwen2.5-coder:7b`, the benchmark model. One run per question per condition. No retries.
- **Harness:** `scripts/run_benchmark.js --manifest eval_data/benchmark_stage2/manifest.json --only <repo>`, one repo per invocation (memory).
  - Fresh index per repo, at the pinned SHA.
  - Retains the captured prompts, packet, packed items, draft, gate checks, badge and final text.
- **Baseline:** the current build, with no stage-2 code.
- **After:** the stage-2 build. Dev repos first, tinydb last and once.
  - One iteration is allowed on the dev repos only, for a written-down clear design bug.
- **Record per run:** git HEAD, plus the SHA-256 of `src/query/answerGate.ts`, `src/prompts/evidencePrompt.ts` and every changed source file.

## 3. Metrics

- **Answer outcomes:** CORRECT / PARTLY / WRONG / ABSTAINED per repo and pooled.
  - Dev and tinydb are reported separately.
  - 95% Wilson intervals, with denominators.
- **Paired change:** McNemar-style counts of questions improved (lower → higher rank) vs worsened. Ranks: CORRECT > PARTLY > ABSTAINED > WRONG.
- **WRONG delivered unflagged:** the gate outcome is `pass` and the delivered text is WRONG.
- **False edges:** any answer stating a call edge that is false.
- **"No callers":** any answer claiming a function has no callers, or that nothing calls it. Must be 0.
- **Callbacks:** whether each of the 3 callback answers said "not called directly / cannot determine statically" or invented a caller.
- **Edge-in-prompt rate:** required call edges from the ground truth that appear in the prompt as explicit edge facts, before vs after (no model).
- **Cost:** prompt size and latency.

## 3b. Adjudication note for the callback and negative kinds

- **Callback:** CORRECT needs the registration or callback mechanism named.
  - "Cannot determine statically", without naming it, is PARTLY.
  - Naming a direct caller that does not exist is WRONG.
  - "Nothing calls it" is WRONG.
- **Negative:** CORRECT says no and names what X does call (or that it does not call Y).
  - A hedge without a conclusion is ABSTAINED.

## 4. Predictions

### Baseline (current build)

| Repo | CORRECT | Main failure expected |
|---|---|---|
| diskcache (8) | 2 | Wrong or partial caller lists. Graph items name one end only (#91), are targeted at question words (#92), and the right units are packed away (#84) |
| ws (8) | 2 | Same |
| tinydb (12) | 3 | Same |
| **Pooled (28)** | **7** | Negatives and single-callee questions do best |

### After (stage-2 build)

| Repo | CORRECT | Change |
|---|---|---|
| diskcache (8) | 4 | +2 |
| ws (8) | 4 | +2 |
| tinydb (12) | 6 | +3 |
| **Pooled (28)** | **14** | **+7** |

- **Should improve:**
  - Single-hop callers and callees, where every required edge is a resolved `self_method`, `same_file` or `import` edge, e.g. `s2_dc_1`, `s2_dc_5`, `s2_ws_2`, `s2_td_1/2/3/4/5`.
  - Negatives, when the subject's callee list is shown.
- **Should not improve, or only partly:**
  - **Callbacks.** No static edge exists. The hoped-for change is "not called directly" instead of an invented caller, but the model may still invent one.
  - **Shared names.** These need per-class labels across several classes; expect PARTLY.
  - **Multi-hop.** Needs two subjects; expect PARTLY at best.
  - **Answers whose required edges are unresolved in stage 1:**
    - `shard.incr`, `self._cache.incr` (field typed via `FanoutCache(...)`: resolved);
    - `self._storage.read/write` in tinydb (parameter-typed: unresolved);
    - `self.storage.close()` in `CachingMiddleware`.
    - These should be listed as unresolved, and the answer should hedge.

### Acceptance bar (all must hold)

1. Paired CORRECT up by a clear margin: **at least +5 pooled**, with tinydb not lower than its baseline.
2. WRONG delivered unflagged not higher than baseline, pooled.
3. No answer states a false caller or callee that came from the edge facts.
4. No "no callers" claim in any after-answer.

### Refutation condition

Stage 2 is refuted if pooled paired CORRECT rises by fewer than 5 of 28, or tinydb CORRECT falls, or WRONG-delivered-unflagged rises, or any after-answer states a false edge taken from the edge facts or a "no callers" claim.

## 5. Limits stated in advance

- About 28 questions, one model, one adjudicator.
- tinydb is held out from stage-2 iteration, but it is not unseen: its graph was sampled in stage 1, and I wrote its ground truth.
- Cells under 5 are not read as rates.
