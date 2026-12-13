# Pre-registration: `relations` answerer in the product path (T-021)

**Written and committed before the answerer code exists and before any evaluation run.** After this commit, the question sets, the scoring rules, the pass bars and the hand-written expected states are not changed. If a scorer or harness bug is found, its fix and effect are reported as a deviation in `docs/tasks/T-021-answerer-contract-relations.report.md`, with the numbers before and after.

- **Task:** `docs/tasks/T-021-answerer-contract-relations.md`.
- **Design:** ADR-001 (routing, `AnswererResult`), ADR-006 (labels, typed abstention), ADR-007 (template opening); FIRST_RELEASE_DESIGN B3.
- **Baseline:** the 2026-11-01 measurement (commit `909272c0`, `docs/engineering-log/14B_GRAPHONLY_RESULTS_2026-10-31.md`, ledger #90): 19/8/1/0 of 28 (CORRECT/PARTLY/WRONG/ABSTAINED, symbol-only view, frozen template); shapefix variant 20/7/1/0; 0 false claims in the audit.

## 1. What the product will do (fixed here so the evaluation tests a stated behaviour)

- **Route.**
  - `ExecutionPlanner.plan` classifies a free-text question (mode `answer`; the evidence-only modes ignore the route) as **Q2 relations** when `isCallGraphQuestion(question)` is true (`src/query/callEdgeFacts.ts`, unchanged).
  - This happens **before** LLM planning and model intent classification, so a Q2 question makes no model call at any step.
  - Every other question keeps today's path.
- **Answer.** The `relations` answerer (`src/answerers/`) uses:
  - the existing builder (`resolveSubjects`, `describeSubject`, `buildCallEdgeFactsItem`, moved from `src/query/callEdgeFacts.ts`);
  - the 2026-11-01 template rules from `scripts/graph_only_answers.js`, moved into `src/answerers/` (the script then calls them): question shape (callers, callees, negative "Does X call Y?"), section selection, the "Cannot determine statically: …" line, and the negative Yes/No/Cannot-determine rule.
  - **One deliberate change from the frozen template:** the post-hoc `shapefix` rule of 2026-11-01. A "Does X call …?" question whose X resolves to no indexed definition is answered as a callers question. It was found and reported then; adopting it is decided here, before building.
- **Statuses** (ADR-001 `AnswerStatus`):

| Status | When |
|---|---|
| `complete` | One subject, at least one resolved edge, no unresolved site, no lower-confidence edge |
| `partial` | Resolved, with unresolved sites, lower-confidence edges, or names in the question that resolved to nothing |
| `ambiguous_subject` | A bare name defined more than once, not narrowed by a `Class.`/file qualifier. Each definition is answered up to the builder's 4; the others are listed |
| `not_found` | No definition resolves, and no name the question uses as a subject occurs in the indexed code. Similar definitions are listed as candidates (same name case-insensitively, edit distance ≤ 2, or a qualified name whose last part matches); at most 5; never answered about |
| `cannot_determine` | No definition resolves, a subject name occurs in the code but is not an indexed function, method or class, and the question asks about calls. Also a negative question whose X has unresolved sites naming Y |
| `not_applicable` | No subject name at all; or the only names occur in the code but are not definitions, and the question asks only where something is "used". **Re-routed once to today's open path** |
| `not_indexed` | No program graph is loaded |

- **Text.**
  - First line: "Computed from your code's call graph (no model used)".
  - Then a plain opening naming the resolved subject and the counts.
  - Then the 2026-11-01 template lines (edges with `file:line` and basis, unresolved sites, "Cannot determine statically" when it applies).
  - Then a coverage line.
  - No "✓ checked" badge and no new trust badge.
- **Gate.** The answer passes through `AnswerGate` like every answer (freeze: "AnswerGate is mandatory"), with the answerer result in the packet as one `computed_answer` item. What the gate does to these answers is measured and reported.
- **MCP.**
  - `ask_repoguide` goes through the same dispatcher and returns the same text, plus the `AnswerRoute` and the answerer status and coverage.
  - `get_dependents` and `get_dependencies` add the same answerer result for that symbol, alongside their existing fields.

## 2. Primary set: the 28 stage-2 questions

- **Questions:** `eval_data/benchmark_stage2/questions_{diskcache,ws,tinydb}.json` (8 + 8 + 12), unchanged. Ground truth: `ground_truth_*.json`. Keys: `scripts/data/stage2_scoring_keys.json`.
- **Repos:**
  - diskcache `ebfa37cd`, ws `b54ca101`, tinydb `edff96ae`;
  - fresh clones, indexed with the current code in model-free mode (T-019) with the network blocked, before the answerer is built.
- **Product path (not the old script):**
  - The MCP server (`out/mcp/mcpServer.js <clone>`) is started per repo over stdio. Each question is sent as `ask_repoguide`, and its returned `answer` is scored.
  - The server process runs with `fetch` and outbound TCP connections blocked and counted (a preload, as in T-019).
  - **Requirement:** 0 attempts over all 28. Any attempt fails the "no model call" requirement, whatever the score.
- **Scorer:** `scripts/score_stage2_mechanical.js` `scoreAnswer(qid, answer, { assertsEdges })`, unchanged.
  - `assertsEdges` is true when the answer lists at least one resolved edge.
  - **Primary view: symbol-only** (`verdictLoose`), as in 2026-11-01. Strict (`verdict`) is also reported.
  - The `contradiction` flag comes from the false-claim audit below.
- **False claim.** The task file says "a caller or callee not in the ground truth". The ground truth lists required facts, not complete caller lists, and its scope rule says a caller found only in tests/examples/bench is "neither required nor wrong". So, as in the audited 2026-11-01 rule, a false claim is any of:
  - (a) a listed resolved caller or callee edge, at any confidence label, whose call site does not call that definition at the pinned sha: wrong target class or function, a caller that does not contain the call, or no call on the cited line;
  - (b) a Yes/No answer to a negative question that contradicts the ground truth;
  - (c) a statement that a symbol has no callers, is never called, is unused or is dead code.

  Lines labelled as unresolved or possible callers ("receiver type unknown") are not edge claims.
- **Audit:**
  - **Mechanical:** for every cited edge site in all 28 answers, the callee's name is on the cited line or the next one.
  - **Human:** every distinct edge line in all 28 answers is read at the call site and at the callee's definition (2026-11-01 audited the CORRECT answers' edges in full and read the rest). Every Yes/No answer is checked against the ground truth.
  - Every false claim is listed by name.
