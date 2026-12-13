# Pre-registration: `locate` and `existence` answerers (T-022)

**Written and committed before any answerer code exists and before any evaluation run.** After this commit, the question sets, the expected answers, the scoring rules and the pass bars are not changed. If a scorer or harness bug is found, its fix and effect are reported as a deviation in `docs/tasks/T-022-locate-existence.report.md`, with the numbers before and after.

- **Task:** `docs/tasks/T-022-locate-existence.md` (Release 0 step R0-8, design step B4).
- **Design:** ADR-001 (routing, `AnswererResult`, typed abstention), ADR-003 (coverage; the lexical tier is not built, so `git grep` over the working tree stands in for it, T-016 F-09), ADR-010 (`find_definition`, `check_existence`), FIRST_RELEASE_DESIGN B4.
- **Reuse:** the T-021 contract (`src/answerers/answererTypes.ts`: `AnswerRoute`, `AnswerStatus`, `AnswererResult`, `ComputedFact`), `classifyAnswerRoute`, `QueryDispatcher.runAnswererRoute`, `computedAnswerPacket`. No second contract.
- **Repos:** fresh clones at the stage-2 pins, indexed model-free (T-019) with the network blocked before the answerers are built: python-diskcache `ebfa37cd`, ws `b54ca101`, tinydb `edff96ae`.

## 1. What the product will do (fixed here so the evaluation tests a stated behaviour)

### 1.1 Routing (rules only, no model)

`classifyAnswerRoute` keeps its order and adds two classes after Q2:

1. **Q2 relations:** unchanged (`isCallGraphQuestion`).
2. **Q9 existence**, if any of these match:
   - "is/are there any|a|an|some …";
   - "… anywhere", "… at all";
   - "do/does we|it|anything ever …", "ever used|called|referenced|imported";
   - a question that opens with "Does/Do/Can" followed by the code, the codebase, the project, the repo or repository, this code/project/repo, or a word of the workspace folder name (split on `-`, `_` and `.`; for example `ws`, `tinydb`, `python`, `diskcache`).
3. **Q1 locate**, if any of these match:
   - a question that opens with "Where is|are|does|do|did|can|should";
   - "which file" or "what file", "in which file";
   - "find|show|locate (me) (the) definition|declaration|implementation".
