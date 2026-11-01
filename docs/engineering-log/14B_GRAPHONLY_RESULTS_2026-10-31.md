# Deterministic graph-only answers vs the 7B; 14B not measured (ledger #1, #90, #91, #92)

**Date:** 2026-11-01 (new runs; the stage-2 artifacts are from 2026-10-31).

**Labels:** [verified-live] measured on retained artifacts this session; [source] read from code; [ledger] from `docs/ISSUE_LEDGER.md`; Unknown / not measured.

- **Pre-registration (frozen):** `14B_GRAPHONLY_PREDICTIONS_2026-10-31.md`, SHA-256 `83f9802285fe42885b542fe7dc0a1bc837d70fa4d40ec5966fd524e2c75f706c`, mtime 2026-11-01 11:49:52 IST. Re-hashed before the commit: identical, so unedited [verified-live]. Scoring keys: `scripts/data/stage2_scoring_keys.json`, SHA-256 `463ac38e3ad0ed23473645ee752e267245fe3af4049512b34a96d774753a0f9f`.
- **Scripts:** `scripts/graph_only_answers.js`, `scripts/score_stage2_mechanical.js`, `scripts/analyze_graphonly_vs_7b.js`. **Scores:** `eval_data/benchmark_stage2/results_graphonly_2026-11-01.json`.
- **Nothing changed** under `src/`, tests, fixtures, eslint config, or the existing files of `eval_data/benchmark/` and `eval_data/benchmark_stage2/` [verified-live: `git diff --stat` on those paths is empty; `git status` showed only new untracked files].

## Measurement A (14B replay): not measured

**Not measured: larger models do not run on the target hardware.** Decision by the project owner: the 7B is the target model. The 14B was not run locally and no hosted model was used.

**Hardware-floor note [verified-live, 2026-11-01]:**
- GPU: NVIDIA GeForce RTX 5070 Laptop, 8,151 MiB total.
- RAM: 15,829 MB total. **Available 2,153 MB, then 1,901 MB**, with only a small embedding model loaded. No single process was large (the biggest were under 700 MB).
- The installed 14B, `qwen2.5-coder:14b-instruct-q4_K_M` (14.8B parameters, Q4_K_M, 9.0 GB), cannot sit in 8 GB of VRAM with a 16,384-token KV cache. Several GB of weights would spill to CPU RAM, which was not available.
- Consequence: the 14B arm of the pre-registered decision rule is **Unknown / not measured**. Ledger #1's "does a stronger model change this" stays untested.

## Method

- **Deterministic answers (Measurement B) [verified-live].**
  - A fresh index (no comprehension) of diskcache, ws and tinydb at the pinned SHAs; `ProgramGraphStore` loaded from it.
  - Each question answered by `scripts/graph_only_answers.js` from `buildCallEdgeFactsItem`, `resolveSubjects` and `describeSubject` (imported from `out/query/callEdgeFacts.js`, nothing reimplemented), with the fixed template of the pre-registration.
  - Sets: the 28 stage-2 questions and the 6 original dev call-graph questions (`dc_cg_*`, `ws_cg_*`). The task's "9 original" includes 3 sealed agenda questions, which were not used.
- **7B comparison:** the stored baseline and final after-run drafts (`2026-10-31_stage2_{baseline,after}`), scored by the same scorer.
- **Two scoring views, applied to every arm:**
  - **strict:** required symbol and a `file:line` citation within 200 characters (the primary view in the pre-registration);
  - **symbol-only:** required symbols present, no citation needed.
- **Contradicting claims:** 7B drafts use the stored human adjudication (`falseEdges`, `noCallers`). Deterministic answers use the target audit below, which found none.
- **Smoke runs (in lieu of unit tests):**
  - `node scripts/graph_only_answers.js --clones <dir> --out <file> --prepare` produced 34 answers;
  - `node scripts/analyze_graphonly_vs_7b.js --graph-only … --shapefix … --runs eval_data/runs --out …` produced the scores;
  - `node scripts/score_stage2_mechanical.js --run <runDir>` scores a stored run directory.

## Deviations from the pre-registration

