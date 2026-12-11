# T-005 report: repo-relative evidence ids

**Dates:** work 2026-12-07 (first session, cleared partway through, uncommitted); verified and finished 2026-12-11 (second session). **Result:** done, with one side effect recorded but not fixed (§6, ledger #125). After the change, a fresh capture on 21 questions had zero absolute local paths in evidence ids, `file` fields, packets and prompts. The guards fired 0 times in 4 runs (3 benchmark runs and 1 MCP run). The live MCP check found no local path in the responses of all 7 tools.

Labels: [verified-live] = measured in the 2026-12-11 session on the compiled current tree. [prev-session] = measured by the first session and not repeated (its logs were read, not trusted blindly). [source] = read in code. [ledger] = prior claim. Unknown = not established.

## 1. What the first session left, and how it was checked

- The working tree held the whole change, uncommitted and unverified: 25 modified source, test and script files, 5 modified doc files, plus the new `src/query/evidencePathGuard.ts` and `src/test/query/repoRelativeEvidenceIds.test.ts`.
- The background job `b22xda6ks` ("after-capture benchmark on fresh indexes", exit 0) **was not usable** [verified-live]:
  - Its output is 4 lines (`0`, `EXIT=0`) and contains no capture data.
  - It finished at 21:02 on 2026-12-07. `src/query/investigationEngine.ts` (21:37) and the new test file (21:39) changed after that.
  - The first session's `after/` capture directory was empty.
  - So the after-capture was **re-run** on the current tree, compiled 2026-12-11 (§4). All numbers in §4 to §7 come from that re-run.
- The scratch measurement scripts from the first session were re-used (read first): `count_leaks.js`, `compare_evidence.js`, `replay_stored.js` and `mcp_live_check.js`. They are not committed.
- **The three bugs found by the first run of the new test file** [prev-session log: node lane 1143 of 1146, 3 failures, all in `repoRelativeEvidenceIds.test.ts`; source: current code]:
  1. **`findLocalPathLeaks` missed a home path that follows `_`** (`id_/Users/someone/y`). Ids join their parts with `_`, so a `/Users/` or `/home/` path inside an id went undetected.
     - Fix: `POSIX_HOME_PATH` now allows `_` before the path. A name character or `.` still may not precede it, so a relative `src/home/x` is not flagged.
  2. **`redactLocalPaths` did not redact a root followed by a sentence-ending full stop** (`root is /home/dev/projects/ws.` stayed as it was).
     - Fix: the lookahead in `prefixPattern` treats `.` as part of a name only when a name character follows it (so `ws.old` is still not `ws`).
  3. **`RetrievalOrchestrator` swallowed the strict-mode `LocalPathLeakError`.** Its `catch` block recorded the error as an ordinary provider failure, so a leaking provider never failed a test.
     - Fix: the orchestrator now rethrows `LocalPathLeakError`.
     - This bug is in the orchestrator, not in the helper.
  - What each bug was is inferred from the failing assertions and the current code; the pre-fix code was not kept. After the fixes the file passes 16 of 16, and the node lane passes 1148 of 1148 (§5).

## 2. Producers found (Scope 1) [source]

Every evidence id or `file` field built from a path, with its current conversion:

| Producer | Builds | Now |
|---|---|---|
| `symbolIndexProvider.ts:127-129` | `symbol_index_<path>_<lines>_<name>`, `file`, content, source ids (#108) | `toRepoRelativePath(entry.filePath)` |
| `hybridRetrievalProvider.ts:150-153, 203-205, 248` | `hybrid_<chunk id>`, `hybrid_annotation_<file>`, community `file` (#88) | `toRepoRelativeEvidenceId` / `toRepoRelativePath` |
| `hybridRetrievalFusion.ts:394, 1034` | synthetic `symbol_<path>_<line>`, `path_fallback_<path>_0` chunk ids | `toRepoRelativePath` |
| `flowContextProvider.ts:154-156` | `flow_context_<file>_<fn>_<depth>` | `toRepoRelativePath` |
| `programGraphProvider.ts:219-224` | `file` (id uses the node id) | `toRepoRelativePath` |
| `lanceStoreProvider.ts:150-153` | `lance_<chunk id>`, `file` | both converted |
| `bm25Provider.ts:84-87` | `bm25_<chunk id>`, `file` | both converted |
| `factStoreProvider.ts:288`, `logicalUnitStoreProvider.ts:187` | `file` | `toRepoRelativePath` |
| `evidencePacketBuilder.ts:127, 442-468, 821` | `file` normalisation, `impact_actionable_/impact_safe_<file>` ids and content, stale check key | `toRepoRelativePath` |
| `queryDispatcher.ts:1063, 1336` | memory item `file`, explain-selection question text | `toRepoRelativePath` |
| `executionPlanner.ts:520` | explain-selection plan question | `toRepoRelativePath` |
| `investigationEngine.ts:484-485` | terminal-error evidence ids and `file` | both converted |
| `repoguideLogger.ts:132`, `feedbackCaptureService.ts:286` | stored log lines, `feedback_events.jsonl` | `redactLocalPaths` |
| `mcpServer.ts:583` | every tool response | `guardOutboundValue` |
| `repositoryBrainProvider.ts:156` | `knowledge.id`; no path | unchanged |

- **Not a path leak, but machine-specific** [source]: chunk ids are `sha256(<absolute path>:<line>:<text hash>)` (`chunkHasher.ts:13`, called with the absolute path at `indexManager.ts:533, 973`). This affects `hybrid_`, `lance_` and `bm25_` ids. They reveal no path, but the same chunk gets a different id on another machine. This is added to ledger #124 rather than fixed, because it is an index-format change.
- **The old helper is gone:** `toWorkspaceRelativePath` was replaced by `toRepoRelativePath` and has no remaining callers. The `toWorkspaceRelativePath` in `fileLifecycleHandler.ts` is an unrelated private method.
- **A second converter remains:** `indexManager.ts:1150` has its own private `toRepoRelativePath`, used for internal store keys. Merging the two is a store-format question (#124), not done here.

## 3. Rule, migration, guard (Scope 2-4) [source]

- **Rule** (`src/store/pathNormalization.ts`, `toRepoRelativePath`):
  - The output is repo-relative, uses forward slashes, and is normalised (`a/./b`, `a//b` and `a/x/../b` all become `a/b`).
  - The root prefix is matched case-insensitively when both paths are Windows-style, and exactly otherwise. The rest of the path keeps its case.
  - A path outside the root, or one that escapes it with `..`, becomes `<outside-repo>/<8-hex sha256>/<basename>`.
  - The conversion is idempotent.
- **Migration: re-key on load.** The index stores keep absolute paths internally. Every id is derived per query through these helpers, so an old index needs no rebuild and one answer cannot mix old and new id forms (covered by a test).
  - The one stored item not re-keyed on load is `last_query_evidence.json`, which may still hold old absolute ids. The MCP guard redacts them on the way out (#124).
- **Guard** (`src/query/evidencePathGuard.ts`) at three exits:
  - each provider result in `RetrievalOrchestrator`, which also feeds the MCP raw-evidence tools;
  - the packet returned by `EvidencePacketBuilder`, on both its exits;
  - every MCP tool response.
  - Structural fields (ids, `file`, source ids) are checked for any drive-letter, UNC, `/Users/` or `/home/` path, plus the repo root and home directory. Free text is checked for the root and home directory only, because source code may legitimately contain `C:\temp`.
  - Tests run in strict mode, which throws (`REPOGUIDE_PATH_GUARD=strict`, set for every lane by `scripts/run-tests.js`). Production re-keys and redacts, and logs one `[PathGuard]` line per batch.
- **Reachability** [source]:
  - `extension.ts:584` and `mcpServer.ts:410` construct `RetrievalOrchestrator` with `workspaceRoot`. Both use the `EvidencePacketBuilder` (same path as before).
  - `mcpServer.ts:583` wraps the `CallTool` handler.
  - `vscodeContext.ts` passes the root to `RepoGuideLogger`.
  - `queryPipelineHarness.ts` (eval) matches `extension.ts`.

## 4. Before and after (Verification 1, Scope 5)

Capture: `scripts/run_benchmark.js`, run twice, each time on a freshly built index (the old `.repoguide/` was moved out of the clone first):
- **ws:** the 18 frozen ws questions, at ws `b54ca101`.
- **repoguide:** 3 RepoGuide questions on a clone of this repo at `6abc8810`, asked about `src/query`, `src/mcp` and `src/store`.

Both runs used `qwen2.5-coder:7b`, with temperature 0 and a fixed seed.

Counts are of absolute paths:
- **Ids:** an id counts if it holds a drive-letter, UNC, `/Users/` or `/home/` path, or the clone root.
- **Packets and prompts:** every occurrence of the clone root or the home directory, with either separator.

| | Before [prev-session, 2026-12-07, HEAD code] | After [verified-live, 2026-12-11] |
|---|---|---|
| ws: evidence ids with an absolute path | 509 of 11,506 (18 of 18 questions) | **0 of 11,500** (control run: 0 of 11,535) |
| ws: root in packets / prompts | 2,545 / 94 | **0 / 0** |
| ws: home dir in packets / prompts | 2,545 / 94 | **0 / 0** |
| repoguide: ids with an absolute path | 18 of 1,717 | **0 of 1,719** |
| repoguide: root in packets / prompts | 112 / 0 | **0 / 0** |
| `file` fields with an absolute path | 0 / 0 | 0 / 0 |

- **Guard firings in the after runs: 0** [verified-live].
  - They were counted with a preload hook that wraps `findLocalPathLeaks` and `redactLocalPaths`. It counts a firing whenever a leak is detected (strict or not) or a redaction changes text.
  - Counts per process: ws run 0, repoguide run 0, ws control run 0, MCP server and client 0.
  - There were no `[PathGuard]` lines in any log.
  - Positive control: the hook counted 1 detection and the guard logged one `[PathGuard]` line for a planted `symbol_index_C:/Work/repo/...` id. A zero therefore means nothing leaked; the producers are fixed, and the guard is only a safety net.
- **Stored fixtures replayed** [verified-live] (`eval_data/runs`, read-only; the root of each run was recovered from its own leaking ids):
  - 126 packets: leaking ids went from 3,302 of 80,072 to 0.
  - 126 prompts: root matches went from 710 (in 110 of them) to 0.
  - All 11 run directories had their root recovered.
  - `docs/engineering-log/` holds no packet or prompt fixtures: 163 markdown files, 2 of which mention local paths in prose. These are not used as fixtures and were not edited.
  - The stored `s2_ws_2` packet (#108: 3 of 76 ids) is a unit test: 3 leaking ids before, 0 after re-keying.
  - No frozen question or ground-truth file was edited.

## 5. Tests (Verification 3)

| Lane | Before T-005 [prev-session `baseline_tests.log`, 2026-12-07 17:58, before any edit] | First post-change run [prev-session] | After [verified-live, 2026-12-11] |
|---|---|---|---|
| `npm run compile` | ok | ok | ok |
| `npm run lint` | 0 errors | 0 errors | 0 errors, 950 warnings (changed files: 105 at HEAD, 105 now; new files 0) |
| node | 1130 / 1130 | 1143 / 1146 (3 fail, §1) | **1148 / 1148** |
| mocha-tdd | 16 / 16 | — | **16 / 16** |
| mocha-bdd | 14 / 14 | — | **14 / 14** |
| jest | 203 / 203 (38 suites) | — | **203 / 203** |
| test:edh (extension host) | 8 / 8 [ledger, T-017] | — | **8 / 8** |

- The node lane gained 18 tests (16 in the new `repoRelativeEvidenceIds.test.ts`, plus changes to `pathNormalizationCrossOs.test.ts`), and every lane now runs with the guard in strict mode.
- The first session's last run (22:06) shows the jest group out of memory ("JavaScript heap out of memory"). That did not recur: 203 of 203 on 2026-12-11. The cause is Unknown, and the error was seen once.

## 6. Same evidence before and after (Verification 2)

- **What was compared:** the 18 ws questions, matched by repo-relative id. The before ids were re-keyed through `toRepoRelativeEvidenceId`.
- **Noise control:** a second after-run on the same build, also on a fresh index, gives the run-to-run noise.

| ws, 18 questions | before → after | after → after (noise) |
|---|---|---|
| packet item sets identical | 12 | 13 |
| packet fact sets identical | **18** | 18 |
| packed (prompt) item sets identical | **5** | 15 |
| packed fact sets identical | 14 | 18 |
| items whose file or lines changed | 0 | 0 |

- **Packet level: within noise.**
  - No item appears in both id forms, which means the re-keying is complete.
  - The 6 questions whose item sets differ (`ws_br_2`, `ws_br_3`, `ws_flow_2`, `ws_hyp_2`, `ws_loc_3`, `ws_num_4`) differ by other evidence: different hybrid chunks, and a flow-context chain present or absent.
  - The same questions also vary between two runs of the same build (`ws_hyp_2`, `ws_loc_3`, `ws_flow_2`, `ws_br_3`).
- **Packing level: changed by T-005, not by noise.** Measured causes:
  - **Tie-breaks:** the packer breaks score ties by comparing id strings (`evidencePrompt.ts:480, 528, 531`). Re-keying the stored *before* packets alone, with no retrieval and no model, changes the packed set on 12 of 18 questions. After that re-keying, before and after packed sets match on 12 of 18 (5 of 18 without re-keying).
  - **Retrieval scores:** they move deterministically. On 4 questions, 39-50 items per question changed score before → after, against 0-3 between the two after-runs. Examples from `ws_br_1`:
    - every `hybrid_symbol` item now scores 0.1718 (before: 0.55-0.88);
    - logical-unit items that sat at a 0.285 floor now score 0.41-0.70.
  - **Mechanism: not isolated.** Some ranking step reads the id or path string. This is retrieval and ranking, which the task puts out of scope, so it is recorded as ledger #125 and not fixed.
  - **Effect on answer quality: Unknown.** It was not measured; the next benchmark run will show it.
- **Content changes:** only path separators changed (for example, `located at lib\websocket.js:45-517` became `lib/websocket.js:45-517`) and the root was removed.
- **repoguide, 3 questions:** item sets identical on 1, facts on 3, packed items on 1. This is consistent with the ws pattern; no noise control was run for it.

## 7. Live MCP check (Verification 4) [verified-live]

- **Setup:** the built `out/mcp/mcpServer.js` was started over stdio on the ws clone (the after index). Each of the 7 tools was called once, and each full JSON response was searched with grep. Patterns: the clone root, the home directory, the user name, drive-letter paths, UNC paths, and `/Users/` or `/home/`.

| Tool | Response chars | Error | root | home | user name | drive | UNC | posix home |
|---|---|---|---|---|---|---|---|---|
| ask_repoguide | 5,883 | no | 0 | 0 | 0 | 0 | 0 | 0 |
| gather_evidence | 62,119 | no | 0 | 0 | 0 | 0 | 0 | 0 |
| retrieve_raw_evidence | 50,793 | no | 0 | 0 | 0 | 0 | 5* | 0 |
| get_dependents | 2,361 | no | 0 | 0 | 0 | 0 | 0 | 0 |
| get_dependencies | 3,265 | no | 0 | 0 | 0 | 0 | 0 | 0 |
| get_facts | 19,735 | no | 0 | 0 | 0 | 0 | 0 | 0 |
| get_last_chat_evidence | 12,816 | no | 0 | 0 | 0 | 0 | 0 | 0 |

\* These matches are ws's own documentation and source, which are repo content and not a local path:
- `ws+unix:\\.\pipe\pipe_name`, the named-pipe example in ws `doc/ws.md`;
- JSON-escaped `\r\n` in ws code.

Guard firings in the server process: 0.

## 8. Deviations from the task

- **Questions for "before":** the 3-question requirement was met with 3 RepoGuide questions plus all 18 ws questions. The "before" numbers come from the first session's capture on HEAD code and were not repeated (the before build no longer exists in the tree). The "after" numbers were measured again.
- **Packing:** the same-evidence check passes at packet level (12 of 18 identical, at least 10 required; facts 18 of 18). It does not pass at packing level (§6). This is reported and filed as #125, not fixed (out of scope).
- **Two commits instead of one:** the code commit has the requested subject; the report, build log and task index went in a second docs commit, as for T-017.
- **Owner edits left uncommitted:** these were in the working tree and are not T-005 work, so they were left as they were:
  - the `STATUS.md` update dated 2026-12-05;
  - the T-018 and T-019 rows in `docs/tasks/README.md`;
  - `docs/tasks/T-019-model-free-index.md`.

## 9. Definition of Done

1. **Tests pass:** yes. The lanes and counts are in §5, and there is new coverage: the 16 tests in `repoRelativeEvidenceIds.test.ts`, with strict mode in every lane.
2. **Reachable from production:** yes [source], from `extension.ts:584` and `mcpServer.ts:410, 583` (§3). The MCP path is also [verified-live] (§7).
3. **No orphaned or parallel path:** `toWorkspaceRelativePath` was removed and has no callers. One remaining duplicate is noted: `indexManager.ts:1150` keeps a private converter for internal store keys (#124).
4. **Scratch cleaned:** all measurement scripts and captures stayed in the session scratchpad. None was written into the repo.
5. **Docs updated:** `README.md` (privacy note), `docs/ARCHITECTURE_AS_BUILT.md` 5.3, and inline comments at each producer and guard.
6. **Ledger:**
   - #88 and #108 moved to Fixed.
   - #124 added (absolute paths on disk; extended with machine-specific chunk-id hashes).
   - #125 added (re-keying changes packing and ranking).

## 10. Commits

- `2e096f22` `fix: repo-relative evidence ids (T-005)`: code, tests, `scripts/run-tests.js`, `README.md`, `docs/ARCHITECTURE_AS_BUILT.md`, `docs/ISSUE_LEDGER.md`.
- `docs: T-005 report, build log and task index`: this report, `docs/BUILD_LOG.md`, the T-005 row of `docs/tasks/README.md`, and `docs/tasks/T-005-repo-relative-evidence-ids.md`.
- **Left uncommitted:**
  - `STATUS.md`, plus the T-018 and T-019 rows of `docs/tasks/README.md` and `docs/tasks/T-019-model-free-index.md` (owner edits, not T-005 work);
  - `scripts/repro_knowledge_hotspots_hang.js`, `scripts/repro_orchestrator_state_rollback.js` and `scripts/token-spike/results/runs.jsonl` (left alone as instructed).
