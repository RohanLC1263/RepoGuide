# T-019 report: model-free index mode and git-ignored `.repoguide/`

**Status: done** (see §9 for the Definition of Done). Section 1 (read-only mapping) was written before any code change.

**Summary.** With no model reachable, indexing now finishes and commits a usable index on 6 of 6 repos, with the same units, facts, chunks and files as the embeddings-on index of the same commit (6 of 6). Six of seven MCP tools answer from it; `ask_repoguide` still needs a model. Search by meaning reports "Semantic search unavailable (no embedding model)" instead of returning nothing. A later upgrade adds the embeddings without re-parsing; the vectors are bit-identical to the embeddings-on index. `.repoguide/` showed 0 entries in `git status` on all 12 indexed clones. Found and fixed on the way: a write race in the segmented keyword index that lost chunks on disk in both modes (#131); the git watcher (#129); gaps dropped by `retrieve_raw_evidence` (#128); LLM work scheduled after a failed run (#130). Open: keyword ranking depends on segment boundaries, so an upgraded index ranks keyword results in a different order from an embeddings-on index (#132).

Labels: [verified-live] = measured in this session. [source] = read in code. [ledger] = prior claim. Unknown = not established.

## 1. Where indexing and retrieval need a model, and what degrades without one (read-only, before editing) [source]

The mapping was read at `b1a3c815`. Line numbers refer to that commit.

### 1a. Indexing (`src/indexing/indexManager.ts`)

| # | Where | Needs | What happens today without it | Degrades to (target) |
|---|---|---|---|---|
| I1 | `fullIndex()` chunk loop, `embedWithRetry` -> `embedText` (`:461-471`, `:536-543`) | Ollama embedding model (`/api/embeddings`) | Each chunk is retried once after 2 s, then **dropped from BOTH the vector store and the chunk BM25 store** (`continue` before `codeChunks.push`, `:541`). Embedding failures cost about 2 s per chunk. | Chunks go to chunk BM25 (keyword search) and a pending-embedding list. Lance gets nothing until the lazy upgrade. |
| I2 | Empty-index guard, `forceFullReindex()` (`:389-398`), `LanceStore.commitRebuild` / `Bm25Store.commitRebuild` with `expectedNonEmpty = walked > 0` | (consequence of I1) | With no embeddings both chunk stores are empty, so the guard **refuses to commit the whole index**: "...the index was not committed. This usually means the embedding model is unreachable". Units, facts, symbols and the graph were built, but the run throws. | Lance's guard expects non-empty only when embeddings are on. BM25 still expects non-empty when files were walked, so "walk found nothing" and "chunker failed" are still caught. |
| I3 | ADR ingestion, `getAdrIngester()` -> `MemoryStoreFactory` -> `LocalEmbeddingProvider` (`:511-518`; `memory/embeddings/localEmbeddingProvider.ts`) | `@huggingface/transformers` model `Xenova/all-MiniLM-L6-v2`, **downloaded from huggingface.co** on first use (not Ollama) | Only for ADR files (`isAdrFilePath`). If the download fails, `processFile` throws inside the per-file try, so **that ADR file's chunks, symbols and manifest entry are also skipped**. | Not run in model-free mode. ADR memory records are not built and nothing leaves the machine. The file itself is indexed normally. |
| I4 | Community summaries, `communityClustering.clusterAndSummarize()` (`:658-665`, `:1042-1048`, `:1127-1133`) | Ollama LLM (`streamChat`, `communityClustering.ts:223`) | Starts 10 s (full) or 5 s (each incremental update or delete) after indexing. It fails per community and logs a warning. Clustering itself is deterministic, but the summary text needs the model. | Not started in model-free mode. `community_summaries.json` stays absent, and `hybrid_community` items are not produced. |
| I5 | File annotations, `annotationEngine.annotateFiles` / `annotateFile` (`:710-741`, `:1057-1066`) | Ollama LLM (`fileAnnotationEngine.ts:149`) | The full run queues every changed file in the background; each LLM call fails. The incremental path awaits it inline per file. | Not started. Without annotations there are no `annotation_*` / `hybrid_annotation_*` items. |
| I6 | Q&A pre-generation, `qaGenerator.generateAll` (`:743-749`; `cache/qaGenerator.ts:153`) | Ollama LLM and embeddings | Starts 30 s after the full index. VS Code only (the MCP server and eval harness pass no generator). | Not started. |
| I7 | `comprehensionJobRunner.run` (`:703-708`) | none found: no model import in `comprehensionJobRunner.ts` | Runs. | Unchanged. |
| I8 | `incrementalUpdate()` (`:986-1007`) | embeddings for new and changed chunks | An embedding failure drops the chunk from both stores. Existing chunks are looked up only in Lance (`store.getChunksByFile`, `:895`), so with an empty Lance the file's old BM25 chunks are **never deleted** (they leak and duplicate). | New and changed chunks go to BM25 plus the pending list. Existing chunks are looked up in Lance plus the pending list. |
| I9 | `saveMeta` (`:691-699`) | (records `embeddingModel` unconditionally) | `meta.json` claims an embedding model even when none was used. | It records whether embeddings were used and how many chunks wait. |

### 1b. Activation and readiness gates (index lifecycle)

| # | Where | What happens without a model today | Target |
|---|---|---|---|
| G1 | `startupCheck()` (`health/startupCheck.ts`) | Shows a **warning popup** "Cannot connect to Ollama. Make sure it is running: ollama serve" and sets the verdict to `ollama-down` / `models-missing`. | One plain information message: what works now, and what needs Ollama. |
| G2 | `decideStartupIndexAction` (`health/startupGate.ts:26-35`) | Any non-ready verdict means **no index is built at all** (`skip-setup-needed`); chat answers "RepoGuide has not indexed this workspace because Ollama is not reachable". | Build the model-free index. |
| G3 | `buildRepositoryReadinessReport` (`preparation/repositoryReadiness.ts:178-184`): `lance_chunks` is **required** | An index with no vectors is `EMPTY`, so `hasValidEvidenceIndex` returns false and every activation rebuilds. `assertRepositoryReady` throws in **`mcpServer.ts:263` (the MCP server refuses to start)** and in `prepareRepository` (eval and future CLI). | `lance_chunks` is not required when `meta.json` says the index was built without embeddings. |
| G4 | `RepositoryLivenessGate.classify` (`preparation/repositoryLivenessGate.ts`) | "corrupted" only when Lance AND chunk BM25 are both empty. | Unaffected (BM25 is populated). |

### 1c. Readers that assume embeddings (query time)

| # | Reader | Needs | Without it today | Target |
|---|---|---|---|---|
| R1 | `HybridRetrievalFusion.searchVector` (`query/hybridRetrievalFusion.ts:858-877`) | embedding of the question, plus Lance | The error is caught and added to `channelErrors`. It becomes a gap ("vector retrieval was unavailable ... errored") **only if the routed strategy weights the vector channel at 0.4 or more**; otherwise it disappears silently. BM25 and PageRank channels still run. | Named status "semantic search unavailable (no embedding model)" as a gap whenever the index has no embeddings, whatever the weight. Lexical channels answer. |
| R2 | `LanceStoreProvider.retrieve` (`query/lanceStoreProvider.ts:142-143`) | same | Returns `failed` with the error. Only selected for the documentation report (ledger #105). | Same named status. |
| R3 | `IntentClassifier.classify` (`query/intentClassifier.ts`) | Ollama LLM (planning model) | Falls back to the heuristic on error (`:111`); `gather_evidence` already uses `heuristicOnly`. | Unchanged (already degrades). |
| R4 | `llmEvidencePlanner` (`query/planning/llmEvidencePlanner.ts:505`) | Ollama LLM | Catches the error and uses `fallbackPlanBuilder` (deterministic). | Unchanged. |
| R5 | Answer synthesis: `evidenceAnswerSynthesizer`, `ask_repoguide`, chat | Ollama LLM | Out of scope (answerers). The degradation check records what `ask_repoguide` returns. | Unchanged; measured only. |
| R6 | `QACache` lookup and `comprehensionQAGenerator` (`extension.ts`) | embeddings and LLM | VS Code only. | Gated with the rest of the background model work (I6). |
| R7 | MCP tools (`mcpServer.ts:593-830`) | `get_dependents`, `get_dependencies`, `get_facts`: program graph and fact store only. `gather_evidence`, `retrieve_raw_evidence`: retrieval (R1). `ask_repoguide`: R1 and R5. `get_last_chat_evidence`: file read. | All except `ask_repoguide` should work once the server can start (G3). | Measured in §5. |

### 1d. Decisions taken from this mapping

- **Default mode `auto`.** At the start of each index run, probe the embedding endpoint once with a 3 s timeout. If it is reachable, behave exactly as before. If not, index without embeddings and say so once.
  - `on`: today's behaviour, which fails loudly when Ollama is down.
  - `off`: never call a model.
  - Why `auto`: the goal is "value in two minutes with no models"; a user who has Ollama loses nothing; and the probe is one call.
- **Lexical chunk search stays.** Without embeddings, chunks are still written to the chunk BM25 store, so keyword search over code chunks keeps working. A pending list (chunk rows without vectors) feeds the lazy upgrade, so no file is re-parsed when embeddings are added later.
- **Lazy upgrade triggers:**
  - activation, when Ollama is now reachable and chunks are pending;
  - after each incremental re-index;
  - the first question whose vector channel reports "no embedding model" while chunks are pending (background; that question is answered lexically).
- **Model-free mode is also LLM-free.** Annotations, community summaries, Q&A pre-generation and ADR memory ingestion (I3-I6) are not started. They all need a model, and starting them only produces failures and, for I3, a network download.

## 2. Implementation

All [source], at the T-019 commit.

**New modules**
- `src/indexing/embeddingMode.ts`: the setting (`repoguide.embeddings`, or `REPOGUIDE_EMBEDDINGS` outside VS Code), the one-probe decision (`decideEmbeddings`, 3 s timeout, cached 60 s), `readIndexEmbeddingState` (synchronous read of `meta.json`; an index without the flag reads as embedded), the status text `SEMANTIC_SEARCH_UNAVAILABLE`, and the first-run message.
- `src/store/pendingEmbeddingStore.ts`: chunks (text, lines, hash, no vector) waiting for their embedding, `pending_embeddings.json`, with the same begin/commit/abort generation swap as the other stores.
- `src/store/repoguideDirIgnore.ts`: `ensureRepoguideDirIgnored` writes `.repoguide/.gitignore` with `*` (appends `*` to an existing one that lacks it), never touches the workspace's `.gitignore`, never throws.

**Index (`src/indexing/indexManager.ts`)**
- Full index: decides once per run. With embeddings, a chunk whose embedding fails now goes to chunk BM25 plus the pending list instead of being dropped from both stores (I1). In `auto`, 3 failures in a row switch the rest of the run to model-free (no 2 s retry per remaining chunk). Without embeddings, every chunk goes to chunk BM25 plus the pending list.
- Commit guard (I2): the chunk-BM25 guard is unchanged and absolute (a walk with files but no chunks is refused; message no longer blames the embedding model). LanceDB commits as an expected-empty generation in a model-free run; with `on`, a run where no chunk got a vector is refused with its own message.
- Gated on a run that has a model (and, for `on`, whose model answered for at least one chunk): ADR memory ingestion (I3), community summaries (I4), file annotations (I5), Q&A pre-generation (I6). Found while testing: before the "answered for at least one chunk" condition, an `on` run whose model never answered still scheduled annotations (the test saw `/api/generate` and `/api/chat` calls 2 s later); fixed and covered by a test.
- Incremental update and delete: existing chunks are LanceDB ∪ pending (I8); changed or removed chunks are removed from all three; new chunks are embedded or pended per a fresh (cached) decision; PageRank and file lists use LanceDB ∪ pending; ADR ingestion, community summaries and annotations gated as above.
- `meta.json` gets `embeddings: 'on'|'off'` (whether LanceDB has rows) and `pendingEmbeddings` (I9), kept current by full, incremental, delete and backfill.
- Lazy upgrade `fillPendingEmbeddings(trigger)`: fresh probe; embeds the pending chunks from their stored text in batches of 32 into the live LanceDB generation; never reads or parses a file; serialised with incremental updates and deletes through one promise chain, and re-checks each chunk is still pending before inserting; saves the list every 512 chunks and at the end; stops at the first failure; a full re-index cancels it and waits for it before staging new generations.
- `getAllChunkRows()` (LanceDB ∪ pending) for the artifact dependency graph; `getIndexedFilePaths()` for the git watcher; `getPendingEmbeddingCount()`.

**Readiness and activation**
- `repositoryReadiness.ts` (G3): `lance_chunks` is required only when the index has embeddings; a model-free index is READY, with a diagnostic naming the pending count. This is what the MCP server's `assertRepositoryReady` and the extension's `hasValidEvidenceIndex` read.
- `startupGate.ts` (G2): a needed rebuild runs on any verdict unless the setting is `on`. `startupCheck.ts` (G1): with `auto`/`off`, "Ollama unreachable" is logged instead of a warning on every activation; the model-pull hints (Ollama running, model missing) are unchanged.
- `extension.ts`: one plain information message the first time a workspace is indexed without a model (stored in `globalState`); comprehension Q&A pre-generation at activation only on a `ready` verdict (R6); lazy-upgrade triggers at activation (index loaded), after each incremental re-index, and from the fusion's "no vectors" hook; artifact dependency graph built from LanceDB ∪ pending.
- `indexHealthProvider.ts`: chunk and file counts from `meta.json` for a model-free index (LanceDB counts would read 0).
- `gitWatcher.ts` (found during this task, not in the §1 mapping): reconciliation compared the workspace with the LanceDB file list, which is empty in a model-free index, so every git HEAD/index change would have re-processed every file; and its deletion branch removed only LanceDB rows. It now uses `getIndexedFilePaths()` and `IndexManager.deleteFile`.

**Retrieval (graceful degradation only)**
- `HybridRetrievalFusion.searchVector` (R1): if the index has no vectors, no model call is made and a vector-channel gap `noEmbeddingModel` is recorded; if the index has vectors but the query embedding fails, the same gap with the cause. `computeDegradedChannels` keeps `noEmbeddingModel` gaps whatever the channel weight (other low-weight channel errors are still filtered as before). `HybridRetrievalProvider` turns them into the gap message `SEMANTIC_SEARCH_UNAVAILABLE`.
- `LanceStoreProvider` (R2): same status and gap, provider status `empty` (not `failed`) for a model-free index or a failing query embedding; the documentation sample (no embedding) is unchanged.
- Intent classifier and LLM planner (R3, R4) already fall back to heuristics; not changed. Answerers (R5) not touched (out of scope).

**Hosts**
- `package.json`: setting `repoguide.embeddings` (enum `auto`/`on`/`off`, default `auto`).
- MCP server: calls `ensureRepoguideDirIgnored` before the readiness check; reads the setting from `REPOGUIDE_EMBEDDINGS` (its vscode shim has no settings).
- Eval CLI (`src/evaluation/cli.ts`): `--embeddings auto|on|off`. The R0-15 CLI index builder was not added (out of scope); `fillPendingEmbeddings` and `decideEmbeddings` take only a `RepositoryContext`, so a future CLI can call them.

No dependency, briefing, answerer or cloud code was changed. Ledger #125 was not touched.

## 3. Clean-machine simulation

**Method [verified-live].** I did not stop the Ollama service on this machine (other work uses it). Instead, a scratch harness (`scratchpad/t019/harness.js`, not committed) runs the real `IndexManager.forceFullReindex()` from the compiled extension. It replaces global `fetch` and `net.Socket.prototype.connect` in-process: every HTTP request and outbound TCP connection is refused and counted, which is what a machine without Ollama looks like to the indexer. Every model call in `src/` goes through global `fetch` (ARCHITECTURE_AS_BUILT 5.2). The setting was `auto` (the default).

The embeddings-on index used `on` with the real local Ollama (`nomic-embed-text`) on a separate clone of the same commit. Every repo was a fresh local `git clone` at the pinned commit in the scratchpad, indexed in place (`<clone>/.repoguide`, the production layout), so no benchmark clone was touched. Exception: an earlier trial run, before I switched to clones, wrote the program graph into the tinydb benchmark clone's own `.repoguide/graph/graph.json`. That happened because `ProgramGraphStore` ignores the `repoguideDir` it is given (new ledger #126). The file was overwritten with the same commit's graph; T-018 did not use tinydb.

**Results** (second round, after the #131 fix; one machine, one run each):

| Repo (commit) | Files | Units | Facts | Chunks | Model-free: time, model attempts | Embeddings-on: time, embedding calls | Index size model-free / on |
|---|---|---|---|---|---|---|---|
| tinydb, small Python (`edff96a`) | 19 | 172 | 1,583 | 142 | 0.8 s, 1 (probe) | 5.4 s, 142 | 11.3 / 9.7 MB |
| python-diskcache, benchmark (`ebfa37cd`) | 31 | 418 | 5,363 | 317 | 2.2 s, 1 | 3.6 s, 317 | 18.4 / 19.3 MB |
| ws, benchmark (`b54ca101`) | 47 | 235 | 5,233 | 1,766 | 4.0 s, 1 | 15.5 s, 1,766 | 22.6 / 28.0 MB |
| CraftConnect frontend, small TS (`f167748`) | 160 | 456 | 10,058 | 541 | 6.3 s, 1 | 9.4 s, 541 | 27.5 / 30.4 MB |
| axios, ~62k lines (`cb4fd74`) | 375 | 956 | 13,396 | 3,898 | 12.2 s, 1 | 36.4 s, 3,898 | 38.9 / 57.2 MB |
| RepoGuide (`b1a3c815`) | 1,169 | 7,341 | 154,509 | 8,128 | 111.2 s, 1 | 197.6 s, 8,128 | 225.9 / 308.0 MB |

- **Completion:** 12 of 12 runs committed without error. All 12 are READY by the readiness report. The model-free indexes have 0 vector rows, every chunk is pending, and `meta.json` says `embeddings: off`.
- **Model attempts:** the model-free runs made 1 attempt each, the `auto` probe to `/api/embeddings`, and 0 TCP connections. This includes the 12 s the harness waits after each run past the annotation (2 s) and community-summary (10 s) timers. With `off`, the unit test measures 0 attempts.
- **Units, facts, chunks, files:** equal between model-free and embeddings-on on 6 of 6 repos, as counted in memory at the end of the run. On disk, the chunk keyword index held every chunk exactly once in all 12 indexes, checked by id against LanceDB ∪ pending.
- **First round, discarded.** The first round of runs, before the #131 fix, gave the same in-memory counts. But on disk the ws keyword index held 1,667 of 1,766 chunks (model-free, plus 568 duplicate entries) and 1,692 of 1,766 (embeddings-on). Cause: concurrent inserts racing on segment sealing, in both modes (ledger #131). Fixed by serialising the store's writes, then all 12 runs were redone.
- **Sizes** are the `.repoguide/` folder after a second build in the same folder. They include `active` keyword segments and logs, so they are approximate. Their direction is not consistent (tinydb model-free is larger), and I did not investigate it.
- **50k-line sample (one machine, one run, not a pass bar):** axios, 61,776 tracked lines (the `.ts/.tsx/.js/.py/.go/.cc/.h/.md` files), indexed 375 files in 12.2 s without a model and 36.4 s with embeddings. Machine: this Windows 11 workstation, Ollama on its local GPU. No first-use model downloads were involved; the README's 2.5 minutes for axios includes them.

## 4. Incremental

[verified-live] On the tinydb model-free clone, one line inside an existing function in `tinydb/utils.py` was changed, keeping CRLF line endings. Then `IndexManager.incrementalUpdate` ran with the network blocked:
- **Re-parsed files:** 1 (`tinydb/utils.py`), counted by wrapping the extraction coordinator.
- **Pending list:** 1 chunk removed and 1 added (`utils.py:20-39`, the edited one); the other 141 were unchanged; still 142 in all.
- **Model attempts:** 0 with `off`. With `auto` there is 1, the probe: the harness is a fresh process, whereas in the extension the probe result is cached for 60 s.
- **Time:** 81-111 ms.

The unit test `incremental update on a model-free index ...` checks the same properties on a two-file repo, with a counting `fetch`.

Two traps I hit, recorded so nobody repeats them:
- Git Bash `sed -i` rewrote the CRLF file with LF endings, so all 9 chunks of the file legitimately changed.
- A 2-line function appended at the end of the file produced no chunk. That is by design: `astChunk` skips definitions shorter than 3 lines (`astChunker.ts`, `lineCount >= 3`), in both modes.

## 5. Degradation (MCP tools and retrieval routes)

[verified-live] I ran the MCP server (`out/mcp/mcpServer.js`) over stdio with a `--require` preload that refuses and counts every `fetch` and outbound TCP connection (`REPOGUIDE_EMBEDDINGS=auto`). The check script called all 7 tools on two ws indexes: the model-free one, and an embeddings-on one with the model blocked (vectors present, model down).

| Tool | Model-free index | Embeddings-on index, model blocked |
|---|---|---|
| `get_dependents` (Receiver) | ok, 11 items, 12 ms | ok, 11 items |
| `get_dependencies` (Receiver) | ok, 11 items | ok, 11 items |
| `get_facts` (Receiver) | ok, 50 facts | ok, 50 facts |
| `retrieve_raw_evidence` | ok, 50 items, `gaps: ["Semantic search unavailable (no embedding model)..."]` | same, with the gap |
| `gather_evidence` | ok, evidence text includes the "Semantic search unavailable" gap | same |
| `ask_repoguide` | error `fetch failed` (the answerer needs the LLM; out of scope; new ledger #127) | same |
| `get_last_chat_evidence` | ok, empty (no chat yet) | ok |

**Model attempts:**
- Model-free index: 6 `/api/generate` (the intent classifier's 3B call, which falls back to heuristics, R3), 1 `/api/chat` (`ask_repoguide`'s answerer), and 0 `/api/embeddings`: the vector channel makes no model call when the index has no vectors.
- Embeddings-on index, model blocked: the same, plus 3 failed `/api/embeddings` query embeddings. Each is reported as the same gap.

**Before the #128 fix:** in the first round, `retrieve_raw_evidence` returned the same 50 items with no gap at all. `QueryDispatcher.retrieveRawEvidence` dropped the providers' gaps, a silent result. It now carries them.

**Retrieval routes covered:**
- `HybridRetrievalFusion` vector channel (via `gather_evidence`): both branches, no vectors and the model down.
- `LanceStoreProvider` (via `retrieve_raw_evidence`).
- Fact, symbol and program-graph providers.
- Intent classification fallback.

Not exercised live: the extension's chat panel in VS Code without a model (Unknown). It uses the same fusion and providers, but the answer needs the LLM (answerers out of scope). The unit tests also cover `computeDegradedChannels` keeping the no-model gap whatever the channel weight.

## 6. Lazy upgrade

[verified-live] On the ws model-free clone, with the real local Ollama, `fillPendingEmbeddings`:
- embedded 1,766 of 1,766 pending chunks in 21.3 s, leaving 0 pending;
- made 1,767 `/api/embeddings` calls (1 probe + 1 per chunk) and nothing else;
- re-parsed 0 files (extraction coordinator wrapped and counted);
- left `meta.json` at `embeddings: on`.

The unit test also edits a file on disk before the upgrade and checks the edit does not appear in the vectors, i.e. nothing was re-read.

**Evidence against the embeddings-on index of the same commit**, on the first 10 ws benchmark questions, compared by repo-relative ids (`file:start-end` for vector rows, `file#text-hash` for keyword rows). Chunk ids hash the absolute path (#124), so they differ between the two clones.

- **Vectors:** all 1,766 compared, max absolute difference 0; bit-identical.
- **Vector top 15:**
  - Same set on 7 of 10; overlap 13-15 of 15.
  - Every swapped chunk is `(ws) => { ws.close(); }` from a different test file, at exactly the same distance as the 15th result: a tie between identical texts.
  - For scale, two embeddings-on builds of the same commit give the same set on 9 of 10, with the same kind of tie swaps.
  - So the vector evidence matches up to exact ties on 10 of 10.
- **Keyword top 15:**
  - Same documents, same order on only 1 of 10; overlap 14-15 of 15.
  - Cause: chunk BM25 scores each 500-document segment on its own, and the segment boundaries follow the order in which file workers finish. That order differs between modes (model-free 537 + 1,229 documents; embeddings-on 507 + 1,259), because embedding time changes it.
  - Within a mode it is reproducible: two model-free builds rank identically on 10 of 10, and so do two embeddings-on builds.
  - The upgrade does not touch the keyword index.
  - Not changed (a retrieval change, out of scope); new ledger #132. Effect on answers Unknown.

## 7. `.repoguide/` ignore and what is stored there

[verified-live] After indexing, `git status --porcelain --untracked-files=all` showed 0 entries in 12 of 12 clones. `git check-ignore -v` shows the rule that matches `.repoguide/meta.json`:
- **RepoGuide's own `.repoguide/.gitignore`** (`*`): axios, diskcache, tinydb, ws and the CraftConnect frontend.
- **The repo's own root `.gitignore`**: RepoGuide, which already lists `.repoguide/`.

For control, the benchmark clones indexed before T-019 show `?? .repoguide/`. The workspace's `.gitignore` is never modified (unit test).

The file is written by:
- `IndexManager` (constructor and every full index);
- the MCP server at start.

What the folder stores is listed in README "Privacy" and `ARCHITECTURE_AS_BUILT.md` 3.3: the index stores, the pending list, logs, the last answer's evidence, feedback events and evaluation reports.

## 8. Tests

Before (2026-12-11, tree at `2e096f22`, same day, from the T-005 session) [verified-live]: compile ok, lint 0 errors / 950 warnings, node 1148/1148, mocha-tdd 16/16, mocha-bdd 14/14, jest 203/203, test:edh 8/8.

After (2026-12-11, T-019 working tree) [verified-live]:

| Lane | Before | After |
|---|---|---|
| compile | ok | ok |
| lint | 0 errors / 950 warnings | 0 errors / 950 warnings |
| node | 1148/1148 | 1161/1161 |
| mocha-tdd | 16/16 | 16/16 |
| mocha-bdd | 14/14 | 14/14 |
| jest | 203/203 | 203/203 |
| test:edh | 8/8 | 8/8 |

The 13 new node tests:
- **`src/test/indexing/modelFreeIndex.test.ts` (10):** real `forceFullReindex` with `off`, `auto`-blocked and `on`-blocked; incremental; lazy upgrade; the decision; the meta flag; the pending store; the ignore file; the degraded-channel rule.
- **`src/test/health/startupVerdict.test.ts` (2 new):** the gate with `auto`/`off`; no warning under `auto`.
- **`src/test/store/segmentedIndexConcurrentWrites.test.ts` (1):** the #131 race.

Two of the tests were confirmed to fail with their fix removed (compiled output patched, then rebuilt):
- `on`-blocked: it saw `/api/generate` and `/api/chat` calls.
- Concurrent writes: 885 documents on disk for 240 inserted.

## 9. Definition of Done

1. **Tests pass:** yes. Compile, lint (0 errors) and all five lanes pass (§8), and new coverage was added for every new behaviour.
2. **Called from a real production entry point:** yes.
   - Through `extension.ts`: `embeddingMode` via `indexManager.ts` (`decideEmbeddings`) and via `extension.ts` (setting, notice); `pendingEmbeddingStore` and `fillPendingEmbeddings` via `indexManager.ts`, with `extension.ts` `startEmbeddingBackfill` (activation, incremental refresh, fusion hook); the readiness change via `hasValidEvidenceIndex` (`extension.ts`); the startup gate via `extension.ts`; the git watcher via `extension.ts`.
   - Through `mcpServer.ts`: `repoguideDirIgnore` (also called by `indexManager.ts`); the readiness change via `assertRepositoryReady`; `retrieveRawEvidenceWithGaps`.
   - `--embeddings` in `src/evaluation/cli.ts`.
3. **No orphaned imports:**
   - The old "drop chunk on embedding failure" path is gone, not kept in parallel.
   - `gitWatcher.ts` no longer imports `LanceStore`.
   - `retrieveRawEvidence` now delegates to `retrieveRawEvidenceWithGaps`; it is one implementation, still used by three MCP tools.
4. **Scratch artifacts:** none in the repository. Harness, preload, clones and result files are in the session scratchpad only. The pre-existing `scripts/repro_*.js` and `scripts/token-spike/results/runs.jsonl` were left untouched and uncommitted, as instructed.
5. **Docs updated:**
   - README: setup ("Ollama models (optional for indexing)"), the setting, Privacy (`.gitignore`, contents).
   - `docs/ARCHITECTURE_AS_BUILT.md`: 3.1 triggers, 3.2 stages 5 and 15, 3.3 stores, new 3.4, 5.1.
   - `package.json` setting description.
6. **Ledger:**
   - Moved to Fixed: #117 (F-02) and #119 (F-13).
   - Notes added: #19, #113, #124.
   - Added as fixed: #128, #129, #130, #131.
   - Added as open: #126, #127, #132.

**Deviations from the task:**
- Ollama was blocked in-process, not stopped (§3).
- Four bugs outside the §1 mapping were fixed because the model-free index was wrong or silent without them (#128-#131). The #131 store fix is outside the retrieval and indexing scope as literally stated; I judged it necessary because it made the committed model-free index lose chunks.
- The evidence match is exact for vectors (up to ties) but not for keyword ranking order (§6, #132).
- The first measurement round was discarded and redone after the #131 fix.
- One scratch write landed in the tinydb benchmark clone (§3).

**Commits:** `f4d0424c` feat: model-free index mode and git-ignored .repoguide (T-019) (code, tests, README, ARCHITECTURE_AS_BUILT, ledger); the docs commit after it adds this report, the BUILD_LOG line and the task index row.

**Left uncommitted:** `scripts/repro_knowledge_hotspots_hang.js`, `scripts/repro_orchestrator_state_rollback.js`, `scripts/token-spike/results/runs.jsonl` (not mine).

