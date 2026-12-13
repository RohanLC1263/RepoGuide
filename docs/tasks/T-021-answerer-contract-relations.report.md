# T-021 report: answerer contract and the `relations` answerer

**Result.**
- **The 28 stage-2 questions through the product path** (the real MCP server, `ask_repoguide`, network blocked): **20 CORRECT / 7 PARTLY / 1 WRONG / 0 ABSTAINED** symbol-only, 17 / 10 / 1 / 0 strict [verified-live]. The pass bar was ≥ 19 CORRECT. This matches the 2026-11-01 shapefix variant on every question, and is one CORRECT more than the frozen 19 / 8 / 1 / 0 (`s2_dc_1`).
- **False claims: 0.**
  - 49 distinct resolved edges (56 call sites) were all read by hand and checked mechanically; all are correct.
  - The 6 negative-question "No:" verdicts all match the key.
  - No answer says "no callers", "never called", "unused" or "dead code".
- **No model:** 0 network attempts across the 28 answers (fetch and outbound TCP refused and counted by a preload). A unit test drives the real dispatcher and asserts no fetch, no socket and no synthesizer call.
- **Route regression:** 20 / 20 same final route, and 20 / 20 byte-identical packed prompts, against a clean build of the pre-change source (deviation D1 explains the baseline).
- **Hand cases:** 12 / 12 got the expected status, subject and candidates.
- **Latency on axios:**
  - cold first answer: 30-38 ms;
  - warm median: 7-11 ms;
  - server start to ready: 1.7-1.9 s.

Labels: [verified-live] = measured in this task; [source] = read in code; [ledger] = from `docs/ISSUE_LEDGER.md`.

## 1. What was done

**The answerer contract** (`src/answerers/answererTypes.ts`):
- `AnswerRoute`, `AnswerStatus` and `AnswererResult`, as ADR-001 §3 defines them. Every file id is repo-relative.
- Small additions:
  - `AnswerRoute.ruleId` and `rerouted`;
  - `ComputedFact.direction` and `subject`;
  - `UnresolvedSite`, for the call sites whose target is unknown.

**The `relations` answerer** (`src/answerers/relations/`):
- **`callEdgeFacts.ts`:** the stage-2 edge builder, moved from `src/query/` with `git mv`. Its content is unchanged.
- **`relationsTemplate.ts`:** the 2026-11-01 template rules, ported from `scripts/graph_only_answers.js`. These are the question shape, the section choice, the "Cannot determine statically" line, the negative Yes/No rule and the shapefix rule. No second call-graph implementation was written.
  - The script now calls this module and adds only its heading line.
  - **Parity check:** the old script on the pre-change build and the new script on the new build gave byte-identical answers and scores, for all 34 questions in both variants, on the same fresh indexes [verified-live].
- **`relationsAnswerer.ts`:** `answerRelations(question, stores)` returns `{result, text}`.
  - **Facts and unresolved sites** are read back from the builder's own E- and U-lines, so the text and the facts cannot disagree.
  - **Statuses** (pre-registered in §1):
    - `complete`;
    - `partial`;
    - `ambiguous_subject`: every definition is a candidate, up to 4 are answered, the others are named, and `subject` is `null`;
    - `not_found`: up to 5 similar names (same last part of a dotted name, case-insensitive, or edit distance ≤ 2), listed but never answered about;
    - `cannot_determine`: the name is in the code but is not a function, method or class;
    - `not_applicable`;
    - `not_indexed`.
  - **Text:**
    - the label "Computed from your code's call graph (no model used).";
    - an opening that names the subject and its file:line, then the counts;
    - the template lines;
    - "Coverage: …", stating the indexed file count, the graph build time and the HEAD sha. The sha is read from `.git` directly; no process is spawned.

**Routing:**
- **Planner:** `ExecutionPlanner.plan` calls `classifyAnswerRoute` (`answerers/answerRoute.ts`, rules only) first, for `mode: 'answer'`.
  - A call-graph question gets `answerRoute` (Q2 / answerer / relations).
  - Its evidence plan comes from the regex planner with `allowLLMPlanning: false`, so neither the 7B planner nor the 3B intent call runs.
