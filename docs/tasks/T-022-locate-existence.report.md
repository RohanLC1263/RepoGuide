# T-022 report: `locate` and `existence` answerers

**Result.**
- **The 46 pre-registered questions** (`eval_data/benchmark_fr/locate_existence_T022_prereg.md`, committed in `753d153e` before any answerer code) through the real MCP server, network blocked, three repos (ws, python-diskcache, tinydb) [verified-live]:
  - **locate: 15 / 15 CORRECT**, 0 wrong definitions presented as right; both locate negatives (LN1, LN2) `not_found` with no definition presented;
  - **existence positives: 10 / 11 found** (P06 missed);
  - **true negatives: 11 / 11** `not_found` with a search description;
  - **traps: 7 / 7** (the word occurs only in a comment, docstring, docs, test, CI config or git-ignored file, and the answer is `not_found` with that match listed outside product code under its class).
- **Pass bars:** bar 2 (locate) and bar 5 (no model) pass. **Bar 1, "zero false not in the code", FAILS: 1 of 46 (P06)**, and so does the 11/11 positive part of bar 3. P06 "Is there any code that culls expired entries?": diskcache's code says "items", not "entries". The answer lists "other names or wordings" under "Not searched", and does not say "unused". Not tuned after the pre-registration; recorded as [ledger] #142.
- **No model:** 0 network attempts on every routed answer (fetch and outbound TCP refused and counted by a preload), and a unit test drives the real planner and dispatcher with fetch and socket stubs and a synthesizer counter for two locate and two existence questions: 0 attempts, 0 synthesis calls.
- **Route regression:** 20 / 20 non-Q1/Q9 questions keep the same route fields and a byte-identical packed prompt, against a clean build of `6bd6e9f7` (run twice: 20 / 20 identical to itself).
- **Hand cases:** 12 / 12 as pre-registered (run 1 was 11 / 12; H10 fixed, D2).
- **Latency of `check_existence` through MCP** (final build): axios first call 198-208 ms, then median 161-168 ms; RepoGuide (228k text lines) first call 441-442 ms, then median 366-371 ms. One call measured 6.1 s: the first ever search after indexing RepoGuide, with the OS file cache cold (§6).
- **Found and fixed during the task:** a shared hit cap let docs and tests push product-code hits out of the search on axios (#144, D5). Re-ran everything on the fixed build (run 3); the scored set gives the same numbers.

## 1. What was done

- **Contract reused** (T-021, ADR-001): both answerers return `AnswererResult` through `QueryDispatcher.runAnswererRoute`, which now calls `computeAnswer(answerer, question)` (a switch over `computeRelations`, `computeLocate`, `computeExistence`). The answer is one `computed_answer` packet item and goes through `AnswerGate` as relations answers do. `AnswererResult` gained an optional `search` field (`SearchDescription`: files searched, terms with code and outside hit counts, outside matches by class, what was not searched, truncated). No second route type, no second dispatcher path.
- **Routing** (`answerers/answerRoute.ts`, rules only): Q2 first (unchanged), then Q9 (`isExistenceQuestion`: "Is X used anywhere?", "Is there any code that…", "Does the code use…", "Does <workspace folder name> use…", "Do we ever…"), then Q1 (`isLocateQuestion`: "Where is X defined/implemented?", "Which file defines X?", "Find the definition of X", "Where does <repo> <verb>…"). The planner passes `workspaceRoot`.
- **Locate** (`answerers/locate/`): `definitionsFrom` merges program-graph definitions (functions, methods, classes; 1-based, repo-relative) with symbol-index constants and interfaces (0-based absolute lines converted, see #124; destructuring patterns filtered, #143). Order: file tokens → named subject in the index (qualifier and file narrowing; several definitions → `ambiguous_subject` with every one listed) → working-tree `git grep` for a definition-like line (`partial`, "lower confidence") → file name → a strong code-shaped token not found → `not_found` with similar names and the search stated → feature words against name parts (`partial`, "matches on names only").
- **Existence** (`answerers/existence/`, `answerers/shared/`): up to 6 terms (quoted text, identifiers, hyphen/slash/digit tokens, then word stems; the rest listed as not searched). Each is searched with `git grep` (`workingTreeSearch.ts`):
  - `execFile('git', args)`, no shell; `-c core.quotePath=false -c core.fsmonitor=false --no-optional-locks grep -I -n -z --untracked -F -m 50 [-i] -e <term> -- . :(exclude).repoguide :(exclude).git`;
  - `GIT_TERMINAL_PROMPT=0`, `GIT_PAGER=cat`, 5 s timeout, output limit;
  - control characters removed from every term; every term follows `-e`, so a leading `-` is never an option;
  - hits post-filtered to whole identifiers (identifier terms) or word / identifier-part starts (stems);
  - every hit classed by path (`test`, `docs`, `examples`, `vendored`, `config`) and, in source files, by a comment and docstring lexer (`hitClass.ts`);
  - separate 400-hit caps for product-code paths and for other paths (#144);
  - a second search over git-ignored files only when nothing is found.
  - Found when every term has a product-code hit (`complete` if any term is a name or quoted text, `partial` if all are stems). Otherwise `not_found` with `abstention.kind 'not_in_code'` and the text "Not found in the code that was searched", "Searched: …", "Not searched: git-ignored files …; binary files; submodules (if any); other names or wordings …", and "Possible matches outside the searched area" by class. A term with no code hit whose search hit the output or time limit gives `cannot_determine` instead. The text never says "unused", "dead code" or a bare "No".
- **MCP:** `find_definition {symbol, file?}` and `check_existence {symbol?, description?}` build the typed question (`locateQuestionText`, `existenceQuestionText`) and call `computeLocate` / `computeExistence`; the response is `{question, route, result, answer, index_age}`. `ask_repoguide`'s description now names the three computed question kinds.
- **Wiring:** `extension.ts` and `mcpServer.ts` pass the loaded symbol index into the `QueryDispatcher` options.
- **Tests:** `src/test/answerers/locateExistence.test.ts` (18 tests) over a temporary git working tree named `ws` (the ws graph fixtures plus planted docs, test, comment, docstring, CI config and git-ignored files): word rules, match rules, hit classes and the lexer, every status of both answerers, a not-a-git-folder case (`not_indexed`, never `not_found`), git argument safety (spies on `execFile`: only `git`, `-F`, terms after `-e`, `--` before pathspecs, no control characters, an option-shaped term passed as text), the cap regression, routing (including the 20 regression questions under both workspace names), and the no-model test.

## 2. The 46 questions through the product path [verified-live]

Every question went through the real MCP server (`out/mcp/mcpServer.js`, stdio) on a fresh clone at the pre-registered pin, indexed with embeddings off (0 network attempts while indexing). Locate questions used `ask_repoguide` and `find_definition`; existence questions used `ask_repoguide` and `check_existence`, as listed in the pre-registration. Scored by `score.js` against the §2 key.

| | Run 1 (as built, untuned) | Run 2 (after D1-D3) | Run 3 (after D5, the committed code) |
|---|---|---|---|
| Locate CORRECT (L01-L15) | 15 / 15 | 15 / 15 | 15 / 15 |
| Wrong definitions presented | 0 | 0 | 0 |
| LN1, LN2 | `not_found`, none presented | same | same |
| Positives found (P01-P11) | 10 / 11 | 10 / 11 | 10 / 11 |
| True negatives (N01-N11) | 11 / 11 | 11 / 11 | 11 / 11 |
| Traps (T01-T07) | 7 / 7 | 7 / 7 | 7 / 7 |
| False "not in the code" | 1 (P06) | 1 (P06) | 1 (P06) |
| "dead code" / "unused" / bare "No" | 0 | 0 | 0 |
| Gate "could not confirm every citation" caveat | 13 of 53 routed | 0 | 0 of 57 routed |
| Network attempts on routed answers | 0 | 0 | 0 |
| Hand cases | 11 / 12 (H10) | 12 / 12 | 12 / 12 |

- Run 1's trap count first scored 0 / 7 because of a scorer regex (D4); it is 7 / 7 on the same output.
- Locate statuses in run 3: 9 `complete`, 4 `partial` (working-tree or feature-word matches, labelled), 2 `ambiguous_subject` with every definition listed (L09, L15, as keyed).
- **The miss, P06** [verified-live]: terms `cull`, `expir`, `entr`; `entr` has no product-code hit (only "re-entrant" in a docstring). The pre-registered key expected "found" (`Cache.cull`, `core.py`). The answer is `not_found`, lists the docstring match outside code, and lists "other names or wordings" as not searched. This is the known limit of a text search: [ledger] #142.
- **S01** (reported only): "Does diskcache limit the number of entries in a Cache?" → `not_found` (`numb` and `entr` absent from code); it does have a size limit. Same limit, #142.
- **Traps, by class shown** (run 3): T01 comment or docstring (Memcached docstrings), T02 other file type (`ci.yml`), T05 documentation (`docs/_themes/flask_theme_support.py`), and so on, each as keyed.

## 3. No model call [verified-live and test]

- Preload in every MCP server process: `fetch` and `net.Socket.prototype.connect` refused and counted, child processes logged. All 57 routed answers in run 3: 0 attempts; the only child processes are `git`.
- Unit test "no model is called for a locate or an existence answer": real `ExecutionPlanner` and `QueryDispatcher`, the MCP token processor, 2 locate + 2 existence questions, then the typed `computeLocate` / `computeExistence` calls: 0 network attempts, 0 synthesizer calls, label first, `computedBy` and route as expected, the typed and worded locate results equal.
- MCP parity (ws, live): `find_definition` vs "Where is X defined?" twice and `check_existence` vs the worded question twice through `ask_repoguide`: 4 / 4 same status and same answer text.

## 4. Route regression: 20 non-Q1/Q9 questions [verified-live]

- The 20 pre-registered ids (§4 of the pre-registration), on the same diskcache and ws indexes.
- Before: `git archive 6bd6e9f7`, clean `tsc` compile; run twice. After: the T-022 build (identical source to `62bb22ef`).
- Captured per question: the outermost plan's `answerRoute`, `queryType`, `category`, `strategy.name`, `providerIds`, `targetSymbols`, and the packed prompt at `buildEvidenceMessages(WithTelemetry)`.
- **Before vs before: 20 / 20 same route, 20 / 20 same prompt** (no noise). **Before vs after: 20 / 20 same route, 20 / 20 byte-identical prompts.** No question got an answerer route after the change. 86 refused network attempts in each build (the open path's model calls).

## 5. Hand cases [verified-live, run 3]

| # | Input | Result |
|---|---|---|
| H01 | `check_existence {description: ""}` | `not_applicable`; "No search term could be formed from this question … so it did not search." (the 1 unresolved answer of bar 4) |
| H02 | "Is `(a+)+$` used anywhere?" | `not_found`; searched as the literal text; 157 ms |
| H03 | "Is `--open-files-in-pager=calc` used anywhere?" | `not_found`; only git started; the term follows `-e` |
| H04 | "Is `$(whoami); rm -rf ~` used anywhere?" | `not_found`; literal; nothing executed |
| H05 | `find_definition {symbol: "../../../../Windows/win.ini"}` | `not_found`; nothing outside the repo read or listed |
| H06 | "Where is C:/Windows/win.ini?" | `not_found`; nothing outside the repo listed |
| H07 | "Is there any code that" + ~5,000 characters | `not_found` in 258 ms; 6 terms searched; "Words not searched (limit of 6 terms): … and 68 more." |
| H08 | `check_existence {symbol: "café\0\n-e"}` | control characters removed, searched as `café-e`; `not_found` |
| H09 | "Where is FanoutCach defined?" | `not_found`; candidate `FanoutCache` |
| H10 | `find_definition {symbol: "get"}` | `ambiguous_subject`; Disk.get, JSONDisk.get, Cache.get, DjangoCache.get, FanoutCache.get, Averager.get (run 1: `not_applicable`, D2) |
| H11 | "Is there anything?" | classified Q9, no terms → open path (5 refused model attempts, all from the open path) |
| H12 | "Is there dead code in ws?" | not Q9 (no "any/a/an/some"); open path; no dead-code verdict (its model call was refused) |

## 6. Latency [verified-live]

`check_existence` through the MCP server, 6 calls per server process (4 descriptions, 2 symbols), two fresh processes per repo. Final build (run 3):

| Repo | Size | Server ready | First call | Median of the next 5 | Range |
|---|---|---|---|---|---|
| axios `cb4fd74` | 456 tracked files; 89.7k text lines (38.3k JS/TS) | 0.64-0.67 s | 198 / 208 ms | 161 / 168 ms | 116-273 ms |
| RepoGuide `753d153e` | 1,299 tracked files; 228k text lines (138k TS/JS) | 2.2-2.3 s | 441 / 442 ms | 366 / 371 ms | 212-531 ms |

- The first-ever call after indexing RepoGuide (earlier build, first process) took **6,094 ms**; the next process's first call took 657 ms. So a search right after indexing, with the OS file cache cold, can take seconds on a repo this size; the reference P1 (under 2 s) holds for every other call measured. "Cold" in the table is the first call of a new server process, not a cold OS cache.
- Locate calls in the scored runs took about 40-90 ms; existence 85-260 ms.
- Model-free indexing time: axios 12.4 s, RepoGuide 114 s.

## 7. Deviations

- **D1 (presentation, after run 1):** 13 of 53 routed answers in run 1 got the gate's false "could not confirm every citation" caveat ahead of the label (#139's checker paired the word "RepoGuide" and code text in the outside lists with nearby file mentions). The templates no longer name RepoGuide, and every list bullet starts with a bold lead (a boundary for the checker). The gate is unchanged. Facts and statuses did not change.
- **D2 (after run 1):** a generic verb in the subject position ("get") was dropped as a stopword, giving `not_applicable` for H10. Subject-position words are now kept unless they are placeholders ("the", "this", "it", …).
- **D3 (after run 1):** symbol-index "constants" that are destructuring patterns appeared as candidates in L02's text. Only identifier-shaped names are kept (#143). No score changed.
- **D4 (scoring):** the scorer's trap regex expected the old bullet shape; fixed in the scratch scorer. Run 1 output scores 7 / 7 with it.
- **D5 (after the latency run):** the shared per-term cap (#144) — fixed, a regression test added, and the whole set, the hand cases and the latency re-run on the fixed build (run 3).
- **D6:** the regression ran through the MCP server's `ask_repoguide` (which calls `QueryDispatcher.query` in the server process) with capture hooks in a preload, rather than a separate in-process harness. Same functions captured.
- **D7:** latency used clones in the scratchpad, so no index was written into `C:/Projects/test-corpora/axios` (same pin `cb4fd74`), and RepoGuide at `753d153e` rather than the T-022 commit (the clone lacks the ~2.1k lines T-022 adds).
- **D8:** `npm run test:jest` ran before D5; its suite (the Rust semantic provider) does not touch the answerers.

## 8. Found this session (recorded in the ledger)

- #142 (new, open): existence is a text search of the question's words; a feature written with other words is reported not found (P06).
- #143 (new, open): the symbol index stores destructuring patterns as constants.
- #144 (new, fixed in this task): the shared hit cap.
- #139 (note): the same gate false caveat appeared on T-022 answers in run 1; avoided on the answerer side.
- #140 (note): `find_definition` and `check_existence` make no model call.
- #125: not touched, as instructed.

## 9. Definition of Done (CLAUDE.md)

1. **Tests pass.** `npm run compile` OK; `npm run lint` 0 errors, 951 warnings (the T-021 count; none from T-022 files); `npm run test:unit` 1,214 / 1,214; `npm run test:jest` all suites passed (see D8). New coverage: 18 tests in `locateExistence.test.ts`. [verified-live]
2. **Reached from production entry points.** [source, verified-live through the MCP server]
   - `extension.ts` → `new QueryDispatcher(…, { symbolIndex })` → `query` → `ExecutionPlanner.plan` → `classifyAnswerRoute` → `runAnswererRoute` → `computeAnswer` → `computeLocate` / `computeExistence` → `answerLocate` / `answerExistence`.
   - `mcpServer.ts` → `ask_repoguide` → the same path; `find_definition` / `check_existence` → `computeLocate` / `computeExistence`.
3. **No parallel path.** Reuses `AnswerRoute`, `AnswererResult`, `runAnswererRoute` and the `computed_answer` gate item; relations now goes through the same `computeAnswer` switch. Nothing was superseded. [source]
4. **Scratch cleaned.** All harnesses, clones, indexes, the baseline build and run outputs were in the session scratchpad, outside the repo, and are deleted after the commits. The three untracked `scripts/` files predate the task and were left alone.
5. **Docs updated.** `README.md` (feature section, agent guidance, tool table), `docs/ARCHITECTURE_AS_BUILT.md` (§4.1 routing and MCP, §4.3 answer paths), the `answererTypes.ts` header, the `ask_repoguide` tool description.
6. **Ledger.** #142, #143 added; #144 added as fixed; notes on #139 and #140; #125 untouched.

## 10. Commits

- `6bd6e9f7` docs: add T-022 task
- `753d153e` docs: pre-register locate and existence answerer evaluation (T-022)
- `62bb22ef` feat: locate and existence answerers (T-022)
- docs: T-022 report, build log and task index (this report, `docs/BUILD_LOG.md`, `docs/tasks/README.md`, `docs/ISSUE_LEDGER.md`, `README.md`, `docs/ARCHITECTURE_AS_BUILT.md`)

**Left uncommitted:** `scripts/repro_knowledge_hotspots_hang.js`, `scripts/repro_orchestrator_state_rollback.js`, `scripts/token-spike/results/runs.jsonl` (untracked before this task, not touched). Nothing pushed.
