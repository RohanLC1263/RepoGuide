# Requirements gap matrix: where the code stands against each requirement

**Task:** T-010 Part A. **Date:** 2026-12-01. **Describes:** HEAD `d3b9fe0c` (the T-002 Step 0 docs commit). `src/` is byte-identical to `909272c0`, the commit `docs/ARCHITECTURE_AS_BUILT.md` describes (`git diff --stat 909272c0 HEAD -- src package.json tsconfig.json` is empty), so line numbers in the as-built document are still valid.

**Labels:** [verified-live] checked in this session by running something; [source] read in the code at the cited line; [ledger] taken from `docs/ISSUE_LEDGER.md`; Unknown = not measured. Measurement reports are cited by short name:
- **BENCH** = `docs/engineering-log/BENCHMARK_RESULTS_2026-10-25.md` (54 questions, 3 repos, 7B)
- **GP** = `docs/engineering-log/GRAPH_PRECISION_2026-10-31.md`
- **S2** = `docs/engineering-log/STAGE2_RESULTS_2026-10-31.md`
- **GO** = `docs/engineering-log/14B_GRAPHONLY_RESULTS_2026-10-31.md` (graph-only answers, run 2026-11-01)
- **AB** = `docs/ARCHITECTURE_AS_BUILT.md` (T-001)

Design decisions are numbered as in `docs/design/README.md`: D1 routing, D2 resolution, D3 scale, D4 retrieval, D5 model role, D6 trust, D7 compounding understanding, D8 background work, D9 providers, D10 answer format.

---

## A1. Re-verification of the T-001 findings at HEAD

