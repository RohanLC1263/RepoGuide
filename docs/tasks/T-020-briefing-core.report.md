# T-020 report: change briefing core (deterministic) and command-line entry

**Result.**
- **Mapped correctly:** 430 of 438 = **98.2 %** on set S4 [verified-live]. The pass bar is ≥ 95 %. This is the final run, on the committed code.
- **First run (before any fix):** 409 of 438 = 93.4 %, which **failed** the bar. Between the two, the code was changed after looking at S4 results (section 4).
- **Simulated terminal-agent sessions:** 69 of 69 expected edits found, with 0 wrong uncommitted marks and 0 false edits. Against the expected-edit list exactly as pre-registered: 68 expected, 0 missed, **1 false edit** (deviation D2).
- **No model:** no model is called anywhere, and no network connection is opened.

Labels: [verified-live] = measured in this task; [source] = read in code; [ledger] = from `docs/ISSUE_LEDGER.md`.

## 1. What was done

The code was written in an earlier session (2026-12-11) that did not commit it or write this report. This session (2026-12-13) did the following:
- reviewed that code against ADR-009 and the task;
- fixed one bug found in review (section 5);
- re-ran every test and the full evaluation on the code as committed;
- did the hand judgments;
- wrote the docs and committed.

The pre-registration (`eval_data/benchmark_fr/briefing_S4_prereg.md`, ranges, ground truth, sessions and scorer) was committed first as `995b0238`, before the briefing code existed.

Built (`src/changes/`, all [source]):

| Task item | Where | Notes |
|---|---|---|
| 1. Range and snapshot | `rangeResolver.ts` | Bases `last_briefing`, `commit`, `date`, `branch_point`. The working tree (staged, unstaged, untracked) is included by default. Every briefing states the base sha, head sha, working-tree hash and time. Viewing never moves the marker. `--mark-read` moves it, and it also stores a snapshot of the uncommitted files, so uncommitted work that was already read is not reported again. |
| 2. Diff to units from disk | `diffReader.ts`, `gitRunner.ts`, `unitModel.ts`, `unitDiff.ts` | `git diff --name-status` and `--unified=0 --find-renames` are run with `spawn` and no shell, and streamed. Budgets: 2,000 files and 50,000 hunks, each stated when exceeded. The new side is read from disk (or from git with `--no-working-tree`). The old side comes from one `git cat-file --batch`. Both are parsed with the existing extractor; the stored index is never read for units. Units are matched by qualified name and kind, then by name. A rename is identical text with the name masked. Classes: added, removed, signature_changed, body_changed, moved. |
| 3. Fact diff | `factDiff.ts`, `unitModel.ts` `attachFactItems` | Tier 1 (TS/JS, Python): value_changed, condition_changed/added/removed, call_added/removed. Tier 2 languages are unit-level only and labelled. |
| 4. Impact | `impact.ts` | Callers and importers come from the existing program graph (`.repoguide/graph/graph.json`), labelled `precise` or `heuristic`. Caller files changed after the graph was built are re-checked. Without a graph, a `git grep` text search is used, labelled `heuristic`. The coverage note always names the source; no list is silently empty. No second graph is built. |
| 5. Grouping | `briefingBuilder.ts` | By area, ranked by callers, then by number of facts. Tests are grouped separately. |
| 6. Watcher | `externalWriteMonitor.ts` (pure), `externalWriteWatcher.ts` | Registered in `src/extension.ts` `activate`. Debounced 1.5 s. Editor saves are told apart (3 s grace). `.git/`, `.repoguide/`, `node_modules/` and build output are ignored. Shows a status-bar count and resets when the marker changes. It does not re-index. |
| 7. Output | `changeTypes.ts`, `briefingRenderer.ts` | ADR-009 `Briefing`/`ChangeFact`, plus `unitSymbol`, `oldSymbol` and `unitKind`. Output is JSON or template sentences built only from fact fields. |
| 8. CLI | `changesCli.ts`, `package.json` script `changes` | `npm run changes -- <repo> [--base last\|<sha>\|date:<iso>\|branch[:name]] [--json] [--mark-read] [--no-working-tree]`. Needs no index: it parses changed files from disk and finds callers by text search. Documented in README "Try it". |
| 9. Retire nothing | — | `DailyBriefService` is untouched. Ledger #112 is annotated. |

Shared code touched: `src/indexing/logicalUnitExtractor.ts` gains `extractTopLevelDeclarations`. The change is additive only (0 lines removed) and is read only by the briefing; the index output is unchanged [source].