- **Pass bar:** at least **19 of 28 CORRECT** (symbol-only) **and 0 false claims** **and 0 network attempts**.
- **Reported:**
  - CORRECT / PARTLY / WRONG / ABSTAINED, pooled and per repo, both views, with denominators;
  - per question, next to the 2026-11-01 frozen and shapefix verdicts;
  - every difference explained (index rebuilt since; T-005 repo-relative ids; T-019 model-free index; the gate; the added opening and coverage lines).

## 3. Route regression: 20 non-relation questions

- **Selection:**
  - **Pool:** the frozen benchmark's dev repos (`eval_data/benchmark/questions_{diskcache,ws}.json`; `agenda` is sealed), minus the 6 `call_graph` questions, leaving 30.
  - **Order:** `sha256("T-021-regress|" + id)`, first 20.
  - **The 20:** `dc_br_3`, `ws_loc_2`, `ws_num_4`, `ws_flow_2`, `dc_hyp_2`, `ws_num_2`, `dc_num_2`, `dc_num_4`, `dc_br_2`, `dc_br_1`, `dc_flow_2`, `ws_br_2`, `dc_loc_2`, `ws_br_3`, `ws_br_1`, `dc_num_3`, `dc_loc_1`, `dc_hyp_1`, `dc_br_4`, `ws_loc_3`.
  - **Note:** `ws_loc_2` ("Where is the GUID … defined, and where is it used?") already matches `isCallGraphQuestion`. `GUID` occurs in the code but is not a definition, so under §1 it is `not_applicable` and is expected to keep today's route and prompt.
