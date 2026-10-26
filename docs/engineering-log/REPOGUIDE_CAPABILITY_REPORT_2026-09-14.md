# RepoGuide — Current-State Architecture & Unfamiliar-Repo Capability Report

**The fifth data point.** Companion to the Claude Code, Cursor, Codex and Qoder analyses in this
directory, same structure where the structure transfers. Unlike those four, every claim here can be
checked against source, and most of the numbers were measured today by running RepoGuide.

It answers two questions. **What does RepoGuide actually ship today?** Only code reachable from
`src/extension.ts` or `src/mcp/mcpServer.ts` counts; docstrings, `VISION.md` and `README.md` are
treated as claims to test. **How well does it understand a codebase it has never indexed?**
Answered by indexing two repositories RepoGuide had never seen and grading its answers by hand
against their source.

**Evidence labels.**
- `[verified-live]`: run against real repositories on 2026-09-14 and output observed.
- `[source]`: read from RepoGuide's code; file:line given.
- `[ledger]`: already established in `docs/ISSUE_LEDGER.md`; row cited.
- `Unknown / not measured`: plausible, not checked.

**What was run.**
- **Code:** RepoGuide working tree at `HEAD d68a3cbf` plus the uncommitted 2026-09-13 changes (the
  tier-1/tier-2 implementation passes), compiled to `out/`.
- **Local models:** `qwen2.5-coder:7b` (synthesis), `qwen2.5-coder:3b` (intent classification),
  `nomic-embed-text` (embeddings), all through Ollama.
- **Unfamiliar repo 1: `sqshq/sampler` @ `9bc7ba7`.** Go, 49 `.go` files, about 4,800 lines, split
  across `component`, `config`, `console`, `data` and `event` packages. It is a terminal dashboard.
  Indexed with the real preparation path (`prepareRepository` → `IndexManager.forceFullReindex` →
  `ComprehensionJobRunner`), the same path `extension.ts:418-446` wires. Then asked 17 questions
  whose ground truth I wrote by reading its source.
- **Unfamiliar repo 2: `ankane/strong_migrations` @ `b98b105`.** Ruby, 54 `.rb` files. Chosen to
  exercise ledger #5's no-grammar fallback. Asked 6 questions.
- Both clones lived in a session temp directory and were deleted after measurement.
- Not re-run: the Extension Development Host lane, meaning a real VS Code window. Everything below
  runs the same classes headless.

---

## Executive summary

**1. The core answer path is real, canonical and verified, and on an unfamiliar Go repo it answered
most "where" and "what" questions correctly.**
- `[source]` Both surfaces build the same `ExecutionPlanner → RetrievalOrchestrator →
  EvidencePacketBuilder → synthesis → AnswerGate` pipeline (`extension.ts:574-585, 782`;
  `mcpServer.ts:399-415`).
- `[verified-live]` Of 17 sampler questions:
  - **8 fully correct** and 4 partially correct;
  - **2 wrong**;
  - **2 withheld by the gate**, and both withholdings were gate false positives;
  - **1 produced no answer** (a 240 s model timeout).
- `[verified-live]` Orientation and location questions went 5 for 5.
- Answers degrade on the kinds of question RepoGuide exists for: dependency/impact (0 of 2 fully
  correct) and conditional logic (1 of 4 fully correct, 1 confidently wrong).

**2. Much of the surrounding "understanding" architecture is declared, partly built, or built and
unread.**
- `[verified-live]` **7 of 15** `UNDERSTANDING_STAGES` are `pending` on every repository.
- `[verified-live]` The three module/project artifacts are written as empty envelopes, including on
  the fresh repo.
- `[source]` All 13 RepositoryBrain builders run. Only 3 feed the knowledge store, and that store
  holds **0 rows** on both real indexes `[verified-live]`.
- `[source + verified-live]` The other 10 builders' tables are **read by no production code**:
  every per-domain query engine is among the **121 of 536** modules unreachable from either entry
  point.

**3. "7 languages with real structural understanding" is true for TS/JS/Python and false for
Go.**
- `[verified-live]` On sampler:
  - retrieval units are **100% regex-extracted** (265 of 265 Go units);
  - facts include **no assignment, numeric-threshold, import or string facts** (only `call_site`,
    `guard_clause`, `fallback_chain`);
  - the import graph has **0 edges** and entry-point detection finds **0**, not even
    `func main()`.
