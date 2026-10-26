# Ledger #90 scoping: why call-graph and control-flow questions fail

**Date:** 2026-10-26. **Type:** read-only scoping. No code, test, fixture or eslint changes, and no model runs.
**Inputs:**
- The frozen benchmark (`eval_data/benchmark/`).
- The retained run artifacts from 2026-10-25 (`eval_data/runs/2026-10-25_benchmark/`, gitignored), and the run archive at `<RUNS_DIR>/2026-10-25_benchmark/`.
- Fresh no-model graph builds of the two development repos at their pinned SHAs.

**Labels:**
- **[verified-live]:** measured in this session from artifacts or the rebuilt graphs.
- **[source]:** read from the code.
- **[ledger]:** taken from `docs/ISSUE_LEDGER.md`.
- **Unknown / not measured:** not measured.

**Limits, stated first:**
- The sample is the 10 development call-graph and control-flow questions on 2 repos (diskcache: Python; ws: JavaScript). They hold 15 call-graph required facts.
- Per-question counts are tiny. Any cell with a denominator under 5 is marked `(n<5)` and is not read as a rate.
- Repo totals of 6 to 17 are descriptive, not estimates.
- The sealed repo (agenda) contributes aggregate counts only. Its per-question detail is in `90_SCOPING_SEALED_APPENDIX_2026-10-26.md`, and nothing about agenda is used to choose a design.

## Pre-registration

- **Predictions file:** `90_SCOPING_PREDICTIONS_2026-10-26.md`.
  - Written before any graph, packet or prompt was opened. mtime 2026-10-26 10:20:33 +0530.
  - SHA-256 `c751ba632fc1de96c43249272b04cfd1fafd89c3b0c3353d5710dd0e5b43a31d`, unchanged at commit time.
- **Sealed appendix:** its predictions section was written at 10:20:49 (file SHA-256 before the analysis was appended: `fa36acf120b12b05f046ae2d3e337a3585446f79fa6cdabdd3dd7a1ab29f6d6b`). The analysis was appended below it later; the predictions section is byte-identical.
- **First analysis script:** run at 10:24:01, after both prediction files.
- **Caveat (repeated from the predictions file):** I adjudicated these drafts on 2026-10-25. The model-side (G3) predictions are therefore not blind. The graph-side predictions (G1/G2, graph-only answers) are close to blind.

**Codes:**
- **G1:** the graph lacks the true edge.
- **G2:** the edge is in the graph but not in the prompt.
- **G3:** the edge is in the prompt and the model misread it.
- **G4:** the question needs conditions or ordering, not just edges.

## Summary

1. **The graphs mostly contain the true edges.** [verified-live]
   - The program graph has a correct target for 14 of the 15 true call-graph edges. The miss is the `verifyClient` option callback.
   - `call_graph_v1` has 12 of 15.
   - Graph absence (G1) is the main cause on 0 of 6 call-graph questions.
2. **Graph edges almost never reach the model as edges.** [verified-live]
   - 14 of 592 graph/flow evidence items in the 10 dev packets survived packing.
   - The item text never names the edge's other end (`programGraphProvider.ts:224`). It reads `Graph relationship <signal> / Node: <symbol>`, not "A calls B".
   - The true edges reached the prompt as code text or call-site facts instead.
3. **The dominant failure is still the model reading code it has (G3), on 5 of 6 call-graph questions.** [verified-live]
   - The prediction (G3 over G1/G2) is not refuted: G1 is the main cause on 0 of 6 questions and G2 on 1 of 6.
   - Two of my predicted reasons were wrong (details under Part 3).