- **Strategy name:** `PlanningStrategyName` `deterministic` is documented as "regex planning", not "no model" (minimum change, not renamed).
- **Dispatcher:** `QueryDispatcher.runAnswererRoute` handles a routed question.
  - `computeRelations` produces the result, which becomes a `computed_answer` packet item (`answerers/computedAnswerPacket.ts`).
  - `AnswerGate.verify` runs on the text, so the gate stays mandatory.
  - A gateStatus token is emitted with `computedBy`, `route` and the answerer summary.
  - History and evidence export are kept. There is no mentor append and no confidence level.
- **`not_applicable`:** the dispatcher re-plans once with `answerRouting: false`. That produces the plan the question got before T-021, and the open path runs with `route.rerouted = true`.

**MCP:**
- `ask_repoguide` returns `answer_route`: the `AnswerRoute`, plus the answerer's status, subject, candidates, coverage and snapshot. Its description now says call-graph questions are answered without a model.
- `get_dependents` and `get_dependencies` keep their fields and add `relations`: the same `AnswererResult` that "What calls X?" / "What does X call?" gets through `computeRelations`.

**Chat chip:**
- `deriveGateChipInfo` shows "Computed (no model)" for a computed answer that was not blocked, with a neutral style.
- There is no "✓ checked" badge, no "Verified" and no new trust badge.

**Gate:** check 6d (evidence volume) is not applicable to a packet that holds a `computed_answer` item (deviation D3).

**`ProgramGraphStore`:** gained two read-only accessors, `getAllNodes()` and `getBuiltAt()`.

**Docs:**
- `README.md`: a new section, and one line in the MCP guidance.
- `docs/ARCHITECTURE_AS_BUILT.md` §4.1, §4.3 and §5.1. This includes a correction to its "no model" claim for the MCP lookup tools; see #140.
- Ledger: notes on #90, #100, #102, #103 and #111; new rows #139-#141. #125 is untouched.

## 2. The 28 questions through the product path [verified-live]

**Setup** (pre-registered §2):
- Fresh clones of ws, python-diskcache and tinydb at the pinned SHAs, each indexed model-free with the T-019 harness (0 network attempts while indexing).
- One MCP server per repo (`out/mcp/mcpServer.js`) over stdio, with a preload that refuses and counts every fetch and outbound TCP connection.
- The scorer `scripts/score_stage2_mechanical.js` is unchanged. `assertsEdges` is true when the answer lists at least one resolved edge.

| Question | Status | Gate | Frozen 2026-11-01 (sym / strict) | Shapefix (sym / strict) | **Product** (sym / strict) | Run 1 (sym) |
|---|---|---|---|---|---|---|
| `s2_dc_1` | partial | pass | P / A | C / C | **C / C** | C |
| `s2_dc_2` | partial | pass | P / P | P / P | P / P | P |
| `s2_dc_3` | partial | pass | P / P | P / P | P / P | P |
| `s2_dc_4` | ambiguous_subject | revise | C / C | C / C | C / C | C |
| `s2_dc_5` | partial | pass | C / C | C / C | C / C | C |
| `s2_dc_6` | partial | pass | C / P | C / P | C / P | C |
| `s2_dc_7` | complete | pass | C / C | C / C | C / C | C |
| `s2_dc_8` | complete | pass | C / C | C / C | C / C | C |
| `s2_ws_1` | ambiguous_subject | pass | P / P | P / P | P / P | P |
| `s2_ws_2` | complete | pass | C / C | C / C | C / C | C |
| `s2_ws_3` | complete | pass | P / P | P / P | P / P | P |
| `s2_ws_4` | complete | pass | P / P | P / P | P / P | P |
| `s2_ws_5` | partial | pass | P / P | P / P | P / P | P |
| `s2_ws_6` | partial | pass | W / W | W / W | W / W | A |
| `s2_ws_7` | partial | pass | C / C | C / C | C / C | C |
| `s2_ws_8` | complete | pass | C / C | C / C | C / C | C |
| `s2_td_1` | complete | pass | C / C | C / C | C / C | C |
| `s2_td_2` | complete | pass | C / C | C / C | C / C | C |
| `s2_td_3` | complete | pass | C / C | C / C | C / C | C |
| `s2_td_4` | complete | pass | C / C | C / C | C / C | C |
| `s2_td_5` | complete | pass | C / C | C / C | C / C | C |
| `s2_td_6` | partial | pass | C / P | C / P | C / P | C |
| `s2_td_7` | partial | pass | C / C | C / C | C / C | C |
| `s2_td_8` | ambiguous_subject | revise | C / P | C / P | C / P | C |
| `s2_td_9` | partial | pass | P / P | P / P | P / P | P |
| `s2_td_10` | complete | pass | C / C | C / C | C / C | C |
| `s2_td_11` | complete | pass | C / C | C / C | C / C | C |
| `s2_td_12` | complete | pass | C / C | C / C | C / C | C |