- **Before and after:**
  - **Before:** the compiled `out/` of `bff6552d` (saved before any change).
  - **After:** the build with the answerer. Same indexes (§2).
  - Both run in-process through `QueryDispatcher.query` with the network blocked.
  - A blocked network makes the model-backed steps (LLM planning, model intent classification) take their existing fallbacks in both builds alike. This tests the deterministic part of routing, not the model's planning choices. That limit is stated in the report.
  - The packed prompt is the message list handed to synthesis, captured at `buildEvidenceMessages`. Synthesis then fails on the blocked network; the comparison stops there.
- **Compared per question:**
  - the route: `ExecutionPlan` `evidencePlan.queryType`, `category`, `strategy.name`, `retrievalPlan.providerIds` and `targetSymbols`, plus whether an answerer route was taken;
  - the packed prompt, byte for byte.
- **Noise:** "before" is run twice. A question whose prompt differs between the two before-runs is reported as nondeterministic and compared on route only.
- **#125:** both builds already contain the T-005 packing change, so #125 is not a source of difference here. Any difference comes from this task.
- **Pass bar:** **20 of 20** same route and same prompt (or route only, for nondeterministic ones). Every difference is listed with its cause.

## 4. Ambiguity and unknown-symbol cases (12, written by hand)

Expected states are taken from reading the pinned indexes' definitions (listed after each case), before the answerer exists. They are run through the same MCP path. **Pass:** the returned status equals the expected one on 12 of 12, and every `not_found` case lists its expected candidates.

| # | Repo | Question | Expected status | Basis |
|---|---|---|---|---|
| H1 | diskcache | What calls get? | `ambiguous_subject` | 6 definitions: `Disk.get`, `JSONDisk.get`, `Cache.get`, `DjangoCache.get`, `FanoutCache.get`, `Averager.get` |
| H2 | diskcache | What calls Cache.get? | `complete` or `partial`, subject `Cache.get` | qualifier narrows to 1 |
| H3 | diskcache | Who calls set? | `ambiguous_subject` | 3: `Cache.set`, `DjangoCache.set`, `FanoutCache.set` |
| H4 | ws | What calls close? | `ambiguous_subject` | 3: `Sender.close`, `WebSocketServer.close`, `WebSocket.close` |
| H5 | ws | What calls close in websocket-server.js? | `complete` or `partial`, subject `WebSocketServer.close` | file qualifier |
| H6 | ws | What calls emitClose? | `ambiguous_subject` | 3: `stream.js`, `websocket-server.js`, `WebSocket.emitClose` |
| H7 | diskcache | What calls frobnicate_widget? | `not_found`, no candidates | no such name |
| H8 | tinydb | What calls Tabel.insert? | `not_found`, candidates include `Table.insert` | qualifier `Tabel` matches nothing; `insert` is `Table.insert` only |
| H9 | ws | What does parse_the_moon call? | `not_found` | no such name |
| H10 | ws | Where is the GUID used? | `not_applicable` (re-routed to the open path) | `GUID` occurs in `lib/websocket-server.js` (destructured from `./constants`); not a definition |
| H11 | diskcache | What calls recompute? | `cannot_determine` | `recompute` is a nested function in `memoize_stampede`: in the code, not a graph definition |
| H12 | tinydb | Which functions call? | `not_applicable` | no subject name |

## 5. Latency

- **Repo:** axios (`C:/Projects/test-corpora/axios`, `cb4fd74`; 71.7k tracked text lines, 38.3k JS/TS, as measured in T-020), indexed model-free.
- **Measure:** a Q2 `ask_repoguide` round trip through the MCP server.
  - **Cold:** the first question after server start.
  - **Warm:** the median of the next 5 questions.
- **Reference:** P1 asks under 2 s for answerer answers. Reported, no pass bar here.

## 6. No-model test

A unit test runs a Q2 question through `QueryDispatcher.query` (and the MCP token path) with `fetch` and socket connect replaced by throwing, counting stubs. It asserts:
- a relations answer is returned;
- 0 attempts;
- the synthesizer is never called.