4. **A graph-only answer would have beaten the delivered answer on these 6 questions.** [verified-live, n=6]
   - Program graph: 2 CORRECT, 4 PARTLY, 0 WRONG. This exactly matches the predicted split; two of the PARTLY reasons differ.
   - `call_graph_v1`: 3 CORRECT, 2 PARTLY, 1 WRONG.
   - Delivered by the product: 0 CORRECT, 3 PARTLY, 3 WRONG.
   - Required-fact recall: 14/15 program graph, 12/15 `call_graph_v1`, 6/15 delivered.
   - The graph-only answers carry false targets that the delivered answers do not (see Part 4).
5. **Control-flow questions need composition, not new facts.** [verified-live, n=17 ranges]
   - All 17 ground-truth line ranges for the 4 dev control-flow questions have at least one extracted fact.
   - 5 of 7 condition-bearing ranges have a `guard_clause`/`parsed_condition` fact.
   - What is missing is ordering by line, joining across functions, and getting that into the prompt. This is G4 for all 4 questions. Two of them also had the key unit packed away (G2).

## Part 1: wiring (how graph data reaches an answer)

**[source] Producers.** Two graphs are built at index time. Neither needs a model.

| Graph | Built from | Read by | Citation |
|---|---|---|---|
| ProgramGraph (`.repoguide/graph/graph.json`) | `call_site`/`calls_method` facts. Each call links by bare lowercased name to up to 3 same-name targets. | `ProgramGraphProvider` (evidence items) and the MCP `get_dependents`/`get_dependencies` tools | `src/graph/programGraphBuilder.ts:115,134,393,412,430,462,541` (`targetIds.slice(0, 3)`); `src/mcp/mcpServer.ts:736,763` (`forceProviderIds: ['symbol_index', 'program_graph']`) |
| `call_graph_v1.json` (CallGraphBuilderV2) | tree-sitter `FileStructure` | `FlowContextProvider` (`flow_trace` items); gate check 6c2 after generation | `src/query/flowContextProvider.ts:157`; `src/query/queryDispatcher.ts:532` (`getCallGraph`), passed to `answerGate.verify` at `:1092`, `:1353`, `:1462` |

**[source] Consumers.** There is no deterministic graph-answer path in the chat or query pipeline.
- Graph data enters an answer only as packed evidence items, or as a post-hoc check (6c2).
- The ProgramGraph item content is `Graph relationship ${signal}\nNode: ${node.symbol}\nType\nFile` (`src/query/programGraphProvider.ts:224`). Only one end of the edge is named.
- The `flow_trace` item carries `Next: <callee>` (`flowContextProvider.ts:157`).

**[verified-live] Planner, from `telemetry.executionPlan` for the 10 dev questions.**
- Query categories (`mapQueryTypeToCategory`, `src/query/executionPlanner.ts:335`):
  - `repository_exploration`: 4 questions.
  - `architectural_reasoning`: 3.
  - `dependency_analysis`: 1 (`ws_cg_1`).
  - `symbol_lookup`: 1.
  - `engineering_decision_support`: 1.
- `program_graph` was among the providers for all 10. This came through intent widening (`executionPlanner.ts:414-420`), not the category.
- `flow_context` was among the providers for 9 of 10. `ws_flow_2` did not have it.
- Provider targets were raw question words, e.g. `["Cache","methods","call","_cull"]` for `dc_cg_1`. So the graph items were mostly neighbours of `Cache`, not of the question's subject.

## Part 2: graph evidence in the packet vs the captured prompt [verified-live]

These are graph and `flow_trace` items. A captured synthesis prompt counts an item as present when its `[id: …]` appears.

