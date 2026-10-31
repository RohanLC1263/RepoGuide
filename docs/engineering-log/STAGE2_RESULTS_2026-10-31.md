# Stage 2 results: explicit call-edge facts in the prompt (ledger #91, #92)

**Date:** 2026-10-31.
- **Pre-registration:** `STAGE2_PREREGISTRATION_2026-10-31.md`. SHA-256 `22ab96c7e292d9640e0c2a9dd026ab3dd98ab066abcd1f59459a4446c9c42080`, mtime 13:20:06 IST. Written before any run or stage-2 code, and unedited since.
- **Design:** `STAGE2_DESIGN_2026-10-31.md`.
- **Question set:** `eval_data/benchmark_stage2/` (28 questions, ground truth, manifest, and the three adjudication files).
- **Model:** `qwen2.5-coder:7b`. One run per question per condition, one repo per invocation, no retries.

**Labels:**
- **[verified-live]:** measured on this run's retained artifacts.
- **[source]:** read from the code.

## Headline

1. **The pre-registered refutation condition is met.**
   - Pooled draft CORRECT rose by 1 (12 → 13 of 28), against a bar of +5.
   - tinydb CORRECT fell, 6 → 5.
   - **Stage 2 did not deliver the CORRECT gain it was built for.**
2. **The mechanism works; the model does not use it well.**
   - Edge facts now reach the prompt on every call-graph question: 28 of 28 after-run prompts. Before, there were none.
   - The ground-truth edges are present as explicit edge lines: 14 of 15 for the original benchmark call-graph questions (the miss is the `verifyClient` option callback).
   - Most remaining misses have the needed edge line in the prompt, and the model omits, inverts or embellishes it.
3. **Errors fell, but by little.**
   - Answers stating a false call edge: 12 → 7 of 28.
   - WRONG drafts: 4 → 2.
   - In the final run, no false edge came from the edge facts themselves. The one in the first dev iteration (a docstring doctest line) was fixed.
4. **No draft ever said a function has no callers.**
   - The two "may be dead code" caveats in the after-run come from gate check 6b, which predates stage 2 (one in the baseline too).
5. **No non-call-graph prompt changed:** 0 of 30 dev benchmark prompts in a packer-only replay.

## Build identity [verified-live]

| | Baseline | After (final) |
|---|---|---|
| HEAD | `a617d502` (stage-1 docs commit), `src/` clean | `a617d502` plus the uncommitted stage-2 change, committed afterwards as the source commit with the same bytes |
| `answerGate.ts` | `b9881525…` | `b9881525…` (unchanged) |
| `evidencePrompt.ts` | `0dc20349…` | `6df54817…` |
| `callEdgeFacts.ts` (new) | none | `11c7931b…` |
| `programGraphBuilder.ts` | `83466612…` (stage 1) | `85e0766c…` |
| Runs (IST, from `run_meta.json`) | diskcache 13:20:28-13:27:17, ws 13:27:31-13:34:54, tinydb 13:35:13-13:43:21 | Iteration 1 (dev only, superseded): diskcache 13:57:05-14:00:49, ws 14:00:56-14:05:32. Final: diskcache 21:08:16-21:14:55, ws 21:15:14-21:24:13, tinydb 21:24:29-21:33:28 |

**Artifacts (gitignored):** `eval_data/runs/2026-10-31_stage2_{baseline,after_iter1,after}/`, with captured prompts, packet, packed set, draft, gate checks and final text per question. Gzipped full runs are in the archive outside the repo (`<RUNS_DIR>/2026-10-31_stage2_*`).

## Results [verified-live]

**Drafts** (adjudicated after each run with the frozen rubric; 95% Wilson intervals on CORRECT):

| Set | n | CORRECT | PARTLY | WRONG | ABSTAINED | CORRECT rate | improved / worsened |
|---|---|---|---|---|---|---|---|
| diskcache (dev) | 8 | 2 → 3 | 3 → 4 | 3 → 1 | 0 → 0 | 7-59% → 14-69% | 3 / 0 |
| ws (dev) | 8 | 4 → 5 | 4 → 3 | 0 → 0 | 0 → 0 | 22-78% → 31-86% | 2 / 1 |
| **Dev pooled** | 16 | 6 → 8 | 7 → 7 | 3 → 1 | 0 → 0 | 18-61% → 28-72% | 5 / 1 |
| **tinydb (held-out from iteration)** | 12 | **6 → 5** | 5 → 6 | 1 → 1 | 0 → 0 | 25-75% → 19-68% | **2 / 3** |
| **Pooled** | 28 | 12 → 13 | 12 → 13 | 4 → 2 | 0 → 0 | 27-61% → 30-64% | 7 / 4 |

**Delivered** (what the user saw, after the gate):