- `[source]` Value facts are emitted only for Python/TS/JS (`factExtractor.ts:85-105`). The gate's
  numeric-contradiction check therefore has nothing to compare against in the other "structural"
  languages (new ledger #63).

**4. A Ruby-only repo cannot be used through the eval surface, and would re-index on every VS Code
start.**
- `[verified-live]` Indexing strong_migrations completes, but readiness is `FAILED`: `facts` is
  empty and `symbols` is missing, both required.
- `prepareRepository` refuses to proceed and `eval:mini` cannot query the repo.
- `[source]` `extension.ts:1387-1394` treats a non-READY index as invalid, so activation chooses
  `rebuild` every time (new ledger #62).
- `[verified-live]` Driven directly, as an in-session chat would be after that rebuild, it answered
  5 of 6 questions correctly. The sixth was a correct block of fabricated code.

**5. Ledger #52's headline number is misleading. The call graph is much better than "1 in 6".**
- `[verified-live]` Resolution over *all* call sites is unchanged at 17.8% (axios) and 14.3%
  (CraftConnect), and 34.0% on sampler.
- `[verified-live]` Most unresolved call sites target names defined nowhere in the repository:
  builtins, stdlib, third-party.
- Counting only calls whose name exists in the repo, resolution is **68.6% / 83.1% / 97.2%**.
- **12 of 12** hand-checked resolved edges on sampler were correct.
- The graph's gap is real but narrow: same-name ambiguity and dynamic dispatch. "82-86% of edges
  missing" (inherited by #12 and the Qoder report §19) overstates it.

**6. The gate is doing real work, and it cannot see the errors that mattered on the fresh repo.**
- `[verified-live]` True positives: it blocked a fabricated Ruby `check_add_index` implementation,
  and it caught a fabricated `main.go` dependency.
- It passed both wrong sampler answers:
  - an inverted boolean conclusion with an invented call path (ledgers #1 and #12);
  - an answer that never addressed the question.
- Both of its sampler blocks were false positives:
  - line numbers inside the model's own unit-ID citations treated as unsupported numeric claims
    (new #64);
  - real code reflowed onto one line (new #65).

**7. The confidence badge does not tell a user which answers to trust.**
- `[verified-live]` On the post-fix axios run, confidence vs correctness has Spearman **0.076**,
  and the level equals the gate outcome in 58 of 58 answers.
- On sampler, `high` held all 8 fully correct answers **and both wrong ones** ([ledger] #49).

**Bottom line (full statement in §12).** On a small, unfamiliar Go repository, RepoGuide is a good
*finder*: "where is X", "what does this function do", "where does it start". It is an unreliable
*explainer* of conditional behaviour and change impact. Its verification layer catches fabricated
literals, but not the reasoning errors that make those answers wrong. Its confidence badge is not a
usable trust signal. The persistent "understanding" and "memory" layers the vision describes
contribute nothing measurable today.

---

## 1. Product thesis, as shipped

`VISION.md` describes "a system that develops a deep, persistent understanding of software
repositories." What ships `[source]` is narrower and more concrete:
- **An evidence-gated question-answering engine** over a locally built index: logical units, facts,
  BM25 and vector chunks, and a program graph.
- **A deterministic verifier** (`AnswerGate`) that checks the model's literal claims against source
  re-read from disk.
- **Two entry points** onto that same engine: the VS Code extension and an MCP server.

The *persistent, compounding* parts of the vision are wired in but either empty or unread (§3, §6):
RepositoryBrain, the comprehension roll-ups and feedback learning.

Every surface goes through one planner and one gate, per `ARCHITECTURE_FREEZE.md` Part 5 "one
canonical answer path" and "AnswerGate is mandatory". This is re-confirmed in
`ARCHITECTURE_CONFORMANCE_REPORT.md`'s 2026-08-29 re-verification, and it still holds in source
today: all four answer-producing surfaces call `answerGate.verify()`.

## 2. Surfaces: what a user gets vs. what an agent gets

| Surface | Reaches | Verified? | Freshness-checked? |
|---|---|---|---|
| Sidebar chat (`repoguide-rightchat` webview) | `QueryDispatcher.query()` | Yes, `AnswerGate` + confidence badge + gate-status chip | Yes: `checkStale` mtime/size vs manifest per evidence item (`evidencePacketBuilder.ts:785-806`) `[source]` |
| "Explain this code" (selection) | `QueryDispatcher.explainSelection()` | Yes, gate; **no confidence badge** (no `onConfidence` parameter) `[source]` | Yes (same packet builder) |
| Documentation Report | `QueryDispatcher.runDocumentationReport()` (`queryDispatcher.ts:1190-1252`) | Yes, gate | Yes |
| 20 palette commands (`package.json`) | Mixed; investigation, notes, memory panels | Not individually audited | Not audited |
| MCP `ask_repoguide` | `queryDispatcher` answer path (`mcpServer.ts:585`) | Yes | Yes |
| MCP `gather_evidence` | `gatherEvidencePacket` (packet, no synthesis) | N/A (no answer) | Yes (packet builder) |
| MCP `retrieve_raw_evidence`, `get_dependents`, `get_dependencies`, `get_facts` | `retrieveRawEvidence` → orchestrator → `interleaveAndCapEvidence` (`queryDispatcher.ts:1337-1370`) | N/A | **No**: bypasses the packet builder, so no `stale` flag `[source]`, [ledger] #7 unchanged |
| MCP `get_last_chat_evidence` | Last exported chat evidence | N/A | Inherits chat's |

The agent and human surfaces share one engine. That is the architecture's strongest property. The
gap is that the four raw MCP tools, the ones an agent would use to *explore*, carry no staleness
signal.

**The Documentation Report is not structural.** `README.md` describes it as "a project overview
(tech stack, architecture, modules, entry points)". It is synthesized by the 7B model from
folder-bucketed chunks and gated like any answer `[source]`. It does not use the module or
entry-point artifacts, which are empty or unused anyway (§3). It is the ledger #2 failure shape:
plausible structure with thin citations.

## 3. Repository understanding: the comprehension pipeline and RepositoryBrain

### 3.1 `UNDERSTANDING_STAGES`, stage by stage

15 stages are declared (`understandingManifest.ts:8-30`). On sampler `[verified-live]` and on
axios/CraftConnect `[verified-live, 2026-09-13]`:

| Stage | Runs? | sampler output | Notes |
|---|---|---|---|
| `static_analysis` | Yes | 55 files, 0 failed | tree-sitter `staticAnalyzer`; real for Go |
| `call_graph_v1` | Yes | 240 functions, 375 of 1,104 call sites resolved | §4 |
| `lexical_map` | Yes | 55 files, 188 symbol names | Real |
| `import_graph` | Yes | **0 edges** | `ImportGraphBuilder` parses TS/JS and Python only `[source]`; empty for Go and Ruby |
| `type_annotation_map` | Yes | 206 functions in 45 files | Quality unmeasured for Go; known malformed on JS/TSX ([ledger] #57); no production reader |
| `decorator_map` | Yes | 0 | Legitimately empty (Go has no decorators) |
| `inheritance_map` | Yes | 34 types, 0 with parents | Legitimate for Go |
| `entry_points` | Yes | **0** | No Go strategy; `func main()` undetected `[verified-live]` |
| `call_graph_gap_fill` | **No** (`pending`) | n/a | Builder deleted (`// removed CallGraphGapFiller`, `comprehensionEngine.ts`) |
| `file_understanding` | **No** (`pending` in manifest) | n/a | Per-file LLM annotations are produced separately by `FileAnnotationEngine` (below) |
| `module_understanding` | **No** | Written as a 436-byte **empty** envelope | [ledger] #47; same on axios/CraftConnect |
| `concept_map` | **No** | absent | `conceptMapUpdater.ts` is now a 64-byte stub returning `{}` `[source]`, unreachable ([ledger] #16) |
| `behavioral_paths` | **No** | absent | Never built; blocks ordering verification ([ledger] #12, #27) |
| `project_synthesis` | **No** | absent | [ledger] #47 |
| `validation` | **No** | n/a | |

**Net on a fresh repo:**
- 8 of 15 stages run. Of those, 5 produce meaningful output for Go (static analysis, lexical map,
  type annotations, inheritance, call graph).
- 3 are structurally empty for Go (import graph, entry points, decorators).
- `modules.json`, `files.json` and `module_understanding.json` are written empty, which makes the
  directory look more complete than it is.

**Per-file LLM annotations** (`FileAnnotationEngine`, via the shared `streamChat`,
`fileAnnotationEngine.ts:149` `[source]`) are the one genuinely "understanding"-shaped artifact:
purpose, role and key symbols per file. They run asynchronously on the same local model. On sampler,
**6 of 55** files were annotated when the preparation process exited `[verified-live]`. Inside VS
Code the job would keep running. How long full coverage takes on a fresh repo is `Unknown / not
measured`.

### 3.2 RepositoryBrain: wired, run, and empty

- **All 13 builders are constructed and run.** Construction is at `extension.ts:531-545`; the
  orchestrator runs 60 s after activation and after full rebuilds (`:587`, `:728`) `[source]`.
- **Only 3 of them produce RepositoryBrain knowledge:** `DecisionOutcomeBuilder`,
  `CausalReasoningBuilder` and `IncidentIntelligenceBuilder` receive `repositoryBrain` and call
  `observe()` `[source]`.
- **Those 3 have no production data.** Their inputs are `review_outcomes` (created by no wired
  store) and an `incident_events` table nothing writes to [ledger] #3.
- **Result:** `repository_knowledge` = **0 rows** on both real indexes `[verified-live]`.
- **Other writers to the store.** `extension.ts:1051` observes developer notes and `:1481` observes
  ADRs, but only when a note is saved or an ADR exists. The eval repos have neither `[source]`.
- **The other 10 builders write tables nobody reads.**
  - Their per-domain query engines (drift, hotspot, coverage, evolution, logical coupling, author
    expertise, causal, change impact, decision outcome, incident intelligence, validity, prediction
    accountability) are **all** in the unreachable set `[verified-live, BFS census: 121 of 536
    modules unreachable]`.
  - The only non-builder references to their tables are other builders, orphaned code, or
    comments.
  - This sharpens [ledger] #50: the gap is not only "needs per-domain modelling"; nothing consumes
    these tables at all.
- **The git-derived raw tables are populated.** On axios there are 2,033 commits, 3,034
  author-expertise rows and 1,701 logical-coupling edges `[verified-live]`. That signal exists; it
  just reaches no answer.
- **The real databases have not run the recent fixes.** Both `repository_brain.sqlite` files still
  record the pre-fix orchestrator state: `status RUNNING`, `failed_at_step KnowledgeHotspots`, last
  started 2026-07-21 (axios) and 2026-09-09 (CraftConnect) `[verified-live]`. The #21/#22/#53 fixes
  were verified on database copies and have not yet run against either real index through an
  actual activation.
- **Not exercised on the unfamiliar repos.** The eval preparation path does not run the RepositoryBrain
  rebuild, and the sampler clone was shallow (1 commit). RepositoryBrain on a fresh repo is
  `Unknown / not measured`. Given #3, the expected knowledge-row count is 0.

## 4. Structural understanding: the call graph and semantic providers

### 4.1 `CallGraphBuilderV2`, re-measured

Fresh builds from each repo's persisted `file-structures.json` into a temp directory
`[verified-live]`:

| Repo | Call sites | Resolved | % of all | Unresolved call names defined in-repo | % resolved of in-repo-named calls |
|---|---:|---:|---:|---:|---:|
| axios (JS/TS) | 23,151 | 4,118 | **17.8%** (unchanged from #52) | 1,882 | **68.6%** |
| CraftConnect (Py/TS) | 9,016 | 1,289 | **14.3%** (unchanged) | 263 | **83.1%** |
| sampler (Go, unfamiliar) | 1,104 | 375 | **34.0%** | 11 | **97.2%** |

**What this means, and what it corrects.**
- **The "% of all" metric divides by calls into things that are not in the repository.**
  - sampler's top unresolved callees are `len` (73), `append` (37), `NewStyle` (36), `Pt`,
    `Sprintf`, `float64`.
  - axios's are `resolve`, `on`, `push`, `stringify`, `Promise`.
  - CraftConnect's are `get`, `append`, `str`, `info`, `len`, `print`.
- **The in-repo column is a heuristic, not exact recall.** It counts an unresolved call as
  "internal" when its final name matches any function defined in the repo. That overcounts
  collisions: axios's leading "internal" misses are `get` (805), `from`, `set`, `append` and
  `forEach`, mostly `Map`/`Array` builtins. Import aliasing can also hide internal calls behind
  external-looking names.
- **So the true internal recall is roughly 70-97%, not 14-18%.**
- **Precision is high on the sample checked.** On a 20-edge spread sample on sampler, all 12 edges
  checked line-by-line against source were correct, including a Go promoted method through an
  embedded `*data.Consumer` (`barchart.go:78` → `data/consumer.go::HandleConsumeSuccess`). This fits
  #52's note that the resolvers decline rather than guess on ambiguity.

**Consequences downstream.**
- Treating the graph as ground truth for *support* is reasonable: found edges are precise.
- Treating a *missing* edge as refutation is still wrong. Recall is incomplete, and incompleteness
  can't be proven absent. [ledger] #12's one-sided-verifier conclusion stands.
- The magnitude is different, though. "82-86% of real edges are missing" is not true and should not
  be repeated. It is repeated in #12's scoping note and in `QODER_ARCHITECTURE_ANALYSIS` §19
  caveat 2. The ledger is corrected; the Qoder report is left as a dated record.

### 4.2 Semantic providers: unchanged, still discarded

`[source]` [ledger] #6 holds exactly:
- `ExtractionCoordinator.extractFile` calls the semantic dispatcher and **drops the result**
  (`extractionCoordinator.ts:23-33`, "ignore results for now").
- The only `IShadowGraphStore` implementation is `InMemoryShadowGraphStore`.
- `authoritativeResult === 'semantic'` still throws `"SemanticOnly mode is not yet supported"`
  (`:42-44`).
- The coordinator is constructed in production (`indexManager.ts:185`), so the discarded work does
  run on every indexed file.

### 4.3 Language support as it actually is

| Layer | TS/JS/Python | Go (measured) / Java, Rust, C++, C# (by source) | Ruby, PHP, Swift (Ruby measured) |
|---|---|---|---|
| Logical units (retrieval) | tree-sitter | **generic regex** (`logicalUnitExtractor.ts:21-30`); sampler 265/265 regex | regex + whole-file fallback (strong_migrations 29 regex, 16 whole-file) |
| Facts | full set (axios: 15 types incl. `assignment` 3,722, `numeric_threshold` 316, `import` 470) | tree-sitter, **3 types** (`call_site`, `guard_clause`, `fallback_chain`) | **0 facts** |
| Static structure (`staticAnalyzer`) | tree-sitter | tree-sitter | none (call graph: 0 functions) |
| Import graph | yes | **no** (0 edges) | no |
| Entry points | JS/TS/Python strategies | **none** (0 on sampler) | none |
| Readiness | READY | READY | **FAILED** (§9) |

## 5. Retrieval and evidence construction

`[source]` `EvidencePacketBuilder` merges orchestrator results, symbol-hint and annotation
enrichment into `items` and `facts`, deduplicates by id (keeping the higher score), and marks each
item `stale` when the file's mtime/size differs from the index manifest (`checkStale`, `:785-806`).
A stale item is **flagged, not dropped**. The synthesizer then packs a budgeted subset into the
prompt.

`[verified-live]` On sampler:
- Packets were large relative to the repo: 44-125 items and 61-535 facts per question.
- Packing routinely came close to the 16,384-token context: `~15,910 est tokens … items: 34
  packed, 46 dropped | facts: 50 packed, 276 dropped`.
- One such prompt did not finish within the 240 s stream timeout (§9, new #66).
- The 17-question run took **68 minutes** wall-clock, including that timeout.
- On the much smaller Ruby packets (17-43 items), answers took **14-20 s** each.
- On this hardware, prompt size, not repo size, dominated latency. The hardware itself is `Unknown /
  not measured`.

**Retrieval misses were a real failure source.** For `sm_dep_2` ("which components clear a
recoverable alert…"), the packet never contained the component files that call
`HandleConsumeSuccess`. The answer described only `Consumer`, and the gate passed it
`[verified-live]`.

## 6. Memory and learning over time

- **RepositoryBrain:** §3.2. Empty on every measured repository.
- **Feedback** ([ledger] #48, unchanged `[source]`):
  - `FeedbackCaptureService` is constructed (`extension.ts:357`) and writes
    `feedback_events.jsonl`.
  - Nothing reads that file.
  - `RepairQueueManager` is still a no-op stub (its only method, `processQueue()`, is empty),
    constructed and discarded (`:398`).
  - Per #48's scoping, only `cited_nonexistent_file` would be safe to act on, and it isn't acted on
    either.
- **Q&A cache:** background question generation runs on the 3B planning model (`extension.ts:258`,
  `comprehensionQAGenerator.ts:162`). Whether cached answers improve later answers was not measured
  here.

**VISION principle 3, "compounding value": no mechanism that compounds across sessions is producing
effect today.**

## 7. Verification: `AnswerGate`

### 7.1 What it checks

`[source]` `answerGate.ts:573` `verify()` runs these deterministic checks, in order:

| # | Check | Can block? |
|---|---|---|
| 1 | Numeric claims: literal support in evidence text, list/threshold facts, line spans, templates; contradiction against `numeric_threshold` facts | block (exact mode) |
| 2 | Gaps | caveat |
| 3 | Quoted strings, with per-citation attribution | block |
| 3b | Fenced code blocks must match evidence line-by-line (trailing-comment tolerant since #32) | block |
| 3c | Conceptual-mode fence remediation | n/a |
| 4 | File paths / symbols named as paths | block |
| 5 | Fallback-chain claims | block/revise |
| 6 | Comparative equivalence ("identical", "same code") | revise |
| 6a | Fabricated technology/library claims | block/revise |
| 6a2 | Citation verification (cited file must support the claim) | revise |
| 6b | File-usage claims against the program graph | revise |
| 6c | Relation claims ("`<file>` calls/uses `<symbol>`") against the named file's real source | revise |
| 6d | Evidence sufficiency (fewer than 3 grounding sources → caveat) | revise |
| 7 | Conceptual-mode fallback | n/a |

Outside the gate, `queryDispatcher.ts:418-428` adds a "multi-hop answer omits well-evidenced files"
caveat.

**By construction it cannot adjudicate** ([ledger] #12):
- unnamed or anaphoric relations ("it delegates to…" with no file named);
- ordering ("A runs after B"), since no ordering artifact exists;
- conditional-logic conclusions: the #1 inversion, where the quote is real and the reasoning is
  wrong;
- **whether the answer addresses the question at all.**

**Additional limit found here:** in Go, Java, Rust, C++ and C#, check 1's contradiction branch has no
`numeric_threshold` facts to compare against (§4.3). Only the looser "does this number appear in the
evidence text" test applies.

### 7.2 What it did on unfamiliar repos `[verified-live]`

| | Gate outcome | Was the gate right? |
|---|---|---|
| **True positives** | Ruby `rb_loc_1` block: the draft presented `check_add_reference`'s index-option logic (`checks.rb:172-174`) as `check_add_index` source | **Correct block.** The code was fabricated; the file location in the same draft was right |
| | sampler `sm_dep_1` revise: "`AlertChannel` does not appear anywhere in main.go" | **Correct.** `main.go` was a fabricated dependent. The same answer's inverted read/write direction and its omission of `data/trigger.go` went uncaught |
| **False positives** | sampler `sm_flow_1` block: "Unsupported numeric claim: 57, 81, 157, 195, 290" | **Wrong.** Those are the line numbers inside the draft's own `[id: data/sampler.go::sample::function::57]` citations, and the draft was essentially correct (**new #64**) |
| | sampler `sm_num_1` block: "Fenced code block (not found in evidence)" | **Wrong.** The model joined a real two-line Go statement onto one line (**new #65**). The draft also never stated the values |
| | Ruby `rb_num_1` revise: "`whole_file_fallback` does not appear anywhere in lib/strong_migrations.rb" | **Wrong.** A segment of the model's own unit-ID citation treated as a claim; the answer was correct (#64 sibling) |
| **Misses** | `sm_bool_3` pass | Wrong answer ("Yes, transform is applied to every value", with an invented `nextValue → transform` call) |
| | `sm_dep_2` pass | Did not answer the question |
| | `sm_stale_1` pass | Right value, wrong provenance (README instead of `console/console.go`), no staleness caveat |

**Summary.**
- On sampler the gate stopped 1 of roughly 6 substantive errors in delivered answers. It blocked 2
  answers, and both blocks were false positives.
- On Ruby it made the single most valuable intervention of the test.
- The pattern matches its design: strong on fabricated *literals*, blind to *reasoning*.
- The new false positives (#64, #65) both come from the model echoing or reformatting real material.
  That is the direction the ledger's over-blocking history (#14, #32) warns about.

## 8. Confidence signal and the measurement instruments

- **Confidence** ([ledger] #49, re-measured `[verified-live]`):
  - Post-fix axios run (2026-09-13T17:29Z), 58 query-path answers: level is exactly the gate
    outcome (pass→high 40, revise→medium 10, block→low 8).
  - Mean composite correctness: high 0.827, **medium 0.900**, low 0.693. Spearman **0.076**.
  - On sampler, graded by hand: `high` (12) held all 8 fully correct answers **and both wrong
    answers** plus 2 partial; `medium` (2) held 2 partial; `low` (2) held two gate false positives,
    whose drafts were one correct and one partial.
  - A `high` badge on the unfamiliar repo meant about 67% fully correct and 17% wrong, which is not
    distinguishable from the base rate.
- **Telemetry recording** (ledger #26, fixed in code 2026-09-13): the post-fix axios run shows
  "Evidence telemetry was not produced" going from **7 to 0**, with 0 contract failures
  `[verified-live]`.
- **Flow scoring** (ledger #27, partial):
  - The scorer now reads the call graph the builder writes. axios `avgFlow` went **0 → 0.833**
    live; CraftConnect 0 → 0.958 in an offline re-score of stored answers (the live CraftConnect
    run was interrupted).
  - It is a lenient presence check, not a path check. A wrong-order answer scores 2 (pinned test).
- **The harness composite is not a correctness measure for this purpose.**
  - On sampler it scored the timed-out question 0 and the two withheld answers 1.00 and 0.63.
  - It gave the inverted `sm_bool_3` a 1.00.
  - Its Spearman against the badge was −0.25.
  - §10's grades are therefore manual, against source.

## 9. Model strategy

`[source]` Everything runs on local Ollama models (`performanceConfig.ts:23-26`):

| Model | Used for |
|---|---|
| `qwen2.5-coder:7b` | Answer synthesis and LLM evidence planning (`inferenceModel` is passed to `ExecutionPlanner.plan`) |
| `qwen2.5-coder:3b` | Intent classification (`extension.ts:424`) and background Q&A generation |
| `nomic-embed-text` | Embeddings |
| `bge-reranker-base` | Cross-encoder reranking, run locally via `@huggingface/transformers` (weights downloaded from huggingface.co on first use, per `REPOGUIDE_AUDIT.md`) |

**Delegated to the model:** planning for complex queries, synthesis, per-file annotation, Q&A
generation.

**Verified deterministically:** literal claims (§7). Nothing verifies reasoning.

**Documented ceilings, both reproduced on the unfamiliar repo** `[verified-live]`:
- **#1, conditional-logic inversion:** `sm_bool_3` inverted a conditional (transform applies only on
  the interactive-shell paths) and invented a supporting call path. `sm_bool_4` answered a
  one-condition question ("only if positions changed") with a self-contradicting hedge.
- **#2, padding on broad questions:** `sm_orient_1` was correct but generic and cited nothing.
  `sm_loc_3` added an invented rationale for a constant.

**New failure mode:** **synthesis timeout** (new #66). A ~15,646-token prompt did not finish within
`STREAM_CHAT_TIMEOUT_MS = 240000` (`inferencer.ts:32`), and the user would get no answer.

**Ruby no-grammar repos** (new #62):
- Readiness is `FAILED` (`facts` EMPTY, `symbols` FAILED, both required in
  `repositoryReadiness.ts`), so `prepareRepository` throws and `eval:mini` cannot query.
- `hasValidEvidenceIndex` (`extension.ts:1387-1394`) returns false for any non-READY report, so
  `decideStartupIndexAction` chooses a **full rebuild on every activation**.
- Chat works within a session after that rebuild, because `indexReady` is set without asserting
  READY.

---

## 10. Empirical test: two repositories RepoGuide had never seen

### 10.1 Index build `[verified-live]`

| | sampler (Go) | strong_migrations (Ruby) |
|---|---|---|
| Completed? | Yes. Index + comprehension in about 1 min for 55 files (15:12:16 → 15:13:34, including one question) | Index yes; **preparation rejected** (readiness FAILED, #62) |
| Errors | None. One warning: `asset/bindata.go` (generated) prompt exceeded `num_ctx` during annotation | `RepoGuide repository preparation is incomplete` |
| Logical units | 276 (265 Go, all regex) | 55 (29 regex, 16 whole-file, rest docs/config) |
| Facts | 1,192 (3 types) | **0** |
| Stages non-empty / 15 | 5 meaningful + 3 empty-by-language + 7 pending; 3 artifacts written empty | call graph 0 functions; import/type/inheritance/entry all 0 |
| Call-graph resolution | 34.0% of all; 97.2% of in-repo-named | n/a (0 functions) |
| File annotations at exit | 6 / 55 | not measured |

### 10.2 Answers, graded by hand against source

Outcome key: C = fully correct · P = partially correct · W = wrong · — = no answer / withheld.

**sampler, 17 questions, run through `eval:mini --use-existing-artifacts`:**

| ID | Type | Gate | Badge | Outcome | Note |
|---|---|---|---|---|---|
| sm_orient_1 | orientation | pass | high | **C** | Right but generic; no citations (#2 shape) |
| sm_orient_2 | orientation ("where does it start") | pass | high | **C** | Exact 9-step `main()` sequence |
| sm_loc_1 | location | pass | high | **C** | `Trigger.evaluate`, verbatim code |
| sm_loc_2 | location | pass | high | **C** | `validateItemScripts` |
| sm_loc_3 | location | pass | high | **C** | Right; invents a rationale for the 0.5 ratio |
| sm_expl_1 | "what does X do" | revise | medium | **P** | One goroutine per item (wrong: one per sampler per tick); the caveat was about unrelated files |
| sm_expl_2 | "what does X do" | pass | high | **C** | Command-line variables win over file variables |
| sm_dep_1 | dependency/impact | revise | medium | **P** | Mostly right file list; read/write direction inverted; `trigger.go` omitted; `main.go` fabricated (caught) |
| sm_dep_2 | dependency/impact | pass | high | **W** | Never names the 4 components; retrieval miss |
| sm_bool_1 | boolean ("prints `10` — fires?") | — | none | **—** | **240 s timeout** (#66) |
| sm_bool_2 | boolean (alert auto-clears?) | pass | high | **C** | "No"; shallow reasoning |
| sm_bool_3 | boolean (transform on every value?) | pass | high | **W** | "Yes" with invented call path; truth is No (#1, #12) |
| sm_bool_4 | boolean (config always rewritten?) | pass | high | **P** | "No… evidence does not determine"; no mechanism |
| sm_num_1 | numeric constants | block | low | **—** | Withheld: reflowed-code false positive (#65); draft omitted the values |
| sm_flow_1 | ordered flow | block | low | **—** | Withheld: citation line-number false positive (#64); **draft was correct** |
| sm_uncert_1 | uncertainty (nonexistent feature) | pass | high | **C** | Honest "evidence does not determine"; does not say it doesn't exist |
| sm_stale_1 | staleness | pass | high | **P** | 1.1.0 correct; attributed to README; no staleness caveat |

**Totals:**
- 8 C, 4 P, 2 W, 1 timeout, 2 withheld (one correct draft, one partial).
- Gate: pass 12 / revise 2 / block 2 / error 1.
- By kind:
  - orientation + location: 5 of 5;
  - explanation: 1 C, 1 P;
  - dependency/impact: 0 C of 2;
  - boolean: 1 C, 1 P, 1 W, 1 no answer;
  - flow and numeric: 0 delivered (both withheld).

**strong_migrations, 6 questions, run through `QueryPipelineHarness` directly** (the eval surface
refused the repo, §9):

| ID | Gate | Badge | Outcome | Note |
|---|---|---|---|---|
| rb_orient_1 | pass | high | **C** | Accurate summary. strong_migrations is a well-known gem, so model pretraining exposure is likely (not measured) |
| rb_loc_1 | block | low | **—** | **Correct block.** Right file, fabricated code |
| rb_bool_1 | pass | high | **C** | Unique indexes skip the >3-columns error |
| rb_bool_2 | pass | high | **C** | Verbatim `check_enabled?` |
| rb_num_1 | revise | medium | **C** | 10 s / 10; a spurious citation warning (#64 sibling) |
| rb_uncert_1 | revise | medium | **C** | Honest abstention with a retrieval-gap caveat |

**Caveats.**
- Small samples: 17 and 6 questions, written by one person.
- sampler was chosen as a less prominent project; the model's prior familiarity with it is
  `Unknown / not measured`.
- Grading is my reading of source, recorded per question above so it can be re-checked.

### 10.3 Failures and where they come from

| Failure | Known? |
|---|---|
| Conditional logic inverted with an invented call path (`sm_bool_3`) | [ledger] #1 + #12 |
| Generic, citation-less orientation (`sm_orient_1`) | [ledger] #2 |
| Empty module/project artifacts | [ledger] #47 |
| No entry-point anchor for a Go repo's vague questions | [ledger] #55 (generalization gap; now also Go) |
| Raw MCP tools unflagged for staleness | [ledger] #7 (source-confirmed, not exercised live) |
| No-grammar repo never READY; re-index loop; eval refuses | **New #62** |
| Go gets regex units, no value facts, no imports, no entry points (README claim) | **New #63** |
| Citation-ID line numbers/segments blocked or downgraded as claims | **New #64** |
| Reflowed real code blocked as fabricated | **New #65** |
| 240 s synthesis timeout → no answer | **New #66** |
| Retrieval miss on an impact question (`sm_dep_2`) | Not a distinct ledger row; closest is #13 (no relevance check) |

---

## 11. What RepoGuide should learn from this (the same section the competitor reports end with)

1. **The finder works; build on it.** Location and orientation were 5/5 on a fresh Go repo, and the
   graph's resolved edges are precise. The "one canonical path, gate mandatory" architecture is
   worth keeping.
2. **Stop describing the graph as 14-18% complete.** Measure against in-repo call names. The
   verification thesis ("structure to decide whether to believe the model", Qoder §19) is stronger
   than the ledger has been stating.
3. **The badge should not be shown as a trust signal until it predicts correctness.** Today it is the
   gate outcome renamed, and the gate is blind to the errors that matter most.
4. **Fix the two cheap gate false positives (#64, #65) before adding checks.** On the fresh repo they
   withheld the best flow answer and a mostly right numeric one.
5. **Language parity is a claim-accuracy problem first.** Either narrow the README's
   "7 languages" or extend value facts, imports and entry points past TS/JS/Python (#63). Fix
   readiness for no-grammar repos (#62).
6. **The unread builder tables and empty artifacts are a liability, not latent value** (CLAUDE.md
   DoD #3). Decide per cluster (#16, #23, #50).

## 12. Honest capability statement

**As of 2026-09-14, how good is RepoGuide at understanding a codebase it has never indexed before?**

On a small, well-structured Go repository:
- It indexes in about a minute.
- It reliably answers **"where is X"** and **"how does this start"**: 5 of 5 correct.
- It usually answers **"what does this function do"** correctly, with minor structural errors.
- It is **not reliable** for **"what does changing X affect"** (0 of 2 fully correct) or **"under
  what condition does X happen"** (1 of 4 fully correct, 1 confidently wrong, 1 no answer).
- About **1 answer in 8 is confidently wrong** (2 of 16 answered). Those arrive badged `high`, with
  a passing gate, indistinguishable from the correct ones.
- About **1 answer in 8 is withheld or lost to engineering defects** rather than model errors
  (#64, #65, #66).

On a Ruby-only repository:
- The in-session answers were mostly right (5 of 6).
- But the product cannot mark the index ready, and would rebuild it on every start.

The architecture's persistent-understanding layers contributed **nothing measurable** to these
answers. Every correct answer came from retrieval over freshly indexed chunks and facts, synthesized
by a local 7B model and checked for fabricated literals. That is a genuinely useful, honest-about-
some-things code search assistant. It is not yet the "deep, persistent understanding" system the
vision describes.

### 12.1 README / VISION claims against today's measurements

| Claim | Status | Basis |
|---|---|---|
| README: re-reads citations and fenced code from disk and blocks invented code | **Accurate**, with two new false-positive classes | §7.2 (`rb_loc_1` true positive; #64, #65) |
| README: cross-checks numeric claims about a named constant against the assigned value | **Accurate for TS/JS/Python only** | §4.3, #63 |
| README: "When it can't verify a claim, it says so explicitly" | **Partially accurate.** It abstains on missing evidence (`sm_uncert_1`, `rb_uncert_1`) but delivers unverifiable reasoning as `pass`/`high` (`sm_bool_3`) | §7.2 |
| README: "7 languages with real structural understanding… structural fact extraction (assignments, calls, imports, …)" | **Contradicted for Go** (measured); contradicted for Java/Rust/C++/C# by source | §4.3, #63 |
| README: Ruby/PHP/Swift indexed as plain text | **Accurate but understated**: such repos never reach READY and re-index on every activation | §9, #62 |
| README: boolean-logic/causal explanations less reliable | **Accurate** (reproduced) | `sm_bool_3`, `sm_bool_4` |
| README: "RepositoryBrain is wired but empty" | **Accurate**; understated (10 builders' output is unread) | §3.2 |
| README: Documentation Report gives "tech stack, architecture, modules, entry points" | **Aspirational**: model prose over chunks; module/entry artifacts are empty or unused | §2 |
| README: automatic re-indexing on save/create/delete/rename/branch switch | **Unknown / not measured** in this pass | — |
| README: "Not exhaustively tested outside two dogfood codebases" | **Accurate**; this pass adds one Go and one Ruby probe | §10 |
| `ARCHITECTURE_FREEZE`: one canonical answer path; AnswerGate mandatory; MCP is a facade | **Accurate** | §1, §2 |
| `ARCHITECTURE_FREEZE`: RepositoryBrain is a first-class provider | **Wired, contributes nothing** (0 rows) | §3.2 |
| VISION 3: compounding value | **Contradicted today**: no cross-session mechanism has effect (#48, #3) | §6 |
| VISION 6: stack-agnostic durability | **Contradicted today** for non-TS/JS/Python | #62, #63 |
| VISION 7: trust through evidence, not confidence | **Half true**: evidence gating is real; the confidence badge is uncalibrated and shown on every answer | §8, #49 |
| VISION 4: scale-agnostic | **Unknown / not measured**; the largest repo measured here is CraftConnect (406 files) | — |

## 13. Open questions carried forward

- How long full file-annotation coverage takes on a fresh repo inside VS Code, and whether finished
  annotations measurably change answer quality. `Unknown / not measured`.
- Whether #64/#65 false positives occur at a meaningful rate on the JS/TS/Python eval corpus, or
  mostly on packets with little numeric content. `Unknown / not measured`.
- Timeout frequency (#66) across the corpus and across hardware. `Unknown / not measured`.
- Whether the badge would separate correct from incorrect answers if it used anything other than the
  gate outcome. Answering needs a correctness label that isn't the heuristic composite (§8).
- True internal-call recall for the call graph without the name-collision heuristic. That needs a
  per-language ground truth, or persisted semantic-provider output ([ledger] #6/#52 shared
  prerequisite).
- The Extension Development Host lane (a real VS Code window) was not run. UI-level behaviour is
  `Unknown / not measured` in this pass.

## Appendix: method

- **Preparation (sampler):**
  `node out/evaluation/cli.js --repo <tmp>/sampler --questions <1-question placeholder> --prepare`
  → `prepareRepository` (same classes `extension.ts` wires).
- **Questions (sampler):**
  `node out/evaluation/cli.js --repo <tmp>/sampler --questions <17-question set> --use-existing-artifacts`.
  Run record: `.repoguide/eval/runs/2026-09-14T10-55-16-577Z.json` inside the (since-deleted) clone.
- **Ruby:** the same preparation. It was rejected by `assertRepositoryReady`; the 6 questions were
  then run through `QueryPipelineHarness.runQuestion` directly.
- **Call graph:** fresh `CallGraphBuilderV2.build()` from each repo's `file-structures.json` into
  an OS temp directory. Unresolved callees were categorized by whether their final name segment
  matches any function node name in the same graph.
- **Orphan census:** BFS over relative imports from `src/extension.ts` and `src/mcp/mcpServer.ts`,
  excluding `*.test.ts`, `src/test/**` and `src/evaluation/**`. Same method as `REPOGUIDE_AUDIT.md`
  2026-08-29.
- **Confidence and telemetry re-measurement:** the existing axios run
  `2026-09-13T17-29-58-285Z.json`.
- **Question sets and ground truth** were written from each repo's source at the commits above. The
  expected answers are reproduced in condensed form in §10.2's notes.
- **Temporary material** (clones, question JSON, measurement scripts) lived in the session scratchpad
  and was deleted after this report was written. The only repository files this task changed are
  this report and `docs/ISSUE_LEDGER.md`.