| qid | graph/flow items in packet | in prompt | Where the true edge reached the prompt instead |
|---|---|---|---|
| dc_cg_1 | 47 | 0 | `push` unit and `_cull`. The `set`/`add`/`incr` units were packed away (scores 0.45/0.28/0.28). There were no caller items for `_cull`. |
| dc_cg_2 | 64 | 0 | Call fact `core.py:1121 self.incr`. The `Cache.decr` unit (symbol_exact, score 1.00) was packed away; `FanoutCache.decr` and `DjangoCache.decr` were packed. |
| dc_cg_3 | 88 | 0 | The `memoize` unit `core.py:1795-1888` (all three edges in its text) |
| dc_flow_1 | 46 | 0 | Not in the prompt: the `Cache.set` unit (0.70) was packed away |
| dc_flow_2 | 74 | 2 | The `cull` unit `core.py:2101-2154`, plus flow `cull→expire` |
| ws_cg_1 | 5 | 2 | The `close` and `senderOnError` units. The two caller items for `setCloseTimer` were packed away. |
| ws_cg_2 | 77 | 4 | The `handleUpgrade` unit, plus flow `handleUpgrade→shouldHandle` |
| ws_cg_3 | 64 | 4 | The `send` unit `websocket.js:468-498` and the `sendAfterClose` unit |
| ws_flow_1 | 81 | 2 | Not in the prompt: the `WebSocket.close` unit (0.83) was packed away |
| ws_flow_2 | 46 | 0 | `Sender.send` 354-417. `WebSocket.send` was packed away. |
| **Total** | **592** | **14** | |

Agenda aggregate: 13 of 281 graph/flow items reached the prompt.

## Part 3: does the indexed graph contain the true edges?

**[verified-live] Method.**
- Re-cloned diskcache at `ebfa37cd` and ws at `b54ca101` outside the repo.
- Ran only the production extractors and builders: `extractLogicalUnitsFromFile`, `extractFacts`, `analyzeFileStructure`, `ProgramGraphStore.build`, `CallGraphBuilderV2.build`. No model was loaded.

| Repo | Files | Units | Facts | ProgramGraph nodes / edges | call_graph_v1 functions / edges |
|---|---|---|---|---|---|
| diskcache | 36 | 714 | 10,077 | 749 / 8,436 | 680 / 594 |
| ws | 40 | 233 | 5,233 | 272 / 1,690 | 202 / 5,721 |

**[verified-live] Fidelity check.** Every graph item in the retained packets names a symbol present in the rebuilt program graph: 290 of 290 for diskcache and 244 of 244 for ws. The rebuild reproduces the callers seen in the retained ws packet: `setCloseTimer` is called by `close` and `senderOnError`, plus the containing class node `WebSocket`.

**Edge-level results.**
- A true edge counts as **found** when the call site's unit has an outbound call edge to the correct definition.
- **Precision** is correct distinct targets over all distinct same-name targets emitted at the true call sites.
- A subclass override (`JSONDisk.put` for `self._disk.put`) is counted as acceptable, not false.

Call-graph edges (15 true edges, one per required fact):

| Repo | ProgramGraph recall | ProgramGraph target precision | call_graph_v1 recall | call_graph_v1 target precision |
|---|---|---|---|---|
| diskcache (8 edges) | 8/8 (3 of them attributed to the outer `memoize`, since nested functions have no node) | 8/14 | 7/8 (`wrapper→self.get` unresolved) | 7/7 |
| ws (7 edges) | 6/7 (`verifyClient` absent) | 6/6 | 5/7 (`verifyClient` absent; `this._sender.send` resolved to `WebSocket.send` itself) | 5/6 |

Control-flow edges (9 non-builtin edges):

| Repo | ProgramGraph recall | precision | call_graph_v1 recall | precision |
|---|---|---|---|---|
| diskcache (6) | 6/6 | 8/11 | 6/6 | 6/6 |
| ws (3, n<5) | 3/3 | 3/4 | 1/3 | 1/3 |

**[verified-live] False targets seen, by mechanism:**
- **ProgramGraph: same-name over-linking, up to 3 per call.** Causes:
  - `self.incr` in `Cache.decr` links to `Cache.incr`, `DjangoCache.incr` and `FanoutCache.incr`.
  - `self.get` in `memoize` links to `Cache.get`, `Disk.get` and `JSONDisk.get`.
  - `self.expire` in `cull` links to 3 classes.
  - [source] `programGraphBuilder.ts:115` and siblings link every target in `symbolCache.get(name)` up to `slice(0, 3)`, with no receiver or class check.