| Set | CORRECT | PARTLY | WRONG | ABSTAINED |
|---|---|---|---|---|
| Dev | 6 → 6 | 5 → 7 | 1 → 1 | 4 → 2 |
| tinydb | 5 → 5 | 5 → 6 | 0 → 1 | 2 → 0 |
| Pooled | 11 → 11 | 10 → 13 | 1 → 2 | 6 → 2 |

**How to read these:**
- Every cell is under about 12. These are counts, not rates. The intervals overlap everywhere.
- **Ranks used for improved/worsened:** CORRECT > PARTLY > ABSTAINED > WRONG.
- **WRONG delivered unflagged:** 1 → 1 (`s2_dc_8` both times).
- **WRONG delivered:** the tinydb `s2_td_2` WRONG was withheld at baseline and was revised with an unrelated caveat in the after-run.
- **The first dev iteration** (before the docstring fix) scored dev drafts 9 CORRECT, 6 PARTLY, 1 WRONG. The final dev run's 8/7/1 is within one question of it, so run-to-run variation is that size.

**Other measures:**

| Measure | Before | After |
|---|---|---|
| Answers stating a false call edge | 12 of 28 | 7 of 28 |
| ...of which came from a false line in the edge facts | n/a | 0 (iteration 1: 1, the `Deque.append` → `Deque` docstring line) |
| "No callers" / "nothing calls it" in a draft | 0 | 0 |
| Product caveat "may be dead code" (gate check 6b, not stage 2) | 1 (`s2_td_10`) | 2 (`s2_td_2`, `s2_td_10`) |
| Callback questions (3) | dc and ws correct (thread target, event listener); tinydb draft correct but withheld | dc and ws correct; tinydb says "not directly called… used with Table.update", without naming `fields(...)` (PARTLY). None invented a caller, none said nothing calls it |
| Median prompt chars | 48,578 / 47,644 / 48,295 (dc / ws / td) | 48,391 / 47,625 (dc / ws); the budget is full either way |
| Median synthesis time | 30.3 / 31.0 s | 26.5 / 34.4 s (noise) |

### Edge-in-prompt (no model) [verified-live]

Method: stored packets plus an edge item from freshly built graphs, through the new packer, compared with the HEAD packer.

| Set | Required edges | Before | After, resolved line | After, unresolved line |
|---|---|---|---|---|
| Original benchmark call-graph questions (6 dev; agenda excluded, sealed) | 15 | 0 | 14 | 0 |
| Stage-2 diskcache + ws | 29 | 0 | 15 | 7 |
| Stage-2 tinydb | 30 | 0 | 22 | 8 |

- **Before = 0 by construction:** no prompt named both ends of an edge.
- **Packer-only replay:** 0 of 30 non-call-graph dev benchmark prompts changed byte for byte.
  - On call-graph prompts, the edge item (median 1.1k-2.7k chars, max 5.2k) displaced a median of 1-3 packed code items (max 8), and 0-2 facts.
  - The 18 agenda benchmark questions were not replayed (sealed; see Caveats).
- **Comparison with stage 1:** the stage-1 upper bound (a graph-only answer on the 6 original dev questions: 2 CORRECT, 4 PARTLY, 0 WRONG) was not re-measured with a model here, because those questions are not in this set. Their edges are now in the prompt (14/15).

### Misses, per question, with cause

| qid | Before → after (draft) | Cause of the after miss |
|---|---|---|
| s2_dc_1 | WRONG → PARTLY | Edge present, model misread: answers "yes" but names only `Cache.set` (E1); the `add`/`incr` lines were in the prompt |
| s2_dc_3 | PARTLY → PARTLY | Graph edge missing: `self._cache.push` is unresolved (field type unknown), so no second hop |
| s2_dc_4 | WRONG → PARTLY | Edge present plus ambiguity: 3 of 4 caller facts; invented `recipes.throttle` (check 6c caught it) |
| s2_dc_5 | PARTLY → PARTLY | Edge present, model omitted `memoize_stampede` |
| s2_dc_8 | WRONG → WRONG | Model invention: the edge facts showed `push`/`transact` as UNRESOLVED and no resolved callee. The model asserted a chain to `Cache.set` and cited a true but unrelated edge id. Delivered unflagged |
| s2_ws_1 | PARTLY → PARTLY | Edge present plus ambiguity: all four `WebSocket#emitClose` callers right; three definitions not separated; invented bench/example callers (6c caught them) |
| s2_ws_3 | CORRECT → PARTLY | Model misread: adds "throws when CONNECTING" |
| s2_ws_4 | PARTLY → PARTLY | Edge missing from prompt: the wording does not trigger the second hop, so `dispatch` → `sendFrame` is absent |
| s2_td_1 | PARTLY → PARTLY | Edge present, model omitted `__init__` (insert/insert_multiple now right) |
| s2_td_2 | WRONG → WRONG | Edge present, model added five false callers, including the listed wrong pattern |
| s2_td_3 | CORRECT → PARTLY | Model omitted the write-mode condition (borderline) |
| s2_td_7 | PARTLY → PARTLY | Model omission: no "storage chosen at run time" |
| s2_td_8 | PARTLY → PARTLY | Ambiguity: all five call sites right (from UNRESOLVED lines) but never says `read` is defined on several classes |
| s2_td_9 | CORRECT → PARTLY | Callback: no static edge; less specific than the baseline (borderline) |
| s2_td_12 | CORRECT → PARTLY | Edge present, model inverted it: "search calls count" (the line said count → search) (borderline) |