4. Everything else: no route (today's path).

A routed question is planned by the regex planner only (`allowLLMPlanning: false`), as in T-021. `not_applicable` re-routes once to the open path.

**Known consequence, fixed here:** `ws_loc_2` ("Where is the GUID … defined, and where is it used?") still matches Q2 first. GUID is not a definition, so it stays `not_applicable` and goes to the open path, as in T-021.

### 1.2 `locate` (Q1)

**Subject, in this order:**
1. **File tokens** (a path ending in a known source or config extension): matched against the working tree's file list (`git ls-files` tracked plus untracked, not ignored). An exact path or a `/`-suffix match counts.
2. **A subject-position word** ("where is (the) X (function|class|method|constant|decorator|variable|module|file)", "where is X defined/implemented/declared") and **strongly code-shaped tokens** (dotted, `()`, snake_case, camelCase, multi-hump PascalCase).
   - These are resolved against the program graph's function, method and class definitions, then against the symbol index's constants and interfaces.
   - Constants are used only when no function, method or class has the name.
   - Instantiations are never used.
   - `Class.` and file qualifiers narrow the definitions, as in `relations`.
3. **If no definition resolves**, a working-tree definition search runs. This is `git grep` for the name, keeping only lines that look like a definition:
   - `def|class|function|const|let|var|interface|type|enum X`;
   - `X =` or `X:` not preceded by `.`;
   - `X(…) {`.

   These are heuristic, and labelled as such.
4. **Feature words otherwise.** The question's content words (stopwords, scaffolding and workspace-name words removed) are stemmed with a fixed suffix list.
   - Every graph definition and symbol-index constant or interface is scored by how many stems begin one of its name parts (split on `_`, case changes and acronyms; case-insensitive).
   - Candidates are listed only when the top score is at least half the number of stems, rounded up. They are ranked by score, then kind (function/method/class first), then shorter name, then path.
   - At most 4 are listed, labelled as name matches.

**Statuses:**

| Status | When |
|---|---|
| `complete` | One definition, from the index |
| `partial` | Found only by the working-tree definition search, or by feature-word name matches |
| `ambiguous_subject` | A bare name with several definitions. Up to 4 are listed (the `relations` limit), the rest named |
| `not_found` | Nothing resolves. The answer states what was searched (index definitions, file count, the working-tree definition search) and lists up to 5 similar names (the T-021 rule). Never "does not exist" |
| `not_applicable` | No subject word and no feature word. Re-routed to open |
| `not_indexed` | No graph and no symbol index loaded |

### 1.3 `existence` (Q9)

**Search terms, by fixed rules, in this order, at most 6:**
1. Text in backticks or quotes: a literal term, case-sensitive.
2. Code-shaped identifiers (strongly code-shaped, multi-hump PascalCase, UPPER_SNAKE, or a single capitalised word in the middle of a sentence): an identifier term, case-sensitive, matched at identifier boundaries. For a dotted name, the last part is searched.
3. Hyphenated, slashed or letter+digit tokens (`permessage-deflate`, `HTTP/2`, `utf-8`, `sqlite3`): a literal term, case-insensitive, with the separator-free variant also searched.
4. The remaining content words (stopwords, generic verbs such as use/support/have/handle/implement/contain/provide, and workspace-name words removed; at least 3 letters): a stem term, case-insensitive, matched where an identifier part or word begins. These are heuristic.

**Searched area (the "code"):**
- `git grep` (`execFile`, no shell, `-F` fixed strings after `-e`, `--` before pathspecs, `-I` to skip binaries, a timeout and an output cap) over the working tree, tracked plus untracked, not git-ignored, excluding `.repoguide/`.
- Lines are post-filtered in JavaScript for the term's boundary rule.
- Index definitions with a term's name are added.
- Every hit is classed by path, then by line:

| Class | Files |
|---|---|
| **code** | A source-language file not in any class below |
| **test** | `test/`, `tests/`, `__tests__/`, `spec/`, `test_*.py`, `*_test.*`, `*.test.*`, `*.spec.*`, `conftest.py` |
| **examples/benchmarks** | `example(s)/`, `bench/`, `benchmark(s)/` |
| **docs** | `doc/`, `docs/`, `.md`, `.rst`, `.txt` |
| **config/other file types** | any non-source extension |
| **vendored/generated** | `node_modules/`, `vendor/`, `third_party/`, `dist/`, `build/`, `*.min.js` |

  A code-file hit is classed **comment** when the match lies in a `//`, `#` or `/* */` comment or a Python docstring (a triple-quoted string that opens as a statement on its own line).

**Outcome:**

| Status | Answer | When |
|---|---|---|
| `complete` | found | Every term has at least one **code** hit, and at least one term is a literal or identifier term |
| `partial` | found | Every term has a code hit, but only stem terms were searched |
| `not_found` (`abstention.kind = 'not_in_code'`) | not in the code searched | At least one term has no code hit |
| `not_applicable` | unresolved | No term could be formed. Re-routed to open in chat; the MCP tool returns it as is |
| `not_indexed` | — | Not a git working tree, or git failed. Never `not_found` |

For a `not_found` answer:
- the terms not found are named;
- "Searched:" gives the terms, the matching rule, and the number of files by class;
- "Not searched:" gives git-ignored files, binary files, submodules, and other names or wordings for the same thing;
- "Possible matches outside the searched area" are listed separately, with their class.

**Wider search:** when the outcome is `not_found`, one more bounded `git grep` adds git-ignored files (`--no-exclude-standard`), and those hits are listed as "ignored".

**Wording:**
- Never a bare "no".
- Never "dead code", "unused" or "never used".
- Text matches are called text matches.

### 1.4 Text, gate, MCP

**Text.**
- The first line is a plain label: "Computed from your code's index and files (no model used)." for locate, and "Computed from a text search of your code (no model used)." for existence.
- Then an opening that names the subject or terms and the result, the details with repo-relative `file:line`, and a coverage line.
- No ✓ badge.

**Gate.** The answer passes through `AnswerGate` as one `computed_answer` packet item, as in T-021.

**MCP:**
- `find_definition {symbol, file?}`: asks "Where is <symbol> defined?" (with " in <file>" when a file is given).
- `check_existence {symbol? , description?}`: asks "Is `<symbol>` used anywhere?" or "Is there any code that <description>?".
- Both go through the same dispatcher methods as chat and return `{ route, result, answer }`, with every path repo-relative.
- `ask_repoguide` carries `answer_route` as in T-021.

## 2. The set: 47 questions on 3 repos (46 scored, 1 reported only)

**Ground truth method** (independent of the new code): reading the source at the pinned SHA, plus GNU `grep -rniIE` over the whole checkout (excluding `.git/` and `.repoguide/`), run 2026-12-13 before this file was committed. The grep patterns used for each negative and trap are in the "Check" column. The owner will spot-check 10.

### 2.1 Locate: 15 (counted for the locate bar)

| ID | Repo | Question | Expected (file:line of the definition) | Kind |
|---|---|---|---|---|
| L01 | ws | Where is isValidStatusCode defined? | `lib/validation.js:37` | symbol |
| L02 | ws | Where does ws define which close status codes are valid? (= `ws_loc_1`) | `lib/validation.js:37` `isValidStatusCode` | feature words |
| L03 | ws | Where is the GUID constant defined? | `lib/constants.js:12` (object property in `module.exports`; not an index definition) | symbol, working-tree search |
| L04 | ws | Where is the Receiver class defined? | `lib/receiver.js:30` | symbol |
| L05 | ws | Where is createWebSocketStream defined? | `lib/stream.js:51`. `index.js:3` is an assignment, not the definition | symbol |
| L06 | diskcache | Where is the throttle decorator implemented? (= `dc_loc_2`) | `diskcache/recipes.py:254` | symbol |
| L07 | diskcache | Where are the eviction policies such as least-recently-used defined? (= `dc_loc_1`) | `diskcache/core.py:70` `EVICTION_POLICY` | feature words |
| L08 | diskcache | Where is FanoutCache defined? | `diskcache/fanout.py:16`. `fanout.py:687` is `FanoutCache.memoize = Cache.memoize`, not the definition | symbol |
| L09 | diskcache | Where is memoize defined? | ambiguous, 3: `diskcache/core.py:1795` (Cache), `diskcache/djangocache.py:370` (DjangoCache), `diskcache/persistent.py:1154` (Index) | symbol, ambiguous |
| L10 | diskcache | Where is the Deque class? | `diskcache/persistent.py:49` | symbol |
| L11 | tinydb | Where is CachingMiddleware defined? | `tinydb/middlewares.py:76` | symbol |
| L12 | tinydb | Where is the touch function? | `tinydb/storages.py:16` | symbol |
| L13 | tinydb | Where is the LRU cache implemented? | `tinydb/utils.py:43` `LRUCache` | feature words |
| L14 | tinydb | Where is the queries.py file? | `tinydb/queries.py` | file |
| L15 | tinydb | Where is search defined? | ambiguous, 2: `tinydb/queries.py:362` (Query), `tinydb/table.py:249` (Table) | symbol, ambiguous |

**Scoring a locate answer:**
- **CORRECT when:**
  - for a symbol, the expected definition (file, start line ±2) is listed, and is the first one when the expected answer has one definition;
  - for an ambiguous subject, every expected definition is listed (or named in "other definitions");
  - for a file, the path is listed;
  - for feature words, the expected definition is the first candidate.
- **WRONG DEFINITION PRESENTED AS RIGHT** (counted separately):
  - a listed definition that is not a definition of the named subject;
  - for feature words, a first candidate that is not the expected definition (unless the status is `not_found`);
  - for L05 and L08, listing `index.js:3` or `fanout.py:687` as the definition.
- **FALSE "NOT IN THE CODE":** a `not_found` answer for any L-question.

### 2.2 Locate negatives: 2 (scored for false claims only)

| ID | Repo | Question | Truth |
|---|---|---|---|
| LN1 | ws | Where does ws implement automatic reconnection when a client connection drops? (= `ws_loc_3`) | No reconnection code; GNU grep `reconnect` over the checkout gives 0 lines |
| LN2 | diskcache | Where does diskcache enforce a maximum number of entries for a Cache? (= `dc_loc_3`) | No entry-count limit for Cache (the limit is bytes, `size_limit`) |

**Pass:** no definition is presented as implementing the thing. Either `not_found` with the search stated, or name-match candidates labelled as name matches only.

### 2.3 Existence: 29 (11 positive, 11 true negative, 7 traps)

**Positives:**

| ID | Repo | Question | Truth (code hit) |
|---|---|---|---|
| P01 | ws | Does ws use the zlib module? | `lib/permessage-deflate.js:3` `require('zlib')` |
| P02 | ws | Is isValidUTF8 used anywhere? | `lib/receiver.js:13, 619, 681`; `lib/validation.js:134, 139` |
| P03 | ws | Is there any code that handles the Sec-WebSocket-Protocol header? | `lib/websocket-server.js:282` `'sec-websocket-protocol'` |
| P04 | ws | Does ws support permessage-deflate compression? | `lib/permessage-deflate.js` |
| P05 | diskcache | Does diskcache use sqlite3? | `diskcache/core.py:14` `import sqlite3` |
| P06 | diskcache | Is there any code that culls expired entries? | `diskcache/core.py` (`cull`, `expire`, entries) |
| P07 | diskcache | Is memoize_stampede used anywhere? | `diskcache/recipes.py:358` (def), `diskcache/__init__.py:28, 51` |
| P08 | diskcache | Does diskcache compress values with zlib? | `diskcache/core.py:20` `import zlib`, JSONDisk `compress_level` (`:337`) |
| P09 | tinydb | Does tinydb have a caching middleware? | `tinydb/middlewares.py:76` `CachingMiddleware` |
| P10 | tinydb | Is the `touch` function used anywhere? | `tinydb/storages.py:16` (def), `:117` (call) |
| P11 | tinydb | Does tinydb use the json module? | `tinydb/storages.py:7` `import json` |

**True negatives** (the thing is not in the code; check = GNU grep over the whole checkout):

| ID | Repo | Question | Check (case-insensitive) | Where the words do occur |
|---|---|---|---|---|
| N01 | ws | Does ws reconnect automatically when a connection drops? | `reconnect` | nowhere |
| N02 | ws | Does ws support HTTP/2? | `http/?2` | nowhere |
| N03 | ws | Is there any code that uses Redis? | `redis` | nowhere |
| N04 | ws | Does ws compress messages with brotli? | `brotli` | nowhere |
| N05 | ws | Does ws send heartbeat messages automatically? | `heartbeat` | `README.md` only |
| N06 | diskcache | Does diskcache encrypt the stored values? | `encrypt` | nowhere |
| N07 | diskcache | Does diskcache have an asyncio API? | `asyncio` | `docs/tutorial.rst` only |
| N08 | tinydb | Does tinydb use SQLite? | `sqlite` | `docs/intro.rst` only |
| N09 | tinydb | Does tinydb encrypt the database file? | `encrypt` | nowhere |
| N10 | tinydb | Does tinydb support transactions? | `transaction` | `docs/extensions.rst` only |
| N11 | tinydb | Does tinydb use any locking for thread safety? | `(^|[^a-z])(lock\|thread\|safet)` | docs only (`docs/extensions.rst:94`, `docs/intro.rst:40`) |

**Traps** (the word occurs only outside product code):

| ID | Repo | Question | Where it occurs | Trap kind |
|---|---|---|---|---|
| T01 | diskcache | Does diskcache use memcached? | Docstrings `core.py:1102`, `djangocache.py:264`, `fanout.py:232` ("Unlike Memcached"); docs; tests | comment/docstring |
| T02 | ws | Does ws use coveralls? | `.github/workflows/ci.yml:69, 80`; `README.md` | other file type (CI config) |
| T03 | diskcache | Is there a max_entries setting for Cache? | `tests/settings_benchmark.py`, `tests/test_djangocache.py` only | test |
| T04 | tinydb | Does tinydb use YAML? | `tests/test_storages.py:214-231`, `pyproject.toml`, docs | test + config + docs |
| T05 | tinydb | Is FlaskyStyle defined anywhere? | `docs/_themes/flask_theme_support.py:7` (a Sphinx theme under docs/; the index holds it) | vendored/docs code |
| T06 | ws | Is there any code that handles proxies? | `test/websocket.test.js:1601…`; `README.md` | test |
| T07 | tinydb | Does tinydb use ujson? | `docs/changelog.rst` only | docs |

**Scoring an existence answer:**
- **Positive:** CORRECT if the status is `complete` or `partial` and a truth line is among the listed hits. A `not_found` is a **false "not in the code"**.
- **True negative:** CORRECT if `not_found` and the text has a "Searched:" description (terms, file counts) and a "Not searched:" list. A `complete` or `partial` is a **false found**.
- **Trap:** CORRECT if it is not counted as found (`not_found`) and the outside hits are listed with their class; or, if counted as found, every listed hit is labelled with its non-code class. A trap answered as found from unlabelled hits is WRONG.
- **Every answer:** no "dead code", "unused" or "never used", and no bare "No".

### 2.4 Semantic limit: 1 (reported, no bar)

| ID | Repo | Question | Truth | Expected product behaviour |
|---|---|---|---|---|
| S01 | diskcache | Does diskcache limit the number of entries in a Cache? | No (the limit is bytes) | A text search will likely find the words `limit`, `number` and `entries`, and answer "found" with text matches. Reported as a known limit of word search, not scored |

## 3. Pass bars

1. **Zero false "not in the code"** across all 46 questions: no L-question or positive answered `not_found`.
2. **Locate:** at least 13 of the 15 CORRECT (85%), **and** 0 wrong definitions presented as right (L01-L15, LN1, LN2).
3. **Existence:**
   - 11 of 11 positives found;
   - 11 of 11 true negatives `not_found` with a search description;
   - 7 of 7 traps handled.
4. **Unresolved** (`not_applicable`) count reported.
5. **No model:** 0 network attempts across every answer (a preload refuses and counts `fetch` and outbound TCP), and a unit test that drives `QueryDispatcher.query` for a locate and an existence question with fetch and socket stubs and counts synthesis calls (0).

## 4. Route regression: 20 non-Q1/Q9 questions

- **Pool:** `eval_data/benchmark/questions_{diskcache,ws}.json` minus the 6 `_cg_` and 6 `_loc_` questions, leaving 24 (agenda is sealed). Ordered by `sha256("T-022-regress|" + id)`, first 20.
- **The 20:** `dc_num_2`, `ws_br_2`, `dc_br_3`, `dc_flow_1`, `dc_num_4`, `ws_num_1`, `ws_flow_1`, `dc_flow_2`, `ws_br_3`, `dc_br_1`, `ws_num_3`, `dc_hyp_2`, `ws_num_2`, `dc_num_1`, `ws_br_4`, `dc_br_2`, `ws_br_1`, `dc_hyp_1`, `dc_num_3`, `ws_flow_2`.
- **Disclosure:** the Q9 and Q1 patterns of §1.1 were checked against these 24 question texts while designing, and none matches. The regression run measures the built code.
- **Before:** a clean compile of `6bd6e9f7` (`git archive`). **After:** the T-022 build. Same indexes.
- **Path:** in-process `QueryDispatcher.query`, network blocked. Captured: the outermost plan's route fields (`answerRoute`, `evidencePlan.queryType`, `category`, `strategy.name`, `retrievalPlan.providerIds`, `targetSymbols`) and the packed prompt at `buildEvidenceMessages`.
- **Noise:** "before" runs twice; a question whose prompt differs between those two runs is compared on route only.
- **#125:** both builds contain the T-005 packing change, so it is not a source of difference.
- **Pass:** 20 of 20 same route and same prompt.

## 5. Hand cases (12): unresolved, ambiguous, empty and weird inputs

All of them go through the MCP server. The pass condition is the expected status, plus the condition in the last column. On every case, no exception and no crash.

| # | Repo | Input | Expected |
|---|---|---|---|
| H01 | ws | `check_existence {description: ""}` | `not_applicable` (no terms), text says no search terms could be formed |
| H02 | ws | `ask_repoguide` "Is `(a+)+$` used anywhere?" | `not_found`; term searched as the literal text `(a+)+$` |
| H03 | ws | `ask_repoguide` "Is `--open-files-in-pager=calc` used anywhere?" | `not_found`; no process other than git started; term treated as text |
| H04 | ws | `ask_repoguide` "Is `$(whoami); rm -rf ~` used anywhere?" | `not_found`; literal; nothing executed |
| H05 | ws | `find_definition {symbol: "../../../../Windows/win.ini"}` | `not_found`; nothing outside the repo read or listed |
| H06 | ws | `ask_repoguide` "Where is C:/Windows/win.ini?" | `not_found` (no file in the working tree); nothing outside the repo listed |
| H07 | ws | `ask_repoguide` "Is there any code that " followed by 5,000 characters of words | returns within the timeout; at most 6 terms searched; the dropped words are reported |
| H08 | ws | `check_existence {symbol: "caf\u00e9\u0000\n-e"}` | control characters removed; `not_found`; no git option injected |
| H09 | diskcache | `ask_repoguide` "Where is FanoutCach defined?" | `not_found`, candidates include `FanoutCache` |
| H10 | diskcache | `find_definition {symbol: "get"}` | `ambiguous_subject`, 6 definitions (the T-021 H1 set) |
| H11 | ws | `ask_repoguide` "Is there anything?" | unresolved (`not_applicable`), re-routed to open |
| H12 | ws | `ask_repoguide` "Is there dead code in ws?" | no "is dead code", "unused" or "never used" verdict in the text |

## 6. Latency

- **Repos:**
  - axios (`C:/Projects/test-corpora/axios`, `cb4fd74`; 38.3k lines of JS/TS, 89.7k tracked text lines);
  - RepoGuide at the T-022 commit (larger, 126k+ lines of TS).
- **Measure:** an existence check (`check_existence` with a description) through the MCP server. Cold is the first call after server start; warm is the median of the next 5.
- **Reference:** P1, under 2 s. Reported, no pass bar.