- **ProgramGraph: no nested-function nodes.** There are 0 nodes named `wrapper` or `__cache_key__`, so calls inside memoize's inner `wrapper` are attributed to `memoize`.
- **Both graphs: constructor calls resolve to a same-named member.**
  - `new Error(...)` (`websocket.js:470`) resolves to the `get error()` getter on `ErrorEvent` (`event-target.js:125`).
  - `call_graph_v1` also resolves `new Set()` (`websocket-server.js:283`) to a `set` function in `websocket.js`.
- **call_graph_v1: `this.<obj>.<method>` resolves to the enclosing class's own method.**
  - `this._sender.send` resolves to `WebSocket.send`, and `this._sender.close` to `WebSocket.close`. Both are self-loops.
  - [source] `resolveContainerPattern` matches only the Python `self.` prefix (`src/comprehension/callGraph/edgeResolver.ts:144-146`). The call then falls to `resolveSameFile` with the stripped name (`:106-111`), which accepts the single same-file `send`/`close` (`:174-185`).
  - Diskcache's `self._disk.put` resolves correctly. I infer, without having traced it, that this is because `'_disk'.split('_')[0]` is the empty string, which `includes()` always matches (`:160-162`).
- **call_graph_v1: a call to the `func` parameter resolves to a test function.** `func(*args, **kwargs)` (`core.py:1875`) resolves to `tests/test_djangocache.py::BaseCacheTests.func`.
- **Note against #52.** On these edges `call_graph_v1` resolved 12 of 15. This is a selected subset of call sites and is not comparable to #52's whole-repo 14-18%. It also shows that `call_graph_v1` does guess wrongly in one pattern (the self-loop), which qualifies #52's "silently dropped, not guessed at".

**Classification, actual vs predicted (dev, 10 questions):**

| qid | Predicted | Actual | Evidence |
|---|---|---|---|
| dc_cg_1 | G3 | **G2** | All 4 edges are in both graphs. No `_cull` caller items were emitted; the targets were `Cache` words. Only `push` reached the prompt. |
| dc_cg_2 | G3 | G3 (with G2 element) | True call fact in the prompt. The right `Cache.decr` unit was packed away while same-name units were packed. |
| dc_cg_3 | G1 | **G3** (with G1 element) | The `memoize` unit text with all three calls is in the prompt. The program graph lacks the nested callers. |
| ws_cg_1 | G3 | G3 | Both units in the prompt |
| ws_cg_2 | G3 | G3 (G1 for the `verifyClient` edge only) | The unit is in the prompt |
| ws_cg_3 | G1 | **G3** | Both units in the prompt. The program graph resolves `this._sender.send` correctly; only `call_graph_v1` mis-resolves it. |
| dc_flow_1 | G4 | G4 + G2 | The `Cache.set` unit was packed away |
| dc_flow_2 | G4 | G4 | The unit is in the prompt; it needs the batch constant and the policy condition |
| ws_flow_1 | G4 | G4 + G2 | The `WebSocket.close` unit was packed away |
| ws_flow_2 | G4 | G4 | Cross-function condition |

- **Dominant cause on the 6 dev call-graph questions:** G1 0, G2 1, G3 5. The prediction was G1 2, G3 4.
- **Control flow:** G4 on 4 of 4 (n<5), 2 of them with G2.
- **Refutation condition:** not met. True edges are missing from the graph for 0 questions (the threshold was 3 or more), and in the graph but absent from the prompt for 1 (threshold 3 or more).
- **Wrong predicted reasons:**
  - `dc_cg_3` and `ws_cg_3` were G3, not G1. The graphs were better than I expected.
  - `dc_cg_1` was G2, not G3. Provider targeting was worse than I expected.

