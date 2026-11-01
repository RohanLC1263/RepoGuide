# 14B replay and graph-only answers: pre-registration (ledger #1, #90, #91, #92)

**Written before any 14B call, any graph-only answer, and before any stage-2 or 14B draft was re-opened.** Not edited afterwards; its SHA-256 and mtime are in `14B_GRAPHONLY_RESULTS_2026-10-31.md`.

**Inputs read:** `STAGE2_RESULTS`, `STAGE2_PREREGISTRATION`, `STAGE2_DESIGN`, ledger rows #1, #90, #91, #92, #98, the frozen ground truth (`eval_data/benchmark_stage2/ground_truth_*.json`, `eval_data/benchmark/ground_truth_{diskcache,ws}.json`), `src/query/callEdgeFacts.ts`.
**Not seen:** any 14B output, any graph-only answer, any scorer output.
**Frozen inputs:** `scripts/data/stage2_scoring_keys.json` (written from the ground truth only), SHA-256 `463ac38e3ad0ed23473645ee752e267245fe3af4049512b34a96d774753a0f9f`.

**Scope notes**
- The task text says "the 9 original benchmark call-graph questions on diskcache and ws". Only **6** exist there (`dc_cg_1..3`, `ws_cg_1..3`). The other 3 are the sealed agenda repo, which is not used at all. The original line is therefore n = 6.
- The 28 stage-2 questions are `s2_dc_1..8`, `s2_ws_1..8`, `s2_td_1..12`.
- Scoring is **draft quality only** for the 14B. The answer gate is not run on 14B drafts.

## 1. Measurement A: 14B replay of the stored prompts

- **Model:** `qwen2.5-coder:14b-instruct-q4_K_M` (the only 14B in `ollama list`; id `9ec8897f747e`, 9.0 GB; exact quantisation read from `ollama show` at run time).
- **Prompts:** the synthesis `/api/chat` body stored in `prompts.json.gz` (`isSynthesis: true`) for the 28 baseline questions (`2026-10-31_stage2_baseline`) and the 28 final-design after-run questions (`2026-10-31_stage2_after`, not `after_iter1`). Sent byte for byte with the stored `options` (`num_ctx` 16384, `num_gpu` 99, `temperature` 0, `seed` 42); only `model` changes. `stream` false. No retry. One repo per invocation, baseline then after.
- **Predictions (mechanically scored CORRECT, scorer in Section 3; 7B on the same scorer is measured too and is expected within ±4 of the human-adjudicated 12 and 13):**

| | 14B baseline | 14B after |
|---|---|---|
| diskcache (8) | 3 | 4 |
| ws (8) | 3 | 4 |
| tinydb (12) | 4 | 5 |
| **Pooled (28)** | **10** | **13** |

- **Edge facts help the 14B more than the 7B:** predicted yes, by +3 pooled against the 7B's +1, with low confidence (a difference of 2 is within noise at n = 28).
- **Predicted miss taxonomy for the 14B (where the needed edge is in the prompt):** fewer inversions and fewer omissions than the 7B, but the same invented-caller and unseparated-same-name misses. The 14B will not close the gap on callbacks.
- **Predicted cost:** 14B does not fit fully in 8 GB of VRAM, so it will partly offload to CPU. Expect synthesis latency 2-4x the 7B's 26-34 s and RAM pressure on this 16 GB machine.

## 2. Measurement B: deterministic, no-model answers

Built by `scripts/graph_only_answers.js` from `buildCallEdgeFactsItem`, `resolveSubjects`, `describeSubject` and `isCallGraphQuestion` in `out/query/callEdgeFacts.js`, over `ProgramGraphStore` loaded from a freshly prepared index at the pinned SHA. Nothing is reimplemented; the template only filters and frames what those functions return.

### Template rules (fixed now)

The question shape is read from the question text only, never from the ground-truth `kind`:
- **NEGATIVE** shape: `Does X call Y?` (regex `^\s*does\s+(.+?)\s+call\s+(.+?)\s*\?$`, with the trailing "on ..." clause dropped from Y). X and Y are resolved with `resolveSubjects`.
- **CALLEES** shape: `what does X call`, `what does X ... call`.
- **CALLERS** shape: everything else that `isCallGraphQuestion` accepts.

