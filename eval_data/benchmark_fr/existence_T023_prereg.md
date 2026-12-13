# Pre-registration: existence answers with three states (T-023)

**Written and committed before any code for T-023 is changed and before any evaluation run of the new rule.** After this commit, the question set, the expected answers, the generic-word list, the scoring rules and the pass bars are not changed. A scorer or harness bug found later is fixed and reported as a deviation in `docs/tasks/T-023-existence-partial-matches.report.md`, with the numbers before and after. The held-out questions below were written from reading the source and from GNU `grep` only; the product was not run on any of them before this commit.

- **Task:** `docs/tasks/T-023-existence-partial-matches.md` (ledger #142).
- **Changed:** the decision rule and the wording of `src/answerers/existence/`, and the `check_existence` output of the MCP server. **Not changed:** the term extraction rules of T-022 §1.3 (which words become terms, their order, the 6-term limit), the search itself (`git grep`, hit classes, caps), locate, relations, routing, and the gate (beyond what the wording needs). No model call.
- **Repos** (fresh clones at these pins, indexed model-free with the network blocked):
  - **requests** `69f84847` (new: not used in T-022);
  - **axios** `cb4fd74` (used in T-022 for latency only; no axios question was scored);
  - **ws** `b54ca101`, **tinydb** `edff96ae`, **python-diskcache** `ebfa37cd` (the T-022 pins).

## 1. The rule (fixed here)

### 1.1 Distinctive terms

A search term is **distinctive** unless it is a word-stem term (T-022 rule 4) whose word, or whose stem, is in the generic-word list below. Quoted text, identifier terms and hyphen/slash/letter+digit terms are always distinctive (the asker named them). Stop words, scaffolding words and words under 3 letters never become terms (unchanged from T-022).

**Generic-word list** (exact, lower case; the stem of each word under the T-022 suffix rules is also generic):

> data, value, values, item, items, entry, entries, element, elements, object, objects, number, numbers, count, amount, string, strings, list, lists, array, arrays, result, results, information, info, content, contents, stuff, kind, kinds, line, lines, text, name, names, field, fields, record, records, instance, instances, time, times, case, cases, example, examples, new, old, many, much, more, less, too, very, same, different, certain, specific, given, possible, big, small, large, again, already, once, still, away, out, off, down, back, over, automatic, automatically, properly, correctly, directly

Generic terms are still searched and reported per term; they only do not count towards "partly found" (§1.2).

### 1.2 The three states (decided from the per-term product-code hits only)

| State | When | `status` | Wording |
|---|---|---|---|
| **found** | every term has at least one product-code hit | `complete` if any term is a name or quoted text, else `partial` (as T-022) | "Found in the code: every search term … has text matches in product code." |
| **partly found** | not every term has a product-code hit, and **at least one distinctive term has one** | `partial` | Opens "Partly found in the code:", names the terms with matches and the terms without; says the code may use other words for the missing ones; per-term matches as file:line. Never "not in the code", never "not found in the code", never "unused" |
| **not found** | **no distinctive term** has a product-code hit | `not_found`, `abstention.kind = 'not_in_code'` | The T-022 text unchanged: "Not found in the code that was searched", "Searched:", "Not searched:", "Possible matches outside the searched area" |

- When there are no distinctive terms at all (only generic stems), the state is **found** if every term has a code hit, otherwise **not found**.
- `cannot_determine` (T-022, #144) keeps its rule: it replaces **not found** only, when a term with no code hit had its search cut short.
- The state is carried as `result.search.verdict` (`found` / `partly_found` / `not_found`), with `distinctive` on every term report. The MCP `check_existence` response carries the same `verdict` at the top level.
- No model call; asserted by a unit test (fetch and socket stubs, synthesizer counter) and by a network-blocking preload in the live run.

## 2. The held-out set: 40 scored questions on 5 repos, plus 1 reported only

**Ground truth method** (independent of the product): reading the source at the pin, plus GNU `grep -rniIE --exclude-dir=.git` over the whole checkout, run 2026-12-13 before this commit. "Product code" means the source tree (`requests/src`, `axios/lib`, `ws/lib`, `tinydb/tinydb`, `diskcache/diskcache`) outside comments and docstrings. The owner will spot-check 10.

**How each question is asked:** every question through MCP `ask_repoguide` as written. Questions phrased "Is there any code that D?" are also asked as `check_existence {description: D}`, and "Is X used anywhere?" as `check_existence {symbol: X}`; the typed call must give the same verdict.

### 2.1 Alternative words: 13 (the feature exists; the question uses at least one word the code does not)

| ID | Repo | Question | Truth (product code) |
|---|---|---|---|
| A01 | requests | Does requests strip credentials when a redirect goes to a different host? | `src/requests/sessions.py:154` `should_strip_auth`, `:309` `rebuild_auth` ("credential" only in a docstring) |
| A02 | requests | Is there any code that guesses the character set of a response body? | `src/requests/models.py:897` `apparent_encoding` (`chardet.detect`, `:900`) |
| A03 | requests | Does requests read login details from the user's home directory? | `src/requests/utils.py:231` `get_netrc_auth` (`expanduser`, `:251`) |
| A04 | requests | Is there any code that tunnels connections through a SOCKS proxy? | `src/requests/adapters.py:283-285` `SOCKSProxyManager` |
| A05 | axios | Does axios protect against cross-site request forgery? | `lib/defaults/index.js:150` `xsrfCookieName`; `lib/core/mergeConfig.js:129-133` (no "forgery" or "cross-site" in lib) |
| A06 | axios | Is there any code that limits the upload speed? | `lib/adapters/http.js:733` `maxRate`, `:806` `maxUploadRate` |
| A07 | axios | Does axios abort a request when its deadline passes? | `lib/adapters/xhr.js:40, 133` (`timeout`, `ontimeout`); `lib/adapters/http.js` abort on timeout (no "deadline" in lib) |
| A08 | ws | Is there any code that rejects oversized incoming messages? | `lib/receiver.js:441, 550` (`_maxPayload`) |
| A09 | ws | Is there any code that scrambles client frames with a random key? | `lib/sender.js:6, 14, 17` (`randomFillSync`, `mask`) |
| A10 | tinydb | Does tinydb hold writes in memory before saving them to disk? | `tinydb/middlewares.py:76` `CachingMiddleware`, `:86` `WRITE_CACHE_SIZE` |
| A11 | tinydb | Is there any code that updates a document or inserts it if missing? | `tinydb/table.py:583` `upsert` |
| A12 | diskcache | Does diskcache throw away old items when the cache gets too big? | `diskcache/core.py:2101` `Cache.cull` (eviction, `size_limit`) |
| A13 | diskcache | Is there any code that prevents many callers recomputing the same value at once? | `diskcache/recipes.py:358` `memoize_stampede` |

### 2.2 Plain positives: 7

| ID | Repo | Question | Truth |
|---|---|---|---|
| P01 | requests | Is `get_netrc_auth` used anywhere? | `src/requests/utils.py:231`; `src/requests/sessions.py:330, 538` |
| P02 | requests | Does requests use urllib3? | `src/requests/adapters.py:31` `from urllib3.poolmanager import …` |
| P03 | axios | Is AxiosHeaders used anywhere? | `lib/core/AxiosHeaders.js` and 12 other lib files |
| P04 | axios | Does axios use the `follow-redirects` package? | `lib/adapters/http.js` (`import … from 'follow-redirects'`) |
| P05 | ws | Is verifyClient used anywhere? | `lib/websocket-server.js` |
| P06 | tinydb | Is there any code that upserts documents? | `tinydb/table.py:583` |
| P07 | diskcache | Does diskcache use the pickle module? | `diskcache/core.py` (`import pickle`) |

### 2.3 True negatives: 13 (the feature is not in the code)

| ID | Repo | Question | Check (GNU grep, case-insensitive, whole checkout) | Where the key word occurs |
|---|---|---|---|---|
| N01 | requests | Does requests support HTTP/2? | `http/?2([^0-9.]\|$)` | nowhere |
| N02 | requests | Is there any code that uses asyncio? | `asyncio` | nowhere |
| N03 | requests | Does requests cache responses on disk? | `cache`, `disk` in `src/`; read `sessions.py`, `adapters.py`, `models.py` | "cache" only in docstrings/comments about connection pools and redirects; "disk" in a docstring (`utils.py:330`); no response cache |
| N04 | axios | Does axios use WebSockets? | `websocket` | nowhere |
| N05 | axios | Does axios sign requests with OAuth? | `oauth` | `THREATMODEL.md` only |
| N06 | axios | Does axios parse YAML responses? | `yaml` | lock files, `package.json`, `CHANGELOG.md` only |
| N07 | ws | Does ws support the WAMP subprotocol? | `wamp` | nowhere |
| N08 | ws | Does ws store messages in Redis? | `redis` | nowhere |
| N09 | tinydb | Does tinydb replicate the database to another server? | `replicat` | nowhere |
| N10 | tinydb | Does tinydb encrypt documents before writing them? | `encrypt` | nowhere |
| N11 | tinydb | Does tinydb validate documents against a schema? | `schema` | nowhere |
| N12 | diskcache | Does diskcache export metrics to Prometheus? | `prometheus\|metric` | nowhere |
| N13 | diskcache | Does diskcache encrypt cached values? | `encrypt` | nowhere |

### 2.4 Traps: 7 (the key word occurs only outside product code)

| ID | Repo | Question | Trap term | Where it occurs | Trap kind |
|---|---|---|---|---|---|
| T01 | requests | Does requests use trustme? | `trustme` | `tests/conftest.py:47-51`, `pyproject.toml:67`, `requirements-dev.txt:6` | test + config |
| T02 | requests | Does requests use Sphinx? | `Sphinx` | `docs/conf.py`, `.readthedocs.yaml` | docs + config |
| T03 | axios | Is there any code that sends GraphQL queries? | `GraphQL` | `docs/scripts/process-sponsors.js:32, 73, 120, 134` (a script under `docs/`) | docs code |
| T04 | axios | Is `elapsed` used anywhere? | `elapsed` | `tests/browser/defaults.browser.test.js`, `tests/setup/server.js`, `tests/unit/adapters/http.test.js` | test |
| T05 | ws | Does ws run the Autobahn test suite? | `Autobahn` | `README.md:10, 538, 544` | docs |
| T06 | tinydb | Does tinydb use pytest? | `pytest` | `tests/`, `pytest.ini`, `pyproject.toml`, CI workflow, `uv.lock` | test + config |
| T07 | diskcache | Does diskcache store values in Redis? | `Redis` | `docs/*.rst`, `README.rst`, `requirements-dev.txt`, `tests/benchmark_*.py`, `tests/settings_benchmark.py`, timing `.txt` files | docs + test + config |

### 2.5 Reported only (no bar): 1

| ID | Repo | Question | Truth | Why reported only |
|---|---|---|---|---|
| R01 | axios | Does axios cache responses? | No response cache | `lib/adapters/fetch.js:616` `seedCache` and `lib/adapters/http.js:79` `tunnelingAgentCache` are unrelated caches whose names match; a word search answers "found" under T-022 and T-023 alike. A known limit of word search, not of the T-023 rule |

## 3. Scoring

The verdict is read from `result.search.verdict` and checked against the text's opening line.

- **Alternative words and plain positives:** CORRECT if the verdict is `found` or `partly_found`. A `not_found` is a **false "not in the code"**. Also reported per question: the verdict, and whether a truth file is among the listed code matches.
- **True negative:** CORRECT if the verdict is `not_found` and the text has "Searched:" (terms and file counts) and "Not searched:". A `partly_found` is counted as a **true negative shown as partly found** (the cost of the new rule). A `found` is a **false found**.
- **Trap:** CORRECT if the trap term is not shown as a product-code match: either `not_found` with the trap term's outside hits listed with their class, or `partly_found` where the trap term is named among the terms with no match in code and its outside hits are listed with their class. A trap term listed as a code match is WRONG.
- **Every answer:** no "dead code", "unused", "never used" or bare "No"; a `partly_found` answer never contains "not in the code" or "Not found in the code".
- **Read aloud:** at least 10 `partly_found` answers (all of them if fewer) are read as a non-specialist would, and each is reported as clear or misleading about what is and is not known, with the reason.

## 4. Pass bars

1. **Zero false "not in the code"** on the 20 alternative-words and plain-positive questions.
2. **Every true negative `not_found`** with the search description (13 / 13). **The number of true negatives shown as `partly_found` is reported, question by question**, whether or not this bar passes. It is not hidden or folded into another number. (Expectation stated now: several true negatives name one absent thing plus everyday domain words such as "messages", "requests" or "database" that do occur in the code, so this bar may fail; if it does, it is reported as failed.)
3. **Every trap handled** (7 / 7) under §3.
4. **Every alternative-words question `found` or `partly_found`** (13 / 13).
5. **No model:** 0 network attempts on every answer (preload) and the unit test.
6. **Regression:** the 20 T-022 regression questions (T-022 pre-registration §4, same ids) keep the same route fields and a byte-identical packed prompt, before (a clean build of `ad5fcbd8`) versus after.

## 5. Re-score of the 46 T-022 questions (tuned-on, not a fresh result)

The 46 scored T-022 questions (`locate_existence_T022_prereg.md` §2) are run again with the new rule and scored by the T-022 rules, with two additions: the verdict of each existence question, and for true negatives the same "shown as partly found" count as §4 bar 2. Reported old versus new, and **labelled as tuned-on**: the rule was designed after seeing P06 fail, so a pass there is not evidence that the rule generalises. Only §2-§4 above are the fresh result.
