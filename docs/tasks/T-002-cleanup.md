# T-002: Code cleanup (archive unreachable code, split large files, no behaviour change)

- **Phase:** Cleanup
- **Goal metric:** the production behaviour is byte-for-byte the same (same prompts, same gate outcomes, same MCP tools, same modules loaded at runtime), while orphaned files in `src/` go from 187 to as close to 0 as is safe, and the four largest files are split along existing seams.
- **Recommended model:** Opus
- **Inputs:** `docs/ARCHITECTURE_AS_BUILT.md` (Part 2 reachability, 2.3 orphan clusters, 2.4 three states, 6.2 duplicates, 6.3 removal costs), `scripts/arch_reachability.js`, ledger #16, #105, #106, #107.

## Rules
- This task must not change what RepoGuide does when a question is answered or a repo is indexed. Anything that changes behaviour is out of scope and goes in the report as a proposal for T-003.
- Out of scope, do NOT do: merging the two call graphs, removing the duplicate retrieval layer, the #88/#108 path fix, gate logic changes, disabling the Q&A cache generation or the 10 unread brain builders (those change background work; they are a T-003 decision), any dependency upgrade.
- Explicit paths for every git add; never `git add -A`; never push; check for a stale `.git/index.lock` first; use `git --no-optional-locks` for read-only git in scripts.
- Move, don't delete: archived code goes to `archive/src-2026-11/` keeping its original relative paths, together with the tests that only exist for it, so it can be restored with one `git mv`.

## Step 0: commit the pending task-system files (first, separately)
> **Note 2026-12-01:** already done by T-010 in commit `d3b9fe0c`. Skip this step; check `git status --short` and commit only task-system or design docs that are still uncommitted, if any, with the same rules.

Commit `CLAUDE.md`, `STATUS.md`, `docs/BUILD_LOG.md`, `docs/tasks/README.md`, `docs/tasks/T-001-architecture-as-built.md`, this file, `docs/design/README.md`, `docs/design/REQUIREMENTS.md` (approved 2026-11-29), the phase 2 task files `docs/tasks/T-006-*.md`, `T-007-*.md`, `T-008-*.md`, `T-009-*.md`, `T-013-*.md`, `T-014-*.md`, and `docs/engineering-log/CLAUDE_CODE_PROMPT_2026-11-01_STAGE3_DETERMINISTIC_CALLGRAPH.md`. Subject: `docs: add task workflow, STATUS.md and build log`. Do not include anything else.

## Step 1: record the baseline (before changing any code)
Save under `scripts/out/t002_baseline/` (gitignored; create the ignore entry if needed):
1. `node scripts/arch_reachability.js --json` output.
2. The runtime module list: load compiled `out/extension.js` and `out/mcp/mcpServer.js` with the stub `vscode` module as T-001 did, and save the sorted `require.cache` module list for each.
3. The MCP tool list (names and input schemas) and the `package.json` `contributes` block (commands, settings).
4. Rebuilt prompts for every stored run that can be replayed (`scripts/replay_prompt_from_run.js` over `eval_data/runs/2026-10-25_benchmark/` dev repos, `2026-10-31_stage2_after/`, `2026-11-01`-era runs that have packets), saved as files with their SHA-256.
5. Gate outcomes over the stored answers (`scripts/replay_gate_on_stored_runs.js`, all sets it supports).
6. Full `npm run compile && npm run lint && npm run test:unit` results with counts (recount with `grep -c "^test("` where you cite file counts).
Do not touch the sealed repo's data beyond what these replays already read.