## 2. Evaluation: 30 commit ranges (set S4)

Invocation as pre-registered: `node out/changes/changesCli.js <clone at head> --base <base> --json`. Each run used a clean detached checkout (`git clean -fdx`) with **no index**, so all callers came from text search.

**Primary metric** [verified-live]:

| | Correct / scored | Ground-truth units | Missed | Wrong class | Extra | Signature/body agreement |
|---|---|---|---|---|---|---|
| **All** | **430 / 438 = 98.2 %** | 431 | 1 | 0 | 7 | 220 / 226 |
| JavaScript (ws) | 175 / 183 = 95.6 % | 176 | 1 | 0 | 7 | 133 / 138 |
| Python (diskcache) | 86 / 86 = 100 % | 86 | 0 | 0 | 0 | 43 / 43 |
| TypeScript (RepoGuide) | 169 / 169 = 100 % | 169 | 0 | 0 | 0 | 44 / 45 |

The 30 ranges: 10 per language, 6 of them multi-commit (`X~5..X`); 7 small, 14 medium, 9 large.

| Range | Repo | Bucket | Tier-1 files / lines | GT units | Correct | Missed | Wrong class | Extra | Wall time |
|---|---|---|---|---|---|---|---|---|---|
| S4-01 | ws | small | 1 / 8 | 3 | 3 | 0 | 0 | 0 | 1.62s |
| S4-02 | ws | medium | 2 / 33 | 5 | 5 | 0 | 0 | 0 | 1.80s |
| S4-03 | ws | medium | 3 / 77 | 4 | 4 | 0 | 0 | 0 | 1.72s |
| S4-04 | ws | medium | 2 / 35 | 2 | 2 | 0 | 0 | 0 | 1.29s |
| S4-05 | ws | medium | 4 / 79 | 2 | 2 | 0 | 0 | 0 | 2.18s |
| S4-06 | ws | medium | 4 / 58 | 13 | 13 | 0 | 0 | 0 | 3.09s |
| S4-07 | ws | large | 8 / 1160 | 15 | 15 | 0 | 0 | 0 | 3.99s |
| S4-08 | ws | large | 3 / 250 | 12 | 12 | 0 | 0 | 1 | 2.25s |
| S4-09 | ws | large (5 commits) | 16 / 1460 | 119 | 118 | 1 | 0 | 6 | 11.34s |
| S4-10 | ws | medium (5 commits) | 2 / 32 | 1 | 1 | 0 | 0 | 0 | 1.37s |
| S4-11 | diskcache | small | 1 / 1 | 1 | 1 | 0 | 0 | 0 | 1.13s |
| S4-12 | diskcache | small | 1 / 14 | 1 | 1 | 0 | 0 | 0 | 1.30s |
| S4-13 | diskcache | small | 1 / 2 | 1 | 1 | 0 | 0 | 0 | 1.33s |
| S4-14 | diskcache | medium | 1 / 23 | 0 | 0 | 0 | 0 | 0 | 0.69s |
| S4-15 | diskcache | medium | 1 / 150 | 15 | 15 | 0 | 0 | 0 | 1.71s |
| S4-16 | diskcache | medium | 2 / 4 | 2 | 2 | 0 | 0 | 0 | 1.39s |
| S4-17 | diskcache | large | 4 / 304 | 19 | 19 | 0 | 0 | 0 | 1.07s |
| S4-18 | diskcache | large | 2 / 289 | 26 | 26 | 0 | 0 | 0 | 3.22s |
| S4-19 | diskcache | medium (5 commits) | 2 / 5 | 2 | 2 | 0 | 0 | 0 | 1.05s |
| S4-20 | diskcache | medium (5 commits) | 3 / 163 | 19 | 19 | 0 | 0 | 0 | 2.34s |
| S4-21 | repoguide | small | 1 / 7 | 1 | 1 | 0 | 0 | 0 | 1.30s |
| S4-22 | repoguide | small | 1 / 2 | 1 | 1 | 0 | 0 | 0 | 2.23s |
| S4-23 | repoguide | small | 1 / 7 | 2 | 2 | 0 | 0 | 0 | 2.49s |
| S4-24 | repoguide | medium | 3 / 126 | 9 | 9 | 0 | 0 | 0 | 2.56s |
| S4-25 | repoguide | medium | 5 / 101 | 12 | 12 | 0 | 0 | 0 | 2.12s |
| S4-26 | repoguide | medium | 2 / 160 | 7 | 7 | 0 | 0 | 0 | 2.24s |
| S4-27 | repoguide | large | 2 / 240 | 5 | 5 | 0 | 0 | 0 | 0.80s |
| S4-28 | repoguide | large | 5 / 339 | 21 | 21 | 0 | 0 | 0 | 2.89s |
| S4-29 | repoguide | large (5 commits) | 18 / 1216 | 43 | 43 | 0 | 0 | 0 | 5.12s |
| S4-30 | repoguide | large (5 commits) | 19 / 1755 | 68 | 68 | 0 | 0 | 0 | 6.46s |

