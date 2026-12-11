# T-005: Repo-relative evidence ids (no absolute local paths in ids, prompts, packets or MCP output)

- **Phase:** Release 0, step R0-4 (design step B2; ledger #88 and #108). Runs after T-017 (done). Independent of the trimmed cleanup, so it may run before it.
- **Goal metric:** zero absolute local paths (drive letters, `/home/`, `/Users/`, the user's name) in any evidence id, prompt, answer packet, MCP response or stored log produced by the product. Answers the question: can anything we send to a model, another assistant or a cloud endpoint reveal where the repo lives on this machine?
- **Why it matters:** the model can echo an id; cloud mode and MCP outputs would leak the local path; stored ids tie evidence to one machine, which breaks sharing an index and comparing results across runs. Also blocks Release 0 MCP output (T-016 F-11 context).
- **Recommended model:** Sonnet or Opus, fresh session.

## Known starting points (verify, do not trust)
- `symbol_index_<absolute path>_<lines>_<symbol>` ids: `src/` `symbolIndexProvider.ts` around line 124.
- Chunk ids built from file paths: `chunkHasher.ts` around line 13.
- Hybrid retrieval ids: `hybridRetrievalProvider.ts` around line 147.
- Stored stage-2 packet: 3 of 76 ids contained an absolute path (ledger #108). Other providers (graph, facts, structural, git) may have the same problem: find every place an id or `file` field is built.

## Scope
1. **Find every id and path producer (read-only first).** `git grep` for the constructors of evidence ids and for `path.join`, `fsPath`, `uri.fsPath` and `process.cwd()` near id construction, across all 9 providers, the EvidencePacketBuilder, the MCP server (`src/mcp/`), logs and the stored packets (`.repoguide` outputs). List each producer with `file:line` in the report.
2. **Define the rule:** one helper that converts any path to a repo-relative, forward-slash, normalised path (case rule stated for Windows), used by every producer; ids contain only repo-relative paths. Paths outside the repo root are refused or replaced by a placeholder, never emitted absolute.
3. **Migration:** existing stored ids (in `.repoguide` indexes and caches) must not silently break. Decide and state: re-key on load, or invalidate and rebuild the affected store with a clear one-time message. Prefer the option that cannot produce a mix of old and new ids in one answer. No data loss of the user's index beyond a rebuild.
4. **Guard:** add a test and a runtime guard (in the packet builder and MCP output path) that fails loudly in tests and logs-and-redacts in production if an absolute path pattern appears (drive letter, UNC path, leading `/Users/`, `/home/`, or the repo root string).
5. Stage-2 and benchmark replay: replay all stored packets and prompts under `eval_data/` and `docs/engineering-log/` that are used as test fixtures through the new id builder where applicable, and confirm 0 matches of the path patterns. Do not edit frozen benchmark question or ground-truth files; if a fixture contains old ids, add a mapping in the test, not a rewrite of the frozen file.

## Not in scope
Retrieval quality, ranking, new features, parser or dependency changes, and anything about models.

## Verification
- Before: count absolute-path matches in a fresh packet and prompt capture for 3 representative questions on this repo and one benchmark repo (denominators stated). After: 0.
- Evidence carried across a rebuild: the same question gives the same evidence items (by repo-relative id) before and after, on at least 10 benchmark questions; report any difference.
- `npm run compile && npm run lint`, `npm run test:unit` and the suites that touch retrieval and MCP pass with the same or better counts than before (list before/after).
- Live check: start the MCP server and call each tool once on a test repo; grep the responses for path patterns.

## Definition of Done
The `CLAUDE.md` checklist, item by item (tests; reachable from `src/extension.ts` and `src/mcp/mcpServer.ts`; no orphaned or parallel old code path; no scratch files; docs updated, including `docs/ARCHITECTURE_AS_BUILT.md` 5.3; ledger #88 and #108 updated and any new row added). Report `docs/tasks/T-005-repo-relative-evidence-ids.report.md`, `docs/BUILD_LOG.md` line, commits with explicit paths only, never `git add -A`, never push, `git --no-optional-locks` for read-only git, check for a stale `.git/index.lock`. Subject: `fix: repo-relative evidence ids (T-005)`.
