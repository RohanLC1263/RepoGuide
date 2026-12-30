# Tasks

Every piece of build, cleanup or measurement work gets one task file here. This replaces pasting long prompts into Claude Code.

## Naming
- Task: `T-NNN-<short-slug>.md` (numbered in order, never reused)
- Report: `T-NNN-<short-slug>.report.md` (written by Claude Code when the task finishes)

## Every task file states
1. **Goal metric:** which number in `STATUS.md` this should move, or which question it answers. If it moves nothing, it waits.
2. **Scope:** what to do and what not to touch.
3. **Definition of Done:** the `CLAUDE.md` checklist plus anything task-specific.
4. **Commits:** what to commit and the subject line.

## The loop
1. Plan in Cowork: pick the next task, write the task file here.
2. In Claude Code: `Run task docs/tasks/T-NNN-<slug>.md`.
3. Claude Code writes the report, commits.
4. In Cowork: say `T-NNN done`; Cowork verifies against the repo and updates the Notion Tasks board and `STATUS.md`.
5. Claude Code appends one line per finished task to `docs/BUILD_LOG.md`. In Cowork, say `log today` and the Notion Daily Log entry is written from that file and the day's commits.
6. Every two weeks (calendar checkpoint): re-run the frozen benchmark, update `STATUS.md`, decide whether direction should change.