**Every failure (8), all in ws** [verified-live]. They all come from one definitional difference: JS object-literal members assigned to properties (ledger #135).

| # | Range | Type | File | Unit | Why |
|---|---|---|---|---|---|
| 1 | S4-08 | extra | `bench/sender.benchmark.js` | `sender._socket.write` (removed) | The briefing names a member of an object literal assigned to `sender._socket`; the ground truth has no unit for property-assigned literals |
| 2 | S4-09 | extra | `bench/sender.benchmark.js` | `sender._socket.write` (added) | Same construct, new side |
| 3 | S4-09 | missed | `lib/Validation.fallback.js` | `Validation` (modified) | Ground truth: `exports.Validation = {…}` is a value unit whose own text changed. The briefing names its members instead |
| 4-6 | S4-09 | extra | `lib/BufferUtil.fallback.js` | `BufferUtil.merge`, `.mask`, `.unmask` (signature_changed) | Members of `module.exports = { … }`, which the ground truth does not count as units |
| 7 | S4-09 | extra | `lib/ErrorCodes.js` | `isValidErrorCode` (signature_changed) | Same construct |
| 8 | S4-09 | extra | `lib/Validation.fallback.js` | `Validation.isValidUTF8` (signature_changed) | Same construct as #3 |

Signature-versus-body disagreements: 6 of 226 matched modified units, with no bar.

### Secondary measures [verified-live]

| Measure | Result | Denominator and method |
|---|---|---|
| `value_changed` precision | **6 / 6** (automatic check); none needed hand judgment | Every `value_changed` fact on the 30 ranges. Only 6 exist: the ranges contain few changed constants |
| `condition_changed` precision | Automatic 87 / 87. Hand-judged **40 / 40** the same condition changed | 87 facts, so a sample of 40 by `sha256("T-020-cond\|" + range + fact id)`. Concentrated: 31 of the 40 are from S4-09 (a mechanical `==` → `===`, `this` → `receiver` refactor), 7 from S4-06, 1 each from S4-05 and S4-07. The two least obvious pairs were checked in the code: S4-09 `Receiver.js:631→607`, where `data` was renamed `packet`, and S4-06 `WebSocketServer.js:305→303`, where `typeof … === 'function'` became a truthiness check |
| Callers listed that are not callers | **4 wrong / 40** sampled, all `heuristic` | 1,058 callers listed on the 30 ranges, all heuristic (no index, so no precise sample is possible here). Sample by `sha256("T-020-caller\|" + range + caller file + line)`. Wrong: `receiver.reset()` listed for `BufferPool.reset`; an `http` server's `server.close(done)` for `WebSocketServer.close`; `receiver.add` for the hixie `Receiver.add` when the bench uses the hybi one; `p.add` for the hybi `Receiver.add` when the test uses hixie. All are same-name confusions (#136). 4 listed entries are references to a changed value (`port`, `suite`, `WebSocketServer = WebSocket.Server`) rather than calls; they were judged correct because they use that same unit |
| Time per range | 0.69 s (S4-14) to 11.3 s (S4-09, 119 units); 1-3 s for most | Wall time per range, one machine, one run |
| Time, 50k-line repo | axios `cb4fd74`, no index (71.7k tracked text lines, 38.3k JS/TS): **4.0 s** for `HEAD~10` (25 changed files), **9.9 s** for `HEAD~50` (116 files). Caller search took 1.7 of 3.8 s and 6.4 of 9.7 s | One run each |
| Time, this repo | `4fb30713`, 126k lines of TS, no index: 8.7 s for `HEAD~3` (30 files), 25.5 s for `HEAD~10` (169 files). Caller search took 6.5 s and 20.3 s (#137) | One run each |

**Owner spot-check (10 ground-truth entries,** chosen by `sha256("T-020-spot|" + range id + file + name)`, first 10). Check each with `git -C <clone> diff <base> <head> -- <file>`:

| # | Range | File | Unit | Class | base..head |
|---|---|---|---|---|---|
| 1 | S4-29 (RepoGuide) | `src/evaluation/ragasExport.ts` | `formatContext` | added | `ea67a8521c..d68a3cbf2d` |
| 2 | S4-06 (ws) | `lib/WebSocket.js` | `WebSocket.ping` | modified | `d4ac814f86..5a025dcb73` |
| 3 | S4-07 (ws) | `test/testserver.js` | `invalidRequestHandler` | modified | `460e374882..fa66b98d56` |
| 4 | S4-27 (RepoGuide) | `src/evaluation/craftconnectIndexRebuild.ts` | `main` | added | `8c98f37c93..b366419967` |
| 5 | S4-29 (RepoGuide) | `src/test/preparation/readinessGenerationAware.test.ts` | `statusOf` | added | `ea67a8521c..d68a3cbf2d` |
| 6 | S4-28 (RepoGuide) | `src/query/technologyClaimVerifier.ts` | `detectFabricatedTechnologyClaims` | added | `0f84e39da1..354a91fea9` |
| 7 | S4-29 (RepoGuide) | `src/preparation/repositoryReadiness.ts` | `inspectLogicalUnitBm25` | modified | `ea67a8521c..d68a3cbf2d` |
| 8 | S4-09 (ws) | `lib/Sender.js` | `getRandomMask` | modified | `250b1d5e52..de93b7f7fb` |
| 9 | S4-29 (RepoGuide) | `src/test/evaluation/ragasExport.test.ts` | `result` | added | `ea67a8521c..d68a3cbf2d` |
| 10 | S4-07 (ws) | `test/WebSocketServer.test.js` | `areArraysEqual` | removed | `460e374882..fa66b98d56` |

## 3. Evaluation: 5 simulated terminal-agent sessions [verified-live]

Run as `python scripts/briefing-eval/sessions.py <scratch> <out> --index-cmd "node harness.js {repo} {repo}/.repoguide off block"`. The harness is the T-019 model-free index builder, with the network blocked. Edits are made by the script itself, outside VS Code: `--mark-read`, then edits, commits and staging, then `--base last --json`.

| Session | Repo | Index | Caller source | Expected | Missed | Wrong uncommitted mark | False edits | Briefing time |
|---|---|---|---|---|---|---|---|---|
| SIM-1 | ws | yes | mixed (graph + re-check) | 12 | 0 | 0 | 0 | 1.2 s |
| SIM-2 | python-diskcache | no | text search | 17 | 0 | 0 | 0 | 2.3 s |
| SIM-3 | tinydb | yes | mixed | 18 | 0 | 0 | 0 | 1.2 s |
| SIM-4 | RepoGuide | no | text search | 11 | 0 | 0 | 0 | 2.9 s |
| SIM-5 | axios | no | text search | 11 | 0 | 0 | 0 | 2.1 s |
| **All** | | | | **69** | **0** | **0** | **0** | |

Against the pre-registered expected list unchanged (without the `DynamicClassDef` entry, D2): SIM-3 has 17 expected and 1 false edit; overall 68 expected, 0 missed, 0 wrong marks, **1 false edit**.

## 4. Deviations

- **D1. The code was changed after looking at S4 results.** This is tuning on the evaluation set. The earlier session ran the 30 ranges 7 times; this session re-scored all 7 with the frozen scorer:
  - **Run 1** (code as first written): **409 / 438 = 93.4 %**. That fails the bar. TypeScript scored 148 / 169: 21 TS units missed, all interfaces, type aliases, enums or generator functions, which the extractor does not emit (#133).
  - **Fix:** `extractTopLevelDeclarations` gained those declaration kinds.
  - **Runs 2-7:** 430 / 438 = 98.2 % each. The primary metric did not move after run 2. The later changes were driven by the sessions and the caller sample: snapshot-based "since last briefing", committed-after-mark, and filtering `super()` and bare-call name matches out of caller lists. Each has a unit test.
  - **Final run** (this session, committed code): 98.2 %, identical per range to run 7.
  - **How to read it:** the 98.2 % is not a held-out number. The fix generalises (TS interfaces and enums are units in any repo), but a fresh range set would give the untuned estimate. The 93.4 % is the honest first-contact figure.
- **D2. The expected edits of session SIM-3 were changed after pre-registration** (`scripts/briefing-eval/sessions.py`): `U("tinydb/mypy_plugin.py", "DynamicClassDef", "removed", False)` was added.
  - At the session sha, `tinydb/mypy_plugin.py:10` is `DynamicClassDef = DynamicClassDefContext`. That is a module-level assignment, so it is a unit under the pre-registered definition (prereg §2, Python). The session deletes the file, so the unit is removed.
  - The hand-written list missed it; the briefing reported it. Both scores are given (section 3).
- **D3. Two runner fixes in `sessions.py`, which do not change any expectation:**
  - `core.autocrlf=false` is now set before the checkout rather than after, because otherwise the first commit rewrote every line ending;
  - backslashes in the index command path are converted to forward slashes.
- **D4. Secondary checks:**
  - The automatic `condition_changed` check used a line window (`oldLine`/`line` + 10) where the pre-registration asks for "occurs in the old unit and the new unit". All 87 passed the stricter window anyway.
  - The precise-caller part of the caller sample could not be done on the ranges, because they ran without an index (no precise callers). Precise callers are exercised in SIM-1 and SIM-3 and by unit tests, but were not hand-sampled.
- **D5. Size of the 50k-line repo:** the pre-registration said axios is "~62k tracked lines". Measured now: 71.7k tracked text lines (lockfile and images excluded), of which 38.3k are JS/TS.

## 5. Found in review this session

- **Fixed:** `readHunks` (`diffReader.ts`) marked files as "hunks incomplete" by their position in the caller's array, which is sorted with `localeCompare`, while git emits paths in byte order. A file that git had not reached yet could stay unmarked when the hunk budget was hit, and its changed units would then be filtered out by stale ranges. It now marks every file whose diff git had not finished. Regression test added: `hunk budget: every file git had not finished is marked incomplete, whatever the caller's order`. It only matters past 50,000 hunks; no evaluation number changed.
- **New ledger row #138:** "Mark as read" snapshots the working tree when the marker is written, not the snapshot the briefing showed. In the CLI the gap is milliseconds. In the planned Changes view it can be minutes, and unseen edits would be marked read. Not fixed (the view is out of scope).
- **Ledger rows** #133-#137 come from the earlier session. #136 and #137 were updated with this session's measured numbers.

## 6. Definition of Done (CLAUDE.md)

1. **Tests pass.**
   - `npm run compile`: OK.
   - `npm run lint`: 0 errors. There are 950 warnings repo-wide; `src/changes`, `src/test/changes` and `logicalUnitExtractor.ts` lint clean.
   - `npm run test:unit`: exit 0, node lane 1176 / 1176, mocha-tdd 16 passing, mocha-bdd 14 passing [verified-live].
   - Briefing tests (15) are in the node lane. They cover range handling (date, branch point, last briefing, marker), rename and delete, working tree including untracked files, old-side parse, every fact-diff kind, both budgets, "no model is called" (fetch and socket connect blocked and counted), template sentences, the CLI base parsing and the watcher logic.
2. **Reached from a real entry point.**
   - The CLI: `package.json` `changes` → `out/changes/changesCli.js` → `buildBriefing`.
   - The watcher: `src/extension.ts` `activate` → `registerExternalWriteWatcher` [source].
   - The briefing itself is not reachable from the extension or MCP. That is intended: the Changes view and `get_changes` are out of scope.
3. **No orphaned imports.** Nothing was superseded. `DailyBriefService` is deliberately kept (task item 9; #112 annotated; retirement is R0-11).
4. **Scratch cleaned.** Evaluation clones and outputs live only in the session scratchpad. `scripts/repro_*.js` and `scripts/token-spike/results/runs.jsonl` were untracked before this task, are not from it, and were left alone and uncommitted.
5. **Docs updated:** README "Try it" (with times), `docs/ARCHITECTURE_AS_BUILT.md` §2.1 and §4.4, and the `docs/tasks/README.md` row.
6. **Ledger:** #112 annotated (partial); #133-#138 added; #136 and #137 carry this session's numbers.

All six are met within the task's scope.

## 7. Commits

- `feat: change briefing core and CLI (T-020)`: `5618bbc3`
- `docs: T-020 report, build log and task index`: this report, `docs/BUILD_LOG.md`, `docs/tasks/README.md`, the task file `docs/tasks/T-020-briefing-core.md` (untracked until now), and `scripts/briefing-eval/sessions.py` (D2, D3).

Left uncommitted, not from this task: `scripts/repro_knowledge_hotspots_hang.js`, `scripts/repro_orchestrator_state_rollback.js`, `scripts/token-spike/results/runs.jsonl`. Not pushed.