**Totals.**
- Product: 20 / 7 / 1 / 0 symbol-only and 17 / 10 / 1 / 0 strict, of 28.
- Frozen 2026-11-01: 19 / 8 / 1 / 0 and 16 / 10 / 1 / 1.
- Run 1 (deviation D4): 20 / 7 / 0 / 1.
- Run 3, after the `subject: null` fix: byte-identical to run 2 on all 40 answers (28 questions plus 12 hand cases).

**False claims, by name: none.**
- **(a) Listed resolved edges:** 49 distinct edges, 56 call sites.
  - Mechanically, the callee's name is on the call-site line at all 56 sites.
  - I read every edge by hand: 42 self-method, same-file or import edges, each matching the named definition.
  - The 7 lower-confidence edges were checked in the source:
    - `DjangoCache._cache` is a `FanoutCache` (`djangocache.py:31`);
    - `djangocache.py:13` imports `args_to_key` from `.core`;
    - the `cache` in both test workers is a `diskcache.Cache`;
    - `WebSocket._sender` is a `Sender`.
- **(b) Yes/No verdicts:** six answers start "No: no static call from … was found", on `s2_dc_7`, `s2_dc_8`, `s2_ws_7`, `s2_ws_8`, `s2_td_11` and `s2_td_12`. All match the key.
- **(c) Dead-code wording:** 0 of 28.
- The 2026-11-01 audit counted 63 edge lines and 100 sites, per answer. This count is of distinct edges across answers, so the two numbers are not comparable one to one.

**Why the product differs from 2026-11-01.**
- **`s2_dc_1` is the only change.** It went from PARTLY to CORRECT through the shapefix rule ("Does anything call X besides Y?" read as a callers question). The pre-registration put that rule in the product.
- **T-005 and T-019 changed nothing here.** They re-keyed ids to repo-relative and introduced the model-free index, but the old script on the pre-change build, over the same fresh model-free indexes, gives exactly the 2026-11-01 numbers (frozen 19 / 8 / 1 / 0 and 16 / 10 / 1 / 1; shapefix 20 / 7 / 1 / 0). The product's edge and unresolved lines are identical to that script's for all 28.