## Step 2: archive the unreachable code
1. From the baseline reachability JSON, take the 187 orphaned files. Keep in place the 21 that are reachable from an evaluation harness entry point (they are used by scripts; list them). Archive the rest: those imported only by tests (move them with those tests), only by other orphans, or by nobody.
2. Also archive the 12 stale tracked `.js` files in `src/` (ledger #106), including `indexing/updateSymbolIndex.js` which has no source.
3. Remove the two wired-but-dead constructions that have no observable effect: `ArchitectureContextBuilder` construction (`extension.ts:425`, ledger #107) and the `BM25Provider` construction and initialisation (`extension.ts:512, 571`, ledger #105), only if a grep shows nothing else references the instances. If removing BM25Provider changes the provider list that the planner or MCP sees, stop and leave it, and say so.
4. Exclude `archive/` from compilation, lint and the test runner (tsconfig, eslint config, jest/mocha config, scripts/run-tests.js), and make sure `npm run compile` no longer type-checks archived files.
5. Commit: `Archive unreachable code and stale .js copies (no behaviour change)`. The body names the counts per folder.

## Step 3: split the large files along existing seams
In this order, one commit per file, each a pure move-and-re-export refactor (no logic change, no renamed public API, no reordering that could change evaluation order or side effects at import time):
1. `src/query/answerGate.ts`: one module per numbered check (or per small group of related checks) under `src/query/gate/`, with `answerGate.ts` keeping the `AnswerGate` class, the orchestration and the public types, and re-exporting anything tests import.
2. `src/extension.ts`: separate the activation wiring (store and service construction) from command registration and handlers, for example `src/activation/*.ts`. `extension.ts` stays the entry point with `activate`/`deactivate`.
3. `src/query/queryDispatcher.ts` and `src/indexing/logicalUnitExtractor.ts`: only if steps 1 and 2 went cleanly and time allows; otherwise list the proposed seams in the report.
Keep check numbering, log messages and telemetry names identical. After each file: compile, lint, unit suite, and the Step 4 equality checks for prompts and gate outcomes.

## Step 4: prove nothing changed
Re-run every Step 1 measurement and diff it against the baseline:
- Runtime module lists: identical except for removed archived modules and the renamed/split modules; list every difference with its reason. No module that was loaded before may disappear unless it was archived as unreachable, which would be a contradiction to explain.
- MCP tools and `package.json` `contributes`: identical.
- Rebuilt prompts: byte-identical (same SHA-256) for every replayed question.
- Gate outcomes: identical for every stored answer.
- Unit suite: the same pass count minus only the tests that moved to `archive/` with their code (state the exact numbers); 0 failures.
- Reachability: orphaned count after archive, and confirm the reachable set from both entry points is unchanged except for the split modules.
If any difference cannot be explained, revert that step (with a new commit, not a reset) and report it.

## Step 5: docs and ledger
- `docs/ARCHITECTURE_AS_BUILT.md`: update Part 2 numbers and the 2.3/2.4/6.3 tables, and add a dated note at the top saying what T-002 archived and split.
- `CLAUDE.md` Definition of Done #2: keep the warning, add that the orphaned subsystems now live in `archive/src-2026-11/`.
- Ledger: #16 (orphans archived, numbers), #105 and #107 (construction removed or not), #106 (fixed), and any new row for something you found. Record the out-of-scope proposals (call-graph merge, duplicate retrieval layer, Q&A cache and brain builders, splitting the remaining large files) as rows or in the report for T-003.
- `README.md` / `LANGUAGE-ARCHITECTURE.md`: only if they describe a folder that moved.

## Report and Definition of Done
Write `docs/tasks/T-002-cleanup.report.md` per CLAUDE.md "Task workflow": baseline vs after tables, every difference with its reason, files archived per folder, files split with their new modules, tests moved, out-of-scope proposals, the Definition of Done checklist item by item, commits (short SHAs), and what is left uncommitted. Append the T-002 line to `docs/BUILD_LOG.md`. Commit the report, log line, docs and ledger: `docs: T-002 cleanup report, as-built and ledger updates`. Finish with `git status --short`, which should list only the two `scripts/repro_*` files (decide in the report whether those two should be archived too; do not move them without saying so).