Agenda aggregate: of 5 questions, 2 classed G3, 2 G4 (1 with packing loss) and 1 CORRECT when delivered. Detail is in the sealed appendix. No graph rebuild was done for agenda.

## Part 4: what would a graph-only answer score?

A graph-only answer lists the graph's callers or callees of the question's subject, as `get_dependents`/`get_dependencies` would. It is scored with the frozen rubric (`eval_data/benchmark/manifest.json`). Required facts are counted as present when the edge is named, the same leniency as the 2026-10-25 adjudication.

| qid | ProgramGraph answer | Score | call_graph_v1 answer | Score | Delivered (2026-10-25) |
|---|---|---|---|---|---|
| dc_cg_1 | set, add, incr, push | CORRECT 4/4 | set, add, incr ×2 lines, push | CORRECT 4/4 | WRONG 2/4 |
| dc_cg_2 | incr in Cache, DjangoCache, FanoutCache | PARTLY 1/1, 2 false targets | Cache.incr | CORRECT 1/1 | WRONG 0/1 |
| dc_cg_3 | (as `memoize`) full_name, args_to_key, get ×3 classes, set ×3 classes | PARTLY 3/3, 4 false targets, wrong caller | __cache_key__→args_to_key, set; get unresolved; `func` → a test function | PARTLY 2/3 | PARTLY 2/3 |
| ws_cg_1 | close, senderOnError (+ class node WebSocket) | CORRECT 2/2 | close, senderOnError | CORRECT 2/2 | WRONG 0/2 |
| ws_cg_2 | shouldHandle, completeUpgrade, + 9 others unordered (3 false) | PARTLY 2/3 | shouldHandle, completeUpgrade, + 5 others (1 false) | PARTLY 2/3 | PARTLY 1/3 |
| ws_cg_3 | Sender.send, sendAfterClose, `error` getter (false) | PARTLY 2/2 + 1 false | WebSocket.send (self, false), sendAfterClose, `error` getter (false) | WRONG 1/2 | PARTLY 1/2 |
| **Total (n=6)** | | **2 C / 4 P / 0 W; 14/15 facts** | | **3 C / 2 P / 1 W; 12/15 facts** | **0 C / 3 P / 3 W; 6/15 facts** |

The ProgramGraph split matches the prediction (2 CORRECT, 4 PARTLY). Its `ws_cg_3` PARTLY comes from the `new Error` false edge, not from the predicted `_sender.send` collision.

Graph-only answers cannot carry conditions:
- `ws_cg_1`: "when the socket was OPEN".
- `ws_cg_3`: OPEN vs not.
- `dc_cg_3`: "only when expire is None or > 0".

They score as well as they do only because the adjudication counted a fact present when the edge was named.

**Where a deterministic answer would be wrong or silent** [verified-live on these 6 questions]:
- **Option callbacks** (`this.options.verifyClient(...)`): silent in both graphs. The honest output is "a configured callback is invoked here; its target cannot be determined statically".
- **Same-name methods on other classes** (program graph): `decr→incr` across 3 classes. The honest output is either "Cache.incr (same class; other `incr` definitions exist on DjangoCache, FanoutCache)" or the single same-class target. A bare list of three is wrong.
- **Attribute calls on another object** (`call_graph_v1`): self-loop. A confident wrong answer, which is worse than silence.
- **Constructors** (`new Error`, `new Set`): false edges to same-named members, in both graphs.
- **Nested functions** (program graph): the caller is attributed to the outer function.
- **Tie to #89 [ledger]:** a graph answer can say "no static caller found", but must never say "nothing calls X". The `verifyClient` case shows graph absence is not code absence. A deterministic path would not fix #89's abstain-vs-absent problem, and would make it worse if graph absence were reported as fact. #89 is unchanged by this evidence.