**Counts of after-run misses by cause:**

| Cause | Count |
|---|---|
| Edge present, model misread, omitted, inverted or invented | 10 |
| Graph edge missing or not in the prompt | 2 |
| Ambiguity among same-name definitions (overlaps the above) | 3 |
| Callback | 1 |

- **Improved:** `s2_dc_1`, `s2_dc_2`, `s2_dc_4`, `s2_ws_2`, `s2_ws_6`, `s2_td_4`, `s2_td_5`.
- **Worsened:** `s2_ws_3`, `s2_td_3`, `s2_td_9`, `s2_td_12`. Three of the four are borderline calls.

## Part 5: why gate check 6c2 does not engage [source + verified-live]

**Engagement on the retained drafts:**

| Run | 6c2 outcomes |
|---|---|
| Baseline (28 drafts) | not_applicable 23, flagged 2, skipped 2, supported 1 |
| Iteration 1 (16 drafts) | not_applicable 15, skipped 1 |

**Why:**
- **The claim shape is narrow** (`relationClaimVerifier.ts:222-224`). It is `` `<bare identifier>` … calls … `<bare identifier>` `` with `[A-Za-z_][\w]*`, so `` `Cache.decr` calls `Cache.incr` `` is not a claim. Only `` `decr` calls `incr` `` is.
- **A file mention disables it.** A file path within 100 characters of the pair skips it (`:265`, `hasNearbyFileMention`).
- **Ambiguous names are skipped** (`callGraphRelationVerifier.ts:64-67`): `incr`, `read`, `close` all are.
- **Stage 2 works against it.** Rule 10 asks the model to name `Class.method` with file:line, which is exactly the phrasing 6c2 skips.

**Can a claim be checked against the same edges?** Yes, in principle. The packet now carries the `call_graph_edges` item, whose `E` lines name `Class.method (file:line)` for both ends. A claim pair could be matched against those lines without `call_graph_v1`'s bare-name lookup.

**Not built.** There is no one-line wiring bug: the cause is a claim-shape mismatch, so no gate change and no replay effect.

## What the set can and cannot show

- **Can show:**
  - That the edge facts reach the prompt and do not touch other prompts.
  - That on this set, with this 7B model, they did not raise CORRECT by a clear margin.
  - That the residual failures are mostly the model misusing edges it was given.
- **Cannot show:**
  - Rates. Every cell is under 12.
  - Behaviour with a stronger model.
  - Behaviour on agenda (sealed) or on real users' wording.
- **Caveats:**
  - One adjudicator. Five borderline calls are flagged in the adjudication files; flipping them moves pooled CORRECT by about ±2.
  - tinydb was held out from stage-2 iteration but is not unseen: its graph was sampled in stage 1, I wrote its ground truth, and its no-model replay was read after the design freeze.
- **Sealed-repo slip:** while checking the call-graph detector I ran a regex over agenda's question texts in-process. No question text was printed. The only information gained was that its three call-graph questions match and no other does. Agenda was then excluded from the packer replay.

## Verdict: iterate, do not claim the gain

**Not "ship as an accuracy improvement".** The pre-registered bar failed, and tinydb did not improve.

**Not "stop" either:**
- The edges now reach the model, at no cost to other questions.
- They removed about 40% of the false-edge answers (12 → 7).
- They introduced no false edge in the final run.

So the code is kept, as committed. Its accuracy claim is "unproven: no CORRECT gain on 28 questions".

**Biggest remaining unknown:** whether a stronger model uses the same edge lines. Most after-run misses had the edge in the prompt, which is the G3 (model misread) pattern from the 2026-10-26 scoping.

**Smallest next measurement:** replay the 28 stored after-run synthesis prompts on the queued 14B model (no code change, 28 calls), and adjudicate with this rubric. If CORRECT rises clearly, the 7B is the bottleneck. If not, the presentation (ordering, one subject at a time, an answer template) is next.
