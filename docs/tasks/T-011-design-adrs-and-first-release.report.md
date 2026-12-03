# T-011 report: ADRs and the first-release design (proposed)

**Date:** 2026-12-03. **Task file:** `docs/tasks/T-011-design-adrs-and-first-release.md`. **Model:** Claude Opus 5.5 in Claude Code. **Outcome:** all deliverables drafted with status Proposed; nothing in the product changed.

Labels: [verified-live] checked in this session by running something; [source] read in the code; [ledger]; [research]; Unknown.

## What was done

1. Read the inputs the task names: `REQUIREMENTS.md` (including the uncommitted section 0, Q11, U2/U4, 5b), the synthesis, the gap matrix, briefs RQ-01 to RQ-13, `PROBLEM_RESEARCH.md` (summary), `ARCHITECTURE_AS_BUILT.md`, `ARCHITECTURE_FREEZE.md` (Parts 1, 4, 5), `ISSUE_LEDGER.md`, `STATUS.md`, task files T-002, T-006 to T-009, T-013, T-014.
2. Confirmed the as-built line numbers still apply: `git diff --stat 909272c0 HEAD -- src package.json tsconfig.json` is empty [verified-live]. Re-read the code at the lines the design leans on most [source]: `queryDispatcher.ts:224, 906-911, 1085`; `dailyBriefService.ts:96, 275`; `localGitCommitProvider.ts:21-32`; `mcpServer.ts:262, 434, 449-528`; `callEdgeFacts.ts:64, 145, 312, 408`; `branchConsistencyVerifier.ts:251`; `executionPlanner.ts:742`; `inferencer.ts:34`; `package.json:119-129, 186-189`; `extension.ts:995-998, 1332-1333`.
3. Wrote `docs/adr/README.md` (index, status legend, approval procedure, label legend, template) and **12 ADRs** (`docs/adr/ADR-001` to `ADR-012`), each with a plain summary, Context (requirement IDs, labelled evidence), Options (3 to 5 each), Decision (with TypeScript contracts where components meet), Consequences, Conditions and measurements (thresholds), Migration notes (kept/changed/new/removed against the as-built document, and why each new component cannot be an extension of an existing one), Status: Proposed.
4. Wrote `docs/design/FIRST_RELEASE_DESIGN.md`: owner summary with 4 text walkthroughs; scope (in/out) and limits justified against R1-R5; architecture (Mermaid and ASCII), a 22-row component table (kept/changed/new/removed), 8 component contracts with error and abstention cases; UX for VS Code, cloud opt-in and MCP; 28 acceptance criteria tied to T1-T9, P1-P6 and named question sets; one line per pending measurement; a 25-item build plan.
5. Wrote `docs/design/FREEZE_AMENDMENT_DRAFT.md`: 8 frozen items kept, 14 changes, one new frozen rule ("nothing is added to an answer after checking"). `ARCHITECTURE_FREEZE.md` itself is not edited.
6. Ledger: 2 new rows (#113, #114) and dated T-011 notes on 7 existing rows (#23, #79, #80, #88, #110, #111, #112).

No web research was done: no brief left a gap that blocked a decision; where facts are missing (provider terms, embedder quality, lexical-tier cost), the ADR makes the decision conditional instead.

## Results (with denominators)

- ADRs: 12 of 12 written, 12 Proposed, 0 Accepted.
- Decisions left conditional: **28** (list below). Of these, 16 are settled by planned tasks (T-006 3, T-007 4, T-008 3, T-009 1, T-013 4, T-014 3; decisions 3 and 16 need two), 9 by measurements proposed here but not yet in any task file, 2 by the regular benchmark runs and audits, and 1 by the owner (provider-terms review).
- Build plan: 25 tasks (B1-B25); 9 independent of every pending measurement (B1-B9 in priority order, B1 = T-002), 6 waiting on a measurement (B18 on the proposed packer replay; B19-B23 on T-013, T-014, T-009, T-006, T-007), the rest only on earlier build tasks or owner approval.
- Owner questions: 10 (below).
- Ledger: rows 112 → 114; 7 rows annotated.

## Decisions left conditional, and what settles them

| # | ADR | Decision | Settled by | Threshold (summary) |
|---|---|---|---|---|
| 1 | 001 | Answerers as the main path for Q1-Q4, Q8, Q9 vs extraction work first vs owner review | T-008 | FULL share ≥ 60% / 30-60% / < 30% (runtime knowledge) |
| 2 | 001 | Rules-only classification vs adding a constrained model step | T-008 | Rule mapping matches pre-registered class on ≥ 90% |
| 3 | 001 | Whether T7 (80%) goes back to the owner | T-008 + T-013 | Ceiling plus open-class accuracy below 80% |
| 4 | 002 | Optional SCIP layer per language | T-006 | ≥ 5 points precision (Wilson LB above tree-sitter point) or ≥ 2 more of 15 edges; peak RSS ≤ 2 GB |
| 5 | 002 | Java tier 1 on tree-sitter / via SCIP / stays tier 2 | T-006 | ≥ 90% tree-sitter / ≥ 95% SCIP and builds / else tier 2 |
| 6 | 002 | SCIP on save vs scheduled only | T-006 | Re-index after one-file change > 60 s → scheduled |
| 7 | 002 | Retiring `call_graph_v1` | Stored-run gate and flow replay (proposed) | 0 unexplained lost verdicts |
| 8 | 003 | Per-file stores before or after the first release | T-007 | 200k lines: usable ≤ 30 min, RSS ≤ 2 GB above baseline, save < 5 s |
| 9 | 003 | Order of store conversions | T-007 | Per-store load time × size |
| 10 | 003 | Lexical tier engine (SQLite FTS5 trigram) | Lexical spike (proposed) | Build < 10 min on 1M lines, size < 3x text, p95 query < 300 ms |
| 11 | 003 | Urgency of the bounded history import (#110) | T-007 | First-run ingestion fails on the longest-history repo |
| 12 | 004 | Local packing profile (about 6k tokens, 6 units) | Packer-only replay (proposed) | Decisive item packed ≥ today; ≤ 2 Q6 losses |
| 13 | 004 | Cloud packing budget | T-013 | ≥ 70% of the 22 misread cases fixed on today's prompts |
| 14 | 004 | Removing duplicate providers | Stored-run replay (proposed) | 0 decisive items lost |
| 15 | 004 | Embedder switch | Recall@10 comparison (proposed) | ≥ 10 points gain |
| 16 | 005 | Open-answer form per provider (claims-first / prose-then-convert / rule extraction) | T-009 (local), T-013 (cloud) | VERIFIED ≥ 95% (LB ≥ 90%), ≥ 60% checkable, accuracy not lower by > 2 |
| 17 | 005, 008 | Cloud described as "stronger explanations" | T-013 | ≥ 15 points on Q5-Q7; < 5 points → "alternative model" |
| 18 | 005, 007 | Model phrasing of openings per provider vs templates | T-014 | 0 structured contradictions, ≤ 2% overall, terms ≥ 90% |
| 19 | 007 | NLI fallback in the faithfulness check | T-014 | Symbolic check misses any human-found meaning change |
| 20 | 007 | Template wording revision | T-014 | Restatement < 80% |
| 21 | 006 | Per-claim-type label fallback | Every benchmark run | "Checked" answers < 95% correct |
| 22 | 006 | Conflict detection per claim type | Benchmark audit | > 1 false conflict in 20 |
| 23 | 008 | Naming a recommended cloud provider | Owner's review of current provider terms | Written review recorded |
| 24 | 008 | Dropping the native Ollama client | Compatibility check (proposed) | Byte-identical outputs on 5 stored prompts |
| 25 | 009 | Shipping briefing mapping and model summaries | Briefing spike (proposed) | Mapping ≥ 95%; 0 contradicted sentences; reader ≥ 80% |
| 26 | 009 | Progressive briefing on large changes | T-007 | 500-file change on 1M lines > 30 s |
| 27 | 011 | Keeping lazy annotations, restoring summaries | Retrieval ablation (proposed) | Median rank +3 or +5 questions packed |
| 28 | 011 | Accepting the model queue | P6 script (proposed) | Active-background latency within 10% of idle |

## Questions for the owner (plain language)

1. **The headline promise.** "Every claim checked against your code" is true only in this sense: every sentence that names code is either checked or clearly marked "not checked" (ADR-006). Keep the headline with that definition linked, or soften it (for example "every claim checked or flagged")?
2. **First-release limits.** TypeScript/JavaScript and Python at full quality, projects up to about 200,000 lines, Java searchable but not "checked" until it is measured. Agreed?
3. **Cloud recommendation.** Should RepoGuide name no provider and just support "bring any OpenAI-compatible endpoint you are allowed to use", with NVIDIA's free endpoints mentioned only for trying it on public code?
4. **Cutting background work now.** May we stop the question cache, the ten unread "brain" builders, the group summaries and the appended "Change Impact Analysis" text, and archive the code (restorable)?
5. **Large projects.** When only part of a project is analysed, is "here are the callers in the analysed parts, and 14 more possible matches in parts not analysed yet [analyse now]" acceptable, or should RepoGuide refuse until that part is analysed?
6. **Who is the plain opening for?** A product manager, a new developer, or a support engineer? The term list and the reader test depend on it.
7. **If the index can answer fewer questions than hoped** (T-008), do we lower the 80% overall target, or keep it and accept that reaching it may need the cloud model?
8. **Build toolchains.** Is "better call graphs when your project's build works (Maven/Gradle, a Python environment)" acceptable, or must everything work with no build at all?
9. **A second grader.** Who can independently grade a sample of answers before we publish the accuracy page? If no one, may we publish single-grader numbers labelled as such?
10. **Assistants used only from a terminal.** Today the MCP server needs the index that the VS Code extension builds (#113). Is a command-line index builder needed in the first release, or is "open the folder in VS Code once" acceptable?

Carried over from the synthesis and not re-asked: whether "who knows this area?" (ownership) becomes a question class.

## Edits needed elsewhere (listed, not made)

- **`VISION.md`:** add the positioning (headline and promise) under the mission; under principle 3 (compounding value), state that what compounds is the index (facts, graph, history) and that model-written layers must earn their place by measurement (ADR-011); under principle 7 (trust), link the definition of "checked against your code" (ADR-006); state "local by default, cloud model as an explicit opt-in".
- **`README.md`:** line 3 tagline ("Privacy-first, local, evidence-verified…") → the positioning headline; line 5 "No code leaves your machine" → "By default no code leaves your machine; a cloud model is an opt-in per workspace"; the "Privacy" section (lines 287-297) gains the cloud opt-in, disclosure, key storage and "what was sent" view; the 7B caveat (line 11) and the MCP tool table (line 205 area) updated to the computed answers, labels and MCP v2 tools; the settings table gains the cloud settings; accuracy claims only with a link to the accuracy page (ADR-012).
- **`CLAUDE.md` project line (line 7):** "a privacy-first, local-first VS Code extension for codebase understanding" → "a VS Code extension and MCP server that explains what changed in a codebase and answers questions about it in plain words, with every code claim checked against the index; local model by default, cloud model opt-in", plus a pointer to `docs/adr/` and `docs/design/FIRST_RELEASE_DESIGN.md`.
- `docs/ACCURACY_EVALUATION_METHODOLOGY.md` to follow ADR-012 when it is accepted.

## Deviations from the task

- `docs/tasks/README.md`'s T-011 row still says "Ready": following the T-015 precedent, Cowork updates the index and `STATUS.md` after verifying.
- Nine conditional decisions rest on measurements that no task file covers yet (marked "proposed" above). They are listed so T-012 can schedule them; no task files were created.
- Walkthrough screens and example abstention texts contain invented file names, line numbers and counts; each place says so.

## Definition of Done (CLAUDE.md)

1. **Tests pass:** no code changed. `npm run compile` succeeded and `npm run lint` reported 0 errors (986 warnings, pre-existing) [verified-live]. The unit suite was not run: nothing under `src/` or `test` changed, so it cannot be affected.
2. **Called from a production entry point:** not applicable (documents only). The design itself requires every new component to be reachable from `src/extension.ts` or `src/mcp/mcpServer.ts` (each ADR's migration notes name the entry).
3. **No orphaned imports:** not applicable (no code).
4. **Scratch artifacts cleaned up:** the only scratch file (a ledger-edit script) lives in the session scratchpad outside the repo; nothing was added at repo root.
5. **Relevant docs updated:** the ADRs, the design and the amendment draft are the deliverables; the edits to `VISION.md`, `README.md` and `CLAUDE.md` are listed above and deliberately not made (the task forbids them before approval).
6. **Ledger reflects reality:** yes: new rows #113 (MCP cannot build an index) and #114 (MCP version mismatch), both found in this task [source]; T-011 notes on #23, #79, #80, #88, #110, #111, #112, each saying "proposed, not built".

**Task-specific checks:**
- `git diff --stat HEAD -- src test fixtures eval_data eslint.config.mjs` is empty [verified-live, before commit].
- No absolute local paths or user names in the new files [verified-live grep].
- No model runs, no network calls.

## Docs committed with this task (already in the working tree from Cowork)

- `docs/design/REQUIREMENTS.md`: section 0 positioning, Q11, U2/U4/U1/U3 table, section 5b, decision record 2026-12-01/2026-12-03.
- `docs/tasks/README.md`: T-015 marked Done, T-011 row rewritten (12 ADRs, first-release design).
- `docs/tasks/T-011-design-adrs-and-first-release.md`: this task's file, untracked until now.
- `STATUS.md` had no uncommitted changes.

## Commits

One commit, subject `docs: T-011 ADRs and first-release design (proposed)`, containing the 13 files in `docs/adr/`, the two design documents, this report, the `docs/BUILD_LOG.md` line, the ledger and the three Cowork files above. Its SHA is the commit that contains this file (`git log -1 -- docs/tasks/T-011-design-adrs-and-first-release.report.md`).

## Left uncommitted

- `scripts/repro_knowledge_hotspots_hang.js`, `scripts/repro_orchestrator_state_rollback.js`: pre-existing; T-002 decides their fate.