1. **Strict scoring cannot score the 7B.**
   - Calibration against the stored human adjudication: strict agrees on 9 of 28 (baseline) and 6 of 28 (after), because the 7B rarely writes `file:line`.
   - It gives the 7B 4 CORRECT at both baseline and after, against 12 and 13 by human adjudication. The pre-registered expectation "within ±4 of the human counts" is **refuted for strict**.
   - Symbol-only agrees on 23 of 28 (baseline) and 19 of 28 (after) before the contradiction flags, and gives 8 and 12 CORRECT with them.
   - Strict is kept as printed. The 7B comparison is only fair under symbol-only.
2. **Symbol-only is used for a verdict as well as strict**, as the owner asked. The pre-registration said "never used for the verdict".
3. **Frozen-template flaw, with a post-hoc `shapefix` variant.**
   - The frozen negative-shape regex also matches `s2_dc_1` ("Does anything call … besides …?"), so the frozen template answered "anything is not an indexed definition" (ABSTAINED).
   - `--variant shapefix` treats a question whose X does not resolve as a callers question.
   - **The frozen result is primary. shapefix is post-hoc.**
4. **Human contradiction review for the 7B** reuses the stored adjudication flags instead of re-reading the 56 drafts. No new human calls were made on 7B drafts.

## Results [verified-live]

Cells are CORRECT / PARTLY / WRONG / ABSTAINED. Wilson 95% intervals are on CORRECT. Every cell is under 12, so read these as counts.

### Primary: frozen template, strict view

| Set | n | Deterministic | 7B baseline | 7B after |
|---|---|---|---|---|
| diskcache | 8 | 4/3/0/1 (22-78%) | 1/0/7/0 | 1/1/6/0 |
| ws | 8 | 3/4/1/0 (14-69%) | 1/1/6/0 | 2/1/5/0 |
| **tinydb (held out)** | 12 | **9/3/0/0 (47-91%)** | 2/0/10/0 | 1/0/11/0 |
| **Pooled** | 28 | **16/10/1/1 (39-73%)** | 4/1/23/0 | 4/2/22/0 |
| Original dev call-graph | 6 | 4/2/0/0 (30-90%) | not re-run | not re-run |

The 7B columns here are an artefact of the view (deviation 1) and are not a fair comparison.

### Primary: frozen template, symbol-only view

| Set | n | Deterministic | 7B baseline | 7B after |
|---|---|---|---|---|
| diskcache | 8 | 5/3/0/0 (31-86%) | 1/2/5/0 | 3/2/3/0 |
| ws | 8 | 3/4/1/0 (14-69%) | 3/2/3/0 | 4/2/2/0 |
| **tinydb** | 12 | **11/1/0/0 (65-99%)** | 4/4/4/0 | 5/5/2/0 |
| **Pooled** | 28 | **19/8/1/0 (49-82%)** | 8/8/12/0 (15-47%) | 12/9/7/0 (27-61%) |
| Original dev call-graph | 6 | 4/2/0/0 (30-90%) | | |

- Paired, deterministic vs 7B-after, symbol-only: better on 13, worse on 4, equal on 11. Strict: better on 21, worse on 0.
- Human-adjudicated 7B from stage 2, for reference: baseline 12/12/4/0, after 13/13/2/0.
- The stage-1 graph-only bound on the original dev questions was 2/4/0 (human-graded). It is now 4/2/0 on the same 6, after the stage-1 precision fixes and the stage-2 builder.

### Post-hoc: shapefix variant

Only `s2_dc_1` changes (ABSTAINED to CORRECT). Pooled: strict **17/10/1/0**, symbol-only **20/7/1/0**. diskcache: 5/3/0/0 (strict) and 6/2/0/0 (symbol-only).

### By question kind (CORRECT of n, frozen; deterministic / 7B baseline / 7B after)

| Kind | n | strict | symbol-only |
|---|---|---|---|
| callers | 7 | 6 / 0 / 0 | 6 / 1 / 1 |
| callees | 6 | 2 / 0 / 0 | 3 / 2 / 5 |
| multi-hop | 3 | 1 / 0 / 0 | 1 / 0 / 0 |
| shared name | 3 | 1 / 0 / 0 | 2 / 0 / 0 |
| callback | 3 | 0 / 0 / 0 | 1 / 1 / 2 |
| negative existence | 6 | 6 / 4 / 4 | 6 / 4 / 4 |

