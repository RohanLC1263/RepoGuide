# T-024 report: `value` and `impact` answerers

Date: 2026-12-13. Task file: `docs/tasks/T-024-value-impact-answerers.md`. Pre-registration: `eval_data/benchmark_fr/value_impact_T024_prereg.md` (committed `382401c3` before any answerer code).

## Summary

- **Value (Q3), typed through MCP `get_value`:** 27 / 27 answerable questions correct, 8 / 8 computed questions `cannot_determine`, **0 false values** in the final run [verified-live]. **The first scored run had 1 false value** (E02, see "False value found and fixed"); it was fixed and the value set re-run.
- **Value through chat (`ask_repoguide`):** 25 / 27 and 7 / 8. Three pre-registered questions do not match the frozen Q3 routing rules (K03, M04, C06), take the open path and try to call the model (refused by the network block) (#147).
- **Impact (Q8, direct):** **0 false callers** over 22 symbols [verified-live]. **Recall 53 / 119 = 44.5%, bar 90% failed.** All 66 misses are calls from tests; product-code recall is 53 / 53. Python `test_*.py` files are not indexed at all and JS test callbacks are mostly not in the call graph (#148). Impact answers are therefore never `complete`, and every one says calls from tests are often not recorded.
- **No model:** 0 network attempts on every value and impact answer; asserted in a unit test.
- **One caller lookup:** `src/graph/directCallers.ts` is used by the relations answerer, the change briefing (`ImpactFinder`) and the impact answer; the two old copies are removed.
- **Regression:** 20 / 20 non-Q3/Q8 questions keep their route, and every packed prompt is byte-identical before vs after; T-021 relations 20 / 7 / 1 / 0 (bar ≥ 19, same as T-021); T-022 locate 15 / 15.

## What was built

| Part | Where | Notes |
|---|---|---|
| Shared caller lookup | `src/graph/directCallers.ts` (new) | `directCallerSites` (parsed `calls` / `calls_method` / `instantiates` edges, regex-fallback edges excluded, one innermost caller per call site, `precise` when resolved by `self_method` / `same_file` / `import`, else `heuristic`) and `possibleCallerSites` (unresolved calls matched by name). |
| Relations | `src/answerers/relations/callEdgeFacts.ts` | Its own copies of the edge filter, line and innermost-caller logic removed; calls the shared module. |
| Briefing | `src/changes/impact.ts` | `ImpactFinder` calls the shared module; takes an already-loaded graph store; new `possibleCallersOf`. Behaviour change for the briefing: `calls_method` edges now count, regex-fallback edges no longer do, one caller per site (ledger #153). |
| Value answerer | `src/answerers/value/` (new): `sourceScan.ts` (lexer: strings, comments, brackets for Python and JS/TS), `valueSites.ts` (site finder and classifier), `valueAnswerer.ts` (subject, statuses, template) | Sites: module and class constants, attributes, properties, parameter defaults, keyed fallbacks, environment reads with their fallback chain, imports. Values exactly as written; one step through a bare name to a constant or definition visible from that file. Label "Computed from your code, no model used." |
| Impact answerer | `src/answerers/impact/impactAnswerer.ts` (new) | Subject resolved as in relations; product and test callers listed separately; possible callers; importers; "direct only"; never `complete`. |
| Routing | `src/answerers/answerRoute.ts` | Q8 `isImpactQuestion` then Q3 `isValueQuestion`, after Q2, Q9, Q1 (rules exactly as pre-registered §1.1). |
| Dispatcher | `src/query/queryDispatcher.ts` | `computeValue`, `computeImpact`, `computeAnswer` cases. |
| MCP | `src/mcp/mcpServer.ts` | `get_value {symbol, scope?}`, `get_impact {symbol, file?}`, returning `{question, route, result, answer, index_age}`. |
| Search | `src/answerers/shared/workingTreeSearch.ts` | `grepWord` (`git grep -n -z -I -F -w --untracked`, Python/JS/TS pathspecs, no per-file cap, 3,000-hit cap). |
| Tests | `src/test/answerers/valueImpact.test.ts` (new, 19 tests); `relationsAnswerer.test.ts`, `locateExistence.test.ts` (routing expectations changed on purpose, below) | |

Tests changed on purpose: "What is the default size limit of a diskcache Cache?" now routes to `value` (it was expected to have no route); four regression-loop questions in `locateExistence.test.ts` now route to `value` (the `_num_` questions dc_num_1, dc_num_2, ws_num_1, ws_num_2); the planner test's "other" question became "How does Cache.cull() decide what and how much to remove?". No briefing test was changed.

## Results

All runs: the real MCP server (`out/mcp/mcpServer.js`) driven by the MCP SDK client, `REPOGUIDE_EMBEDDINGS=off`, a preload that refuses and counts every `fetch` and outbound TCP connection, on six fresh clones indexed at the pre-registered commits. [verified-live]

### Value set (35 questions, 6 repos)

| Group | Typed `get_value` | Chat `ask_repoguide` |
|---|---|---|
| V01-V12 plain | 12 / 12 | 12 / 12 |
| K01-K05 class body | 5 / 5 | 4 / 5 (K03 not routed) |
| E01-E05 environment fallbacks | 5 / 5 | 5 / 5 |
| M01-M05 several definitions | 5 / 5 | 4 / 5 (M04 not routed) |
| **Answerable total (bar ≥ 25 / 27)** | **27 / 27** | **25 / 27** |
| C01-C08 computed (bar 8 / 8 `cannot_determine`, line named) | **8 / 8** | 7 / 8 (C06 not routed) |
| **False values (bar 0)** | **0** (final run; 1 in the first run) | **0** (final run; 1 in the first run) |
| Network attempts | 0 | 0 on the 32 routed; 15 refused on the 3 unrouted (5 each), which took the open path |

A chat answer was scored as its typed twin only when it took the `value` route and its text was byte-identical to the typed answer (32 of 35); the other 3 were the routing misses.

**Bar 2 (≥ 25 / 27) and bar 3 (8 / 8) pass on both paths except bar 3 through chat (7 / 8, C06 not routed). Bar 1 (0 false values) failed on the first scored run and passes after the fix.**

#### False value found and fixed

E02 "What does NODE_OPTIONS fall back to?" (yarn). In `src/cli/commands/node.js:33` the code sets `env: {...process.env, NODE_OPTIONS: nodeOptions}`, where `nodeOptions` is a local variable of `run`. The one-step lookup searched the whole repository for `nodeOptions`, found the unrelated module constant `const nodeOptions = {__filename: false, __dirname: false, ...}` in `scripts/build-webpack.js:62`, and showed it as the value. By the pre-registered rule ("a value stated for a definition that is not a definition of the subject") that is a false value. My first scorer missed it (it checked only that the stated text is on the cited line); I found it when reading the answer aloud. Fix: `resolveName` follows a name only to a definition in the same file, or, when that file imports the name, to the single one in the repository (ledger #152). Regression test added. The whole value set and the hand cases were re-run; E02 now lists that site as "refers to another name", and the scorer's 0 is backed by a hand check of every followed name in the final run (DEFAULT_TIMEOUT, ITER_CHUNK_SIZE, defaultToConfig2, JSONStorage: all same-file or imported).

#### Other changes after the first scored run

- **Gate false warning (K05):** the chat answer for `TinyDB.default_storage_class` carried "RepoGuide could not confirm every citation: `default_storage_class` does not appear anywhere in tinydb/storages.py". The gate pairs a name with the nearest path; the coverage line repeated the subject name right after the followed class's path. The coverage line now says "the name", and a followed name's location is given after the site's own place. Final run: 0 gate warnings on 82 value and hand-case answers.
- **Impact status and wording:** when the first run showed recall 44.5% with every miss in tests, impact answers were changed so they are never `complete` and say "Calls from tests are often not recorded (see Coverage)", with the coverage note counting the test files that are in the graph. This changes no caller list.

Both are post-measurement changes, reported here as deviations; neither changes a value or a caller.

### Impact set (22 symbols, 5 repos + I22 on yarn)

| Bar | Result |
|---|---|
| 4. False callers presented as callers: 0 | **0** [verified-live] (typed and chat identical) |
| 5. Direct-caller recall ≥ 90% | **Failed: 53 / 119 = 44.5%.** Product code 53 / 53; tests 0 / 66 |
| 6. Empty-list wording and I22 | **Pass:** I09, I10 "No direct callers found in the indexed code" with coverage; I22 `not_found`, says shell scripts and other languages are not searched, no caller listed; 22 / 22 never say "safe to change", "nothing depends on", "unused" or "dead code" |
| 7. Network attempts | 0 on all 44 calls |

The misses, one by one (all in tests):

| Symbol | Missed call sites |
|---|---|
| I01 `touch` | tests/test_storages.py:234 |
| I02 `upsert` | tests/test_tinydb.py:401, 405, 414, 423, 432 |
| I03 `LRUCache` | tests/test_utils.py:7, 23, 33, 41, 52, 71, 85, 94, 102, 110, 125 |
| I06 `memoize_stampede` | tests/test_recipes.py:97 (the 3 tests/plot_early_recompute.py sites are listed as "may call it") |
| I07 `should_strip_auth` | tests/test_requests.py:1942, 1948, 1952, 1955, 1958, 1962, 1965, 1971, 1986 |
| I08 `unquote_unreserved` | tests/test_utils.py:512 |
| I11 `get_netrc_auth` | tests/test_utils.py:162, 170, 180 |
| I17 `combineURLs` | tests/unit/helpers/combineURLs.test.js:6, 10, 14, 18, 22, 26 |
| I18 `formDataToJSON` | tests/unit/helpers/formDataToJSON.test.js:11, 26, 38, 50, 63, 74, 87, 112, 127, 142, 156, 173, 186, 200, 214 |
| I19 `isAbsoluteURL` | tests/unit/helpers/isAbsoluteURL.test.js:6, 7, 8, 12, 13, 17, 21, 22 |
| I20 `getPathKey` | `__tests__/constants.js:6, 7, 8, 9, 10, 11` |

Cause [source]: `src/indexing/fileWalker.ts` `DEFAULT_IGNORES` contains `test_*`, so every `test_*.py` file is left out of the index (requests, tinydb: no test module in the graph). JS `*.test.js` files are indexed with only file and import nodes; their calls sit inside anonymous `describe`/`it` callbacks, which is the likely reason no call edge is recorded (not confirmed: Unknown). Fixing the indexer is out of scope; ledger #148. The test-only symbols I02 and I03 are answered "No direct callers found in the indexed code" plus the tests caveat, which is the specified wording but tells a reader little.

Collisions: I14 `abortHandshake` and I16 `emitClose` are `ambiguous_subject`, each definition with its own callers (17 / 17 and 3 / 3; I16's 9 callback references listed as "may call it" and excluded from recall as pre-registered).

### Hand cases (12)

| # | Expected | Got |
|---|---|---|
| H01 `get_value NoSuchConstant` | `not_found`, search stated | pass |
| H02 `get_impact NoSuchFunction` | `not_found`, never "no callers" | pass |
| H03 / H04 empty symbol | `not_applicable` | pass / pass |
| H05 `(a+)+$` | `not_found`, no regex error | pass (searched as literal text) |
| H06 `get_impact get` (diskcache) | `ambiguous_subject` | pass (6 definitions, first 4 with callers, the rest named) |
| H07 abortHandshake in websocket.js | websocket.js definition only | pass (12 call sites) |
| H08 `get_value timeout` (diskcache) | several defaults, no single value | pass (8 sites each with its function) |
| H09 `fail_with_log` (yarn) | as I22 | pass |
| H10 `--open-files-in-pager=calc` | `not_found`, not read as an option | pass (only git started; `-e` and `--` used) |
| H11 "If I change setCloseTimer, what breaks?" | Q8, callers | pass (2 call sites) |
| H12 = `ws_hyp_1` | not Q3/Q8 | pass (open path, unchanged) |

12 / 12.

### Benchmark `_num_` questions (reported only)

| id | Route | Result |
|---|---|---|
| dc_num_1 "default size limit of a diskcache Cache?" | value | `partial`: `2**30` at diskcache/core.py:52 (comment "1gb"), plus the computed fanout default. Right. |
| dc_num_2 "how many items will a single write evict at most by default?" | value → not_applicable → open path | model (refused) |
| ws_num_1 "default maximum message size … ws WebSocket client or server accepts?" | value | **wrong subject:** answered about `WebSocket` (`cannot_determine`, three `require` lines), not `maxPayload` (#149). No value stated. |
| ws_num_2 "After calling close(), how long … by default?" | value → not_applicable → open path | model (refused) |
| dc_num_3, dc_num_4, ws_num_3, ws_num_4 | open path, unchanged | model (refused) |

### Regression

- **Route and prompt (pre-registered 20):** before = clean build of `76e1b98a`, run twice; after = the T-024 build; same indexes. Route fields (answer route, planner, intent, categories, plan hash) identical on **20 / 20**. Packed prompt: 12 of the 20 reach packing, and all 12 are byte-identical before vs after (the other 8 are answered by relations or locate and pack nothing, the same before and after). The two before runs were identical on all 20, so no question fell back to route-only. Network attempts per run: diskcache 20, ws 31, identical in all three runs (the open-path questions' refused model calls).
- **T-021 relations (28, stage-2):** 20 CORRECT / 7 PARTLY / 1 WRONG / 0 ABSTAINED symbol-only, the same as T-021 on every question; 0 network attempts. Relations answer text before (`76e1b98a`) vs after, with the index-age line removed: **28 / 28 byte-identical**, so the caller-lookup unification changed no relations claim. Two of them (`s2_dc_4`, `s2_td_8`) carry a gate warning in both builds (ledger #139, not T-024).
- **T-022 locate:** 15 / 15 with the expected definitions, LN1 and LN2 `not_found`; 0 network attempts.
- **Briefing:** the T-020 briefing tests pass unchanged (inside `npm run test:unit`).

### Latency (axios: 38,283 JS/TS lines; 89,735 tracked text lines)

Through MCP, three fresh server processes per tool; "cold" is the first call after the server starts (server start, which loads the index, about 2.0 s, not included), "warm" the median of the next five.

| Call | Cold (3 runs) | Warm median (3 runs) |
|---|---|---|
| `get_value maxContentLength` (`complete`) | 611, 590, 608 ms | 554, 560, 556 ms |
| `get_impact combineURLs` (`partial`) | 274, 247, 259 ms | 191, 184, 189 ms |

A value answer is dominated by `git grep` over the working tree (one search for the name, more for each followed name); nothing is cached between calls. One yarn value call in the first full run took 38 s (ledger #151; not reproduced).

## Read aloud as a non-specialist (13 answers)

| Answer | What a reader takes away | More certain than the facts? |
|---|---|---|
| V03 `DEFAULT_POOL_TIMEOUT` is `None` | Clear. | No: the coverage line says run-time configuration is not known. |
| E02 `NODE_OPTIONS` (first run) | "has a value at 3 of the 4 places", one of them an unrelated webpack object | **Yes, and wrong** (fixed, #152). |
| E02 (final run) | 2 places fall back to `''`, one computed, one refers to another name | No. The `packages/pkg-tests` fixture line is labelled computed but is test code (#150). |
| M02 "default timeout of FanoutCache" | `0.010` for the cache, `60` for `FanoutCache.cache()` | No: each value says which function it belongs to. |
| C02 `ENOVAL` | "does not give a value … decided when the program runs" with the line | No. |
| C06 `DEFAULT_TIMEOUT` (typed) | set twice, "depends on which branch runs" | No: lines 8 (import inside `try`) and 11 (`except ImportError`) are exactly that. |
| K05 `default_storage_class` (first run) | Right answer under a "could not confirm every citation" warning | Less certain than the facts (fixed). |
| V12 `VERSION` | `"1.18.1"` plus a gulpfile line labelled computed | No, but a reader may not see that the gulpfile one is a build script. |
| I09 `get_unicode_from_response` | "No direct callers found in the indexed code", may still be reached by callbacks etc. | No. The two opening sentences repeat each other. |
| I17 `combineURLs` | "directly affects 1 call site … that the call graph records", tests often not recorded | Borderline: 6 test calls exist; the caveat is in the second sentence, not the first. Before the wording change it read as the full list. |
| I21 `isOffline` | no direct callers, 3 that "may call a different `isOffline`" | Less certain than the facts: all 3 are `network.isOffline` after importing that module. "No direct callers … and 3 call sites that may call it" also reads awkwardly. |
| I22 `fail_with_log` | not in the indexed files; shell scripts not searched; may be defined there | No. |
| ws_num_1 | "The code does not give a value for `WebSocket`" | **Misleading:** confident about the wrong subject (#149). |

Wording to fix later (not done): "1 product file(s)"; I09's repeated opening; I21's "No direct callers … and 3 call sites".

## Deviations from the task and pre-registration

1. **Bar 1 (0 false values) failed on the first scored run** (E02) and passes after a fix made after seeing the data. The re-run is the same pre-registered set, so it is not an independent confirmation of the fix.
2. **Bar 5 (impact recall ≥ 90%) failed:** 44.5%, every miss in tests (#148). Not fixed (indexer, out of scope).
3. **Chat routing:** 3 of 35 value questions are not routed (#147); the rules were not widened after the pre-registration.
4. **Impact status:** the contract's `complete` is never used for impact, because test coverage is never known complete. Decided after the first run.
5. **Ground-truth owner spot-check of 10 values** (task file): not done; it needs the owner. Outstanding.
6. The pre-registration says "every definition is listed"; extra real sites (gulpfile `VERSION`, yarn `pkg-tests`, `mergeConfig` `defaultToConfig2`) are listed and labelled, as the scoring allows.

## Definition of Done

1. **Tests pass:** `npm run compile` OK; `npm run lint` 0 errors (951 warnings, the same count as before T-024; the new and changed files lint clean); `npm run test:unit` 1,236 / 1,236 node tests and 16 / 16 mocha pass. New coverage: `valueImpact.test.ts` (19 tests, including the no-model test: fetch and socket stubs plus a synthesis counter). [verified-live]
2. **Reached from production:** `src/extension.ts` → `QueryDispatcher` (`queryDispatcher.ts:17-18` imports `answerValue`, `answerImpact`) and `src/mcp/mcpServer.ts` → `QueryDispatcher` + `get_value` / `get_impact`; `directCallers.ts` ← `callEdgeFacts.ts` (relations) and `changes/impact.ts` (briefing, `briefingBuilder.ts`) ← impact answerer. [source; verified-live through MCP]
3. **No parallel copies:** the edge filter, line and innermost-caller code in `callEdgeFacts.ts` and the edge handling in `changes/impact.ts` were removed; both call `graph/directCallers.ts`. Other `getInboundEdges` users (`query/blastRadiusExplanationEngine.ts`, `query/riskEngine.ts`, `query/semanticImpactEngine.ts`, the orphaned `src/impact/`) are separate graph walkers that existed before T-024 and are not caller lookups for the briefing or the answerers; not touched. [source]
4. **Scratch cleaned:** all evaluation clones, the before build, harness scripts and outputs lived in the session scratchpad outside the repo and were deleted. The three untracked `scripts/repro_*` / `scripts/token-spike/results/runs.jsonl` files were there before this task and were left alone. [verified-live]
5. **Docs:** `README.md` (Q3/Q8 paragraph, `get_value` / `get_impact` rows and agent guidance), `docs/ARCHITECTURE_AS_BUILT.md` (routing order, value and impact rows, shared lookup in the briefing row, non-model paths list). No ADR needed: the answerers follow ADR-001 as written.
6. **Ledger:** #77 updated (class-body constants answered by `value`; truncation on the open path unchanged); new #147 (routing gap), #148 (test calls missing from the graph), #149 (wrong subject), #150 (`pkg-tests` classed as code), #151 (one slow yarn call, cause Unknown), fixed #152 (cross-file name resolution), fixed #153 (two caller-edge copies unified; briefing behaviour change). #143 read; T-024 does not use the symbol index for values, so it is unaffected and unchanged.

Outstanding: the owner spot-check of 10 truth values (deviation 5). Bars 5 and (first run) 1 failed as stated above.

## Commits

- `76e1b98a` docs: add T-024 task
- `382401c3` docs: pre-register value and impact evaluation (T-024)
- `99e2c6c6` feat: value and impact answerers (T-024) (code, tests, README, ARCHITECTURE_AS_BUILT, ledger)
- this report, the build log line and the task index: `docs: T-024 report, build log and task index`

Not pushed.

## Left uncommitted

`scripts/repro_knowledge_hotspots_hang.js`, `scripts/repro_orchestrator_state_rollback.js`, `scripts/token-spike/results/runs.jsonl` (untracked before this task, not mine).
