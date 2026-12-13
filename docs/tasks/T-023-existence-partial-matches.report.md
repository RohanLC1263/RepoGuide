# T-023 report: existence answers with three states (found / partly found / not found)

**Result.**
- **The decision rule changed** from "found only if every term has a product-code match, otherwise not found" to three states: **found** (every term in product code), **partly found** (some distinctive term in product code, some term not), **not found** (no distinctive term in product code). A word stem on a fixed generic-word list (pre-registration §1.1) is not distinctive. [source]
- **Held-out set** (40 scored questions on 5 repos, pre-registered in `eval_data/benchmark_fr/existence_T023_prereg.md`, committed `e6b548c3` before any code change), through the real MCP server with the network blocked [verified-live]:
  - **false "not in the code": 0 of 20** existing features (13 alternative-words, 7 plain positives). The previous rule, run on the same questions with the build before this task, reported **9 of 20** as not found (A01, A03-A05, A07-A10, A12).
  - **true negatives: 4 of 13 `not_found`; 9 of 13 shown as `partly_found`** (N03, N05, N06, N07, N08, N09, N10, N11, N13). **Bar 2 FAILS.** 0 shown as found.
  - **traps: 7 / 7**; **alternative words: 13 / 13 found or partly found at the answerer, 12 / 13 through `ask_repoguide`** (A13 was routed to relations, then the open path: a routing bug outside this task, #146). **Bar 4 fails on the `ask_repoguide` path for that one question.**
  - **plain positives: 7 / 7 `found`.**
  - **No model:** 0 network attempts on every existence answer; the only 5 attempts in all runs are A13's open-path re-route (the same 5 in the build before the task). Unit test passes. **Bar 5 passes for the existence answers**; the one model-path question is #146.
  - **Wording:** 0 answers with "dead code", "unused", "never used" or a bare "No"; 0 `partly_found` answers containing "not in the code" or "Not found in the code"; 0 gate "could not confirm every citation" caveats.
- **Read aloud (all 21 `partly_found` answers):** 7 clear and pointing at the real code, 2 honest but uninformative, **12 misleading** (a thing that is absent, such as WAMP, OAuth, Redis, YAML or GraphQL, opens with "Partly found in the code" because "messages", "requests" or "documents" occur in the code). Recorded as [ledger] #145.
- **T-022 re-score (46 questions; TUNED-ON, not a fresh result):** false "not in the code" 1 → 0 (P06 now `partly_found`, `Cache.cull` listed); positives 10 → 11 / 11; true negatives `not_found` 11 → 6 / 11 (N01, N04, N05, N06, N09 now `partly_found`); traps 7 / 7 both; locate answers byte-identical (17 / 17 L and LN questions).
- **Regression (20 non-existence questions, T-022 §4 ids):** **20 / 20 same route, 20 / 20 byte-identical packed prompt**, before (clean build of `ad5fcbd8`) versus after; no question got an answerer route. The two "before" runs agree on 19 / 19 prompts; `ws_flow_2` timed out before building a prompt in the two runs that ran next to others, so it was compared from runs made alone (D5).

## 1. What was done

- **Pre-registration first** (`e6b548c3`): the rule, the generic-word list, a held-out set of 40 questions + 1 reported only, the scoring and the pass bars, written from reading the source and GNU `grep` only, before any code change and before any run of the product on those questions.
- **Rule** (`src/answerers/existence/existenceAnswerer.ts`):
  - `GENERIC_WORDS` (the pre-registered list, 79 words) and `isDistinctive(term)`: a stem term whose text is a listed word or the stem of one is not distinctive; names, quoted text and hyphen/slash/digit terms always are.
  - `existenceVerdict(perTerm)`: `found` if every term has a code hit; `partly_found` if not, but a distinctive term has one; otherwise `not_found`.
  - `partly_found` → `status: 'partial'`, no abstention; the wider git-ignored search still runs for the missing terms. `cannot_determine` (#144) still replaces only `not_found`; it carries no verdict.
  - Term extraction, the search, hit classes and caps are unchanged.
- **Wording:** a `partly_found` answer opens "Partly found in the code: `a` and `b` have text matches in product code, but `c` has none. The code may use other words for that part, so this does not show it is missing. Read the matches below to judge whether they are the thing asked about.", then one bullet per term (code matches as file:line, or "no match in code"), the "text matches" caveat, "Searched:" and "Not searched:", and the matches outside product code by class. In every state a generic term's bullet says "a common word, not counted on its own" (the only change to the `not_found` text).
- **Types** (`src/answerers/answererTypes.ts`): `SearchDescription.verdict` and `SearchTermReport.distinctive` (optional fields), and the `ExistenceVerdict` type. Nothing else in the contract changed.
- **MCP** (`src/mcp/mcpServer.ts`): `check_existence` returns `verdict` at the top level (null when there is none) next to `result` (with `result.search.verdict` and per-term `distinctive`); its description names the three states. `find_definition` output unchanged.
- **Tests** (`src/test/answerers/locateExistence.test.ts`, 18 → 21): the verdict rule (P06's shape, generic-only matches, identifier terms, every generic word and its stem); a fixture `partly_found` answer (wording, per-term bullets, outside class, no "not in the code"); a generic word in code that leaves an absence `not_found` and is labelled; the no-model test now also drives a `partly_found` question through `QueryDispatcher.query` and the typed `computeExistence` (0 fetch, 0 socket, 0 synthesis). Two T-022 not-found fixture questions with two or more distinctive words ("Does ws send heartbeat messages?", "Does ws compress with brotli?") are now partly found by design; the not-found test uses one-word forms of them, and the heartbeat question became the partly-found test.
- **Docs:** `README.md` (existence feature text, `check_existence` table row, agent guidance), `docs/ARCHITECTURE_AS_BUILT.md` (existence row).

## 2. Held-out set through the product path [verified-live]

Fresh clones at the pins (requests `69f84847`, axios `cb4fd74`, ws `b54ca101`, tinydb `edff96ae`, python-diskcache `ebfa37cd`), indexed model-free with fetch and outbound TCP refused (0 attempts). Every question through `ask_repoguide`; the 14 "Is there any code that…" / "Is X used anywhere?" questions also through `check_existence`. Verdict read from the text and, for `check_existence`, from `verdict` (they agree on all 14).

| ID | Verdict (`ask_repoguide`) | Score | Truth file among listed code matches |
|---|---|---|---|
| A01 strip credentials on redirect | partly_found | CORRECT | yes (`sessions.py:154`) |
| A02 guess character set | found | CORRECT | yes |
| A03 login details from home dir | partly_found | CORRECT | yes (`utils.py:270`) |
| A04 SOCKS tunnel | partly_found | CORRECT | yes (`adapters.py:67`) |
| A05 cross-site request forgery | partly_found | CORRECT | no (only `request` matched) |
| A06 limit upload speed | found | CORRECT | yes |
| A07 abort on deadline | partly_found | CORRECT | yes |
| A08 reject oversized messages | partly_found | CORRECT | no (only `messag` matched) |
| A09 scramble frames with random key | partly_found | CORRECT | yes (`sender.js:6`) |
| A10 hold writes in memory | partly_found | CORRECT | yes (`middlewares.py:86`) |
| A11 update or insert | found | CORRECT | yes |
| A12 throw away old items | partly_found | CORRECT | yes |
| A13 prevent recomputing | (open path, #146); `check_existence`: partly_found | answerer CORRECT; `ask_repoguide` not an existence answer | yes (`check_existence`) |
| P01-P07 | found (7 / 7) | CORRECT | 5 / 7 (P02, P03: the truth file is beyond the 5 listed matches per term) |
| N01, N02, N04, N12 | not_found | CORRECT (Searched / Not searched present) | — |
| N03, N05-N11, N13 | partly_found | **TN shown as partly found** | — |
| T01, T02, T04, T06 | not_found, trap term's outside hits listed by class | CORRECT | — |
| T03, T05, T07 | partly_found, trap term listed "no match in code", outside hits by class | CORRECT | — |
| R01 (reported only) | found (`seedCache`, `tunnelingAgentCache`) | known word-search limit | — |

**Pass bars** (pre-registration §4):

| # | Bar | Result |
|---|---|---|
| 1 | 0 false "not in the code" on 20 | **PASS** 0 / 20 |
| 2 | 13 / 13 true negatives `not_found` | **FAIL** 4 / 13; 9 shown as partly found |
| 3 | 7 / 7 traps | **PASS** |
| 4 | 13 / 13 alternative words found or partly found | answerer 13 / 13; `ask_repoguide` **12 / 13** (A13 routed elsewhere, #146) |
| 5 | no model | existence answers 0 attempts, unit test PASS; A13's open path made 5 (#146) |
| 6 | 20 / 20 route and prompt | **PASS** 20 / 20 and 20 / 20 |

**Read aloud** (all 21 `partly_found` answers, as a non-specialist would read them):
- **Clear** (7: A01, A03, A04, A07, A09, A10, A12): the opening says which words occur and which do not, and the listed matches include the real code (for example A03's `utils.py:270` "login / password").
- **Honest but uninformative** (2: A05, A08): only a very common word (`request` 290 matches, `messag` 131) matched; nothing false is said, but the reader learns little.
- **Misleading** (12: N03, N05-N11, N13, T03, T05, T07): the thing asked about is absent and its own term has no match ("`WAMP` has none", "`OAuth` has none", "`Redis` … has none"), but the answer opens with "Partly found in the code" because "subprotocol", "requests", "messages", "documents" or "values" occur. The missing term is named in the first line, and "found" is never said, but a quick reader can take "partly found" as "partly supported". #145.

## 3. T-022 re-score (TUNED-ON: the rule was designed after seeing P06 fail)

Same 46 questions, same repos and pins, the T-022 scoring rules. "Before" is a clean build of `ad5fcbd8` run in the same session.

| | Before (T-022 rule) | After (T-023 rule) |
|---|---|---|
| Locate (L01-L15, LN1, LN2) | as T-022 | byte-identical answers, 17 / 17 |
| Positives found or partly found | 10 / 11 (P06 `not_found`) | 11 / 11 (P06 `partly_found`, `diskcache/core.py` listed) |
| False "not in the code" | 1 | 0 |
| True negatives `not_found` | 11 / 11 | 6 / 11 (N01, N04, N05, N06, N09 `partly_found`) |
| Traps | 7 / 7 | 7 / 7 (T03 now `partly_found`: `max_entries` has no match, `Cache` does) |
| S01 (reported only) | `not_found` | `partly_found` (`limit` and `cach` matched, `numb` and `entr` not) |

## 4. Deviations

- **D1 (scorer):** the scratch scorer first scored 5 / 7 T-022 traps in both builds: its key used `proxi` where the term is `prox` (T06), and it required a listed outside hit for T03, where `max_entries` has none (the tests write `MAX_ENTRIES`; case-sensitive identifier). Read by hand: both handled as T-022 scored them. 7 / 7 both builds.
- **D2 (wording outside the new state):** the `not_found` text gained "a common word, not counted on its own" on generic terms' bullets; nothing else in it changed.
- **D3 (ask_repoguide verdict):** `ask_repoguide` carries the state in the answer text and `answer_route.answerer_result.status` (`partial`), not as a `verdict` field; the task limited the MCP change to `check_existence`.
- **D4 (held-out set also run on the old build):** not pre-registered; done to give the "old rule" comparison (9 of 20 false not found). It does not change any scored number.
- **D5 (regression runs):** three regression runs were started at once. The first "before" run produced no output and was re-run alone. In the other two (the second "before" and "after"), `ws_flow_2` timed out in the open path (26 min, MCP request timeout) before any prompt was built, in both builds alike; run alone it takes 6-7 s. Per the pre-registered noise rule it would be compared on route only; it was also re-run alone on the new build, and its prompt is byte-identical to the lone "before" run. Route: 20 / 20 in every pair.

## 5. Found this session (recorded in the ledger)

- #142 (updated): partly fixed; the held-out and tuned-on numbers.
- #145 (new, open): true negatives shown as partly found (9 / 13 held-out), 12 of 21 partly-found answers misleading when read aloud.
- #146 (new, open): "callers" in an existence question routes to relations, then the model path.
- #125, #143: not touched, as instructed.

## 6. Definition of Done (CLAUDE.md)

1. **Tests pass.** `npm run compile` OK; `npm run lint` 0 errors, 951 warnings (unchanged); `npm run test:unit` 1,217 / 1,217 node tests plus the mocha suites passing; `locateExistence.test.ts` 21 / 21 (3 new tests, 2 extended). [verified-live]
2. **Reached from production entry points.** [source, verified-live through the MCP server]
   - `extension.ts` → `QueryDispatcher.query` → `runAnswererRoute` → `computeAnswer` → `computeExistence` → `answerExistence` → `existenceVerdict`.
   - `mcpServer.ts` → `ask_repoguide` → the same path; `check_existence` → `computeExistence` → `answerExistence`.
3. **No parallel old rule.** The all-terms `found` test is replaced by `existenceVerdict`; nothing else decides the existence state. [source]
4. **Scratch cleaned.** Clones, indexes, baseline build, harnesses and results were in the session scratchpad, outside the repo, and are deleted after the commits. The three untracked `scripts/` files predate the task and were left alone.
5. **Docs updated.** `README.md`, `docs/ARCHITECTURE_AS_BUILT.md`, the `check_existence` tool description, code comments.
6. **Ledger.** #142 updated; #145 and #146 added; #125 and #143 untouched.

## 7. Commits

- `ad5fcbd8` docs: add T-023 task
- `e6b548c3` docs: pre-register existence three-state evaluation (T-023)
- `07a916bb` fix: existence reports partly found instead of not found (T-023) (`src/answerers/answererTypes.ts`, `src/answerers/existence/existenceAnswerer.ts`, `src/mcp/mcpServer.ts`, `src/test/answerers/locateExistence.test.ts`, `README.md`, `docs/ARCHITECTURE_AS_BUILT.md`)
- docs: T-023 report, build log and task index (this report, `docs/BUILD_LOG.md`, `docs/tasks/README.md`, `docs/ISSUE_LEDGER.md`)

**Left uncommitted:** `scripts/repro_knowledge_hotspots_hang.js`, `scripts/repro_orchestrator_state_rollback.js`, `scripts/token-spike/results/runs.jsonl` (untracked before this task, not touched). Nothing pushed.