| T-001 finding | Still true? | Evidence |
|---|---|---|
| One answer path: planner → 9 providers → packet builder → packer → 7B → gate | Yes | [verified-live] `src/` unchanged since `909272c0`; `answerGate.ts` SHA-256 `b9881525…` and `evidencePrompt.ts` `6df54817…` match AB's header. The only synthesis call in the dispatcher is `queryDispatcher.ts:1085` [source] |
| Providers: Ollama only (7B synthesis, 3B intent, `nomic-embed-text`), CPU cross-encoder, MiniLM | Yes | [source] every non-eval `streamChat` caller: `evidenceAnswerSynthesizer.ts:51-107`, `llmEvidencePlanner.ts:380`, `fileAnnotationEngine.ts:149`, `communityClustering.ts:223`, `investigationEngine.ts:309`, `planAnalyzer.ts:291`. No cloud or OpenAI-compatible provider exists |
| Retrieval runs twice per question | Yes | [source] providers via `RetrievalOrchestrator`, then the builder's own Steps 2-6.6 (`evidencePacketBuilder.ts:152, 292, 318, 346, 410, 487, 523`), merged at Step 7 (`:610`) |
| Two call graphs both in use | Yes | [source] program graph for providers, edges and gate 6b; `CallGraphBuilderV2` loaded for gate 6c2 (`queryDispatcher.ts:526-544`) and by `FlowContextProvider` (`flowContextProvider.ts:72-78`) |
| 2,000-file cap, **silently** truncated (`fileWalker.ts:42`) | **Partly wrong.** The cap exists, but it is a user setting and the truncation is reported | [source] `DEFAULT_MAX_FILES = 2000` (`fileWalker.ts:42`) is only the default of `repoguide.maxIndexedFiles` (`package.json:186-189`; read at `indexManager.ts:439, 774`). When the cap is hit, the walker keeps entry-point-named files first, then the most recently modified, then the shallowest (`fileWalker.ts:197-232`); the indexer logs a warning (`indexManager.ts:443, 777`) and writes `truncated`/`totalDiscovered` to `meta.json` (`:688-698`); every packet then carries a gap "Index covers N/M files …" (`evidencePacketBuilder.ts:133-145, 685, 758`), which the prompt's rule 6 and gate check 2 force into the answer. What remains true: the selection is by recency, not by the area the user works in, and nothing tells the user before they ask a question. New ledger row #109 corrects the claim in `STATUS.md` and `REQUIREMENTS.md` C4 |
| Model calls and background contention | Yes | [source] annotations (`indexManager.ts:726-740`, 7B), community summaries (`:659-665`, 7B), Q&A cache (`:743-749`, 3B) all start on timers after indexing; grep for any "query in flight" guard (`isBusy`, `queryInFlight`, `pauseBackground`, `answerInProgress`) in `src/` finds nothing [verified-live grep]. AB 4.2: 6 of 7 `/api/chat` calls during `s2_ws_2` were annotations [verified-live in T-001] |
| Planner has no non-model route | Yes | [source] the strategy name `deterministic` (`executionPlanner.ts:65, 458, 528, 578`) means "regex planning", not "answer without the model"; every plan reaches `synthesize` (`queryDispatcher.ts:1085`) |
| Privacy: absolute paths in evidence ids (#88, #108) | Yes, and the source is now located | [source] `symbol_index` ids are built as `${providerId}_${entry.filePath}_…` (`symbolIndexProvider.ts:124`); chunk ids as `chunkId(filePath, …)` (`chunkHasher.ts:13`, called with the walker's absolute path at `indexManager.ts:533, 973`); hybrid ids prefix the chunk id (`hybridRetrievalProvider.ts:147`). Not fixed (T-005 backlog) |
| Mentor insights appended after the gate | Yes, and they reach users | [source] `queryDispatcher.ts:906-911` appends `MentorInsightRenderer` output after the gate result is known; nothing checks it. [verified-live] 8 of 28 stage-2 after-run delivered answers (`eval_data/runs/2026-10-31_stage2_after/`) end with a "Change Impact Analysis" or "Architecture Insights" block; 0 of 36 dev benchmark answers do. New ledger row #111 |

Nothing in the code changed since T-001; the one correction is the file cap.

---

## A2. Gap matrix

One row per requirement. "Exists today" cites code; "Last measured" cites a report or says Unknown.

### Targets

| Req | What exists today | Last measured | Gap | What blocks it | Decision |
|---|---|---|---|---|---|
| **T1** structured questions ≥ 80% correct | Facts (21 types, `indexing/factTypes.ts`), program graph, call-edge facts (`query/callEdgeFacts.ts`), symbol table; all answers still written by the 7B [source, AB 3.2, 4.3] | Call graph 1 of 9, control flow 0 of 6, numeric 8 of 12, location 4 of 9 (BENCH). Stage-2 call-graph set 13 of 28 for the 7B (S2) vs 19 of 28 for graph-only, not in product (GO) | No deterministic answer path; T1 cannot be reached by the 7B on this evidence (S2: right edges in 28 of 28 prompts, +1 correct) | Planner has no non-model route (`queryDispatcher.ts:1085`); graph gaps: nested functions have no nodes (GP item 4), option callbacks (#99), callbacks (#102) | D1, D2, D5 |
| **T2** false claims: 0 structured, ≤ 5% overall | Gate checks 1-7 (`answerGate.ts:883`) | 19 of 36 delivered answers wrong or partly wrong; gate reason matched the error 7 of 29 (BENCH). False call edges 12 → 7 of 28 (S2); 0 false claims in graph-only (GO) | Prose claims are checked by pattern; no claim structure | #12, #98 (6c2 shape), #68 (6e catch rate 0 of 4) | D5, D6 |
| **T3** "cannot determine" honesty ≥ 80% | Prompt rule 3 and 5 ("evidence does not determine") and rule 10 for call graphs (`evidencePrompt.ts:150-160, 110-118`) | Negative-existence: 2 said absent, 3 abstained vaguely, 1 invented (#89, BENCH); graph-only template misses "cannot determine" for traceless functions (#103) | No mechanism distinguishes "not in index", "not in code", "dynamic" | #89, #99, #103; no index-wide existence check | D1, D6, D10 |
| **T4** every code-naming claim labelled verified/unverified | Gate outcome per answer, not per claim; chip + badge (AB 4.1 step 8-9) | Not measured | No per-claim labels | Free prose output; #82 (model almost never cites) | D5, D6, D10 |
| **T5** correct answers withheld/caveated ≤ 5% | Gate block/revise | 7 of 22 correct drafts withheld or revised (32%), 5 withheld (BENCH); correct answer withheld in AB 4.2 walk-through | False blocks from check 1 (number pairing) and fence check | #72, #73, #75, #87, #100 | D6 |
| **T6** "verified" ≥ 95% correct | Badge from gate (`queryDispatcher.ts:271-302`; `MIN_APPLICABLE_CHECKS_FOR_HIGH = 3`, `:224`) | `high` right 10 of 16 (63%) (BENCH); badge does not separate right from wrong (#78) | Badge counts checks, not verified claims | #78 (6d and 5 near-vacuous) | D6 |
| **T7** overall ≥ 80% (interim 65%) | Whole pipeline | 17 of 54 user-visible correct (31%) (BENCH) | 49 points | All of the above; ceiling Unknown until T-008 | D1-D5 |
| **T8** clarity: opening restatable, important terms kept and explained | Prompt asks to "explain … in a way a developer who has never seen this codebase can understand" (`evidencePrompt.ts:150`); no answer format, no term handling | Not measured | No plain opening, no term lexicon, no reading-level control; caveats placed before the answer (A3) | No answer-format design | D10, D5 |
| **T9** plain opening contradicts no verified fact | Nothing specific | Not measured | No plain opening exists to check | — | D10, D6 |

### Constraints

| Req | What exists today | Last measured | Gap | What blocks it | Decision |
|---|---|---|---|---|---|
| **C1** local default; cloud opt-in with disclosure; no telemetry | Ollama on loopback by default; non-loopback needs `repoguide.allowRemoteOllama` (machine-scoped) (`health/ollamaUrlSafety.ts:5-25, 69-78`; `package.json:119-129`); MCP hard-codes localhost (`mcpServer.ts:304`); no telemetry (AB 5.2) | [verified-live in T-001] grep finds only loopback URLs in non-test `src/` | No cloud provider, so no disclosure or "what is sent" view. Local-disk retention of questions/answers in `.repoguide/` (logs, `feedback_events.jsonl`, `last_query_evidence.json`) (AB 5.3). Absolute paths in ids would be sent to a cloud provider (#88, #108) | #88, #108 must be fixed before any cloud call | D9 |
| **C2** 8 GB VRAM, 16 GB RAM, 2-4 GB free | 7B on GPU (`num_gpu 99`), 3B on CPU, CPU reranker (AB 5.5) | 14B does not fit (GO hardware note); free RAM 1.9-2.2 GB with only the embedder loaded (GO) | Peak RSS of indexing and answering: Unknown | — | D3, D8 |
| **C3** pluggable providers (Ollama + OpenAI-compatible) | `streamChat` hard-wired to Ollama `/api/chat` (`ollama/inferencer.ts:34-135`); intent uses `/api/generate` (`intentClassifier.ts:134`); model names configurable | NVIDIA ablation 2026-09-12 ran outside the product (`scripts/eval_generator_ablation.js`) [ledger #1] | No provider interface | Ollama-specific options (`num_ctx`, `num_gpu`, `keep_alive`, model reset) used directly | D9 |
| **C4** monorepo scale; full quality to 1M lines; on-demand, area-first; say what is not indexed | Cap setting `repoguide.maxIndexedFiles` (default 2,000); recency-first truncation with a gap note (A1); SQLite stores (`logical_units.db`, `facts.db`), LanceDB on disk; `symbols.json`, `graph/graph.json`, PageRank and `understanding/*.json` are whole-repo JSON files [source, AB 3.3] | Untested beyond ~40k lines (STATUS); ws index 32 MB (AB 3.2) | No area-first or on-demand indexing; whole-file JSON graphs loaded in memory; commit ingestion reads the whole history into one 50 MB buffer (`localGitCommitProvider.ts:22-32`, new ledger #110) | Upfront full index design; JSON graph stores | D3 |
| **C5** tier 1 TS/JS, Python, Java | Tree-sitter units and value facts for TS/JS and Python only; Java (with Go, Rust, C++, C#, Ruby, PHP, Swift) goes to generic regex units (`logicalUnitExtractor.ts:39-48, 106-112`); value facts only for python/ts/js (`factExtractor.ts:44-46, 86-100`) | Go: 265 regex units, 0 tree-sitter, 3 fact types (#63). Java: Unknown (risk R3) | Java at tier 1 is new work | #63 | D2 |
| **C6** VS Code and MCP share one pipeline | One `QueryDispatcher` for chat and `ask_repoguide` (`mcpServer.ts:585`) [source, AB 2.1] | — | Met, except the MCP server never builds an index (`assertRepositoryReady`) | — | — |
| **C7** determinism | `temperature 0, seed 42`, model reset before synthesis (`inferencer.ts:18-23, 55`) | Run-to-run variation about one question in 16 (S2: first dev iteration vs final) | Background calls on the same model change load state; retrieval order deterministic Unknown | Contention (P6) | D8 |

### Performance

| Req | What exists today | Last measured | Gap | What blocks it | Decision |
|---|---|---|---|---|---|
| **P1** structured answer < 2 s | No deterministic path | Unknown (no path to time) | Needs the path | D1 | D1 |
| **P2** model answer < 30 s | 3B intent call + optional 7B planning + 7B synthesis with model reset (AB 4.1) | Per-question latency not reported in BENCH/S2; one 240 s timeout on 1 of 17 (#66) | Unknown typical latency | Model reset before every synthesis; ~15k-token prompts | D4, D8 |
| **P3** initial index (50k in 5 min; 1M usable in 30 min; monorepo area in 30 min) | One embedding call per chunk via Ollama (`indexManager.ts:520-555`); background stages after | Preparation time not timed (AB 3.2) | Unknown | Per-chunk embedding; full upfront index | D3 (T-007 measures) |
| **P4** incremental update < 5 s after save | 2 s debounce → `reindexChanged()` → unit BM25 staged rebuild → **full program graph rebuild** (`extension.ts:831-896, 639-678`) | Unknown | Program graph and PageRank rebuild are whole-repo | Whole-repo graph rebuild on each save | D3 |
| **P5** memory within C2 while answering | 7B (~5 GB VRAM), 3B on CPU, reranker on CPU | Unknown | — | — | D8 |
| **P6** answers never wait on background work | None: annotations and summaries on the 7B, Q&A on the 3B, all on timers | 6 of 7 model calls during one question were annotations (AB 4.2) | No scheduler, no pause | No guard in code (A1) | D8 |

### Question classes

| Req | What exists today | Last measured | Gap | What blocks it | Decision |
|---|---|---|---|---|---|
| **Q1** Locate | Symbol table, `symbol_location` query type, lookup rule 9 (`evidencePrompt.ts:92-101`) | Definition location 4 of 9 correct, 3 abstained (BENCH) | Answer still model-written; fence check withholds verbatim bodies (`ws_loc_1`) | D1 | D1 |
| **Q2** Relations | Program graph, call-edge facts, MCP `get_dependents`/`get_dependencies` | 7B 13 of 28 vs graph-only 19 of 28 (S2, GO); program graph precision 95-100% after fix, recall 14 of 15 (GP) | Graph-only not in chat; nested functions, callbacks, option fields unresolved (#99, #102, GP item 4) | D1, D2 | D1, D2 |
| **Q3** Values | `constant`, `numeric_threshold`, `config_value` facts; gate check 1 | Numeric defaults 8 of 12 (BENCH) | Packer drops decisive facts (#84, #85, #77) | Packing | D1, D4 |
| **Q4** Conditions | `parsed_condition`, `guard_clause` facts; gate 6e | Branch 5 of 12 correct (BENCH); 6e caught 0 of 4 on its own set (#68) | No condition evaluator on the answer path | #1, #68, #70 | D1, D5 |
| **Q5** Flow | `call_graph_v1` behavioural paths (`FlowContextProvider`) | Control-flow traces 0 of 6 (BENCH) | Needs ordered, condition-aware composition (#90 scoping) | #90 | D1, D5 |
| **Q6** Explain | Model over packed evidence; annotations (≤ 2 packed) | Not separately measured; padding on broad questions (#2) | No claim verification for explanations | #2, #12 | D5, D6, D10 |
| **Q7** Why / design | ADR ingestion and commit store exist; RepositoryBrain empty (#3) | Not measured | History never reaches an answer | #3, #23, #50 | D7 |
| **Q8** Impact | Program graph impact expansion (packet Step 6.6); mentor "Change Impact Analysis" appended unverified (#111) | Not measured | No deterministic impact answer; unverified risk text | #111 | D1, D6 |
| **Q9** Existence | Prompt rule 3/5; `flagRetrievalGapAbstention` (`queryDispatcher.ts:1093`) | 2 of 6 said "absent", 3 abstained, 1 invented (#89) | No index-wide "not found" check | #89 | D1, D6 |
| **Q10** Changes | Daily brief (file list from `git log`), commit store with file-level stats (A4) | Not measured | No diff-to-symbol mapping; nothing on the answer path reads history | #110, #112 | D7 (and a U2 design) |

### Use cases

| Req | What exists today | Last measured | Gap | What blocks it | Decision |
|---|---|---|---|---|---|
| **U1** typed meeting answer | Chat panel; answer as one string after the gate (`queryDispatcher.ts:816-868`) | Not measured | No "say it aloud" format, no < 2 s path, badge not trustworthy | T1, T2, T6, P1 | D1, D6, D10 |
| **U2** change digest | `DailyBriefService` (`brief/dailyBriefService.ts`) behind `repoguide.showDailyBrief` (`extension.ts:995-998`) | Not measured | See A4: file list and commit subjects only, no symbols, no plain-language summary, committed changes only | #112 | U2 design (T-012) |
| **U3** voice | Nothing | — | All of it | Comes after U1 | Later |

**Rows with no measurement at all:** T4, T8, T9, P1, P2 (typical), P3, P4, P5, Q6-Q10, U1-U3. Phase-2 tasks cover some of them: T-007 (C4, P3, P5 for indexing), T-008 (ceilings per class for T1/T7), T-009 (T2, T4, T6 feasibility), T-013 (T7 with a cloud model), T-014 (T8, T9).

---

## A3. Explanation and clarity today

**How answers are worded now [source]:**
- The system message opens "explain how the code … actually works, in a way a developer who has never seen this codebase can understand and act on" (`evidencePrompt.ts:150`). That is the only clarity instruction. Nothing asks for a plain opening, nothing about technical terms, nothing about length.
- Rules 2-7 are about grounding: cite ids, say "evidence does not determine X", quote precisely, disclose gaps (`:153-159`). Rule 9 asks lookup answers to state the value or location in prose (`:92-101`). Rule 10 shapes call-graph answers (`:110-118`).
- After the model, the gate may **prepend** caveats ("⚠️ This trace may be incomplete …", "⚠️ RepoGuide traced this answer's own condition …") or replace the whole answer with a withheld message (`withheldAnswer.ts:70`). The caveat comes before the answer.
- After the gate, mentor insights may be **appended** (`queryDispatcher.ts:906-911`), and `(ev-N)` citations become clickable links (`:916-924`). The answer arrives as one string, not streamed.

**Five examples from retained runs (no new model runs)** [verified-live, read from `final.txt`; human verdicts from the stored `adjudication.json`]:

1. **Internal machinery shown to the user, including a private path.** `ws_loc_2` "Where is the GUID used to compute Sec-WebSocket-Accept defined, and where is it used?" The delivered answer opens: "⚠️ RepoGuide could not confirm that `hybrid_symbol_<absolute local path including the user's name>\lib\websocket-server.js_7` is actually used -- the program graph shows no other file imports it, so it may be dead code. ⚠️ RepoGuide could not confirm every citation in this answer: "RepoGuide" does not appear anywhere in lib/websocket-server.js." The opening is two warnings built from an internal evidence id; "program graph" and "dead code" are unexplained; the answer itself is WRONG (the GUID is defined in `lib/constants.js`). This is #88.
2. **A caveat that a reader cannot follow, placed first.** `ws_flow_2` "How does ws decide whether to compress an outgoing message?" Opens with "RepoGuide traced this answer's own condition and got the opposite result: the answer says `send` is true, but evaluating ((rsv1 && perMessageDeflate) && perMessageDeflate.params[ … 'server_no_context_takeover' : 'client_no_context_takeover' ]) under the stated values gives false." A raw boolean expression with no plain meaning. The terms that matter ("permessage-deflate" = the WebSocket compression extension, "threshold", "context takeover") are used and never explained. Verdict WRONG (the threshold applies only under no-context-takeover).
3. **Withheld answers speak gate language.** `dc_cg_1`, `dc_flow_1`, `ws_cg_1`, `ws_flow_1`, `ws_hyp_1`, `ws_loc_1` all read "I found relevant code but could not verify the answer against it, so I have withheld it … Specifically: Fenced code block (not found in evidence): …". `dc_cg_2` and `dc_num_3`: "Numeric: 8 (contradicts self._timeout=0)". The user gets no plain statement of what is known, no file to look at, and terms ("fenced code block", "evidence") that describe RepoGuide, not the code. 15 of 54 benchmark answers were withheld messages (BENCH).
4. **"The evidence does not determine" where the plain answer is "it doesn't exist".** `dc_loc_3` "Where does diskcache enforce a maximum number of entries for a Cache?" → "⚠️ RepoGuide could not find this in the evidence it retrieved, but the index does contain related code that was not retrieved for this question -- so this may be a retrieval gap rather than an absence. … The evidence does not determine where diskcache enforces a maximum number of entries." The correct plain answer is "it doesn't: diskcache limits the cache by size in bytes (`size_limit`), not by count". The needed term `size_limit` is dropped; "retrieval gap" and "index" are jargon about the tool. Same shape: `ws_loc_3` (ws has no automatic reconnection). #89.
5. **Unrequested, unverified and self-contradictory text appended.** `s2_td_8` (stage-2 after-run, tinydb) "What calls read()?" A reasonable caller list is followed by "### Change Impact Analysis — This change carries a low risk level. Reasoning: Change affects 0 direct dependents across 8 unique files. Peak symbol usage frequency is 71. LOW Risk: This appears to be a leaf utility with limited blast radius." The user asked about callers, not a change; "0 direct dependents across 8 unique files" contradicts itself; "blast radius" and "symbol usage frequency" are unexplained; no gate check saw it. 8 of 28 stage-2 after-run answers carry such a block (#111).

**Also seen, less severe:** answers that keep the term but never explain it (`ws_cg_3`, "WebSocket.send calls the _sender.send method" — no file, no word on what the Sender is, and the `sendAfterClose` path omitted); and answers whose opening is a mention-count caveat ("the evidence repeatedly references diskcache/core.py (290 mentions) …", `dc_hyp_2`, `ws_br_2`, `ws_br_4`) before a correct answer.

**What this says for D10:** the clarity problems are mostly not the model's prose; they are the product's own framing. Caveats come first and use internal words; withheld answers give nothing usable; abstentions do not distinguish "not in the code" from "not retrieved"; appended text is unverified. A plain opening built from verified facts, with caveats after it and in user words, would fix most of these five without any model change.

---

## A4. Change tracking today (U2)

**`DailyBriefService` [source, `src/brief/dailyBriefService.ts`]:**
- Built at activation (`extension.ts:491`); run by the command `repoguide.showDailyBrief` (`:995-998`) and optionally at startup (`enableDailyBriefOnStartup`, default false, `:1332-1334`). Reachable, so it ships.
- "Since" is the last time a brief was generated, stored in `.repoguide/session/last_session.json` (`:67-89`). The first call returns an empty brief and only records the time (`:171-183`). Every call **resets** the marker (`:275`), so looking at the brief consumes it; there is no "since date" or "since commit" option.
- Changes come from `git log --since=<last session> --name-status --oneline` (`:96`): a list of **files** with a status letter and the **subject lines** of the commits that touched them. No diff content, no line ranges, no symbols. Uncommitted and staged changes are invisible; the mtime fallback (`:127-151`) runs only when git fails, not when work is uncommitted. (The literal quotes around the `--since` value are passed without a shell; [verified-live] git accepts them: 3 commits since 2026-11-01 with and without quotes.)
- "Affected modules" come from `community_summaries.json` (LLM cluster summaries, often stale, #80) by path-suffix matching (`:207-229`); "stale annotations" from the staleness registry; "related notes" from the notes manager; "suggested starting point" is the first changed file with a commit (`:258-273`).
- No model is used. Output is a structured object shown in a panel (`showDailyBriefPanel`).

**Commit ingestion [source, `src/intent/commit/`]:**
- `LocalGitCommitProvider.listCommits` runs `git log <since>..HEAD --pretty=… --name-status --numstat` through a shell (`localGitCommitProvider.ts:21-32`) and stores commits and per-file additions/deletions in SQLite (`commitStore.ts:22-48`). Later runs are incremental from the last synced sha (`commitIngestionEngine.ts:36`). The first run reads the **entire history into one buffer capped at 50 MB**; on a large monorepo history that is likely to fail (Unknown, not measured; new ledger #110).
- Readers: `logicalCouplingBuilder.ts:46` (a brain builder whose tables nothing reads, AB 2.4) and an ADR query in `extension.ts:1506-1508`. **No answer path and no MCP tool reads commit data.**

**Can any of this produce "what changed, in plain words"?** Not as is. What exists gives a deterministic list of changed files and commit subjects. A digest that meets U2 needs: (1) a "since" chosen by the user (date, commit, branch point) and uncommitted changes included; (2) diff hunks mapped to symbols using the index's unit spans (the logical units already carry file and line ranges, so this is a join, not new parsing); (3) a classification of each changed symbol (added, removed, signature changed, body changed, moved) and of its callers from the program graph; (4) a plain-language summary written from those facts and checked against them. Pieces (2) and (3) are deterministic and can reuse the index; (4) is the same "model phrases verified facts" job as D5/D10. The current brief's file list and commit subjects remain useful inputs. Recorded as new ledger #112.