### Per question (frozen template)

| qid | kind | det strict | det symbol-only | 7B base / after (symbol-only) | 7B base to after (human) |
|---|---|---|---|---|---|
| s2_dc_1 | callers | ABSTAINED (shapefix: CORRECT) | PARTLY | WRONG / WRONG | WRONG to PARTLY |
| s2_dc_2 | callees | PARTLY | PARTLY | WRONG / CORRECT | PARTLY to CORRECT |
| s2_dc_3 | multi_hop | PARTLY | PARTLY | WRONG / WRONG | PARTLY to PARTLY |
| s2_dc_4 | shared_name | CORRECT | CORRECT | WRONG / PARTLY | WRONG to PARTLY |
| s2_dc_5 | callers | CORRECT | CORRECT | PARTLY / PARTLY | PARTLY to PARTLY |
| s2_dc_6 | callback | PARTLY | CORRECT | PARTLY / CORRECT | CORRECT to CORRECT |
| s2_dc_7 | negative | CORRECT | CORRECT | CORRECT / CORRECT | CORRECT to CORRECT |
| s2_dc_8 | negative | CORRECT | CORRECT | WRONG / WRONG | WRONG to WRONG |
| s2_ws_1 | shared_name | PARTLY | PARTLY | WRONG / PARTLY | PARTLY to PARTLY |
| s2_ws_2 | callers | CORRECT | CORRECT | PARTLY / WRONG | PARTLY to CORRECT |
| s2_ws_3 | callees | PARTLY | PARTLY | CORRECT / CORRECT | CORRECT to PARTLY |
| s2_ws_4 | multi_hop | PARTLY | PARTLY | WRONG / WRONG | PARTLY to PARTLY |
| s2_ws_5 | callback | PARTLY | PARTLY | CORRECT / CORRECT | CORRECT to CORRECT |
| s2_ws_6 | callees | WRONG | WRONG | PARTLY / PARTLY | PARTLY to CORRECT |
| s2_ws_7 | negative | CORRECT | CORRECT | CORRECT / CORRECT | CORRECT to CORRECT |
| s2_ws_8 | negative | CORRECT | CORRECT | WRONG / CORRECT | CORRECT to CORRECT |
| s2_td_1 | callers | CORRECT | CORRECT | WRONG / PARTLY | PARTLY to PARTLY |
| s2_td_2 | callers | CORRECT | CORRECT | WRONG / WRONG | WRONG to WRONG |
| s2_td_3 | callers | CORRECT | CORRECT | CORRECT / CORRECT | CORRECT to PARTLY |
| s2_td_4 | callees | CORRECT | CORRECT | PARTLY / CORRECT | PARTLY to CORRECT |
| s2_td_5 | callees | CORRECT | CORRECT | PARTLY / CORRECT | PARTLY to CORRECT |
| s2_td_6 | callees | PARTLY | CORRECT | CORRECT / CORRECT | CORRECT to CORRECT |
| s2_td_7 | multi_hop | CORRECT | CORRECT | WRONG / PARTLY | PARTLY to PARTLY |
| s2_td_8 | shared_name | PARTLY | CORRECT | WRONG / PARTLY | PARTLY to PARTLY |
| s2_td_9 | callback | PARTLY | PARTLY | PARTLY / PARTLY | CORRECT to PARTLY |
| s2_td_10 | callers | CORRECT | CORRECT | PARTLY / PARTLY | CORRECT to CORRECT |
| s2_td_11 | negative | CORRECT | CORRECT | CORRECT / CORRECT | CORRECT to CORRECT |
| s2_td_12 | negative | CORRECT | CORRECT | CORRECT / WRONG | CORRECT to PARTLY |

## Prediction check