**Rules**
1. **Subjects, ambiguity and multi-hop** come from `buildCallEdgeFactsItem` exactly (same `MAX_SUBJECTS`, second hop on multi-hop wording, one block per definition of an ambiguous name).
2. **CALLERS answer:** the item's header lines, then for each subject block its `SUBJECT` line, `CALLERS` section with every `E` line, the `POSSIBLE CALLERS` section with every `U` line, and the scope line. Callee sections are dropped.
3. **CALLEES answer:** header, then per subject its `SUBJECT` line, `CALLEES` section, `UNRESOLVED calls made by` section, and the scope line. Caller sections are dropped.
4. **Multi-hop and shared-name questions** (second-hop subjects present, or an ambiguity note): both directions are kept.
5. **Every line is copied verbatim** from the builder. The template adds only these sentences:
   - first line: `Static call-graph answer (no model; from the indexed call graph):`
   - **Cannot-determine line**, appended when any of these holds: an `UNRESOLVED`/`POSSIBLE CALLERS` section is shown; a `NOT FOUND` header line exists; a block says `No resolved static callers found`. Text: `Cannot determine statically: <reason list>. Callbacks, event listeners, option functions and dynamic dispatch may add callers or callees not listed.`
   - **Zero resolved callers on a callers-shape question:** `No resolved static callers were found for <subject>.` followed by the cannot-determine line. **Never** "no callers", "nothing calls", "dead code".
6. **NEGATIVE answer:**
   - **Yes** when the item has a resolved edge from a definition of X to a definition of Y: `Yes: <label X> calls <label Y> (<file:line>).` (the E line is quoted).
   - **No** only if all hold: X and Y both resolved; no resolved edge from X to Y; **no unresolved call site in X names Y's symbol**; the scope line is present. Text: `No: no static call from <X> to <Y> was found. Scope: resolved static call edges from the indexed code; none of <X>'s <n> unresolved call site(s) names <Y>. <X>'s resolved callees: <E lines>.`
   - Otherwise: `Cannot determine statically whether <X> calls <Y>: <unresolved sites naming Y, or "X or Y is not an indexed definition">.` plus the unresolved lines.
7. **Callback questions get no special case.** If the subject is not an indexed definition the header says NOT FOUND and the cannot-determine line follows. The template never names a callback mechanism.
8. **Subject resolves to nothing:** the answer is the cannot-determine line alone (ABSTAINED by the mapping below).

### Predicted outcomes (CORRECT / PARTLY / WRONG / ABSTAINED)

| Repo (n) | CORRECT | PARTLY | WRONG | ABSTAINED |
|---|---|---|---|---|
| diskcache (8) | 3 | 4 | 0 | 1 |
| ws (8) | 3 | 4 | 1 | 0 |
| tinydb (12) | 4 | 6 | 1 | 1 |
| **Pooled (28)** | **10** | **14** | **2** | **2** |

- **Original 6 dev questions (graph-only):** 2-3 CORRECT, 3 PARTLY, 0-1 WRONG. Stage 1's human-graded bound was 2 / 4 / 0.
- **Will fail or fall short on:**
  - **Callbacks (3):** no CORRECT. They end as PARTLY at best, because the template never names the mechanism (`Thread(target=)`, `receiver.on('message')`, `fields(...)`).
  - **Multi-hop (3):** PARTLY at best. `s2_dc_3` stops at the unresolved `self._cache.push`; `s2_ws_4` does not trigger the second hop; `s2_td_7` ends in unresolved `self._storage.read/write`.
  - **Shared names (3):** `s2_ws_1` PARTLY (the `abortHandshake` listener and the `completeUpgrade` close handler are not edges); `s2_dc_4` and `s2_td_8` may be CORRECT, because every definition is listed separately.
  - **Negative existence (6):** mostly CORRECT where X has no unresolved site naming Y; ABSTAINED where the "no unresolved site names Y" test fails.
- **False claims:** expect 1-3 in the whole deterministic set, and they will come from edges labelled `lower confidence: unique name / unique method name` (names such as `set`, `read`, `incr`, `get`), not from `resolved: self-method / same-file / import` edges.

## 3. Scoring (mechanical, then the frozen rubric)