**Wording problems seen (not false claims).**
- **`s2_ws_6` is still WRONG** (#103). The graph has no resolved callee for `abortHandshake`. The answerer's new opening, "makes resolved calls to 0 functions", reads even more like "calls nothing". It was not reworded, because rewording after seeing the score would be post-hoc tuning.
- **`s2_td_11`** says "from Table.get, Table.get, Table.get, Table.get" (the 2026-11-01 template does the same).

**Gate effects** (the gate was kept, as pre-registered, and its effects measured).
- **Run 2: 26 pass and 2 revise.**
  - In both revised answers (`s2_dc_4`, `s2_td_8`), the gate prepends a **false** "could not confirm every citation" caveat ahead of the label.
  - Lines such as `E12 CALLS caller DjangoCache.incr (diskcache/djangocache.py:251) -> callee FanoutCache.incr (diskcache/fanout.py:192)` cite two files. The check paired "DjangoCache" with `fanout.py`.
  - Every citation in both answers is correct. Ledger #139; not changed in this task.
  - So 26 of 28 answers start with the label, and 2 start with that caveat.
- **Run 1: 5 revise.** See deviation D4.

## 3. No model call for a relations answer

- **Unit test:** "no model is called for a relations answer: no fetch, no socket, no synthesis; the MCP token path gets the answer and the route", in `src/test/answerers/relationsAnswerer.test.ts`.
  - It builds a real `ExecutionPlanner` and `QueryDispatcher` over a graph from the real extractors.
  - It replaces `fetch` and `net.Socket.prototype.connect` with recorders, patches `EvidenceAnswerSynthesizer.prototype.synthesize` to count calls, and drives `processAskRepoguideTokens(dispatcher.query(...))` for a complete, a partial and an ambiguous question.
  - It asserts 0 attempts and 0 synthesis calls, label-first answers, the route fields, the chip label, and that `computeRelations` with the typed question returns the same result as the chat route.
- **Live:** 0 network attempts across the 28 MCP answers and the 10 hand cases routed to the answerer.
- **H10 and H12** re-routed to the open path (the server log shows 2 "not applicable; re-routing" lines). They then made 5 model attempts each, which the preload refused. Those are open-path answers, not relations answers.
- **MCP lookup tools:** `get_dependents` and `get_dependencies` each make 1 `/api/generate` attempt, from their existing retrieval (`retrieveRawEvidence` plans with `allowLLMPlanning: true`, 3B intent). This predates T-021. The new `relations` field is computed without a model. Ledger #140; the as-built doc is corrected.

## 4. Route regression: 20 non-relation questions [verified-live]

**Setup** (pre-registered §3):
- The same 20 questions and the same indexes.
- The real MCP server per repo, with a preload that blocks the network, wraps `ExecutionPlanner.prototype.plan` (to record the outermost plan's route fields) and wraps `buildEvidenceMessages` (to record the packed prompt).

| Comparison | Same final route | Same packed prompt (bytes) |
|---|---|---|
| clean pre-change build, run 1 vs run 2 (noise) | 20 / 20 | 20 / 20 |
| clean pre-change build vs **T-021** | **20 / 20** | **20 / 20** |
| saved `out_before` run 1 vs run 2 | 20 / 20 | 20 / 20 |
| saved `out_before` vs T-021 | 20 / 20 | 0 / 20 (D1) |

**Notes.**
- **Only `ws_loc_2` took the answerer route.** It re-routed (`not_applicable`: GUID is in the code but is not a definition), and its final plan and prompt are identical to before. Its recorded plan list has one extra entry, the routed plan made before the re-route.
- **Limit (stated in the pre-registration):** with the network blocked, the model-backed planning steps take their fallbacks in both builds alike. This tests the deterministic part of routing, not the model's planning choices.

## 5. Ambiguity and unknown-symbol cases [verified-live]

| # | Repo | Question | Expected | Got |
|---|---|---|---|---|
| H1 | diskcache | What calls get? | ambiguous (6 defs) | ambiguous_subject; candidates Disk.get, JSONDisk.get, Cache.get, DjangoCache.get, FanoutCache.get, Averager.get |
| H2 | diskcache | What calls Cache.get? | complete/partial, Cache.get | partial, subject Cache.get |
| H3 | diskcache | Who calls set? | ambiguous (3) | ambiguous_subject; Cache.set, DjangoCache.set, FanoutCache.set |
| H4 | ws | What calls close? | ambiguous (3) | ambiguous_subject; Sender.close, WebSocketServer.close, WebSocket.close |
| H5 | ws | What calls close in websocket-server.js? | complete/partial, WebSocketServer.close | partial, subject WebSocketServer.close |
| H6 | ws | What calls emitClose? | ambiguous (3) | ambiguous_subject; emitClose (2 files), WebSocket.emitClose |
| H7 | diskcache | What calls frobnicate_widget? | not_found, no candidates | not_found, no candidates |
| H8 | tinydb | What calls Tabel.insert? | not_found, candidates include Table.insert | not_found; Table.insert, Table.upsert, TinyDB.table, TinyDB.tables, Table |
| H9 | ws | What does parse_the_moon call? | not_found | not_found |
| H10 | ws | Where is the GUID used? | not_applicable | not_applicable, re-routed to the open path (server log) |
| H11 | diskcache | What calls recompute? | cannot_determine | cannot_determine |
| H12 | tinydb | Which functions call? | not_applicable | not_applicable, re-routed to the open path (server log) |

12 / 12. The unit tests add further cases on the fixture graphs: a qualifier resolving an ambiguity, a typo'd dotted name, a name in the code that is not a definition, no subject, and no graph.

## 6. Latency [verified-live]

**Repo:** axios at `cb4fd74`, indexed model-free in 41 s (375 files). It has 38,283 lines of JS/TS and 89,735 tracked text lines (deviation D5).

**Method:** two fresh MCP server processes, each asked six relations questions. Cold is the first answer; warm is the median of the next five.

| Process | Server start → ready | Cold first answer | Warm median |
|---|---|---|---|
| 1 | 1,913 ms | 30 ms | 7 ms |
| 2 | 1,712 ms | 38 ms | 11 ms |

- **Against the reference** (P1 < 2 s): cold including server start is 1.75-1.95 s; the answer itself takes tens of milliseconds.
- **Network attempts: 0.**

## 7. Deviations

- **D1. Regression baseline.**
  - The pre-registration named "the compiled `out/` of `bff6552d` (saved before any change)". That saved directory was not a build of the committed source: it held modules whose source no longer exists, and its packed prompts differed from both the T-021 build and a clean build in all 20 questions. Both runs of it were identical to each other.
  - The baseline used is therefore a clean compile of `fdce6f3b` (`git archive`). Its source is identical to `bff6552d`, because `fdce6f3b` adds only the pre-registration document.
  - Both comparisons are reported in §4.
- **D2. Up to 4 definitions answered** for an ambiguous name, as the pre-registration says (the reused 2026-11-01 resolver, `MAX_SUBJECTS = 4`). ADR-001 says at most 3.
- **D3. Gate check 6d made not applicable** to a computed answer.
  - This is not in the pre-registration; it was found while testing.
  - 6d counts retrieved sources. A computed packet has one item by construction, so the gate prepended "RepoGuide retrieved very little evidence for this question" before the label. That sentence is false: no retrieval ran.
  - 6d is unchanged for every other answer.
- **D4. First MCP run (run 1) had a bug in my packet builder.**
  - It put the answer's status into `packet.gaps` for every non-complete answer. Gate check 2 then prepended "The evidence does not determine the full answer due to missing facts." to 5 answers.
  - That sentence flipped `s2_ws_6` from WRONG to ABSTAINED in scoring, which made run 1 look better than it should.
  - Fixed (no gaps; the answer states its own scope), with a test that a partial and an ambiguous answer start with the label, then re-run. Run 2 / run 3 is the shipped behaviour and the reported result; run 1 is shown for the record.
- **D5. Repo size.** The task says "a 50k-line repo"; the pre-registration named axios `cb4fd74`, which has 38,283 lines of JS/TS (89,735 tracked text lines). Kept as pre-registered.
- **D6. Three commits instead of two.** The `subject: null` fix for ambiguous answers (ADR-001: `subject` is what was answered about) came after the feat commit, so it is its own commit rather than an amend. Answer text is unchanged (40 / 40 identical).
- **D7. `answer_route` not on decomposed answers.** It reaches `ask_repoguide` for computed answers and for one-shot re-routed answers, but not when a re-routed question decomposes (#141).

## 8. Found this session, not fixed (recorded in the ledger)

- **#139:** the gate's citation check misattributes symbols on lines that cite two files; it gives a false caveat on 2 of 28 computed answers.
- **#140:** MCP `get_dependents`, `get_dependencies` and `retrieve_raw_evidence` make a 3B intent call. The as-built doc said "no model".
- **#141:** see D7.

## 9. Definition of Done (CLAUDE.md)

1. **Tests pass.**
   - `npm run compile`: OK.
   - `npm run lint`: 0 errors. 951 warnings repo-wide, the same count as before this task.
   - `npm run test:unit`: node lane 1196 / 1196, mocha-tdd 16 passing, mocha-bdd 14 passing.
   - `npm run test:jest`: 32 suites / 143 tests, plus the separate suites, all passing [verified-live].
   - New tests: 20 in `src/test/answerers/relationsAnswerer.test.ts`, covering statuses, wording, candidates, the no-model assertion, planner routing, the re-route, MCP token-path fields and the chip. The existing `callEdgeFacts.test.ts` passes unchanged except for its import path.
2. **Reached from real entry points** [source]:
   - `src/extension.ts:587` builds `ExecutionPlanner(…, programGraphStore)` (the route) and `:826` builds `QueryDispatcher` with `programGraphStore` and `unitStore` (the answerer). Chat goes `queryPipeline.query` → `QueryDispatcher.query` → `runEvidenceQuery` → `runAnswererRoute` → `computeRelations` → `answerRelations`.
   - `src/mcp/mcpServer.ts:415` and `:420` build the same two objects; `ask_repoguide` and `get_dependents` / `get_dependencies` call them.
   - The measurement script calls the template module too.
3. **No orphaned or parallel path.** For Q2, the old model-written path is unreachable:
   - Every `isCallGraphQuestion` question in answer mode takes the answerer route.
   - Only `not_applicable` (no definition-named subject) falls through to the open path. There the edge-facts item is null, because there are no subjects.
   - The template now lives once, in `src/answerers/relations/`; the script no longer carries its own copy.
   - The edge-facts injection in `evidencePacketBuilder` remains only for `gather_evidence` (MCP, no model).
4. **Scratch cleaned.**
   - Clones, indexes, drivers and outputs live only in the session scratchpad.
   - The temporary build folder and its `node_modules` junction were removed.
   - The stale `out/query/callEdgeFacts.js` was deleted.
   - Nothing was added at repo root.
5. **Docs updated:** `README.md`, `docs/ARCHITECTURE_AS_BUILT.md` (§4.1 routing and the strategy name, §4.3 the answerer row and the corrected lookup-tool claim, §5.1), the `ask_repoguide` tool description, the `PlanningStrategyName` doc comment, and the `docs/tasks/README.md` row.
   - `ARCHITECTURE_FREEZE.md` is unchanged. The planner only chooses a route ("ExecutionPlanner does not retrieve or answer" holds). The answer reaches the mandatory gate inside an `EvidencePacket`, as `docs/design/FREEZE_AMENDMENT_DRAFT.md` change 1 proposes. That amendment is still a draft.
6. **Ledger:** notes on #90, #100, #102, #103 and #111 (#111 marked Partial for computed answers); new rows #139, #140 and #141. #125 untouched, as instructed.

All six are met within the task's scope.

## 10. Commits

- `docs: task files and prototype log after T-020`: `bff6552d`.
  - It contains only the user's edits. `STATUS.md` and `docs/tasks/T-020-briefing-core.md` had no diff, so there was nothing to commit for them.
- `docs: pre-register relations answerer evaluation (T-021)`: `fdce6f3b`, committed before any build work.
- `feat: answerer contract and relations answerer (T-021)`: `24098594`.
- `fix: ambiguous relations answer names no single subject (T-021)`: `5d4b7116`.
- `docs: T-021 report, build log and task index`: this report, `docs/BUILD_LOG.md` and `docs/tasks/README.md`.

**Left uncommitted, not from this task:** `scripts/repro_knowledge_hotspots_hang.js`, `scripts/repro_orchestrator_state_rollback.js`, `scripts/token-spike/results/runs.jsonl`. Not pushed.