## Index
| ID | Task | Status |
|---|---|---|
| T-001 | As-built architecture document and reachability | Done (1551f09a; `docs/ARCHITECTURE_AS_BUILT.md`) |
| T-002 | Code cleanup (archive unreachable code, split large files, no behaviour change) | Ready (Step 0 already done by T-010 in d3b9fe0c; skip it) |
| T-003 | Redesign phase 1: requirements (`docs/design/REQUIREMENTS.md`) and goal numbers | Done (approved 2026-11-29) |
| T-004 | Stage 3: deterministic call-graph answers via ExecutionPlanner | On hold (becomes part of the migration plan, T-012) |
| T-005 | Fix absolute local paths in evidence ids (#88, #108); Release 0 step R0-4 | Done (2e096f22; `T-005-repo-relative-evidence-ids.report.md`): 0 of 13,219 ids with an absolute path on 21 questions (before 527 of 13,223), 0 guard firings; packing side effect filed as #125 |
| T-006 | Redesign phase 2: SCIP/LSP resolution precision vs our call graphs, plus first Java measurement | Ready (`T-006-scip-lsp-precision.md`) |
| T-007 | Redesign phase 2: large-repo scale test (200k, 1M, monorepo) | Ready (`T-007-large-repo-scale-test.md`) |
| T-008 | Redesign phase 2: coverage study (are the facts for each benchmark question in the index?) | Ready (`T-008-coverage-study.md`) |
| T-009 | Redesign phase 2: claims-first spike (can the 7B emit structured claims we verify?) | Ready (`T-009-claims-first-spike.md`) |

| T-013 | Redesign phase 2: stronger cloud model on the stored prompts (how much of the gap is the 7B?) | Ready (`T-013-cloud-model-replay.md`) |
| T-014 | Redesign phase 2: plain-language explanation spike (simple and still correct?) | Ready (`T-014-plain-language-spike.md`, after T-013) |

| T-016 | Independent product review of the design before building (fresh session) | Done (599055ae, 1e068115; `docs/design/PRODUCT_DESIGN_REVIEW.md`): build after specific changes; 18 required changes await owner decisions |
| T-017 | Release 0 step 1: replace the unsupported `node-tree-sitter@0.0.1` with the official tree-sitter binding, with before/after equality check | Done (e71fac08; `T-017-replace-tree-sitter-package.report.md`): official `tree-sitter@0.21.1` via npm alias, zero index differences on 4,815 files |
| T-019 | Release 0 step R0-5: model-free index mode (no Ollama needed) and git-ignored `.repoguide/` | Done (f4d0424c; `T-019-model-free-index.report.md`): model-free index committed on 6 of 6 repos with units, facts, chunks and files equal to the embeddings-on index; 6 of 7 MCP tools answer without a model (`ask_repoguide` needs it, #127); lazy upgrade gives bit-identical vectors; `.repoguide/` 0 entries in `git status` on 12 of 12 clones; keyword ranking order differs after an upgrade (#132) |
| T-020 | Release 0 step R0-6: deterministic change briefing core (diff to units, fact diff, callers, working tree, file watcher) and a command-line entry for the 2-week owner prototype | Done (5618bbc3; `T-020-briefing-core.report.md`): S4 changed units mapped correctly 430/438 = 98.2% (first untuned run 93.4%, failed; fixed after looking at S4); 5 terminal-agent sessions 69/69 edits, 0 false, 0 wrong uncommitted marks; no model, no network; 50k-line repo 4.0-9.9 s |
| T-021 | Release 0 step R0-7: answerer contract and the `relations` answerer (callers/callees) in the product path, no model; stage-2 set 19 of 28 with 0 false claims | Done (24098594, 5d4b7116; `T-021-answerer-contract-relations.report.md`): 28 stage-2 questions through the MCP server, network blocked, 20/7/1/0 symbol-only (bar 19), 0 false claims (49 edges read), 0 network attempts; route regression 20/20 same route and prompt; hand cases 12/12; axios cold 30-38 ms, warm 7-11 ms |
| T-022 | Release 0 step R0-8: `locate` and `existence` answerers with `git grep` over the working tree and honest "not in the code" answers | Done 2026-12-13 (`T-022-locate-existence.report.md`): locate 15/15, existence 10/11 positives, 11/11 negatives, 7/7 traps; 1/46 false "not in the code" (bar failed, #142); 0 network attempts |
| T-023 | Existence follow-up: three states (found / partly found / not found) so partial word matches never become "not in the code"; new held-out set (ledger #142) | Done 2026-12-13 (07a916bb; `T-023-existence-partial-matches.report.md`): held-out 40 questions on 5 repos: 0/20 false "not in the code" (old rule 9/20); traps 7/7; true negatives 4/13 `not_found`, 9/13 shown as partly found (bar failed, #145); A13 routed to relations (#146); regression 20/20; no model |
| T-024 | Release 0 steps R0-9 and R0-10: `value` (defaults, constants, env fallbacks) and `impact` (direct callers/importers) answerers, no model, one shared caller lookup with the briefing | Done 2026-12-13 (99e2c6c6; `T-024-value-impact-answerers.report.md`): value 27/27 + 8/8 `cannot_determine` via `get_value`, 0 false values after one found and fixed (E02, #152); chat 25/27 + 7/8 (3 shapes not routed, #147); impact 0 false callers, recall 53/119 (bar 90% failed: every miss a test call, #148); regression 20/20, relations 20/7/1, locate 15/15; no model; one shared caller lookup |
| T-025 | Release 0 step R0-13: MCP v2 typed tools, common envelope, untrusted-text safety with injection tests, `get_changes`, test references for impact (#148) | Done 2026-12-14 (7628f776; `T-025-mcp-v2-tools.report.md`): 15 tools in one envelope; table 78/78, injection 14/14 (c1-c5), 0 absolute paths, 0 network attempts except `ask_repoguide` on a model question (`model_unavailable`); warm medians under 2 s on 4 repos; aliases same content 6/6; regression unchanged (relations 20/7/1, locate 15/15, value 27/27 + 8/8); impact recall with test text matches 119/119 (tuned-on; graph alone 53/119); SDK 2026-07-28 not migrated (#154); `check_claims` follows as T-026 |
| T-026 | Release 0 step R0-14: `check_claims` (structured claims) and the S5 evaluation: 0 false `confirmed` on 150+ false claims, 90%+ of true checkable claims confirmed | Done 2026-12-25 (`T-026-check-claims.report.md`): 0/205 false claims confirmed (real 0/44, report 0/2, synthetic 0/159); 640/775 = 82.6% of true checkable real claims confirmed (**bar 90% failed**); false contradicted 5/91, `changed` 4/17 (**bar failed**, conflicts switched off for that type); 14 not-checkable claims confirmed, all true (**bar failed**); 0 network attempts |
| T-027 | Recruiter-ready preview v0.1 (deadline 2027-01-02): README rewrite, `docs/RESULTS.md`, repo hygiene scan, fresh-clone quick start, demo script, profile snippets | Done 2026-12-25 (`T-027-recruiter-preview.report.md`): README, results page, demo kit; `npm run index` added; fresh clone to first briefing 120 s (366 s in the first run); owner to decide on public-history findings and push |
| T-028 | Preview fixes before the public push: briefing misses changed values inside JS object literals (#163, the demo's own edit); `npm audit` triage (#168); then code freeze | Done 2026-12-29 (`T-028-preview-fixes.report.md`): 11/11 pre-registered cases, S4 430/438 and sessions 69/69 unchanged; audit 49 to 25 packages, production 18 to 2, 0 critical; fresh clone to first briefing 62.7 s |
| T-029 | Blank chat panel investigation and demo grade: `npm run demo`, known limits, fresh clone, MCP demo path | Done 2026-12-30 (`T-029-demo-grade.report.md`): the panel was a RepoGuide bug in every launch mode, and RepoGuide also broke other extensions; both fixed, 6/6 launch combinations pass; `npm run demo` added; fresh clone to demo 42.2 s; transcript 8/8 |
| T-031 | Unit-aware number checks in the answer gate and `check_claims` (ledger #175) | Done 2026-12-30 (47cbeed9; `T-031-unit-aware-answer-gate.report.md`): 4 of 4 bars; 0/205 false confirmed and value set 27/27 + 8/8 unchanged; 0 of 30 adversarial cases confirmed; 35/37 right-or-open cases as expected; the T-029 question is still withheld for another reason (#176) |
| T-032 | The answer gate must not read citation ids as values (ledger #176) | Done 2026-12-30 (6740ee90; `T-032-gate-ignores-citation-ids.report.md`): 4 of 4 bars; 60/60 cases (44/60 before), 0/35 wrong or malformed cases supported; frozen sets unchanged; T-029 question delivered 3/3 live, all three drafts identical |
| T-018 | Token-savings spike: Claude Code with vs without the existing RepoGuide MCP server on 12-16 fixed tasks (tokens, cost, correctness) | On hold by owner (2026-12-07): pilot done, pre-registration committed (96b80582); full 3-condition run (A, B, C) waits until the product is built |
| T-015 | Problem statement research (comprehension debt): evidence, developer needs, landscape, differentiation, interview guide | Done (c05606da; `docs/design/research/PROBLEM_RESEARCH.md`) |

**Run order in Claude Code (one at a time, they commit to the same repo):** T-015 (problem research, next), T-010 (done), T-002, T-008, T-013, T-014, T-006, T-009, T-007 (the most memory-heavy last). T-010 may refine the designs of the later measurement tasks before they run.
| T-010 | Redesign phase 2: investigate the code against the requirements, research methods, synthesis (Claude Code) | Done (d3b9fe0c, 8d925e90; `docs/design/research/`) |
| T-011 | Redesign phase 3: ADRs (12 decisions) and the first-release solution design (Claude Code drafts, owner approves) | Done (b891f141; `docs/adr/`, `docs/design/FIRST_RELEASE_DESIGN.md`); ADRs Proposed, awaiting owner approval |
| T-012 | Redesign phase 4: target architecture, amended freeze, migration plan (Cowork, owner approves) | Backlog |

The redesign plan and gates are in `docs/design/README.md`.

Earlier work (before 2026-11-01) is recorded as prompt files and reports in `docs/engineering-log/`.