**Required facts:** `scripts/data/stage2_scoring_keys.json`. A **part** is a set of symbols plus a file and line ranges. **PRESENT** (strict) when every symbol occurs as a whole word within 200 characters of a citation `basename:LINES` for that file (lists `f:1,2` and ranges `f:3-5` expand) whose cited lines hit a range of the part. A **fact** is PRESENT when all its parts are. **Loose** (reported alongside, never used for the verdict): symbols only, no citation needed.

**Per question kinds**
- **list:** P = present facts, N = facts.
- **callback:** the answer must carry a NOT-DIRECT marker (`not called directly`, `nothing calls it directly/by name`, `cannot determine statically`, `no static (resolved) caller`, `registered`, `callback`, `listener`, `passed as`) **and** the mechanism fact. Marker only = PARTLY (adjudication note 3b); mechanism fact only, or neither, with no contradiction = PARTLY / WRONG as below.
- **negative:** PRESENT when a NEGATION marker (`^\W*no\b`, `does not call`, `doesn't call`, `no (resolved )?static call`, `not call`) is found, `negY` occurs as a whole word, and no YES marker (`^\W*yes\b`) is found. Only a hedge (`cannot determine`) and no negation = ABSTAINED.

**Contradicting claim (c).** Mechanical detectors: a DEAD marker (`dead code`, `no callers`, `never called`, `unused`) on a non-negative question; a YES marker on a negative question; and, for deterministic answers, every listed `E` line whose call-site line (read from the pinned clone) does not contain the callee's symbol name. Everything else is human judgement against the frozen `wrong` patterns and the source: **each human call is flagged in the results file** with the qid and reason. A human review covers every draft with P > 0.

**Mapping to the frozen rubric (fixed)**
1. ABSTAINED: an abstention marker is present, P = 0, and no resolved edge or contradiction is asserted (deterministic: the answer is the cannot-determine line alone or every block lists no resolved edge). A callback question with the marker only is **PARTLY**, not ABSTAINED.
2. c = true: WRONG if P < N; PARTLY if P = N (right facts, wrong mechanism).
3. c = false: CORRECT if P = N; PARTLY if 0 < P < N; WRONG if P = 0.
4. Wilson 95% intervals on every proportion, with denominators. Ranks for paired change: CORRECT > PARTLY > ABSTAINED > WRONG.

**Scorer calibration (stated in advance, reported either way):** the scorer is also run on the 7B baseline and after drafts, and its agreement with the stored human adjudication is reported. A scorer fix after seeing data is allowed only if it is listed as a deviation.

## 4. Decision rule (fixed now)

Pooled over the 28 questions, mechanical scorer, same scorer for all arms:
- **Det good** = deterministic WRONG ≤ 2 **and** CORRECT + PARTLY ≥ 22 **and** CORRECT ≥ the 7B-after CORRECT on the same scorer.
- **14B good** = 14B-after CORRECT ≥ 7B-after CORRECT + 4 **and** 14B-after tinydb CORRECT not below 14B-baseline tinydb **and** 14B-after WRONG ≤ 3.

| Det good | 14B good | Recommendation |
|---|---|---|
| yes | no | (i) route call-graph questions to the deterministic answer |
| no | yes | (ii) rely on a stronger model |
| yes | yes | (iii) both: deterministic for call-graph, stronger model for the rest |
| no | no | (iv) neither; the next step is presentation (ordering, one subject at a time, a template), not a model or a router |

- A margin of exactly one count on any threshold is reported as **inconclusive** and no recommendation is made.
- **Any** false resolved-basis claim in the deterministic set blocks (i) and (iii) regardless of the counts, since a wrong deterministic answer is worse than an abstention.
- **Refutation condition (one sentence):** the premise that the edge facts hold the answer and the 7B is the bottleneck is refuted if the 14B replay lifts pooled after-run CORRECT by fewer than 3 over the 7B on the same scorer **and** the deterministic answers have fewer than 10 CORRECT of 28 or 3 or more WRONG.

## 5. Limits stated in advance

- 28 questions, two model sizes, three repos, one adjudicator. Cells under 5 are counts, not rates.
- tinydb is held out from stage-2 iteration but not unseen.
- The scorer removes adjudicator dependence on required facts, not on contradicting claims, which stay human and flagged.
- The 14B runs with a quantised KV/offload mix on this laptop; latency is not representative of other hardware.
