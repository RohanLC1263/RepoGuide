# T-010 report: investigation against the requirements, research briefs, synthesis

**Date:** 2026-12-01. **Run in:** Claude Code. **HEAD at start:** `1551f09a`; `src/` identical to `909272c0` (the commit `docs/ARCHITECTURE_AS_BUILT.md` describes).

## What was done

0. **T-002 Step 0 first** (the task system was untracked): committed exactly the files T-002 lists, subject `docs: add task workflow, STATUS.md and build log` → `d3b9fe0c`. The T-010 task file itself was not in that list, so it is committed with this task's docs.
1. **Part A** → `docs/design/research/REQUIREMENTS_GAP_MATRIX.md`:
   - A1 re-verified the T-001 findings at HEAD [verified-live / source]. All hold except one: the 2,000-file cap is the default of the existing setting `repoguide.maxIndexedFiles`, and truncation is logged and surfaced as a packet gap, so "silently truncated" (STATUS.md, REQUIREMENTS C4) is wrong (ledger #109). Also located the code that builds absolute-path evidence ids (#88/#108) and found mentor insights appended unverified after the gate (#111).
   - A2 gap matrix: 35 rows (T1-T9, C1-C7, P1-P6, Q1-Q10, U1-U3), each with code location, last measurement, gap, blockers and the design decision it depends on. 16 rows have no measurement at all and are listed under the matrix.
   - A3 answer clarity today: the prompt's wording rules, rendering order, and 5 examples from stored runs (no model runs).
   - A4 change tracking today: what `DailyBriefService` and commit ingestion do, and what a U2 digest would still need (ledger #110, #112).
2. **Part B** → 13 briefs `RQ-01` … `RQ-13` in `docs/design/research/`, each with the problem tied to requirement ids, at least three options, evidence with links and strength labels, fit with C2-C5, effort, risks, what to measure (pointing at the phase-2 task where one exists) and a tentative recommendation with confidence. Maintenance and licence were checked on GitHub on 2026-12-01 for 13 projects (scip-typescript, scip-python, scip, scip-java, zoekt, stack-graphs, Glean, multilspy, Serena, whisper.cpp, faster-whisper, Aider, Ollama).
3. **Part C** → `docs/design/research/RESEARCH_SYNTHESIS.md`: a plain-language summary at the top; three candidate architectures (1: compute first, the model explains, every claim checked; 2: model-led with structured, verified claims; 3: tool server plus navigating agent) with components, data flow, requirement coverage, keep/change/remove, effort and risks; the mapping from phase-2 measurements to the decision; 10 owner questions.
4. **Task files refined** (not yet run; dated note at the top of each): T-006 (scip-code org move; Serena is GPL-3.0, use multilspy; record RSS and one-file re-index time), T-007 (use the existing `maxIndexedFiles` setting; measure first-run commit ingestion and per-store sizes), T-008 (record the regex planner's assigned class to measure routing accuracy), T-009 (add a "prose then convert" arm), T-013 (read and record NVIDIA trial terms and the account's rate limit first), T-014 (reader restatement primary, formula secondary; 1-3 essential terms; symbolic faithfulness check first).
5. **Ledger:** rows #109-#112 added (new findings in code or in documented claims about code).

## Results (with denominators)

- T-001 findings re-verified: 8 checked, 7 still true, 1 partly wrong (#109) [verified-live/source].
- Mentor sections in delivered answers: 8 of 28 stage-2 after-run answers; 0 of 36 dev benchmark answers [verified-live].
- Withheld messages in the frozen benchmark: 15 of 54 (from BENCH, cited in A3) [ledger/report].
- Projects checked for maintenance: 13; archived: 1 (`github/stack-graphs`, 2025-09-09); licence blockers: Serena (GPL-3.0 application), jina-code-embeddings (CC-BY-NC-4.0); unclear licences to check before use: scip-python (SPDX not shown), Parakeet (NVIDIA pages disagree), Glean (BSD variant).
- Recommendation (tentative): Architecture 1, with confidence per component stated in each brief.

## Deviations from the task

- **NVIDIA's own API Trial Terms page could not be retrieved.** RQ-09 summarises NVIDIA's evaluation licence and developer-programme terms (official), and forum quotes of the trial terms (user posts, conflicting on data use), labelled accordingly. T-013 now requires reading the terms on the account before any call.
- **Some evidence is from search-result summaries of papers, not full texts** (for example PIPE-Cypher's zero-accuracy figures, a few preprint numbers). Where that is the case the brief says so; none of those items carries a recommendation alone.
- **Several GitHub release dates show day and month without a year**; the briefs say so rather than guess.
- **"Other local tools" scheduling (RQ-08)** was not established from primary sources; marked Unknown.
- **Research was run inline** (web searches and one web-fetch helper for the repository pages), not delegated to Cowork as `docs/tasks/README.md` once planned; the task file assigns it to Claude Code.
- `STATUS.md` and `docs/design/REQUIREMENTS.md` were **not** edited to fix the "silent truncation" wording: STATUS is maintained in Cowork and REQUIREMENTS needs owner approval. Recorded as #109.

## Definition of Done (CLAUDE.md)

1. **Tests pass:** not applicable in substance. No code, test, fixture or config changed. `npm run compile/lint/test:unit` were not run because nothing they cover changed; stated rather than claimed.
2. **Called from a real production entry point:** not applicable (no code). All code claims trace to production files with file:line.
3. **No orphaned imports:** not applicable (no code).
4. **Scratch artifacts cleaned up:** yes. Nothing was written outside `docs/`; no scripts or dumps were created.
5. **Relevant docs updated:** yes for the research outputs and the six unrun task files. Not done: the "silent truncation" wording in `STATUS.md` and `REQUIREMENTS.md` (see deviations; ledger #109 records it).
6. **Ledger reflects reality:** yes. #109-#112 added; no existing row was fixed or changed by this task.

**Task-specific checks:**
- `git diff --stat HEAD -- src test fixtures eval_data eslint.config.mjs` is empty [verified-live] (`src/test` is inside `src/`; there is no `fixtures/` folder at the root).
- No absolute local paths or user names in the committed files [verified-live grep for drive-letter paths, `/Users/`, `/home/`, `AppData` and the user name over `docs/design/research/`, the task files and the new ledger rows]. The ws_loc_2 example in A3 has the path replaced by a placeholder.
- No RepoGuide or private code was sent to any service; only web searches and public pages were read.

## Commits

- `d3b9fe0c` docs: add task workflow, STATUS.md and build log (T-002 Step 0).
- The T-010 commit, subject `docs: T-010 requirements gap matrix, research briefs and synthesis`, containing this report, the `docs/BUILD_LOG.md` line, `docs/tasks/T-010-investigation-and-research.md`, the six annotated task files, the ledger rows and `docs/design/research/` (15 files). Its SHA is the commit that contains this file (`git log -1 -- docs/tasks/T-010-investigation-and-research.report.md`).

## Left uncommitted

- `scripts/repro_knowledge_hotspots_hang.js`, `scripts/repro_orchestrator_state_rollback.js` (pre-existing, untouched; T-002 decides their fate).
- `docs/tasks/README.md` index row for T-010 still says "Ready"; Cowork updates the index and `STATUS.md` after verifying (task loop step 4).
