# RepoGuide architecture, as built

**What this is.** A description of the code that exists and runs today, checked against the source, not against the plan. Where the plan (`ARCHITECTURE_FREEZE.md`) and the code differ, the code wins and the difference is stated.

**Describes:** commit `909272c0c5d4acc955d5155a6f15938402f578ea` (HEAD on 2026-11-01).
- Working tree at writing: `CLAUDE.md` modified, and `STATUS.md`, `docs/BUILD_LOG.md`, `docs/tasks/` untracked (the owner's in-progress task-workflow files), plus untracked prompt files. Nothing under `src/` was modified.
- `src/query/answerGate.ts` SHA-256 `b988152576f80f981b644e2a8f662534a55036beca01e886f0354e39e869c700`.
- `src/prompts/evidencePrompt.ts` SHA-256 `6df54817dc3a4f0a3b91961c23d5e97490dc04e890d6192fe54823a6130e7c4d`.

**Labels:**
- **[verified-live]:** I ran it in this session.
- **[source]:** read in the code, with `file:line`.
- **[ledger]:** taken from `docs/ISSUE_LEDGER.md`.
- **Unknown / not verified:** not checked.

Line numbers are for the commit above.

**How it was produced:** `docs/engineering-log/ARCHITECTURE_AS_BUILT_2026-11-01.md`.

---

## Part 1. One-page overview

**What RepoGuide is.** A VS Code extension (plus an MCP server for other AI tools) that answers questions about a codebase using only your machine. It builds a local index of the repository, retrieves the code relevant to a question, has a local Ollama model write an answer from that code, then checks the answer mechanically before showing it.

**When you open a repo** [source, `src/extension.ts:135-780`]:
1. It checks that Ollama is running and has the models.
2. If there is no valid index, it builds one in `.repoguide/` inside the workspace.
3. The build:
   - walks the files (up to 2,000, respecting `.gitignore`);
   - parses each with tree-sitter (the official `tree-sitter@0.21.1` native binding, npm alias `tree-sitter-runtime`, imported only through `src/indexing/treeSitter.ts` [source, T-017]);
   - cuts the code into **logical units** (functions, methods, classes, config blocks);
   - extracts structured **facts** (conditions, call sites, numeric thresholds, ...);
   - embeds code chunks with `nomic-embed-text` for vector search;
   - builds keyword (BM25) indexes, a symbol table, a **program graph** (who calls / imports / instantiates whom) and a PageRank file graph.
4. In the background, later:
   - "comprehension" artifacts (import graph, entry points, a second call graph `call_graph_v1`);
   - LLM-written per-file annotations and community summaries;
   - a Q&A cache;
   - the "RepositoryBrain" SQLite tables from git history.
5. Saving a source file triggers an incremental re-index after a 2-second pause.

**When you ask a question** [source, `src/query/queryDispatcher.ts:698-771`]:
1. The **planner** classifies it (keyword rules, plus a 3B model for intent, plus the 7B model to decompose complex questions) and picks which **providers** to ask.
2. Up to 9 providers retrieve candidate evidence. The **packet builder** adds more of its own: exact symbols, unit BM25, fact expansion, graph expansion, and the explicit call-graph edges.
3. A cross-encoder reranker reorders the code items.
4. The **packer** fits the best items and facts into a ~46k-character budget.
5. `qwen2.5-coder:7b` writes an answer (temperature 0, 16k context).
6. The **answer gate** runs up to 16 numbered checks on it (numbers, quotes, code fences, file paths, technologies, citations, call claims, branch logic):
   - it can pass it, add a caveat ("revise"), or withhold it ("block");
   - a confidence badge (high / medium / low) is derived from the gate result.

**What you see.** In the chat panel:
- the answer, with clickable `[file:line]` citations;
- a verification chip (passed / revised / withheld);
- the confidence level;
- the top three files.

A withheld answer is replaced by a message saying what could not be verified.

```mermaid
flowchart LR
  VS[VS Code extension] --> QD[QueryDispatcher]
  MCP[MCP server, stdio] --> QD
  VS --> IDX[Indexing: walk, tree-sitter, units, facts, embeddings, graphs]
  IDX --> ST[(.repoguide stores)]
  QD --> PL[ExecutionPlanner]
  PL --> RO[RetrievalOrchestrator, 9 providers]
  RO --> ST
  RO --> PB[EvidencePacketBuilder]
  PB --> ST
  PB --> PK[Packer and prompt]
  PK --> LLM[Ollama qwen2.5-coder:7b]
  LLM --> AG[AnswerGate]
  AG --> OUT[Answer, chip, badge, citations]
```

```
VS Code ext --+                    +--> stores (.repoguide/) <-- indexing (on open / on save)
MCP server ---+--> QueryDispatcher |
                    -> ExecutionPlanner -> RetrievalOrchestrator (9 providers) -> EvidencePacketBuilder
                    -> packer/prompt -> Ollama 7B -> AnswerGate -> answer + chip + badge
```

---

## Part 2. Entry points and what is really reachable

### 2.1 Entry points

| Entry point | Starts | Evidence |
|---|---|---|
| `src/extension.ts` `activate` | The extension. VS Code activates on `onStartupFinished` (`package.json` `activationEvents`). Builds every store, the 9 providers, `ExecutionPlanner`, `QueryDispatcher`, the sidebar webview, 20 commands and the file/git watchers. **T-029:** `activate()` returns at once and this work runs in `initializeRepoGuide()`; until it is done `StartupViewProvider` owns the chat view and `registerStartupCommands` queues commands. The export is `{ started }`. | [source] `src/extension.ts:135`, providers `:574-584`, dispatcher `:782-794`, sidebar `:898-914` |
| `src/mcp/mcpServer.ts` `main()` | A stdio MCP server: `node out/mcp/mcpServer.js --workspaceRoot <p> --repoguideDir <p>`. It reads an existing index (`assertRepositoryReady`) and **never builds one**; since T-025 it starts without one too (no `manifest.json`, or the index fails to load) and every index tool answers `not_indexed`. 15 tools (ADR-010 §1, T-025): `find_definition`, `get_callers`, `get_callees`, `get_value`, `check_existence`, `get_impact`, `get_changes`, `get_coverage`, `ask_repoguide`, `gather_evidence`, `get_facts`, `retrieve_raw_evidence`, `get_last_chat_evidence`, and the deprecated aliases `get_dependents`, `get_dependencies`. Every result is the v2 envelope (§4.5). | [source] `src/mcp/mcpServer.ts` `main()`; tool table `src/mcp/toolDefinitions.ts`; adapters `src/mcp/toolHandlers.ts` |
| Webviews | Sidebar chat (`webviews/sidebar/*`, served by `src/ui/sidebarProvider.ts`); explain panel; doc report panel; phase-10 panels (investigation, plan analysis); memory explorer; index health panel. All are started from `extension.ts`. | [source] `src/extension.ts:913, 1255-1265` |
| Commands with their own answer surfaces | `repoguide.explain` (explain selection), `repoguide.docreport` (documentation report), `repoguide.investigateLastError` (`InvestigationEngine`), plan analysis (`PlanAnalyzer`). | [source] `src/extension.ts:989, 1198, 1347`; `src/ui/phase10Panels.ts:124` |
| `src/changes/changesCli.ts` `main()` (T-020) | The change briefing CLI: `npm run changes -- <repoPath> [--base last\|<sha>\|date:<iso>\|branch:<name>] [--json] [--mark-read] [--no-working-tree]`. Deterministic, no model, no index required. See §4.4. | [source] `src/changes/changesCli.ts`, `package.json` script `changes` |
| Evaluation harness (not production) | `npm run eval:*` / `*:smoke` scripts run `out/evaluation/*.js` (cli, evidenceEvalRunner, stabilityRunner, adversarialSuiteRunner, ...). `scripts/run_benchmark.js` and the stage-2 scripts load `out/` modules directly. The eval CLI installs a `vscode` shim. | [source] `package.json` scripts; `src/evaluation/cli.ts:163-172` |
| Tests | `npm run test:unit` (node + mocha), `test:jest`, `test:edh` (real Extension Development Host). | [source] `package.json` scripts |

### 2.2 Reachability

**Method:** `scripts/arch_reachability.js`, over the TypeScript sources.
- **Why sources, not `out/`:**
  - `out/` can hold stale modules from deleted sources;
  - tsc drops type-only imports, which we want to see separately;
  - and `src/` also contains **12 stale tracked `.js` files** that tsc does not compile (`allowJs` is off), which a resolver over `out/` would not even see. See 2.4.
- **Edges:** `import … from`, side-effect `import`, `import x = require()`, `export … from` (re-exports), `require('…')` and `import('…')` with a string literal.
  - `import type` edges are recorded but excluded from "runtime reachable".
  - **Non-literal `require`/`import` calls in `src/`: 0.**
  - **Unresolved relative specifiers: 14, all inside test files** (fixture strings).
  - Test files (`*.test.ts`, `__tests__/`, `src/test/`) are not roots and not counted.

**Second method (checks the first) [verified-live]:**
- I loaded the compiled `out/extension.js` and `out/mcp/mcpServer.js` in Node with a stub `vscode` module and listed every `out/` module in `require.cache`.
  - extension: 371 modules loaded at runtime, 419 statically reachable;
  - MCP: 178 at runtime, 223 statically.
- **Modules loaded at runtime but not found statically: 0 for both.** No registry or dynamic-load pattern hides an import.
- The 48 / 45 static-only modules are type-only files (interfaces whose imports tsc elides) plus modules required lazily inside functions (for example `pageRankGraphBuilder`, `communityClustering`, `notesManager` on the MCP side).

**One pattern does hide edges: constructor injection.**
- `QueryDispatcher` receives the planner, the retrieval orchestrator and the 9 providers as constructor arguments from `extension.ts` / `mcpServer.ts`, so none of them appears in `queryDispatcher.ts`'s own import graph.
- For the "answer path" column, the script therefore uses 14 roots: `queryDispatcher`, `retrievalOrchestrator`, `executionPlanner`, `intentClassifier`, `hybridRetrievalFusion` and the 9 `*Provider.ts` files.

**Result [verified-live: `node scripts/arch_reachability.js`], sorted by orphaned count:**

| Folder | Non-test files | Lines | From `extension.ts` | From `mcpServer.ts` | Either | Orphaned | Files on answer path |
|---|---|---|---|---|---|---|---|
| evaluation | 77 | 12,015 | 10 | 2 | 10 | 67 | 2 |
| indexing | 170 | 17,011 | 144 | 13 | 144 | 25 (+1 type-only) | 13 |
| runtime | 20 | 2,727 | 2 | 0 | 2 | 18 | 0 |
| intent | 32 | 2,663 | 17 | 17 | 17 | 15 | 0 |
| comprehension | 42 | 10,167 | 35 | 27 | 35 | 7 | 27 |
| query | 75 | 19,869 | 69 | 63 | 69 | 6 | 62 |
| memory | 31 | 1,386 | 25 | 11 | 25 | 6 | 11 |
| registry | 10 | 691 | 4 | 0 | 4 | 6 | 0 |
| impact | 5 | 456 | 0 | 0 | 0 | 5 | 0 |
| review | 4 | 468 | 0 | 0 | 0 | 4 | 0 |
| evolution, incidents, mentor, cache, drift, changeImpact, hotspots, incident | 7 / 7 / 7 / 6 / 5 / 4 / 4 / 2 | | | | | 2 each | mentor 5, others 0 |
| graph, prompts, causal, coverage, ollama, outcomes, ownership, validity, accountability, context, feedback, diagnostics | | | | | | 1 each | graph 5, prompts 5, ollama 3, context 1, feedback 1, others 0 |
| mcp, ui, store, preparation, health, orchestrator, performance, watchers, (root), retrieval, brief, config, logging, notes, security | | | | | | 0 | store 11, retrieval 2, health 1, config 1, security 1 |
| **Total** | **619** | **92,766** | 419 | 223 | **431** | **187** | **152** |

- **What the 187 orphaned files are:**
  - 21 are reachable from a harness entry point (20 of them in `evaluation/`);
  - 42 are imported only by tests;
  - 55 only by other orphaned modules;
  - 69 by nobody.
- **Cross-check with [ledger] #16:** it measured 121 of 536 unreachable on 2026-09-14 with a BFS that excluded `evaluation/`. 187 minus `evaluation`'s 67 is 120, so the two measurements agree within one file.
- The full per-folder table and the orphan lists are printed by the script (`--list <folder>`) and written by `--json`.

### 2.3 What the large orphaned clusters are

| Cluster | Files | Imported by | State |
|---|---|---|---|
| `indexing/semantic/evaluation/*`, `indexing/semantic/graph/*`, `shadowGraphBuilder`, `inMemoryShadowGraphStore`, `canonicalFactAdapter` | 25 | tests only, or each other | Orphaned (a "semantic graph" / shadow-graph and fact-comparison framework) |
| `runtime/*` (blast radius, dependency discovery, runtime intelligence builders and stores) | 18 of 20 | tests only, or each other | Orphaned. The 2 reachable files are `TraceIngestionService` / `RuntimeStaticReconciler`, which `extension.ts:388-405` constructs and registers |
| `intent/*` (PR ingestion with `githubProvider`, intent extraction, intent graph, query engines) | 15 of 32 | tests, or nobody (`githubProvider.ts`) | Orphaned. The reachable half (commit and ADR ingestion, ADR-code links) runs in the brain rebuild |
| `impact/*`, `review/*`, `incident/*` | 11 | tests or nobody | Orphaned |
| Every per-domain brain `*QueryEngine` (drift, hotspots, coverage, evolution, logicalCoupling, authorExpertise, causal, changeImpact, decisionOutcome, incidentIntelligence, knowledgeValidity, predictionAccountability) | 12 | tests only, or nobody | Orphaned readers of tables that *are* written (see 3.3). Matches [ledger] #16 |
| `registry/audit_*`, `seed_registry`, `simulate_refactor`, `validate_registry`, `investigate_v2` | 6 | nobody | One-off scripts living in `src/` |
| `comprehension/` `synonymNormalizer` (calls Ollama), `conceptMapSerializer`, `confidenceCalculator`, and 1-5-line stubs | 7 | nobody | Orphaned |
| `query/` `riskEngine`, `blastRadiusExplanationEngine`, `dependencyPathEngine`, `transitiveGraphWalker`, `queryIntentRouter`, `answerProvenance` | 6 | tests, harness or each other | Orphaned |
| `cache/cacheSearch*`, `ollama/ollamaClient`, `prompts/explainPrompt`, `graph/audit_graph`, `feedback/artifactBlameAssigner` (563 lines), `diagnostics/diagnosticsEngine`, `context/typeScriptProjectContext` | 9 | nobody or tests | Orphaned |

### 2.4 Three states: used, wired-but-unread, orphaned

**Wired and used at runtime** (on a live answer or index path) [source]:
- The 9-provider retrieval chain, `EvidencePacketBuilder`, packer, synthesizer and gate, and the stores they read.
- The indexing pipeline (Part 3).
- The MCP tools.

**Wired, but its output is never read on an answer path:**

| Thing | Writes | Why unread | Evidence |
|---|---|---|---|
| Q&A cache (`QAGenerator`, `ComprehensionQAGenerator`) | `qa_cache.db` (LLM-generated, 3B planning model) | No answer path queries it. Its readers (`cacheSearch*`) are orphaned | [ledger] #79; [source] `QueryDispatcher` has no cache dependency (`queryDispatcher.ts:782-794` constructor args) |
| 10 of 13 RepositoryBrain builders | Their own domain tables in `repository_brain.sqlite` | `RepositoryBrainProvider` reads only `repository_knowledge`, and the readers of the domain tables are orphaned | [source] `src/query/repositoryBrainProvider.ts:113`; only `decisionOutcomes`, `causalReasoning`, `incidentIntelligence` call `repositoryBrain.observe` (`decisionOutcomeBuilder.ts:163`, `causalReasoningBuilder.ts:177`); [ledger] #3, #23, #50 |
| `RepositoryBrainProvider` | (reads) | Wired and selected for architecture/debugging/decision questions, but `repository_knowledge` has had 0 rows on real indexes, and the provider asks only for validated knowledge while nothing in production calls `validate`/`promote` | [ledger] #3; [source] `executionPlanner.ts:480`, `repositoryBrain.ts:226-228` |
| `BM25Provider` (`bm25_store`) | (reads chunk BM25) | Constructed and initialized (`extension.ts:512, 571`), but **no query category selects `bm25_store`** (`executionPlanner.ts:742-761`), and its `canHandle` requires selection (`bm25Provider.ts:68-73`). The same chunk index is used inside `HybridRetrievalFusion` instead | [source]; **new**, ledger #105 |
| `LanceStoreProvider` (`lance_store`) | (reads vectors) | Selected only for the `documentation` category (the doc-report command) (`executionPlanner.ts:760`). Vector search for chat happens inside `HybridRetrievalFusion` | [source]; ledger #105 |
| `ArchitectureContextBuilder` | nothing | Constructed at `extension.ts:425`, never referenced again (2 occurrences in the file: import and construction) | [verified-live grep]; **new**, ledger #107 |
| Community summaries | `community_summaries.json` (LLM) | Reach the packet but are never packed into the prompt | [ledger] #80 |
| User notes passed into `HybridRetrievalFusion` | — | The constructor parameter is unused | [ledger] #81 |

**Orphaned:** the 187 files above.
- Also: **12 stale `.js` files tracked in `src/`**, last changed 2026-07-02 (`communityClustering.js`, `fileAnnotationEngine.js`, `merkleHashTracker.js`, `performanceConfig.js`, `fileWalker.js`, `languageDetector.js`, `pageRankGraphBuilder.js`, `symbolIndex.js`, `repoguideLogger.js`, `inferencer.js`, `storeTypes.js`, and `updateSymbolIndex.js`, which has no `.ts` source at all).
- None of them is compiled. Each differs from the compiled `out/` file. A `.js`-suffixed import in TypeScript (for example `mcpServer.ts:51` `'../indexing/symbolIndex.js'`) resolves to the `.ts` source, not to them.
- [verified-live: `git ls-files src | grep .js$`, `cmp` with `out/`]; **new**, ledger #106.

---

## Part 3. The indexing pipeline

### 3.1 Triggers [source]

| Event | What runs | Where |
|---|---|---|
| Activation, no valid index (or stale `symbols.json`) | `rebuildIndexWithProgress` → `IndexManager.forceFullReindex()` | `extension.ts:698-758`, `indexManager.ts:329` |
| Activation, `startupCheck` not ready (Ollama down or a model missing) | **T-019:** with `repoguide.embeddings` `auto` (default) or `off`, the rebuild runs without a model (see 3.4); only `on` still skips indexing and explains why in chat | `health/startupGate.ts` `decideStartupIndexAction` ([ledger] #19, #117) |
| Activation with an index that has chunks waiting for embeddings; an incremental re-index; a question whose vector channel had no vectors | Lazy embedding upgrade `IndexManager.fillPendingEmbeddings` (background, no re-parse) | `extension.ts` `startEmbeddingBackfill`, `indexManager.ts` (T-019) |
| Save of an implementation/config/script file | 2 s debounce → `reindexChanged()` → logical-unit BM25 staged rebuild → program graph rebuild → reload artifacts | `extension.ts:831-896, 639-678`, `indexManager.ts:760` |
| Save / delete / rename (comprehension side) | `FileChangeHandler` marks comprehension artifacts stale and queues regeneration; `FileLifecycleHandler` reacts to create/delete. A second save listener, independent of the one above | `comprehension/fileChangeHandler.ts:127-137`, `fileLifecycleHandler.ts:45-51` |
| Git HEAD / index change | `registerGitWatcher` (watches `.git/HEAD` and `.git/index`, debounced) | `watchers/gitWatcher.ts:30-101` |
| Workspace folder change | Full rebuild, or a window reload if the root changed | `extension.ts:1286-1310` |
| Full rebuild finished | RepositoryBrain rebuild scheduled (0 ms after a rebuild, 60 s after activation) | `extension.ts:587, 728, 1578-1593` |

### 3.2 Stages of a full index [source: `src/indexing/indexManager.ts`]

| # | Stage | Module | Input → output | Model? |
|---|---|---|---|---|
| 1 | File discovery | `walkFiles` (`indexing/fileWalker.ts:146`) | Workspace → file list. Default excludes (`node_modules`, `.git`, `dist`, `out`, `build`, `coverage`, …, `:6`), `.gitignore` (`:150-153`), user patterns. **Cap `DEFAULT_MAX_FILES = 2000`** (`:42`); a larger repo is truncated | no |
| 2 | Language detection | `detectLanguage` (`indexManager.ts:482`) | Path → language, or skip. `.env` values are redacted before anything else sees them (`:494`) | no |
| 3 | Logical units | `extractionCoordinator.extractFile` (`:496`) | Tree-sitter AST (or a regex fallback) → units (function, method, class, config_block, constant_block, import_block, prompt_template, …) with role (implementation, test, docs, config). [ledger] #67 shapes are handled here. Example on ws: 172 units, `Parse=complete:160, regex_fallback:12` [verified-live, Measurement B log] | no |
| 4 | Facts | `extractFacts(u)` (`:503`) → `storagePipeline.upsertFacts` | Units → facts of 21 types: `constant, numeric_threshold, list_literal, list_count, dict_literal, string_literal, prompt_template, config_value, environment_variable, fallback_chain, guard_clause, dependency_injection, instantiation, import, exported_symbol, call_site, calls_method, implements_interface, assignment, parsed_condition` (`indexing/factTypes.ts`). Units also get a stable UUID from the entity registry (`store/storagePipeline.ts:22-49`) | no |
| 5 | Chunks and embeddings | `astChunk` → `embedText` (`ollama/embedder.ts:26`) | Code → AST chunks; each embedded with **`nomic-embed-text`** via Ollama `/api/embeddings` (truncated to 1,500 chars) → LanceDB plus chunk BM25. **T-019:** without a model (or for a chunk whose embedding fails) the chunk goes to chunk BM25 plus the pending list (`pending_embeddings.json`) instead of being dropped; see 3.4 | **embedding (Ollama), optional since T-019** |
| 6 | Symbols | `extractSymbols` → `SymbolIndex` (`:524-527, 651`) | → `symbols.json` | no |
| 7 | PageRank inputs | `pageRankGraphBuilder.updateFile` (`:566`), then `buildGraph` (`:656`) | → `pagerank_cache.json`, `pagerank_graph.json` | no |
| 8 | Manifest | `manifestStore.setEntry` (`:569`) | → `manifest.json` (hash, size, unit and fact counts) | no |
| 9 | Logical-unit BM25 | staged `beginRebuild`/`commitRebuild` (`:617-639`) | → `logical_unit_bm25_segments*`. An empty result rolls back the whole re-index | no |
| 10 | Program graph | `programGraphStore.build` (`:641`) | Units plus facts → nodes and edges (calls, calls_method, instantiates, imports, …) with a resolution basis, the call-site line and unresolved calls → `graph/graph.json`. ws: 187 nodes, 563 edges [verified-live] | no |
| 11 | Community clustering and summaries | `setTimeout(10 s)` → `communityClustering.clusterAndSummarize()` (`:659-665`) | PageRank graph → clusters → **LLM summaries** → `community_summaries.json` | **LLM (default inference model, 7B)** (`comprehension/communityClustering.ts:223`) |
| 12 | Comprehension job | `setTimeout(5 s)` → `ComprehensionJobRunner.run` (`:703-708`) | Static analysis → `understanding/` artifacts: `file-structures.json`, `call_graph_v1.json`, `lexical_map.json`, `import_graph.json`, `type_annotation_map.json`, `decorator_map.json`, `inheritance_map.json`, `entry_points.json`, module/file/project understanding (`comprehension/comprehensionEngine.ts:110-346`) | no LLM in these stages [source: no `streamChat`/`fetch` in `comprehensionEngine.ts`] |
| 13 | File annotations | `setTimeout(2 s)` → `annotationEngine.annotateFiles(files, 3)` (`:726-740`) | Changed files → one JSON annotation per file (role, key symbols, signals) → `annotations/<hash>.json` | **LLM (default inference model, 7B)** (`comprehension/fileAnnotationEngine.ts:149`). Observed: on the stage-2 runs these calls interleave with question answering on the same model (6 of 7 `/api/chat` calls during `s2_ws_2` were annotations) [verified-live, `prompts.json.gz`] |
| 14 | Q&A pre-generation | `setTimeout(30 s)` → `qaGenerator.generateAll` (`:743-749`), plus `ComprehensionQAGenerator` (`extension.ts:1418-1440`) | → `qa_cache.db` | **LLM (planning model, 3B)** (`cache/qaGenerator.ts:73`; `comprehensionQAGenerator.ts:158`). Never read (see 2.4) |
| 15 | ADR ingestion (only ADR-looking files; T-019: not in a model-free run) | `getAdrIngester` | → memory store; loads `Xenova/all-MiniLM-L6-v2` | **local embedding via `@huggingface/transformers`; downloads weights on first use** (`memory/embeddings/localEmbeddingProvider.ts:10-11`) |
| 16 | RepositoryBrain rebuild | `scheduleRepositoryBrainRebuild` (`extension.ts:1578-1593`) | git log (`LocalGitCommitProvider`), ADRs → commits, ADR links → 13 builders → `repository_brain.sqlite` | no |

**Cost [verified-live, from this session's no-comprehension index of the three benchmark repos]:**
- the ws `.repoguide/` is 32 MB.
- Preparation time per repo: not timed.

The README states several minutes for large repos and about 330 MB of model downloads on first use [source: `README.md:140-141`]. RAM and time for the background LLM stages: **Unknown / not measured here.**

### 3.3 Persistent stores

All paths are under `<workspace>/.repoguide/` (`preparation/repositoryPaths.ts:20-41`) unless noted.

| Store | Format / schema summary | Written by | Read by | Read on an answer path? |
|---|---|---|---|---|
| `chunks*.lance` (LanceDB) | code chunks plus `nomic-embed-text` vectors; empty in a model-free index (T-019) | `IndexManager`, `fillPendingEmbeddings` | `HybridRetrievalFusion` (vector channel), `LanceStoreProvider`, daily brief, artifact graph | **yes** (fusion) |
| `bm25_index_segments*` | chunk keyword index; every chunk, with or without a vector | `IndexManager` | `HybridRetrievalFusion` (bm25 channel), `BM25Provider` (never selected) | **yes** (fusion) |
| `logical_units.db` (SQLite) | units: file, lines, type, role, content, uuid | `StoragePipeline` | `LogicalUnitStoreProvider`, packet builder, planner (`partitionHints`) | **yes** |
| `logical_unit_bm25_segments*` | unit keyword index | `IndexManager` (`:619`), save path (`extension.ts:653`) | packet builder Step 4 (`evidencePacketBuilder.ts:292`) | **yes** |
| `facts.db` (SQLite) | facts: type, symbol, file, line, value, unit, subject uuid | `StoragePipeline` | `FactStoreProvider`, packet builder Step 6, gate (numeric, condition facts) | **yes** |
| `symbols.json` | symbol → definitions | `SymbolIndex.save` | `SymbolIndexProvider`, fusion | **yes** |
| `graph/graph.json` | program graph (nodes, edges, unresolved calls) | `ProgramGraphStore.build` | `ProgramGraphProvider`, packet builder graph expansion and **call-edge facts** (`evidencePacketBuilder.ts:723`), gate 6b, MCP `get_callers`/`get_callees`/`get_impact` (through the answerers), ADR links | **yes** |
| `understanding/call_graph_v1.json` | the second call graph (`CallGraphBuilderV2`) | comprehension job | gate check 6c2 (`queryDispatcher.ts:532-544`), `FlowContextProvider` | **yes** (gate and flow) |
| `understanding/*.json` (import graph, entry points, behavioural paths, concept map, lexical map, …) | static comprehension | comprehension job | `ImportGraphSearcher` (fusion), `EntryPointsIndexReader` (planner), `BehavioralPathSearcher` (`FlowContextProvider`) | **yes** (some) |
| `pagerank_graph.json`, `pagerank_cache.json` | file graph plus scores | `PageRankGraphBuilder` | fusion pagerank channel | **yes** |
| `community_summaries.json` | LLM cluster summaries | `CommunityClustering` | packet builder Step 5d, daily brief | reaches the packet, never packed ([ledger] #80) |
| `annotations/*.json` | LLM file annotations | `FileAnnotationEngine` | packet builder Step 5c (≤ 2 packed per prompt, `evidencePrompt.ts:33`), daily brief | **yes** |
| `qa_cache.db` (SQLite) | Q&A pairs | Q&A generators | nobody on an answer path | **no** ([ledger] #79) |
| `entity_registry.db` (SQLite) | unit signature → stable UUID | `StoragePipeline` (`EntityRegistryStore`) | the same pipeline; uuids are then copied onto units and facts | indirectly (uuids in items) |
| `repository_brain.sqlite` (SQLite) | `repository_knowledge` plus ~40 domain tables (commits, adrs, drift_*, hotspot_*, causal_*, outcome_*, …) | 13 builders, commit/ADR ingestion, `OrchestratorStore` | `RepositoryBrainProvider` (`repository_knowledge` only) | effectively **no** (0 rows; [ledger] #3) |
| `pending_embeddings.json` (T-019) | chunks (text, lines, hash; no vector) still waiting for their embedding; absent when none wait | `IndexManager` (full, incremental, delete), `fillPendingEmbeddings` | the lazy upgrade; `getAllChunkRows` (artifact dependency graph) | no |
| `.gitignore` (T-019) | `*`, so the folder never appears in `git status`; the workspace's own `.gitignore` is not touched | `ensureRepoguideDirIgnored` (`store/repoguideDirIgnore.ts`), from `IndexManager` and the MCP server | git | no |
| `manifest.json`, `meta.json`, `file_hashes.json`, `active_generation.json`, `repository_readiness.json` | bookkeeping. `meta.json` gains `embeddings: 'on'|'off'` and `pendingEmbeddings` (T-019); readiness requires LanceDB rows only when `embeddings` is not `off` | `IndexManager`, `MerkleHashTracker`, readiness report | startup validity check, MCP readiness | control only |
| `last_query_evidence.json` | the last answer plus its evidence | `exportQueryEvidence` (`queryDispatcher.ts:946`) | MCP `get_last_chat_evidence` | MCP only |
| `logs/repoguide-<date>.log` | logger output | `RepoGuideLogger` (`logging/repoguideLogger.ts:88-136`) | humans | no |
| `feedback/feedback_events.jsonl` | answer contexts (query text, cited files), file-open navigation | `FeedbackCaptureService` (`feedback/feedbackCaptureService.ts:86-92, 284`) | the same service | no |

### 3.4 Indexing without a model (T-019) [source; verified-live in `docs/tasks/T-019-model-free-index.report.md`]

- **Setting:** `repoguide.embeddings` = `auto` (default) | `on` | `off`; outside VS Code the `REPOGUIDE_EMBEDDINGS` environment variable (eval CLI `--embeddings`). Decided once per run by `decideEmbeddings` (`indexing/embeddingMode.ts`): `off` makes no model call; `on` embeds and fails the run if no chunk gets a vector (the pre-T-019 behaviour); `auto` probes the embedding model once (3 s timeout) and indexes without it if it does not answer, and stops embedding for the rest of the run after 3 failures in a row.
- **What a model-free run commits:** logical units, facts, symbols, the program graph, PageRank inputs, the manifest, unit BM25 and chunk BM25 hold the same contents as an embeddings-on run of the same tree (units, facts, chunks and files equal on 6 of 6 measured repos; chunk keyword ranking order can differ because segment boundaries differ, ledger #132); LanceDB is empty and every chunk is in `pending_embeddings.json`. The empty-index guard stays absolute on chunk BM25, so "the walk found files but the chunker produced nothing" is still refused, with a message that no longer blames the embedding model; with `on`, "no chunk got a vector" is refused with its own message.
- **No background model work:** file annotations, community summaries, Q&A pre-generation (index-time and activation-time) and ADR memory ingestion are not started by a run without a model, nor by a run with `on` whose model never answered.
- **Lazy upgrade:** `IndexManager.fillPendingEmbeddings` embeds the pending chunks from their stored text (no file is read or parsed), in batches of 32, inserting into the live LanceDB generation, serialised with incremental updates; it stops at the first failure and leaves the rest pending, and a full re-index cancels it first.
- **Readers:** the vector channel of `HybridRetrievalFusion` and `LanceStoreProvider` report `Semantic search unavailable (no embedding model). Keyword, symbol and structure search were used instead.` as a gap whatever the channel weight, instead of an empty result, and make no model call when the index has no vectors. The git watcher reconciles against all files with chunks (`IndexManager.getIndexedFilePaths`) and deletes through `IndexManager.deleteFile`. The segmented keyword index serialises its writes (concurrent file workers had lost chunks on disk, ledger #131).
- **First run:** one plain information message, once per machine (`globalState`), instead of the Ollama warning on every activation.

---

## Part 4. The query pipeline

### 4.1 One question, end to end [source]

1. **Input.**
   - Chat: the sidebar webview posts the question → `SidebarProvider` → `queryPipeline.query` (`extension.ts:797-817`). That wrapper refuses while indexing, runs a liveness check, then calls `QueryDispatcher.query` (`queryDispatcher.ts:690`).
   - MCP: `ask_repoguide` calls the same dispatcher (`mcpServer.ts:585`). `gather_evidence` stops before the model (`gatherEvidencePacket`); `retrieve_raw_evidence` and `get_facts` return data with no model (regex planning since T-025, ledger #140); `get_callers` / `get_callees` call `computeRelations` with a typed question. `find_definition` and `check_existence` (T-022) call `QueryDispatcher.computeLocate` / `computeExistence` with a typed question and make no model call; `get_value` and `get_impact` (T-024) do the same through `computeValue` / `computeImpact`.
2. **Planning** (`ExecutionPlanner.plan`, `executionPlanner.ts:312`):
   - **answer routing first (T-021, ADR-001):** `classifyAnswerRoute` (`answerers/answerRoute.ts`) checks the question with rules only. A call-graph question (`isCallGraphQuestion`) gets `answerRoute = {questionClass: 'Q2', kind: 'answerer', answerer: 'relations'}`, and its evidence plan is built by the regex planner with `allowLLMPlanning: false`, so neither the LLM planner nor the 3B intent call runs. Since T-022 the rules run in order Q2, then Q9 (`isExistenceQuestion`: "Is X used anywhere?", "Is there any code that…", "Does the code use…", "Does <workspace folder name> use…") → `answerer: 'existence'`, then Q1 (`isLocateQuestion`: "Where is X defined/implemented?", "Which file defines X?", "Find the definition of X") → `answerer: 'locate'`, then (T-024) Q8 (`isImpactQuestion`: "What is affected / would break / depends on…", "impact / blast radius of changing…", "If I change X, what…") → `answerer: 'impact'`, then Q3 (`isValueQuestion`: "What is the default (value) of…", "What is the value of…", "What is X set to?", "What does X default to / fall back to?", "How much/many/long… by default?"; a question opening with "If" is never Q3) → `answerer: 'value'`. Every other question skips this step and is planned exactly as below. The strategy name `deterministic` means "regex planning", not "no model": only `answerRoute.kind === 'answerer'` means the answer is computed without a model (documented on `PlanningStrategyName`);
   - **complexity score** (`planning/complexityScorer.ts`, `complex` when the score is ≥ 2, `:89-93`);
   - **regex planner** `buildEvidencePlan` for simple questions; **LLM planner** `buildLLMEvidencePlan` on the **inference model (7B)** for complex ones (`:328-333`; `planning/llmEvidencePlanner.ts:380`);
   - the regex planner gives one of 23 **query types** (`evidencePlanTypes.ts`: `exact_constant, threshold, list_count, fallback_chain, dependency_injection, symbol_location, prompt_template, config_surface, behavior_explanation, architecture_analysis, onboarding_analysis, test_query, impact_analysis, refactoring_analysis, decision_outcome_analysis, causal_analysis, risk_analysis, hotspot_analysis, incident_analysis, change_impact_prediction, prediction_accountability, runtime_intelligence, unknown`);
   - the query type maps to one of 11 **categories** (`:13-24`, `mapQueryTypeToCategory` `:711-740`), and the category selects **providers** (`selectProviderIds`, `:742-761`);
   - **intent classification** (`IntentClassifier.classify`, `:413`) calls the **planning model (3B)** through `/api/generate` (`intentClassifier.ts:134`) unless `heuristicOnly`. Chat sets `allowLLMPlanning: true` (`queryDispatcher.ts:722`), so every chat question pays this call. The intent can only **add** providers;
   - **strategies:** `exact`, `hybrid`, `graph_expansion`, `broad_semantic`, `investigation`, `runtime_augmented` (`:92`); the planner metadata is `regex` / `llm` / `fallback`;
   - **states:** the code has **no planner state machine** (`analyzing_intent`, `planner_degraded`, … do not occur in `src/`) [verified-live grep]. The output is one `ExecutionPlan` object;
   - **decomposition:** if both the complexity score and the planner's sub-questions agree, the question is split; each sub-question runs the whole pipeline and gate, then `SubAnswerMerger` merges and re-gates (`queryDispatcher.ts:736, 961-970, 1110-1260`).
3. **Retrieval** (`RetrievalOrchestrator.execute`, `retrievalOrchestrator.ts:44`). The 9 providers are asked **in sequence**, not in parallel (a `for … await` loop, `:53-105`); each decides with `canHandle`. Results are interleaved and capped (`interleaveAndCapEvidence`, `:173`).

   | Provider (`id`) | Retrieves | Selected for |
   |---|---|---|
   | `symbol_index` | exact symbol definitions | every chat category |
   | `fact_store` | facts by symbol/type | every chat category |
   | `logical_unit_store` | units by hint | every chat category |
   | `hybrid_retrieval` | `HybridRetrievalFusion`: vector (Lance) + chunk BM25 + PageRank (+ symbol), **reciprocal-rank fusion, k = 60** (`hybridRetrievalFusion.ts:457-475`), plus import-graph and concept-map boosts | every chat category |
   | `program_graph` | one-ended graph node items ([ledger] #91) | dependency, architecture, debugging, investigation, decision support, explain selection |
   | `flow_context` | behavioural paths over `call_graph_v1` | dependency, architecture, debugging, exploration (the default) |
   | `repository_brain` | validated `repository_knowledge` | architecture, debugging, investigation, decision support (returns nothing in practice) |
   | `lance_store` | vector chunks | documentation report only |
   | `bm25_store` | chunk BM25 | **never** (see 2.4) |

4. **Packet** (`EvidencePacketBuilder.buildPacket`, `queryDispatcher.ts:1008`). The builder **retrieves again from the stores itself**, then merges:
   - exact-symbol retrieval (Steps 2-3, `evidencePacketBuilder.ts:152`);
   - unit BM25 (Step 4, `:292`);
   - fact expansion (Step 6, `:318`);
   - graph expansion (6.5, `:346`) and impact expansion (6.6, `:410`);
   - annotations (5c, `:487`) and a community summary (5d, `:523`);
   - merge, dedupe and rank (7, `:610`); coverage and gaps (8-9, `:614`);
   - the cross-encoder reranker on code items only (`:696-697`; default `bge` = `Xenova/bge-reranker-base` on CPU, `retrieval/crossEncoderReranker.ts`);
   - for call-graph questions, the **call-edge facts item** from `ProgramGraphStore` (`:723`, `answerers/relations/callEdgeFacts.ts`, moved from `query/` in T-021). Since T-021 a call-graph question with a resolvable subject never reaches packing (the relations answerer handles it, §4.3), and a re-routed one has no subject, so the item is built only for `gather_evidence` (MCP, no model).
5. **Packing and prompt** (`buildEvidenceMessagesWithTelemetry`, `evidencePrompt.ts:144`; `formatPacket` `:428-552`):
   - **Budget:** `(num_ctx 16384 − 2048 output reserve) × 3.2 chars/token` ≈ 45,875 characters, minus the rules, history and question (`:25-27, 203-206`).
   - **Facts:** first, capped at 30% of the budget and 50 facts (`:31, 35`).
   - **Items, in this order:**
     1. gap items;
     2. **call-graph edges** (never truncated, own cap of 6,000 chars);
     3. orientation containers;
     4. ≤ 2 annotations;
     5. code items by `packingScore`, each truncated to 4,000 chars, at most 60 items (`:29-33`).
   - **Rules:** 1-8 always; rule 9 for lookup types; rule 10 when a call-edge item is present (`:92-117, 144-160`).
   - The system message carries the rules plus the evidence. The user message is the question; history goes in between.
6. **Model call** (`EvidenceAnswerSynthesizer.synthesize` → `streamChat`, `ollama/inferencer.ts:34-135`):
   - `POST {ollamaUrl}/api/chat`, `stream: true`, buffered into one string;
   - options `num_ctx 16384, num_gpu 99, temperature 0, seed 42` (`:18-23`); timeout 240 s (`:32`);
   - model `qwen2.5-coder:7b` (`config/performanceConfig.ts` `FAST_PROFILE`, overridable by `repoguide.inferenceModel` or `REPOGUIDE_INFERENCE_MODEL`);
   - with `determinism.resetModelBeforeSynthesis` (default true), `streamChat` first unloads the model and waits on `/api/ps` (`inferencer.ts:55`; `ollama/modelStateReset.ts:61-72`).
7. **AnswerGate** (`answerGate.ts:929` `verify`, called at `queryDispatcher.ts:1092`). It reads the packet, real files under the workspace root, the program graph, the set of present technologies, numeric facts, `call_graph_v1` and condition facts fetched from `facts.db`. A number with a unit is compared through `checker/quantity.ts`, shared with `check_claims` (T-031). Citations that the packet backs up are not read as values (`query/citationIdSpans.ts`, T-032).

   | Check | Verifies | Can do |
   |---|---|---|
   | 1 | numbers in the answer exist in, or match, evidence and `numeric_threshold` facts (`:990`) | **block** (`:1181, 1195, 1207`) |
   | 2 | packet has gaps but the answer does not say so (`:1216`) | revise (prepends a disclaimer) |
   | 3 | quoted strings occur in the packet, and in the named real file (`:1244`) | **block** (`:1290, 1318`) |
   | 3b | fenced code blocks are real code (`:1331`) | **block** (`:1360, 1388`) |
   | 3c | conceptual-mode fence remediation (`:1403`) | rewrite |
   | 4 | file paths and symbols named exist (`:1431`) | **block** (`:1472`) |
   | 5 | fallback-chain order (`:1480`) | **block** (`:1547`) |
   | 6 | "identical / same code" claims across files, against real files (`:1553`) | **block** (`:1604`) |
   | 6a | technology/library names exist in the repo (`:1612`) | **block** (`:1634`) |
   | 6a2 | a cited file contains the claimed symbol (`:1644`) | revise and caveat |
   | 6b | "file X is used by …" against the program graph (`:1672`) | revise and caveat |
   | 6c | "<file> calls <symbol>" against that file's source (`:1725`) | revise and caveat |
   | 6c2 | "`a` calls `b`" against `call_graph_v1` (`:1759`) | revise and caveat; narrow shape ([ledger] #98) |
   | 6d | enough evidence was retrieved at all (`:1801`) | revise and caveat |
   | 6e | branch conclusions against the quoted condition (`:1839-1888`) | revise and caveat |
   | 7 | conceptual mode with low coverage (`:1890`) | revise (prepend) |

   - Blocking is exempted only for an artifact that sits inside a sentence that abstains (`:968-988`).
   - After the gate: `flagRetrievalGapAbstention` and `flagOmittedTraceFiles` (`queryDispatcher.ts:1093-1094`).
8. **Badge** (`confidenceFromGate`, `queryDispatcher.ts:271-302`):
   - **low** if blocked;
   - **medium** if no check applied, or any applicable check was flagged or skipped;
   - **high** if at least 3 checks applied and none flagged (`MIN_APPLICABLE_CHECKS_FOR_HIGH = 3`, `:224`);
   - otherwise medium.
   - The evidence-based estimate (`computeEvidenceConfidence`, `:304`) is shown while the answer is being produced and is then replaced by this one.
9. **Output.**
   - **Blocked:** a `gateStatus` token, then `renderWithheldAnswer` (`withheldAnswer.ts:70`), and nothing is recorded in history (`queryDispatcher.ts:756-767`).
   - **Otherwise** (`emitFinalAnswer`, `:816-868`):
     - a `gateStatus` token;
     - history recorded;
     - **mentor insights appended** (`:906-911`);
     - `(ev-N)` citations turned into `___CITE___file|start|end|[rel:line]___CITE_END___` markers that the webview renders as links (`:916-924`);
     - the query-evidence export written;
     - an `answerMetadata` token;
     - then the answer as one string (not streamed token by token).
   - **"Top files"** are the first 3 distinct files of the packet's items and facts (`:307-308`).

```mermaid
sequenceDiagram
  participant U as User / MCP client
  participant D as QueryDispatcher
  participant P as ExecutionPlanner
  participant R as RetrievalOrchestrator
  participant B as EvidencePacketBuilder
  participant M as Ollama 7B
  participant G as AnswerGate
  U->>D: question
  D->>P: plan(question)
  P-->>D: ExecutionPlan (category, providers)
  D->>R: execute(plan)
  R-->>D: provider items
  D->>B: buildPacket(question, plan, items)
  B-->>D: packet (items, facts, gaps)
  D->>M: /api/chat (rules + packed evidence)
  M-->>D: draft
  D->>G: verify(draft, packet, ...)
  G-->>D: pass / revise / block
  D-->>U: gateStatus, answer or withheld text
```

```
User -> QueryDispatcher -> ExecutionPlanner (3B intent; 7B plan if complex)
     -> RetrievalOrchestrator (providers in sequence) -> EvidencePacketBuilder (own retrieval + rerank + edges)
     -> packer (~46k chars) -> Ollama 7B /api/chat -> AnswerGate (checks 1..7) -> badge -> UI
```

### 4.2 One real question through the pipeline [verified-live, retained artifacts]

**Question** `s2_ws_2`, from the frozen stage-2 dev set: *"Where is isValidStatusCode used?"*
- **Run:** stage-2 final after-run, `eval_data/runs/2026-10-31_stage2_after/ws/s2_ws_2/` (gitignored), built from `src` at `a617d502` plus the stage-2 change.

| Stage | What it contributed |
|---|---|
| Plan | query type `symbol_location`, strategy `hybrid`, symbol hints `["isValidStatusCode", "used"]` (the word "used" is a raw question word, [ledger] #92), fact types `instantiation, assignment, exported_symbol`, mode `exact` |
| Packet | 76 items, 464 facts, coverage 1, no gaps. Items by signal: `logical_unit_store` 50, `graph_caller_expansion` 8, `graph_callee_expansion` 7, `hybrid_retrieval` 5, `bm25` 2, `graph_fallback_expansion` 2, `symbol_exact` 1, `call_graph_edges` 1. Facts by type: `guard_clause` 141, `assignment` 115, `fallback_chain` 70, `instantiation` 49, `numeric_threshold` 32, `call_site` 15, others 42 |
| Packing | 24 of 76 items packed (52 dropped, 3 truncated), 24 of 464 facts packed. Prompt 47,745 chars, ~14,920 estimated tokens. The first packed item is the call-graph-edges item; the stored packet reproduces the captured prompt byte for byte |
| Model | 7 `/api/chat` calls to `qwen2.5-coder:7b` during the question; **1 is the synthesis** (46,106-char system message plus the 32-char question). The other 6 are background file-annotation prompts (`bench/sender.benchmark.js`, …) |
| Draft | Correct: names `lib/sender.js:192` and `lib/receiver.js:662` (human-adjudicated CORRECT, stage 2) |
| Gate | Applicable: 1 (flagged), 3b, 4, 5, 6a2, 6d (supported); not applicable: 3, 6, 6a, 6b, 6c, 6c2, 6e. **Outcome block**: `Numeric: 1002 (contradicts this._closeCode=1006)`. The draft quoted a real code line containing `1002`, and check 1 matched it against an unrelated fact |
| Delivered | "I found relevant code but could not verify the answer against it, so I have withheld it …" — a correct answer withheld. Badge low; top files `lib/validation.js`, `lib/receiver.js`, `lib/sender.js` |

### 4.3 Other answer-producing surfaces [source]

| Surface | How it answers | Gate? |
|---|---|---|
| Explain selection (`repoguide.explain`) | `QueryDispatcher.explainSelection` (`:1324`); a selection-seeded plan (`executionPlanner.ts:511`) | yes (`:1353`) |
| Decomposed sub-questions | each sub-question runs the full core; `SubAnswerMerger` merges and re-gates (`:1110-1260`) | yes |
| Documentation report (`repoguide.docreport`) | `runDocumentationReport` (`:1412`); category `documentation` → `lance_store` only | yes (`:1462`) |
| `InvestigationEngine` (`repoguide.investigateLastError`), `PlanAnalyzer` (phase-10 panel) | their own `streamChat` calls (`investigationEngine.ts:309`, `planAnalyzer.ts:291`) | yes (both reference `AnswerGate`) |
| Relations answerer (Q2, T-021): chat and MCP `ask_repoguide` questions with `answerRoute.kind === 'answerer'` | `QueryDispatcher.runAnswererRoute` → `computeRelations` → `answerers/relations/relationsAnswerer.ts` `answerRelations`: the stage-2 edge builder (`callEdgeFacts.ts`) and the 2026-11-01 template (`relationsTemplate.ts`, which `scripts/graph_only_answers.js` now calls). **No model, no network, no retrieval.** Template text: the label "Computed from your code's call graph (no model used).", an opening naming the subject and the counts, the edge list with file:line, a coverage line. Typed status per ADR-001 (`complete`, `partial`, `ambiguous_subject` with every definition listed, `not_found` with up to 5 similar names, `cannot_determine`, `not_indexed`); `not_applicable` re-plans once with `answerRouting: false` and takes the open path. No mentor append, no confidence level; the chat chip says "Computed (no model)" (`gateStatusRendering.js`), not "Verified". | yes: the result is one `computed_answer` packet item (`answerers/computedAnswerPacket.ts`) and `AnswerGate.verify` runs on the text; check 6d (evidence volume) is not applicable to it |
| Locate answerer (Q1, T-022): chat and `ask_repoguide` questions routed to `locate`; MCP `find_definition` | `runAnswererRoute` → `computeAnswer` → `computeLocate` → `answerers/locate/locateAnswerer.ts` `answerLocate`. Definitions come from the program graph (functions, methods, classes; 1-based lines, repo-relative paths) and the symbol index (constants and interfaces only; its 0-based absolute entries are converted, `locate/definitions.ts`), then a working-tree `git grep` for a definition-like line (`partial`, labelled lower confidence), then file names, then feature words matched to name parts (`partial`, "matches on names only"). **No model, no network.** Label "Computed from your code's index and files (no model used)." | yes: one `computed_answer` item, `AnswerGate.verify` on the text |
| Existence answerer (Q9, T-022): chat and `ask_repoguide` questions routed to `existence`; MCP `check_existence` | `computeExistence` → `answerers/existence/existenceAnswerer.ts` `answerExistence`: up to 6 terms from the question (quoted text, identifiers, hyphen/slash/digit tokens, then word stems), each searched with `git grep` (`answerers/shared/workingTreeSearch.ts`: `execFile`, no shell, `-F -e <term>`, `--` before fixed pathspecs, control characters removed, 5 s timeout, separate 400-hit caps for product code and other paths), hits post-filtered to word/identifier-part starts and classed by path and by a comment/docstring lexer (`shared/hitClass.ts`). Three states (T-023, `existenceVerdict`, carried as `result.search.verdict`): found when every term has a product-code hit; `partly_found` (status `partial`, no abstention, text "Partly found in the code: …" naming the terms with and without matches) when at least one distinctive term has one (a word stem on the fixed `GENERIC_WORDS` list is not distinctive); otherwise `not_found` with `abstention.kind 'not_in_code'`, the text "Not found in the code that was searched", the search (`result.search`: files, terms, not searched: git-ignored, binary, submodules, other wordings) and possible matches outside product code; `cannot_determine` when a term's search hit the output or time limit. **No model, no network.** Never says "dead code" or "unused". | yes, as above |
| Value answerer (Q3, T-024): chat and `ask_repoguide` questions routed to `value`; MCP `get_value` | `computeValue` → `answerers/value/valueAnswerer.ts` `answerValue`: candidate names from the question (quoted, code-shaped, then plain words joined as snake/camel/UPPER), a whole-word `git grep` (`workingTreeSearch.ts` `grepWord`, Python/JS/TS pathspecs, tracked and untracked), each hit classified by `value/valueSites.ts` with the lexer `value/sourceScan.ts` (strings, comments, brackets): module or class constant, attribute, property, parameter default, keyed fallback, environment read (with its fallback chain), import. A value is shown only when it is a literal or one hop to a single literal constant; anything else is `computed` with the reason. Function-local variables, `.d.ts` files and non-code paths are not read. Status: `complete`, `partial` (some sites computed), `cannot_determine` (only computed sites, or different values in the same module/class, or an external import plus an assignment), `not_found`, `not_applicable` (plain words only and nothing found). **No model, no network.** Label "Computed from your code, no model used." | yes: one `computed_answer` item, `AnswerGate.verify` on the text |
| Impact answerer (Q8, T-024): chat and `ask_repoguide` questions routed to `impact`; MCP `get_impact` | `computeImpact` → `answerers/impact/impactAnswerer.ts` `answerImpact`: the subject is resolved as for relations; callers come from `changes/impact.ts` `ImpactFinder.callersOf` / `possibleCallersOf`, which call the **one shared caller lookup** `graph/directCallers.ts` (`directCallerSites`, `possibleCallerSites`), the same one the relations answerer (`callEdgeFacts.ts`) and the change briefing use. Product and test callers are listed separately, each `precise` (resolved by `self_method`, `same_file`, `import`) or `heuristic` (matched by name); importers of the module are listed. **Direct only.** Status is never `complete`: test code is only partly in the call graph (no `test_*.py` module functions and few `*.test.js` callbacks are indexed), and the text and coverage say so. Never says "safe to change", "nothing depends on", "unused" or "dead code"; an empty list reads "No direct callers found in the indexed code". Since T-025 (ledger #148) the result also carries `textMatchInTests`: whole-identifier matches of the subject's name in test files from the same bounded `git grep` `existence` uses (`grepTerm`, identifier match), minus sites already listed, at most 50, labelled heuristic in the text ("Name matches in test files (text search, not resolved…)") and never counted as callers; callers past the per-subject cap are counted in `omitted`. **No model, no network.** | yes, as above |
| Claim checker (T-026, ADR-006): MCP `check_claims` | `QueryDispatcher.computeClaims` → `checker/claimChecker.ts` `checkClaims`, the one place a statement is compared with the code (chat and the briefing are to use it too; they do not yet). Structured claims only (`docs/mcp/claims.schema.json`, `checker/claimValidation.ts`); a sentence is `not_checkable` with an example. A `value_of` value may have a unit (`30 seconds`): it is confirmed only when the code's name states its unit (`checker/quantity.ts`). One checker per type in `checker/typeCheckers.ts` over existing facts read through `checker/repoFacts.ts`: index definitions (`definitionsFrom`), call edges (`graph/directCallers.ts`), import statements resolved with `graph/importResolver.ts`, the value answerer's sites, the change briefing, and the working-tree `git grep`. Every index fact is compared with the file as it is now. A name-matched call edge counts as precise only when the calling file imports that name (or its class or module) from the callee's file and no local variable hides it. `confirmed` needs a precise basis; `contradicted` carries a template correction; `CONFLICTS_OFF` holds the types that never state a conflict (`changed`). `isChecked` is the label rule (F-01). **No model, no network** (unit-tested). | not applicable (no prose) |
| MCP v2 tools (T-025) | thin adapters in `src/mcp/toolHandlers.ts`: each builds the typed question the answerer, briefing or retrieval path already takes and wraps the result in the envelope (§4.5); `get_dependents` / `get_dependencies` are the `get_callers` / `get_callees` adapters plus `deprecated`. `get_facts` / `retrieve_raw_evidence` plan with `allowLLMPlanning: false` since T-025 (0 network attempts measured; ledger #140 fixed). | not applicable (no prose claims; `ask_repoguide` as above) |

**Deterministic and graph-only answers.**
- The non-model answer paths in chat and `ask_repoguide` are the relations (Q2, T-021), locate (Q1), existence (Q9, T-022), impact (Q8) and value (Q3, T-024) answerers above. Every other answer is written by the 7B.
- `ask_repoguide` returns `answer_route` (the `AnswerRoute`, plus the answerer's status, subject, candidates, coverage and index snapshot) when an answerer ran or a question was re-routed from one.
- Measured through the MCP server on the 28 stage-2 questions with the network blocked: 20/7/1/0 symbol-only, 0 false claims, 0 network attempts; T-022: locate 15/15 and existence 28/29 non-trap positives and negatives plus 7/7 traps on 46 pre-registered questions, 0 network attempts (`docs/tasks/T-022-locate-existence.report.md`; `docs/tasks/T-021-answerer-contract-relations.report.md`).

### 4.4 Change briefing core (T-020) [source; verified-live in `docs/tasks/T-020-briefing-core.report.md`]

A briefing of what changed in a range, per ADR-009. It is deterministic: no model is called anywhere in `src/changes/`, and the text comes from fixed template sentences. Entry points: the CLI (§2.1), and from the extension only the external-write watcher below. The Changes view, model summaries and why-notes are not built; MCP `get_changes` (T-025) returns the `Briefing` as data and never moves the last-briefing marker. `DailyBriefService` is unchanged and still separate (ledger R0-11).

| Step | Module | What it does |
|---|---|---|
| Range | `rangeResolver.ts` | Resolves the bases `last_briefing`, `commit`, `date` and `branch_point` to a sha. A future date resolves to HEAD. The working tree (staged, unstaged, untracked) is included by default. The marker `.repoguide/briefing/marker.json` holds the HEAD sha plus a snapshot of the uncommitted files at mark time, at most 2,000 files and 50 MB. It moves only on `--mark-read`, never on viewing. |
| Diff | `diffReader.ts`, `gitRunner.ts` | `git diff -z --name-status --find-renames` and `--unified=0`, run without a shell (`-c core.quotePath=false --no-optional-locks`) and streamed. Budgets: 2,000 files and 50,000 hunks; files past the budget are listed as not analysed. |
| Units | `unitModel.ts`, plus `extractTopLevelDeclarations` in `indexing/logicalUnitExtractor.ts` | Both sides are parsed from git or disk, never from the index (F-03). A unit is a top-level or class-member definition: function, method, class, constant, TS interface, type alias or enum. Tier 1 (TS/JS, Python) adds values, conditions and calls from its own tree-sitter walk (`attachFactItems`). Tier 2 languages are unit-level and labelled. |
| Classify | `unitDiff.ts` | `added`, `removed`, `signature_changed`, `body_changed`, `moved`. A rename or cross-file move is identical text with the name masked. |
| Facts | `factDiff.ts` | Tier 1: `value_changed`, `condition_changed`, `condition_added`, `condition_removed`, `call_added`, `call_removed`. Conditions are paired by an LCS plus identifier overlap. Literal properties of an exported TS/JS object literal that no unit covers (`ParsedFile.exportedValues`) are compared per file and reported as `value_changed` without a unit (T-028). |
| Impact | `impact.ts` | Callers and importers from the existing program graph (`.repoguide/graph/graph.json`; no second graph), through the shared lookup `graph/directCallers.ts` (T-024; the impact answerer and relations use the same one). Since T-024 the briefing also counts `calls_method` edges, drops regex-fallback edges and keeps one (innermost) caller per call site. Edges are labelled `precise` when resolved by `self_method`, `same_file` or `import`, else `heuristic`. A caller file changed after the graph was built is re-checked on disk. Without a graph, `git grep` text search is used, labelled `heuristic`. The coverage note always says which source ran; there is no silent empty list. |
| Group and render | `briefingBuilder.ts`, `briefingRenderer.ts` | Groups are areas (directories), with tests grouped separately, ranked by callers and then facts. The output is the `Briefing` / `ChangeFact` JSON (`changeTypes.ts`) or plain text ending in "How this was checked". |
| Watcher | `externalWriteMonitor.ts` (pure), `externalWriteWatcher.ts` (registered in `extension.ts` `activate`) | Watches files written outside the editor, for example by a terminal agent. Debounce 1.5 s; editor saves are ignored for 3 s; `.git/`, `.repoguide/`, `node_modules/` and build output are ignored. It shows a status bar count and resets when the marker file changes. It does **not** re-index in the foreground or run a briefing. |

---


### 4.5 MCP v2 envelope and untrusted text (T-025) [source; verified-live in `docs/tasks/T-025-mcp-v2-tools.report.md`]

Every MCP tool result is one text block holding the envelope of `docs/mcp/envelope.schema.json` (schema 2.0.0), built by `src/mcp/envelope.ts`:

- **Trusted fields** (`status`, `message`, `computed_without_model`, `snapshot`, `coverage`, `stale`, `stale_files`, `truncated`, `deprecated`, `server`): built from enums, counts and the fixed `MESSAGE_TEMPLATES`; never repository text. `server.version` is read from `package.json` (ledger #114).
- **`repository_data`** (`untrusted: true` plus a notice): every string read from the repository, passed through `src/mcp/untrustedText.ts` `sanitizeRepositoryData`: ANSI/OSC escapes, C0 (except tab and newline), DEL, C1, U+200B-200F, U+202A-202E, U+2066-2069 and U+FEFF removed; strings capped at 4,000 characters (`answer_text` and `markdown` at 50,000) with a cut marker; lists at 500 items; each cut counted in `truncated` under a key built only from RepoGuide field names. Free text such as the gather-evidence markdown no longer goes out as a separate content block or embedded resource.
- **`snapshot`** (`src/mcp/snapshot.ts`): the manifest write time, a generation hash of it plus the graph build time, HEAD, and the change briefing's working-tree hash (`rangeResolver.hashWorkingTree`). **`stale`**: a file named in the result whose size or modification time differs from its manifest entry, or that is gone.
- **Typed states, not errors:** no index → `not_indexed` with how to build one (the server starts without an index); a missing argument, depth other than 1 or an unknown change base → `invalid_input`; a blank name → `not_applicable`; `ask_repoguide` with the model unreachable → `model_unavailable` (ledger #127). `isError` is set only for `invalid_input` and `error`.
- The T-005 path guard (`guardOutboundValue`) still runs on every response in `mcpServer.ts`.
- **Not built:** `evaluate_condition`, depth 2 for callers and callees. The SDK is still `@modelcontextprotocol/sdk` 1.29 (protocol 2025-11-25); the 2026-07-28 revision needs the split v2 packages (report and ledger).

## Part 5. The model, the network and privacy

### 5.1 Every model call in production code [source]

| Where | Model (default) | Purpose | Endpoint |
|---|---|---|---|
| `ollama/inferencer.ts:83-112` `streamChat` | `qwen2.5-coder:7b` (`inferenceModel`) | synthesis, LLM planning, file annotations, community summaries, investigation, plan analysis | Ollama `/api/chat` |
| `query/intentClassifier.ts:134` | `qwen2.5-coder:3b` (`planningModel`), `num_ctx 4096, num_gpu 0` (CPU) (`inferencer.ts:25-30`) | intent per question (not for a Q2 question routed to the relations answerer, T-021; also paid by MCP `get_dependents` / `get_dependencies` / `retrieve_raw_evidence`, [ledger] #140) | `/api/generate` |
| `cache/qaGenerator.ts:120`, `cache/comprehensionQAGenerator.ts:158, 233` | 3B | Q&A cache (never read) | `/api/generate` |
| `ollama/embedder.ts:26` | `nomic-embed-text` | chunk embeddings at index time (optional since T-019, see 3.4), the lazy upgrade, and query embeddings for vector search (skipped when the index has no vectors) | `/api/embeddings` |
| `retrieval/crossEncoderReranker.ts:190-193` | `Xenova/bge-reranker-base` (default `bge`) | reranking, CPU, in-process | none after download |
| `memory/embeddings/localEmbeddingProvider.ts:10-11` | `Xenova/all-MiniLM-L6-v2` | ADR/memory embeddings | none after download |
| `ollama/modelStateReset.ts:61-72`, `extension.ts:1315-1343`, `performance/modelManager.ts:45` | — | unload a model (`keep_alive 0`), list loaded models, flush 7B/3B on start | `/api/generate`, `/api/ps`, `/api/tags` |
| `health/startupCheck.ts:54-64` | — | is Ollama up, are the models present | `GET /`, `/api/tags` |

`comprehension/synonymNormalizer.ts:98` and `ollama/ollamaClient.ts:22` also call Ollama but are orphaned.

### 5.2 Every outbound network call [source]

- **Ollama only, for code and questions.**
  - The URL comes from `repoguide.ollamaUrl`. A non-loopback URL is used only if `repoguide.allowRemoteOllama` is true; otherwise RepoGuide falls back to `http://localhost:11434` (`health/ollamaUrlSafety.ts:5-25, 69-78`).
  - The MCP server hard-codes `http://localhost:11434` (`mcpServer.ts:304`).
- **huggingface.co (model weights, one-way)** for the reranker (default on) and the memory embedder, through `@huggingface/transformers` on first use (README `:299-309` states this).
  - No repository content is in those requests [source: the call sites pass a model name only].
  - Setting `repoguide.retrieval.reranker` to `off` avoids the reranker download.
- **No telemetry, analytics or update checks.** No HTTP library besides global `fetch`, and `node-fetch` (a dependency). `grep` of non-test `src/` for `http(s)://` finds only localhost/127.0.0.1 [verified-live grep].
- **Local subprocesses:**
  - `git` (`brief/dailyBriefService.ts:96`, `intent/commit/providers/localGitCommitProvider.ts:1`);
  - `nvidia-smi` (`health/startupCheck.ts:129`, `performance/modelManager.ts`);
  - eval-only `child_process` in `evaluation/artifactSnapshots.ts`.
- **MCP transport:** stdio only (`StdioServerTransport`, `mcpServer.ts:28, 828`).
- **Evaluation only, not production:** `src/evaluation/run_phase_5*` call `127.0.0.1:11434`. The NVIDIA ablation (`scripts/eval_generator_ablation.js`) is a script, not product code.

### 5.3 Where user code, paths or questions are written to disk

- All index stores (Part 3.3) hold source text, under `.repoguide/` in the workspace.
- `logs/repoguide-<date>.log` gets the question's query type, symbol hints, errors with file paths and line numbers (`queryDispatcher.ts:1034-1038`), rotated by date (`repoguideLogger.ts:148-156`).
- `feedback/feedback_events.jsonl` gets query text, cited files and file-open events (`feedbackCaptureService.ts:90-110, 284`).
- `last_query_evidence.json` gets the last question, answer and evidence (`queryEvidenceExporter.ts:170-195`).
- `briefing/marker.json` (T-020) gets, on `--mark-read` only, the full text of every uncommitted file at that moment (at most 2,000 files and 50 MB), so that the next briefing can diff against it. It is under the git-ignored `.repoguide/` (T-019) and is never sent anywhere.
- stderr (the VS Code output channel or the MCP client's log): model name, message count and prompt size per call (`inferencer.ts:95-98`).
- **Evidence ids and paths are repo-relative (T-005, 2026-12-11; ledger #88 and #108 fixed).** Before, ids embedded absolute local paths (3 of 76 item ids in the `s2_ws_2` packet; 509 of 11,506 ids on a fresh ws capture). Now:
  - One converter, `toRepoRelativePath` (`store/pathNormalization.ts`), gives every evidence `file`, id, provenance and canonical-source field a repo-relative, forward-slashed, normalised path. The root prefix is matched case-insensitively for Windows-style paths. A path outside the root becomes `<outside-repo>/<8-hex digest>/<basename>`, never the path itself.
  - The index stores still keep absolute paths internally (`symbols.json`, `call_graph_v1.json`, the LanceDB and BM25 chunk rows). Ids are derived per query through `toRepoRelativeEvidenceId` ("re-key on load"), so an old index needs no rebuild and one answer cannot mix old and new id forms.
  - Producers converted: the 9 providers, `HybridRetrievalFusion` synthetic ids, `EvidencePacketBuilder` impact items, the explain-selection question text (`executionPlanner.ts`, `queryDispatcher.ts`), dispatcher memory items, and the terminal-error investigation (`investigationEngine.ts`).
  - Runtime guard (`query/evidencePathGuard.ts`) at three exits: each provider result in `RetrievalOrchestrator` (which also feeds the MCP raw-evidence tools), the packet returned by `EvidencePacketBuilder`, and every MCP tool response (`mcpServer.ts`). It throws in tests (`REPOGUIDE_PATH_GUARD=strict`, set by `scripts/run-tests.js`) and redacts and logs one warning in production.
  - Stored logs: the `logs/` file and `feedback_events.jsonl` have the repository root and the home directory redacted (`repoguideLogger.ts`, `feedbackCaptureService.ts`). The live output channel is not persisted and keeps full paths. `last_query_evidence.json` stores the guarded packet's ids. Entries written before T-005 can still hold absolute paths on disk; they are redacted when `get_last_chat_evidence` reads them out (ledger #124). Measured after the change: 0 absolute paths in 13,219 evidence ids on 21 questions, in their packets and prompts, and in all 7 MCP tool responses. Side effect: the packer breaks ties by id string and some retrieval scores moved, so packed prompts changed on 13 of 18 ws questions (ledger #125).

### 5.4 Does "privacy-first, local-first" hold?

- **Yes for repository content** on the production paths [source]. Code, questions and answers go only to Ollama on loopback by default. A remote Ollama needs two settings, one of them machine-scoped.
- **Only true by default** for:
  - the Ollama host (an opt-in setting can send everything to a remote host);
  - the reranker download (default on; the network is touched on the first question).
- **Local disk retention** is broad: logs, feedback events and the last answer are kept in plain text inside the workspace's `.repoguide/`.

### 5.5 Hardware assumptions

- **Defaults:** 7B for answers (`num_ctx 16384`, all layers on the GPU, `num_gpu 99`), 3B on CPU for intent and the Q&A cache, `nomic-embed-text`, and CPU cross-encoders.
- `extension.ts:247-256` falls back from a configured 14B to the 7B if VRAM is under 10,000 MB. README: "7B model requires approximately 5GB VRAM".
- [verified-live 2026-11-01] On the development laptop (RTX 5070 Laptop, 8 GB; 15.8 GB RAM, about 2 GB available) the 14B did not fit, so **the 7B is the target**.

---

## Part 6. As built vs the freeze, and the health of the design

### 6.1 Frozen contracts vs code

| Contract (`ARCHITECTURE_FREEZE.md`) | As built | Verdict | Evidence |
|---|---|---|---|
| Planner owns classification, complexity, strategy, providers, verification and confidence policy | yes, in `ExecutionPlanner.plan` | conforming | [source] `executionPlanner.ts:312-500` |
| Planner "must never" have direct store access | it takes `LogicalUnitStore` and `ProgramGraphStore` (`:306-309`) and queries units for hint partitioning (`:364-367`) and LLM planning (`:329`) | **violating** (small) | [source] |
| Planner states (idle → … → completed; failure states) | no states exist in code | not implemented | [verified-live grep] |
| LLM planning retries once, else deterministic fallback | `planner: 'fallback'` exists in the metadata type (`:249`); retry not traced | partly / not verified | [source] |
| Providers implement `EvidenceProvider`; the orchestrator accepts the plan | 9 providers, yes | conforming | [source]; conformance report #3 |
| Retrieval state machine with `executing_parallel` | sequential loop, no states | **partly** | [source] `retrievalOrchestrator.ts:53` |
| RepositoryBrain: 10-method API, 8-state lifecycle, provider | API and provider implemented; no data reaches it; nothing validates or promotes | partly (wired, empty) | [ledger] #3, #23; conformance report check 5 |
| EvidencePacketBuilder consumes only `EvidenceItem[]`, gaps, diagnostics (cross-contract rule 5) | it also retrieves directly from 6+ stores (exact symbols, unit BM25, facts, graph, annotations, communities, call edges) | **violating** | [source] `evidencePacketBuilder.ts:152-723` |
| EvidencePacketBuilder has no provider-specific branches | branches on `retrieval_signal`/type values (e.g. `:664`), not on provider identity | conforming in letter | [source] |
| Synthesizer consumes only the packet | yes, plus history | conforming | [source] `evidenceAnswerSynthesizer.ts:24` |
| AnswerGate validates against the packet | also reads real files, the program graph, `call_graph_v1`, `facts.db` | partly (by design, more than the contract) | [source] `queryDispatcher.ts:1092` |
| MCP and VS Code enter through canonical orchestration | yes, one `QueryDispatcher`; the MCP data tools bypass synthesis by design | conforming | [source] |
| One canonical answer path, gate mandatory | 5 answer surfaces, all gated | conforming | [source] 4.3; conformance report checks 1, 7 |

### 6.2 Duplicated or overlapping implementations

| Duplicate | Where | Which the answer path uses |
|---|---|---|
| Two call graphs with two resolvers | `ProgramGraphBuilder` → `graph/graph.json` (`graph/programGraphBuilder.ts`) vs `CallGraphBuilderV2` → `call_graph_v1.json` (`comprehension/callGraph/edgeResolver.ts`) | Both. The program graph feeds providers, packet graph expansion, call-edge facts, gate 6b and the MCP tools; `call_graph_v1` feeds gate 6c2 and `FlowContextProvider`. A precision fix in one does not reach the other ([ledger] #90 scoping, `GRAPH_PRECISION_2026-10-31.md`) |
| Two retrieval layers | `RetrievalOrchestrator` providers vs `EvidencePacketBuilder` Steps 2-6 | Both, merged in Step 7. Symbol, unit and fact retrieval each run twice per question (provider and builder) |
| Two BM25 indexes and two BM25 readers | chunk BM25 (fusion; `BM25Provider` never selected) and logical-unit BM25 (packet builder) | fusion's chunk BM25 and the builder's unit BM25 |
| Two vector readers | `HybridRetrievalFusion` vector channel vs `LanceStoreProvider` | fusion for chat; Lance provider for the doc report only |
| Two save listeners | `extension.ts:875` (incremental reindex) vs `FileChangeHandler` (`comprehension/fileChangeHandler.ts:127`, comprehension staleness) | both run on every save |
| Graph evidence twice | `ProgramGraphProvider` one-ended node items vs the call-edge facts item | both are packed; only the call-edge item names both ends ([ledger] #91) |
| Stale `.js` copies of 11 modules in `src/` | 2.4 | none (the `.ts` wins) |

### 6.3 Orphaned or dormant subsystems, and what removing each would cost (facts only)

| Subsystem | Size | Tests that would go with it | Runtime effect of removal |
|---|---|---|---|
| `runtime/*` orphaned 18 | 1,456 lines | `src/test/runtime*Phase*.test.ts` | none (not loaded) |
| `intent/*` orphaned 15 | ~1,049 lines | intent tests | none |
| `indexing/semantic/*` orphaned 25 | ~1,813 lines | semantic tests | none |
| `impact/`, `review/`, `incident/` | 1,008 lines | their tests | none |
| brain `*QueryEngine` ×12 | ~1,450 lines | per-domain tests | none; but the domain tables would then have no reader at all |
| 10 brain builders whose output is unread | `repository_brain.sqlite` writes on every rebuild | builder tests | the brain rebuild gets shorter; no answer changes (no reader) |
| Q&A cache generation | background 3B calls each session ([ledger] #79) | cache tests | less model time; no answer changes |
| `BM25Provider`, `ArchitectureContextBuilder` construction | 2 objects | provider tests | none |
| `registry/` scripts, `src/**/*.js` stale copies | 6 + 12 files | none | none |

### 6.4 Biggest structural risks, ranked

1. **The answer is only as good as one 7B reading a 46k-character prompt, and the 7B cannot use structured evidence it is given.**
   - Stage 2 put the right call edges into 28 of 28 prompts and gained 1 CORRECT (12 → 13) [ledger #91].
   - Graph-only answers built from the same edges, with no model, scored 16-20 CORRECT of 28 against the 7B's 12-13 on the same questions [`14B_GRAPHONLY_RESULTS`].
   - On the frozen benchmark, 22 of 29 misses were model-side [ledger #1].
2. **The planner has no way to choose a non-model answer path.** Every plan ends in synthesis (4.1 step 6). The category, provider and verification machinery could route a call-graph question to a deterministic answer, but there is no such route.
3. **Two retrieval layers and two call graphs.** Fixes do not propagate (6.2). Evidence is gathered twice and then mostly thrown away: 24 of 76 items and 24 of 464 facts packed in the walk-through. The prompt budget, not retrieval, decides what the model sees ([ledger] #84-#86).
4. **The gate's false blocks hide correct answers.** The walk-through: a correct answer withheld by check 1 on a quoted literal. Check 6c2's shape does not match edge-fact phrasing ([ledger] #98).
5. **Shared model contention.** Background annotation and summary calls run on the same 7B as answers; 6 of 7 model calls during one benchmark question were annotations. The model-reset-before-synthesis setting runs inside `streamChat` (`inferencer.ts:55`), so it affects every `streamChat` caller, background annotation included.
6. **Dead weight.** 187 orphaned files (20% of non-test files), plus several wired subsystems whose output nobody reads (2.4), make it hard to tell what runs. That is the failure CLAUDE.md DoD #2 warns about.
7. **Privacy edges.** Absolute paths in evidence ids (#88, now also `symbol_index`); plain-text retention of questions and answers in `.repoguide/`.

**Where the design is strong:**
- One canonical dispatcher for chat and MCP.
- Every answer surface is gated.
- The facts are AST-derived and trusted as the reliable tier (the reranker never touches them).
- Staged index rebuilds that refuse to commit an empty index.
- A loopback-only default for Ollama with a machine-scoped override.
- The `.env` redaction.
- Deterministic generation settings.
- Retained, replayable evaluation artifacts (the prompt is reproducible byte for byte from the stored packet).

**What the measurements imply about the architecture (options, one paragraph).** The pipeline's strongest asset is structured, deterministic evidence (facts, the program graph, the call-edge builder), and its weakest link is turning that evidence into prose with a 7B. The options are:
- give the planner a non-model route for question kinds the graph can answer (with the model at most rephrasing, and the unresolved sites shown);
- keep the model-led path but shrink and order its prompt around the structured evidence;
- or both.

Each needs the routing decision to live in `ExecutionPlanner` and the gate to accept a deterministic answer as already verified.

### 6.5 Size and share on the production answer path

| Folder | Files | Lines | Lines reachable from production | Lines on the answer path |
|---|---|---|---|---|
| query | 75 | 19,869 | 18,541 | 16,487 |
| indexing | 170 | 17,011 | 15,198 | 1,689 |
| evaluation | 77 | 12,015 | 2,570 | 389 |
| comprehension | 42 | 10,167 | 9,802 | 7,420 |
| store | 12 | 2,774 | 2,774 | 2,677 |
| ui | 13 | 2,746 | 2,746 | 0 |
| runtime | 20 | 2,727 | 1,271 | 0 |
| intent | 32 | 2,663 | 1,614 | 0 |
| mcp | 14 | 2,225 | 2,225 | 0 |
| graph | 6 | 1,893 | 1,689 | 1,689 |
| (root: `extension.ts`, `workspaceRootDetector.ts`) | 2 | 1,806 | 1,806 | 0 |
| prompts | 6 | 1,515 | 1,287 | 1,287 |
| memory | 31 | 1,386 | 1,150 | 558 |
| cache | 6 | 1,159 | 1,020 | 0 |
| all others (31 folders) | 113 | 12,810 | 9,174 | 2,292 |
| **Total** | **619** | **92,766** | **72,867 (79%)** | **34,488 (37%)** |

"Answer path" is the static reach of the dispatcher, planner, orchestrator, fusion and the 9 providers (2.2). The indexing code that builds the stores is excluded because it runs at index time, not per question.

---

## Part 7. Glossary and map

| Term | Meaning | Lives in |
|---|---|---|
| Logical unit | a function, method, class or config/constant/import block cut from the AST, with role and lines | `indexing/` extraction; `logical_units.db` |
| Fact | a structured, AST-derived statement about a unit (21 types, e.g. `parsed_condition`, `call_site`, `numeric_threshold`) | `indexing/factTypes.ts`; `facts.db` |
| Chunk | an AST-sized text piece embedded for vector and BM25 search | LanceDB, `bm25_index_segments` |
| Program graph | nodes (units) and edges (calls, imports, instantiates) with a resolution basis and unresolved calls | `graph/`, `store/programGraphStore.ts`; `graph/graph.json` |
| `call_graph_v1` | the second, comprehension-side call graph | `comprehension/callGraph/`; `understanding/call_graph_v1.json` |
| Evidence item | one retrieved thing (unit, chunk, graph item, annotation, call-edge facts) with score and signal | `query/evidencePacket.ts` |
| Packet | the question's plan, items, facts, coverage and gaps | `EvidencePacketBuilder` |
| Provider | an `EvidenceProvider` the orchestrator asks for items | `query/*Provider.ts` |
| Plan / category / query type | the planner's output; the 11 categories pick providers, the 23 query types pick rules and facts | `query/executionPlanner.ts`, `evidencePlanTypes.ts` |
| Packing | fitting packet content into the prompt budget | `prompts/evidencePrompt.ts` `formatPacket` |
| Gate check | one numbered `AnswerGate` verification (1 … 7) | `query/answerGate.ts` |
| Outcome | pass / revise (caveat or rewrite) / block (withheld) | `AnswerGate` |
| Badge | high / medium / low, derived from the gate result | `confidenceFromGate` |
| Chip | the UI's verification marker, from the `gateStatus` token | webview `gateStatusRendering.js` |
| Comprehension | static analysis artifacts in `understanding/` | `comprehension/` |
| Annotation | an LLM-written JSON note per file | `comprehension/fileAnnotationEngine.ts` |
| Brain / RepositoryBrain | the SQLite knowledge store with a lifecycle, fed by 13 builders | `query/repositoryBrain*.ts`, builder folders |
| Call-edge facts | the `call_graph_edges` item naming both ends of each edge | `query/callEdgeFacts.ts` |
| Mentor insights | text appended after an approved answer | `mentor/` |

**Where to look when X breaks**

| Symptom | Look first at | Then |
|---|---|---|
| Wrong or missing retrieval | the packet in the eval artifacts (`packet.json.gz`); `ExecutionPlanner` category and providers (`executionPlanner.ts:742`); symbol hints (#92) | `EvidencePacketBuilder` steps; the packer's dropped items (`packed.json`; #84-#86); the reranker |
| Wrong answer despite the right evidence in the prompt | the captured prompt (`prompts.json.gz`) vs the draft: a model misread ([ledger] #1, #90) | prompt rules (`evidencePrompt.ts:150-160`); whether a gate check could catch it (6c2 shape, #98) |
| False block (correct answer withheld) | `gate.json` `unsupported_claims` and the check id | that check in `answerGate.ts` (e.g. check 1 at `:990-1210`) |
| Slow indexing | `IndexManager.fullIndex` stages; embedding calls (one Ollama call per chunk); background annotation/summary/Q&A on the same Ollama | `.repoguide/logs`; `indexingConcurrency` setting |
| Missing symbol | `symbols.json`, `logical_units.db` (unit extracted?), the 2,000-file cap (`fileWalker.ts:42`), `.gitignore`/excludes, regex-fallback parse | `ProgramGraphStore` nodes; `resolveSubjects` (`callEdgeFacts.ts:145`) for call-graph questions |