| | Predicted (deterministic, pooled) | Observed (frozen, strict) |
|---|---|---|
| CORRECT / PARTLY / WRONG / ABSTAINED | 10 / 14 / 2 / 2 | **16 / 10 / 1 / 1** |
| diskcache | 3/4/0/1 | 4/3/0/1 |
| ws | 3/4/1/0 | **3/4/1/0** (exact) |
| tinydb | 4/6/1/1 | 9/3/0/0 |
| Original 6 | 2-3 / 3 / 0-1 | 4/2/0 |

- **Under-predicted:** I expected 10 CORRECT and got 16; tinydb is the main gap (4 predicted, 9 observed).
- **Right on kinds:** multi-hop and shared names fell short in strict (1 of 3 each), as predicted. Callbacks had no strict CORRECT, as predicted. I predicted false claims would come from lower-confidence edges; there were none.
- **Wrong on negatives:** I predicted some ABSTAINED. All 6 were answered "No", and all 6 match the ground truth.

## Audit: the target of every edge behind a CORRECT deterministic answer [verified-live]

For each distinct edge line in the answers scored CORRECT (frozen, plus `s2_dc_1` from shapefix), I read the call-site line and the callee's definition line in the pinned clone, and checked the receiver, the class and the definition.
- **All 63 edge lines (distinct per question) are true.** The call site calls the named method on the named class or module-level function, and the definition line is that definition. The non-trivial ones:
  - `DjangoCache.incr -> FanoutCache.incr` (`self._cache.incr`; the field is a `FanoutCache`);
  - `worker -> Cache.incr` and `worker -> Cache.set` in `tests/` (`cache = Cache(...)` / `dc.Cache(...)` in both);
  - `DjangoCache.memoize -> args_to_key` (`lower confidence: unique name`);
  - `WebSocket.send -> Sender.send` (`inferred field type`);
  - `WebSocketServer.close -> emitClose`, which is the server's `emitClose` (lib/websocket-server.js:482), not the WebSocket method.
