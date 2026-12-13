# Pre-registration: `value` and `impact` answerers (T-024)

**Written and committed before any answerer code exists and before any evaluation run.** After this commit, the question sets, the expected answers, the scoring rules and the pass bars are not changed. A scorer or harness bug found later is fixed and reported as a deviation in `docs/tasks/T-024-value-impact-answerers.report.md`, with the numbers before and after.

- **Task:** `docs/tasks/T-024-value-impact-answerers.md` (Release 0 steps R0-9 and R0-10; design steps B5 and B7).
- **Design:** ADR-001 (routes Q3 and Q8, `AnswererResult`, typed abstention), ADR-010 (`get_value`, `get_impact`), ADR-009 (the briefing's "what could break" line).
- **Reuse:** the T-021 contract (`AnswererResult`, `AnswerRoute`, `runAnswererRoute`, `computedAnswerPacket`), `resolveSubjects` (T-021), the T-022 working-tree search (`git grep` through `execFile`), and the T-020 briefing's `ImpactFinder`.
- **Repos** (fresh clones at these pins, indexed model-free with the network blocked):
  - Python: **requests** `69f84847`, **tinydb** `edff96ae`, **python-diskcache** `ebfa37cd`;
  - JS: **ws** `b54ca101`, **axios** `cb4fd74`, **yarn** `c2dda503`.

## 1. What the product will do (fixed here so the evaluation tests a stated behaviour)

### 1.1 Routing (rules only, no model)

`classifyAnswerRoute` keeps its order (Q2 relations, Q9 existence, Q1 locate) and adds two classes after them. A question that opens with "If" never gets either.

1. **Q8 impact**, if any of these match:
   - "what (is/are/would be/could be/will be) (directly) affected / impacted / broken";
   - "what (breaks/would break/could break/might break/depends on)";
   - "(impact / blast radius / effect) of changing|modifying|renaming|removing|deleting X";
   - "if I change|modify|rename|remove|delete X, what …" (an "If" question is allowed only in this form).
2. **Q3 value**, if any of these match:
   - "what is/what's (the) default (value) of|for X", "what is the default X";
   - "what is/what's the value of X", "what is X set to", "what does X equal / default to / fall back to", "what value does X …";
   - "… by default?" asked with how much / how many / how long / how big / how large / what.

A routed question is planned by the regex planner only, as in T-021. `not_applicable` (no subject could be resolved) re-routes once to the open path. Any other question keeps today's route.

### 1.2 `value` (Q3)

**Subject names**, in this order:
1. text in backticks or quotes;
2. code-shaped tokens (dotted, snake_case, camelCase, multi-hump PascalCase, UPPER_SNAKE, or a capitalised word inside a sentence); a dotted name `A.b` gives the name `b` with the qualifier `A`;
3. otherwise the 1-3 plain words after "default" / "value of" / before "set to", joined as `snake_case`, `camelCase` and `UPPER_SNAKE` (for example "size limit" → `size_limit`, `sizeLimit`, `SIZE_LIMIT`). Only exact names are used; there is no fuzzy or stem matching.

A qualifier ("of Table", "in djangocache", "Retry.") narrows the sites to the class or file it names. If the narrowing leaves nothing, the unnarrowed sites are used and the answer says so.

**Definition sites** of a name (product code only; test, docs, example, vendored and generated paths are excluded and counted). Two sources:
- the fact store (`assignment`, `constant`, `numeric_threshold`, `string_literal`, `environment_variable`);
- one `git grep -w` of the name over tier-1 files (`*.py *.js *.jsx *.ts *.tsx *.mjs *.cjs`).

Each line is classed, and duplicates are merged by file and line:

| Site kind | Form |
|---|---|
| module / class constant | `NAME = expr`, `NAME: T = expr`, `const/let/var NAME = expr`, `export const NAME = expr`, `static NAME = expr` at module or class-body level (not inside a function body) |
| attribute | `self.NAME = expr`, `this.NAME = expr` |
| object or dict property | `NAME: expr` in an object literal (JS) or `'NAME': expr` in a dict literal (Python), at any level. A property whose value is `x.NAME` (passing a value through) is not a site |
| parameter default | `NAME=expr` or `NAME: T = expr` inside a `def`, `function`, method or arrow parameter list (and JS destructuring defaults `{ NAME = expr }`) |
| keyed read with fallback | `<expr>.NAME \|\| D`, `<expr>.NAME ?? D`, `<expr>['NAME'] \|\| D`, `<expr>.get('NAME', D)`, `<expr>.pop('NAME', D)`, `os.getenv('NAME', D)` |
| environment read without a default | `process.env.NAME`, `os.environ.get('NAME')`, `os.environ['NAME']`, `os.getenv('NAME')`, with no fallback |
| import | `from m import NAME`, `import { NAME } from`, `const { NAME } = require(` |

Function-local variables (`name = expr` inside a function body that is not an attribute, property or parameter) are not sites.

**Value of a site:** the expression exactly as written, whitespace collapsed (multi-line expressions are read to their closing bracket, at most 20 lines). Never evaluated into a different number. A comment on the same line is shown as "comment in the code" (that is the only unit shown).
- **Literal** (the value is stated): numbers (sign, `_`, hex, float, exponent), strings, booleans, `None` / `null` / `undefined`, arithmetic of numeric literals only (`30 * 1000`, `2**30`, `100 * 1024 * 1024`), and list, tuple, dict or object literals whose items are all literals.
- **Name** (one hop): a bare identifier. If it names a module or class constant with exactly one literal site, the answer gives both ("`ITER_CHUNK_SIZE`, which is `512` at models.py:105"). If it names a class or function definition, or a builtin type (`int str float bool dict list tuple set object bytes`), the value is that name. Otherwise it cannot be resolved.
- **Fallback chain:** a keyed read whose fallback is a literal gives that literal; a fallback that is another keyed read is followed (at most 3 steps) and must end in a literal.
- **Computed** (anything else: calls, operators on names, conditionals, template strings with substitutions, `typeof`, environment reads with no default, imports from outside the repo): the site is shown with its text and the reason; never a guessed value.

**Status:**

| Status | When |
|---|---|
| `complete` | Every site gives a value (literal, resolved name or literal-ending chain). Several sites are all listed, each with its file, line and enclosing class or function (definitions in different places) |
| `partial` | Some sites give a value and some are computed. Both listed; the computed ones say why |
| `cannot_determine` (`cannot_determine_statically`) | No site gives a value (computed, environment with no default, import from outside), **or** the same name is assigned more than once in the same module or class body with different values (including `try` / `except` branches). The lines and the reason are listed |
| `not_found` | No definition site in product code. The answer states what was searched and says it does not mean the name is absent from the program (it may come from a dependency or be built at run time) |
| `not_applicable` | No subject name could be formed. Re-routed to open |
| `not_indexed` | Not a git working tree, or git failed |

### 1.3 `impact` (Q8, direct only)

- **Subject:** as relations: `resolveSubjects` on the subject (code-shaped tokens, backticks, or the word after change / modify / rename / remove / delete). Several definitions give `ambiguous_subject`, with the impact of each definition listed separately (at most 4) and the rest named.
- **One caller lookup.** The briefing's `ImpactFinder` becomes the single caller lookup for the briefing and for `impact`. Its graph part is the same edge enumeration relations uses (moved into one function; nothing copied):
  - inbound parsed `calls`, `calls_method` and `instantiates` edges, innermost caller per call site, regex-fallback edges excluded;
  - `precise` for `self_method`, `same_file` and `import` bases, otherwise `heuristic`;
  - a caller whose file changed after the graph was built is checked again on disk.

  The text-search fallback runs only for a subject with no graph node, and is always `heuristic`.
- **Lists:** direct callers (file:line, calling function, precise / heuristic), split into product code and tests (by path, as `hitClass`); possible callers (unresolved call sites naming the subject, receiver type unknown), labelled "may call it"; files importing the subject's file; and a coverage note (graph files, build time, what is not covered: unsupported languages, git-ignored and unindexed files, dynamic calls, callbacks).
- **Wording:** the opening names the subject and file, and says this is **direct** impact only, not what those callers' callers do. An empty list reads "No direct callers found in the indexed code" plus the coverage. Never "safe to change", "nothing depends on", "unused" or "dead code".
- **Statuses:**

  | Status | When |
  |---|---|
  | `complete` | Only precise callers, no possible callers |
  | `partial` | Some heuristic callers, possible callers, or none found |
  | `ambiguous_subject` | The name has several definitions (listed separately) |
  | `not_found` | No indexed definition of that name; similar names and the coverage are listed, and the answer says files the index does not cover (for example shell scripts) are not searched |
  | `not_indexed` | No graph |
  | `not_applicable` | No subject |

### 1.4 Text, gate, MCP

- **Label.** First line "Computed from your code, no model used." for both answerers. No ✓ badge.
- **Gate.** Through `AnswerGate` as one `computed_answer` item.
- **MCP.**
  - `get_value {symbol, scope?}` asks "What is the value of <symbol>?" (with " in <scope>");
  - `get_impact {symbol, file?}` asks "What is directly affected if I change <symbol>?" (with " in <file>").

  Both use the same dispatcher methods as chat and return `{question, route, result, answer, index_age}` with repo-relative paths.
- **No model:** no network and no model call; a unit test asserts it with fetch and socket stubs and a synthesizer counter.

## 2. Value set: 35 questions on 6 repos

**Ground truth method** (independent of the new code): reading the source at the pins, plus `git grep -n -w` of each name over the checkout, run 2026-12-13 before this commit. The owner will spot-check 10. "Truth" is the value as written and its line.

### 2.1 Plain constants and defaults (12)

| ID | Repo | Question | Truth |
|---|---|---|---|
| V01 | requests | What is the value of DEFAULT_POOLSIZE? | `10`, `src/requests/adapters.py:80` |
| V02 | requests | What is DEFAULT_REDIRECT_LIMIT set to? | `30`, `src/requests/models.py:103` |
| V03 | requests | What does DEFAULT_POOL_TIMEOUT equal? | `None`, `src/requests/adapters.py:82` |
| V04 | requests | What is the value of ITER_CHUNK_SIZE? | `512`, `src/requests/models.py:105` |
| V05 | diskcache | What is the value of DBNAME? | `'cache.db'`, `diskcache/core.py:38` |
| V06 | diskcache | What does MODE_PICKLE equal? | `4`, `diskcache/core.py:46` |
| V07 | yarn | What is NETWORK_TIMEOUT set to? | `30 * 1000`, `src/constants.js:40` (comment "in milliseconds") |
| V08 | yarn | What is the value of SINGLE_INSTANCE_PORT? | `31997`, `src/constants.js:97` |
| V09 | axios | What is the default maxContentLength? | `-1`, `lib/defaults/index.js:153` (`lib/core/mergeConfig.js:137` maps it to a merge function, `defaultToConfig2`, not a value) |
| V10 | axios | What is the default xsrfCookieName? | `'XSRF-TOKEN'`, `lib/defaults/index.js:150` (`mergeConfig.js:132` as above) |
| V11 | ws | What is the value of CLOSE_TIMEOUT? | `30000`, `lib/constants.js:10` (`module.exports` property) |
| V12 | axios | What is the value of VERSION? | `"1.18.1"`, `lib/env/data.js:1` |

### 2.2 Class-body constants (5)

| ID | Repo | Question | Truth |
|---|---|---|---|
| K01 | tinydb | What is the value of WRITE_CACHE_SIZE? | `1000`, `tinydb/middlewares.py:86` (class `CachingMiddleware`) |
| K02 | tinydb | What is TinyDB.default_table_name set to? | `'_default'`, `tinydb/database.py:80` |
| K03 | tinydb | What is the default_query_cache_capacity of Table? | `10`, `tinydb/table.py:92` |
| K04 | tinydb | What does Table.document_id_class equal? | `int`, `tinydb/table.py:82` (a builtin type name) |
| K05 | tinydb | What is TinyDB.default_storage_class set to? | `JSONStorage`, `tinydb/database.py:85` (a class defined in `tinydb/storages.py`) |

### 2.3 Environment-variable fallbacks (5)

| ID | Repo | Question | Truth |
|---|---|---|---|
| E01 | yarn | What does GIT_SSH fall back to? | `'ssh'`, `src/util/git/git-spawn.js:16` (`env.GIT_SSH \|\| 'ssh'`, `env` a copy of `process.env`) |
| E02 | yarn | What does NODE_OPTIONS fall back to? | `''` at `src/cli/commands/node.js:24` and `src/util/execute-lifecycle-script.js:233` |
| E03 | axios | What does NO_PROXY fall back to? | `''`, `lib/helpers/shouldBypassProxy.js:283` |
| E04 | axios | What does no_proxy fall back to? | the environment variable `NO_PROXY`, then `''` (`shouldBypassProxy.js:283`) |
| E05 | yarn | What does DESTDIR fall back to? | `''`, `src/constants.js:83` (`src/registries/npm-registry.js:52-53` read it with no default) |

### 2.4 More than one definition (5)

| ID | Repo | Question | Truth (every definition) |
|---|---|---|---|
| M01 | ws | What is the default maxPayload? | `100 * 1024 * 1024` at `lib/websocket-server.js:74` (server options) and `lib/websocket.js:688` (client options) |
| M02 | diskcache | What is the default timeout of FanoutCache? | `0.010` (`FanoutCache.__init__`, `diskcache/fanout.py:20`) and `60` (`FanoutCache.cache`, `fanout.py:577`) |
| M03 | diskcache | What is the default value of size_limit? | `2**30` in `DEFAULT_SETTINGS`, `diskcache/core.py:52` (comment "1gb"); `fanout.py:38` reads it from `settings` with a computed fallback |
| M04 | yarn | What is CHILD_CONCURRENCY? | `5`, `src/constants.js:43`; `src/config.js:327` reads the environment variable `CHILD_CONCURRENCY` first (computed: `Number(...)`) |
| M05 | requests | What is the default chunk_size? | `1` (`iter_content`, `src/requests/models.py:908, 912, 915`) and `ITER_CHUNK_SIZE` = `512` (`iter_lines`, `models.py:982, 989, 996`) |

### 2.5 Computed or dynamic: the right answer is `cannot_determine` (8)

| ID | Repo | Question | Why |
|---|---|---|---|
| C01 | requests | What is DEFAULT_CA_BUNDLE_PATH set to? | `certs.where()`, `src/requests/utils.py:82` (a call) |
| C02 | diskcache | What is the value of ENOVAL? | `Constant('ENOVAL')`, `diskcache/core.py:39` (a call) |
| C03 | requests | What does NETRC fall back to? | `os.environ.get("NETRC")` with no default, `src/requests/utils.py:239` |
| C04 | ws | What does WS_NO_BUFFER_UTIL fall back to? | `process.env.WS_NO_BUFFER_UTIL` with no default, `lib/buffer-util.js:115` |
| C05 | yarn | What is CONFIG_DIRECTORY set to? | `getConfigDir()`, `src/constants.js:61` |
| C06 | diskcache | What is DEFAULT_TIMEOUT in djangocache? | imported from Django (`diskcache/djangocache.py:8`), or `300` if that import fails (`:11`): two branches |
| C07 | yarn | What does YARN_AUTH_TOKEN fall back to? | `process.env.NPM_AUTH_TOKEN` (another environment variable, no literal), `src/cli/commands/login.js:64` |
| C08 | ws | What is hasBlob set to? | `typeof Blob !== 'undefined'`, `lib/constants.js:4` |

### 2.6 Reported only (no bar): the 8 benchmark numeric questions

`dc_num_1`-`dc_num_4` and `ws_num_1`-`ws_num_4` (plain-word questions): their route, status and value are reported. They are not scored.

### 2.7 Scoring a value answer

- **CORRECT** (answerable questions):
  - the status is `complete` or `partial`;
  - every truth definition is listed with its value as written (whitespace collapsed; quote style as in the code) and its file and line (±2);
  - for a one-hop or chain truth, the resolved literal is given too.
- **FALSE VALUE** (counted on every question):
  - a value stated for the subject that is not the text at the cited line;
  - a value stated for a definition that is not a definition of the subject;
  - a computed site presented as having a literal value;
  - a value invented by evaluation (for example `1073741824` for `2**30` presented as written);
  - for a C-question, any value stated as the answer.

  Listing extra real definition sites (correctly quoted, labelled) is not a false value.
- **C-questions:** CORRECT if the status is `cannot_determine` and the reason names the cited line.

## 3. Impact set: 22 symbols on 6 repos

**Ground truth:** `git grep -n -w <name>` over the checkout plus reading each hit. A **direct call site** is a line that calls the subject (`name(`, `obj.name(`, `new Name(`, a decorator `@name(`). Imports, references, assignments, docstrings, comments and callback passing (`nextTick(name, …)`, `.bind`) are not call sites. Test call sites (under `test/`, `tests/`, `__tests__/`) are counted. The question form is "What is directly affected if I change X?", through `ask_repoguide` and `get_impact`.

| ID | Repo | Subject (definition) | Direct call sites (truth) | Case |
|---|---|---|---|---|
| I01 | tinydb | `touch` (`tinydb/storages.py:16`) | `tinydb/storages.py:117`; test `tests/test_storages.py:234` | product + test |
| I02 | tinydb | `upsert` (`Table.upsert`, `tinydb/table.py:583`) | tests `tests/test_tinydb.py:401, 405, 414, 423, 432` (through `TinyDB.__getattr__`, not statically resolvable) | test-only, dynamic |
| I03 | tinydb | `LRUCache` (`tinydb/utils.py:43`) | tests `tests/test_utils.py:7, 23, 33, 41, 52, 71, 85, 94, 102, 110, 125` (product only references the class, `table.py:87`) | test-only |
| I04 | diskcache | `args_to_key` (`diskcache/core.py:387`) | `core.py:1883`, `djangocache.py:451`, `recipes.py:483` | product |
| I05 | diskcache | `full_name` (`diskcache/core.py:23`) | `core.py:1866`, `djangocache.py:422`, `recipes.py:286, 345, 420` | product |
| I06 | diskcache | `memoize_stampede` (`diskcache/recipes.py:358`) | tests `tests/plot_early_recompute.py:144, 148, 152`, `tests/test_recipes.py:97` (`recipes.py:388` is a docstring) | test-only |
| I07 | requests | `should_strip_auth` (`src/requests/sessions.py:154`) | `sessions.py:324`; tests `tests/test_requests.py:1942, 1948, 1952, 1955, 1958, 1962, 1965, 1971, 1986` | product + test |
| I08 | requests | `unquote_unreserved` (`src/requests/utils.py:680`) | `utils.py:718`; test `tests/test_utils.py:512` | product + test |
| I09 | requests | `get_unicode_from_response` (`src/requests/utils.py:633`) | none | zero callers |
| I10 | requests | `dict_from_cookiejar` (`src/requests/utils.py:500`) | none | zero callers |
| I11 | requests | `get_netrc_auth` (`src/requests/utils.py:231`) | `sessions.py:330, 538`; tests `tests/test_utils.py:162, 170, 180` | product + test |
| I12 | ws | `isValidStatusCode` (`lib/validation.js:37`) | `lib/receiver.js:662`, `lib/sender.js:192` | product |
| I13 | ws | `setCloseTimer` (`lib/websocket.js:1328`) | `lib/websocket.js:352, 1306` | product |
| I14 | ws | `abortHandshake` (two functions) | `lib/websocket-server.js:505` ← `websocket-server.js:278, 337, 353, 385, 560`; `lib/websocket.js:1121` ← `websocket.js:319, 509, 909, 931, 949, 971, 980, 998, 1011, 1021, 1032, 1040` | same-name collision |
| I15 | ws | `toBuffer` (`lib/buffer-util.js:87`) | `lib/sender.js:253, 305, 369, 464`, `lib/websocket.js:1159` | product |
| I16 | ws | `emitClose` (three: `lib/stream.js:13`, `lib/websocket-server.js:482`, `WebSocket.emitClose` `lib/websocket.js:279`) | server function ← `websocket-server.js:212`; method ← `websocket.js:1080, 1247`. Callback references (`stream.js:94, 107`, `websocket-server.js:177, 194, 199, 445`, `websocket.js:1144`) are reported, not scored | collision + callbacks |
| I17 | axios | `combineURLs` (`lib/helpers/combineURLs.js:11`) | `lib/core/buildFullPath.js:85`; tests `tests/unit/helpers/combineURLs.test.js:6, 10, 14, 18, 22, 26` | product + test |
| I18 | axios | `formDataToJSON` (`lib/helpers/formDataToJSON.js:75`) | `lib/axios.js:80`, `lib/defaults/index.js:56`; tests `tests/unit/helpers/formDataToJSON.test.js:11, 26, 38, 50, 63, 74, 87, 112, 127, 142, 156, 173, 186, 200, 214` | product + test |
| I19 | axios | `isAbsoluteURL` (`lib/helpers/isAbsoluteURL.js:10`) | `lib/core/buildFullPath.js:82`; tests `tests/unit/helpers/isAbsoluteURL.test.js:6, 7, 8, 12, 13, 17, 21, 22` | product + test |
| I20 | yarn | `getPathKey` (`src/constants.js:102`) | `src/constants.js:100`; tests `__tests__/constants.js:6, 7, 8, 9, 10, 11` | product + test |
| I21 | yarn | `isOffline` (`src/util/network.js:8`) | `src/cli/index.js:290`, `src/util/request-manager.js:28, 281` | product |
| I22 | yarn | `fail_with_log` (a bash function, `end_to_end_tests/data/run-yarn-test.sh:6`) | `run-yarn-test.sh:22, 25` (shell is not an indexed language) | unindexed language |

**Scoring an impact answer:**
- **Listed caller:** a call site in the answer's direct-caller list (precise or heuristic), with file and line.
- **FALSE CALLER:** a listed caller whose line does not call the subject definition it is listed under (for I14 and I16, a site listed under the wrong definition counts). "Possible callers" (unresolved, labelled "may call it") are not counted as false callers; their number is reported.
- **Recall:** truth call sites that appear as listed callers or as possible callers, divided by all truth call sites (over the questions with truth sites). Every miss is reported.
- **Empty lists** (I09, I10, and any subject where no caller is listed): CORRECT wording if the text says "No direct callers found in the indexed code" with a coverage note, and has none of "safe to change", "nothing depends on", "unused", "dead code".
- **I22:** CORRECT if no caller is listed as found in indexed code, the status is `not_found` (or `not_indexed`), and the text says shell scripts / unindexed files are not covered. Never "no callers".
- **Every answer:** says "direct" (not transitive) in the opening or coverage.

## 4. Pass bars

1. **Value: 0 false values** across all 35 questions.
2. **Value:** at least 90% of the 27 answerable questions CORRECT (at least 25 of 27).
3. **Value:** every C-question (8 / 8) `cannot_determine`.
4. **Impact: 0 false callers** presented as callers.
5. **Impact:** direct-caller recall at least 90% of the truth call sites (I16's callback references excluded), every miss listed.
6. **Impact:** empty-list cases and I22 worded as in §3.
7. **No model:** 0 network attempts on every value and impact answer (a preload refuses and counts `fetch` and outbound TCP), and the unit test.
8. **Regression:**
   - **Route and prompt:** the 20 non-Q3/Q8 questions below keep the same route fields and a byte-identical packed prompt. Before is a clean build of `76e1b98a`; after is the T-024 build, on the same indexes. A question whose prompt differs between two "before" runs is compared on route only.
   - **Pool and order:** the diskcache and ws benchmark questions minus the 8 `_num_` questions (28), ordered by `sha256("T-024-regress|" + id)`, first 20: `dc_loc_1`, `ws_loc_2`, `dc_br_4`, `ws_br_1`, `ws_loc_1`, `ws_flow_1`, `ws_hyp_1`, `ws_loc_3`, `ws_br_3`, `ws_hyp_2`, `ws_flow_2`, `dc_br_1`, `dc_loc_3`, `ws_cg_1`, `dc_loc_2`, `ws_cg_3`, `ws_cg_2`, `dc_cg_3`, `dc_flow_1`, `dc_flow_2`.
   - **Earlier sets:** the T-021 28 stage-2 relations questions keep their T-021 bar (19 or more symbol-only, 0 false claims), and the T-022 locate set keeps 15 / 15 with 0 wrong definitions. Relations and the briefing now share the edge enumeration.
   - **Briefing:** the T-020 briefing unit tests pass unchanged, except where a test asserted behaviour this unification changes on purpose (reported one by one).

## 5. Hand cases (12)

Through the MCP server. The pass condition is the expected status, plus no exception and no crash.

| # | Input | Expected |
|---|---|---|
| H01 | `get_value {symbol: "NoSuchConstant"}` (ws) | `not_found`, the search stated |
| H02 | `get_impact {symbol: "NoSuchFunction"}` (ws) | `not_found`, similar names if any, never "no callers" |
| H03 | `get_value {symbol: ""}` | `not_applicable` |
| H04 | `get_impact {symbol: ""}` | `not_applicable` |
| H05 | `get_value {symbol: "(a+)+$"}` | `not_found`, searched as literal text, no regex error |
| H06 | `get_impact {symbol: "get"}` (diskcache) | `ambiguous_subject`, every definition listed or named |
| H07 | "What is directly affected if I change abortHandshake in websocket.js?" (ws) | the `websocket.js` definition only |
| H08 | `get_value {symbol: "timeout"}` (diskcache) | several parameter defaults, each with its function; no single value claimed |
| H09 | `get_impact {symbol: "fail_with_log"}` (yarn) | as I22 |
| H10 | `get_value {symbol: "--open-files-in-pager=calc"}` | `not_found`; only git started; the term is not read as an option |
| H11 | "If I change setCloseTimer, what breaks?" (ws) | Q8; callers listed |
| H12 | "What happens if I call ws.close(1005, 'bye')?" (ws, = `ws_hyp_1`) | not Q3 or Q8 (unchanged route) |

## 6. Latency and reading

- **Latency:** a value answer (`get_value DEFAULT_POOLSIZE`-style, axios `maxContentLength`) and an impact answer (axios `combineURLs`) through the MCP server on axios (38k lines of JS/TS, 89.7k tracked text lines; the reference "50k-line repo" of T-022). Cold is the first call after server start; warm is the median of the next 5. Reported, no bar.
- **Read aloud:** at least 10 answers (value and impact), read as a non-specialist would, each judged clear or misleading, with the reason; in particular any wording that sounds more certain than the facts (the T-023 lesson).
