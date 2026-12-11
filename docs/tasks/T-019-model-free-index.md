# T-019: Model-free index mode (no Ollama, no embeddings required) and a git-ignored `.repoguide/`

- **Phase:** Release 0, step R0-5 (T-016 findings F-02 and F-13). Runs after T-005 is committed (both touch the index and evidence code).
- **Goal metric:** on a machine with NO Ollama and NO models, `repoguide index` and the VS Code index command finish, commit a usable index, and the deterministic facts (units, facts, call graph, git history) are queryable through the MCP tools and the briefing path. Also: `.repoguide/` never shows up in `git status` of the user's repo. Answers the question: can a developer with Claude Code but no local models get value in two minutes?
- **Why:** today indexing aborts without embeddings (`src/indexing/indexManager.ts` around lines 395, 461-467, 537: "the index was not committed ... embedding model is unreachable"), so features designed to need no model need about 7 GB of models (T-016 F-02). Also `.repoguide/` can hold questions, answers and the user's code chunks inside the user's repo with no `.gitignore` (F-13).
- **Recommended model:** Opus (touches the core of indexing), fresh session.

## Scope
1. **Read-only first, report before editing:** map every place that requires embeddings or an LLM during indexing (`indexManager.ts`, `src/memory/embeddings/`, the annotation and community-summary background work, the empty-index guard), and every reader that assumes embeddings exist (retrieval providers, the vector store, MCP tools). For each, say what degrades without them.
2. **Model-free mode:** a mode (setting and CLI flag; default behaviour chosen and justified in the report: auto-detect Ollama, use embeddings if reachable, otherwise continue without) in which:
   - indexing walks, parses, extracts units and facts, builds the graph and git-derived data, and COMMITS the index with no embedding calls;
   - the empty-index guard distinguishes "no searchable text chunks because embeddings are off" from "walk found nothing" and does not abort in the first case;
   - embeddings can be added later lazily (when a model becomes available, or on the first question that needs semantic retrieval), without re-parsing unchanged files;
   - retrieval, planner and MCP tools that need embeddings degrade explicitly: they return a clear "semantic search unavailable (no embedding model)" status and use the lexical or structural route where one exists, never an empty result presented as an answer.
3. **No background model work in this mode:** annotations and community summaries must not start without a model (check, and gate if needed).
4. **`.repoguide/` ignore:** on creation of the `.repoguide/` directory write a `.gitignore` containing `*` inside it (and do not modify the user's own `.gitignore`). Existing `.repoguide/` directories get the file on next index. Verify with `git status` on a clean test repo that nothing under `.repoguide/` appears. Also note in the report what is stored there (questions, answers, chunks, logs) so the privacy docs can say it.
5. **First-run messages:** when no model is available say so once, plainly (what works now, what needs Ollama), not as an error. Keep wording simple; no jargon.

## Not in scope
The briefing, the answerers, the CLI index builder (R0-15; but leave the entry point clean for it), model phrasing, cloud, retrieval changes beyond graceful degradation, dependency changes.

## Verification (the point of the task)
- **Clean machine simulation:** run indexing with Ollama stopped (or its port blocked) on: this repo, two benchmark repos, and a small TS and a small Python repo. Record: completes yes/no, time, number of units and facts, index size. Compare units and facts counts with the existing embeddings-on index for the same commit: they must be identical (denominators stated); anything that differs is explained.
- **Incremental:** change one file, re-index, confirm only that file is re-processed and no embedding or model call is attempted (log or counter).
- **Degradation:** call every MCP tool and each retrieval route with embeddings absent; record which still answer, which report "unavailable", and confirm none returns a silent empty result.
- **Lazy upgrade:** start Ollama later, trigger the lazy path, confirm embeddings are filled in without re-parsing unchanged files and that answers match the embeddings-on index afterwards on 10 benchmark questions (by repo-relative evidence ids).
- `git status` check for `.repoguide/` on a clean repo: 0 entries. `npm run compile && npm run lint`, `npm run test:unit` and affected suites: before and after counts.
- Time the first index of a 50k-line repo in this mode. This is a first sample for target P3 (50k lines under 5 minutes), not a pass bar yet; say it is one machine, one run.

## Definition of Done
The `CLAUDE.md` checklist, item by item (tests; reached from `src/extension.ts` and `src/mcp/mcpServer.ts`; no parallel old path; no scratch files; docs updated: `docs/ARCHITECTURE_AS_BUILT.md`, README setup text; ledger rows updated or added, including F-02 and F-13 rows from T-016). Report `docs/tasks/T-019-model-free-index.report.md`, `docs/BUILD_LOG.md` line, commits with explicit paths only, never `git add -A`, never push, `git --no-optional-locks` for read-only git, check for a stale `.git/index.lock`. Subject: `feat: model-free index mode and git-ignored .repoguide (T-019)`.