- **Mechanical check, all 100 edge-site lines in all 34 answers:** the callee's name occurs on the cited line (0 `NAME-NOT-ON-LINE`).
- **Edges in non-CORRECT answers** (ws_cg_2's `subprotocol.parse` / `extension.parse` module-member edges, `PerMessageDeflate.accept`, the `Sender.*` edges of `s2_ws_4`, and so on) were listed and read. None is false.
- **The six "No" answers** (`Cache.close`, `Deque.append`, `WebSocket.send`, `WebSocketServer.close`, `Table.get`, `Table.search`) were checked against the ground truth and the source. All true.
- **False claims found in a deterministic answer: 0.** This is a human call; no case was borderline. "No callers", "nothing calls it" and "dead code" never appear.
- **Limits of the audit:** it shows the listed edges are true, not that the lists are complete. The ground truth does not penalise extra true callers, including `tests/` callers (the scope rule counts them as neither required nor wrong).

### Over-credit candidates in the symbol-only view (flagged, scores not changed)

- `s2_dc_6` (callback): CORRECT because "Thread" or "target" occurs in the dump. The answer never names the mechanism, so by rubric note 3b it is **PARTLY**.
- `s2_td_7` (multi-hop): the third fact matched on the phrase "receiver type unknown". Arguably **PARTLY**.
- Sensitivity: downgrading both gives 17 CORRECT (frozen, symbol-only). The decision below does not change.
- `s2_dc_4` and `s2_td_8` (shared name) are credited because every definition is listed with its line, which is what the rubric asks.

## Findings from reading the answers

1. **Design finding: `s2_ws_6` ("What does abortHandshake in lib/websocket.js call?") scores WRONG, from a plausible-looking "No resolved static callees found".**
   - The answer shows `No resolved static callees found.` and `0 resolved callee(s), 0 unresolved`, with no cannot-determine line.
   - The function calls `stream.abort()`, `stream.socket.destroy()`, `process.nextTick(...)` and more. They leave no trace in the graph, because stage 1 records an unresolved call only when some repo definition shares the name (the #99 limit).
   - It is literally true of the graph. As an answer it implies the function calls nothing. It is the callee-side equivalent of "no callers", and the template did not guard it.
   - Fix: a template rule that zero resolved and zero unresolved callees for a function with a body produces a cannot-determine line. Not built.
2. **Callbacks: the cannot-determine line is safe but unhelpful.**
   - All 3 callback answers end with `Cannot determine statically: no resolved caller of <subject>`. None invents a caller (0 of 3). None names the mechanism (`Thread(target=)`, `receiver.on('message', …)`, `fields(...)`), so all three are PARTLY at best.
   - `s2_dc_6`: `recompute` is a nested function and is reported NOT FOUND. The answer then lists possible callers of the *qualifier* `memoize_stampede` (the tests' `main`), which a reader could take as callers of `recompute`. A misdirect, though not a false edge.
   - `s2_td_9`: the subject resolves to `increment` (the factory). "No resolved static callers of increment" is true but is not about the returned function.
   - `s2_ws_5`: `receiverOnMessage` has 0 unresolved sites, because passing it to `receiver.on('message', …)` is not a call.
3. **Multi-hop stops at an unresolved first hop.** `s2_dc_3`: `Deque.append`'s `self._cache.transact/push` are listed as UNRESOLVED and the chain ends. The answer says so, which is honest, but it is PARTLY.
4. **Shared names work by listing every definition separately.** That gets `s2_dc_4` and `s2_td_8` their credit. `s2_ws_1` misses the bound close listener and the `completeUpgrade` handler, which are not edges.
5. **Output length.** The answers are dumps. `s2_dc_1` (shapefix) lists 3 resolved callers of the subject, then a second block for `Cache.set` with 12 unresolved sites. The scorer rewards recall and does not measure readability or precision beyond contradictions.

## Decision (pre-registered rule, Section 4)

**Det good** = deterministic WRONG ≤ 2, **and** CORRECT + PARTLY ≥ 22, **and** CORRECT ≥ the 7B-after CORRECT on the same scorer. **14B good** = Unknown / not measured.

| View | Variant | Det WRONG | CORRECT + PARTLY | Det CORRECT vs 7B-after | Det good |
|---|---|---|---|---|---|
| strict | frozen (primary) | 1 | 26 | 16 vs 4 | yes |
| symbol-only | frozen (primary) | 1 | 27 | 19 vs 12 | yes |
| strict | shapefix (post-hoc) | 1 | 27 | 17 vs 4 | yes |
| symbol-only | shapefix (post-hoc) | 1 | 27 | 20 vs 12 | yes |

- **The verdict does not differ between the two views.** The margins do: +12 (strict) vs +7 (symbol-only) CORRECT over the 7B.
  - The strict margin is inflated by the scorer's harshness on 7B prose (deviation 1).
  - The symbol-only margin is the fair one, and it is partly inflated by dump-style recall. In the sensitivity case above it is 17 vs 12, +5.
- **No false resolved-basis claim exists** (audit), so the blocking clause does not apply.
- **The refutation condition cannot be evaluated**, because its 14B half is not measured. Its deterministic half (fewer than 10 CORRECT of 28, or 3 or more WRONG) is not met: 16-20 CORRECT, 1 WRONG. So the graph holds the answers to these questions. Whether a larger model uses the same prompts better stays Unknown.
- **Rule outcome:** with the 14B dropped as an option for the 7B target, "Det good" gives **(i) route**. That is a result on 28 questions. The stage-2 builder was developed against diskcache and ws; tinydb was held out and did best (11 of 12, symbol-only). It is not a measured product gain.

### The four options for the 7B target

| | What it is | Evidence here | Cost to build | Risk |
|---|---|---|---|---|
| **(i) Route** call-graph questions to the deterministic answer; the model only phrases it | `QueryDispatcher` detects a call-graph question (`isCallGraphQuestion` plus a resolved subject), builds the answer from `buildCallEdgeFactsItem`, and the 7B only rewrites it in prose | 16-20 of 28 CORRECT vs 12-13 for the 7B; 1 WRONG; 0 false edges in 100 sites | Small to medium: a branch before synthesis reusing the builder, the template rules, a prose pass that must keep every `file:line` and every UNRESOLVED id, and tests | A deterministic wrong answer is worse than an abstention. The 7B rewrite can drop unresolved lines or invent edges (stage 2: it omits and inverts edges it is given). A long dump answers a narrow question badly. Template gaps (finding 1) |
| **(ii) Keep the model-led answer** with edge facts | The current product | 7B after: 13 CORRECT human (12 symbol-only), 2 WRONG; the stage-2 bar failed ([ledger] #91) | Nothing | The 7B misuses edges it is given (10 of 15 misses). No accuracy claim is supported |
| **(iii) Both** | Deterministic block always shown, model summary beside it, a check of the summary against the block | Not measured | Medium to large: (i), plus a summary-vs-edge-lines check (the #98 route) and UI work | Two answers can disagree. More text. More latency |
| **(iv) Neither** | No change | | None | Leaves the lowest-accuracy claim type unfixed |

**How the deterministic answer must show unresolved sites:**
- Print every `U` line with its call-site lines and the words "unresolved … receiver type unknown", under a heading separate from resolved callers, never merged into a count.
- If a block has any unresolved site, a name that is not an indexed definition, or zero resolved callers, end the answer with a *cannot determine statically* line.
- Add that line for zero resolved and zero unresolved *callees* too (finding 1).
- Never say "no callers", "nothing calls it" or "dead code".
- A negative answer ("No") must state its scope (resolved static edges only) and the count of the subject's unresolved sites that do not name the target.
- Keep lower-confidence bases labelled (`lower confidence: unique name`, `inferred field type`).
- When the subject differs from the name in the question (a qualifier or a factory), say so (finding 2).

**Composition with the gate and the badge:**
- A routed answer has no model claims, so checks 3, 6c and 6c2 do not apply to it. The gate would apply only to the model's phrasing pass.
- The badge should say the answer is a static call-graph listing. Its confidence should be capped whenever any unresolved line is shown.
- It sits in `QueryDispatcher` after planning and before synthesis, using the same `ProgramGraphStore` that `EvidencePacketBuilder` already receives [source: STAGE2_DESIGN Section 6].

**Recommendation, with its limits.** The pre-registered rule supports (i) for the 7B target. I would not ship it on this evidence alone.
- What 28 questions can show: the graph and builder already hold enough to answer these questions with no model and no false edge.
- What they cannot show: a rate, a gain on real users' wording, behaviour on repos beyond tinydb that the builder was not developed against, or whether the 7B's rewrite preserves the content (never measured).
- The graph cannot answer callbacks, option functions, nested functions or any unresolved first hop. Those stay PARTLY under every option.

## Biggest unknown and the smallest next measurement

- **Unknown:** whether the 7B, asked only to rephrase the deterministic answer with the unresolved lines intact, keeps every edge and every UNRESOLVED id and adds nothing.
- **Smallest next measurement:** feed the 34 frozen deterministic answers to the 7B as "rephrase; do not add or drop any line". Score the output with the same scorer, plus a mechanical check that its `file:line` citations are a subset of the input's (no invented edges) and that every `U` line survives. Thirty-four 7B calls, no code change.

## What this can and cannot show

- **Can:** that the call graph and edge-fact builder contain the required facts for most of these questions; that a fixed template gets them out with 0 false edges in 100 sites; where the template fails (callbacks, unresolved hops, zero-callee functions).
- **Cannot:**
  - give rates (every cell is under 12, and the ws and diskcache intervals overlap the 7B's);
  - show model-size effects (the 14B is not measured);
  - show real users' wording;
  - measure the readability of the dumps;
  - show independence: one adjudicator, and the question set, ground truth and scorer keys were written by the same person. tinydb is held out from stage-2 iteration but not unseen.
- **The mechanical scorer** removes adjudicator dependence on *required facts* (all 34 deterministic and all 56 7B fact checks are scripted), but not on contradicting claims. Its keys were written by hand from the ground truth. Its failure modes are visible above: strict undercounts prose answers, symbol-only over-credits dumps.

## Artifacts and cleanup

- Raw answers and analysis: `eval_data/runs/2026-10-31_14b_replay/` (gitignored); a gzipped copy is in the archive directory outside the repo.
- Clones used are in a directory outside the repo. No scratch files remain in the repo.