**Control-flow on paper** [verified-live for fact presence, Unknown / not measured for any composed answer]:
- **What the 4 dev control-flow answers need:**
  - the call path in source order;
  - the guarding condition on each step;
  - the constants (batch of 10; threshold 1024);
  - for `ws_flow_2`, a condition in a second function (`Sender.send`'s `no_context_takeover` guard).
- **Fact presence at the 17 ground-truth line ranges:**
  - Every range has at least one fact.
  - 5 of 7 condition-bearing ranges have a `guard_clause` or `parsed_condition` fact (TS/JS/Python only, `src/indexing/factExtractor.ts:416`). The two misses are `if rows:` (`core.py:803`) and the still-open check inside the `setCloseTimer` callback.
  - `1024` exists as an `assignment` fact. The batch size `10` exists only as a call argument (`sql(select_filename, (10,))`), not as a value fact.
- **What a composer would need:**
  - order call-site and condition facts by line within a function;
  - attach each call to its nearest enclosing condition;
  - follow one resolved edge into the callee for cross-function conditions.
- `flowContextBuilder` already builds traces from `call_graph_v1`, but its items rarely survive packing (Part 2) and carry no conditions.
- Whether a composed trace would score better is not measured.

## Part 5: options, ranked

| Rank | Option | What the evidence says | Effort | Risk | Biggest unknown | Smallest measurement |
|---|---|---|---|---|---|---|
| 1 | **(a) Graph-routed answers or injected edges** for "what calls X / what does X call": resolve the subject symbol, and either answer from the graph with `file:line` or put explicit `A calls B (file:line)` lines into the prompt. Needs (b)'s precision fixes as a prerequisite. | On n=6, a graph-only list scored 2-3 CORRECT vs 0 delivered, with 12-14/15 facts vs 6/15. Edges are present (Part 3) but never reach the model as edges (Part 2: 14/592; one-ended item text). | Medium: subject-symbol parsing (targets are raw question words today), routing, an answer template, abstention wording. | False targets (10 of 32 emitted on these questions from the program graph); confident self-loops from `call_graph_v1`; the #89 absence trap. | Whether real users' call-graph questions parse to one subject symbol, and whether the 7B uses explicit edge lines better than the code it already misreads. | No model: score graph-only answers on a fresh pre-registered set of call-graph questions on the dev repos. With a model: replay the 6 retained dev prompts with an edge block added (6 calls). |
| 2 | **(c) Stronger model:** the 14B re-run of the frozen 54, already the queued next step in #1/#90 [ledger]. Not duplicated here. | G3 is dominant (5/6), so it targets the measured cause. | Low (one run). | It cannot be the product fix: small local models are the primary target, and bigger backends must be additive, never load-bearing. | Whether 14B fixes misreads or only reduces them. | The queued 54-question re-run with `--model`. |
| 3 | **(b) Extraction fixes alone:** class-scoped `self.`/`this.` resolution in ProgramGraphBuilder; a `this.` container pattern in `edgeResolver.ts`; no constructor-to-member links; nested-function units. | Real bugs (Part 3), but on this sample they change almost no delivered answer, because edges do not reach the model. | Low-medium per bug. | Low. | How much they move graph precision repo-wide. | Edge precision on a larger sampled set of call sites. No model. |
| 4 | **(d) Nothing:** keep the gate as the safety net. | Checks 3b/6c/6c2 caught fabrications in 5 of 14 wrong/partly drafts [ledger #90]. | None. | The 15 call-graph and control-flow questions (1 correct) stay as they are. | n/a | n/a |

**Control flow:** none of (a)-(c) addresses G4 alone. A condition-aware trace composer is the design gap. It is not ranked as a near-term option, since its value is Unknown / not measured.

## Reproduction and cleanup

The analysis scripts were scratch files outside the repo. They read the retained gz artifacts and the rebuilt graphs, and they are summarised here rather than kept. The clones and scratch files were deleted after the analysis.
