# T-015 report: problem statement research (comprehension debt)

**Date:** 2026-12-01. **Run in:** Claude Code. **HEAD at start:** `8d925e90`.

## What was done

1. **Part 1 (is the problem real?)** went into `docs/design/research/PROBLEM_RESEARCH.md`. It covers:
   - the history of the terms (Gorman, Storey, Osmani, Kosmyna et al.);
   - four comprehension studies (Anthropic RCT, Balepur et al., Oertel et al., Ahmad);
   - METR and its 2026 update;
   - surveys and telemetry from Stack Overflow, DORA, JetBrains, Sonar, Faros, a 239-practitioner review survey, and Undo/Lightrun;
   - counter-evidence and the trend;
   - a plain verdict.
2. **Part 2:** the questions developers ask; a table of the moments it hurts with the evidence for each; a mapping onto Q1-Q10 and U1-U3 with five gaps; and what "explaining clearly" means to askers.
3. **Part 3:** a landscape table of 15 products or product groups from vendor docs where available, and the (a)/(b)/(c) gap matrix.
4. **Part 4:**
   - a sharpened problem statement and revised positioning;
   - 3 personas;
   - differentiation, defensibility and the proof users need;
   - 7 risks with answers;
   - 7 proposals for REQUIREMENTS.md (not applied).
5. **Part 5:** `docs/design/research/INTERVIEW_GUIDE.md` (20-minute script, recording sheet, scoring rule) and `docs/design/research/CLUELESS_LOG_TEMPLATE.md` (columns, example, analysis, and the steps that turn an entry into a benchmark item with code-derived ground truth). Neither was run.

## Results (with denominators)

- **Controlled or diary studies on comprehension found:** 4. All 4 point the same way: lower understanding or recall when AI writes the code, moderated by how engaged the person is [source].
  - Samples: 52, 54, 35, and 207 students in the diary study.
  - Professionals are a minority in 1 of the 4 (Oertel); the others are students or juniors.
- **Studies or surveys measuring the "explain it in a meeting" moment:** 0 found [source]. This is the main unvalidated part of the hypothesis.
- **Products in the landscape:** 15 rows.
  - Gap-matrix cells marked "done well": 0 of 39.
  - Signature (a), checked change briefing: 6 partly, 0 done well.
  - Signature (b), sentence-level checked answers: 3 partly, all of them citations only.
  - Signature (c), MCP fact-checker: 3 partly (DeepWiki, Sourcebot, Graphify), all of them answer or graph providers without claim checking.
  - Each cell was checked against the docs read on 2026-12-01; "not found" is not "cannot".
- **Quoted statistics checked at the primary source:** 5 claims, 4 with a mismatch.
  1. Anthropic's "17% lower" is 17 percentage points (about 25% relative). A caption on the same page gives about 65% for the non-AI group, and arXiv v3 corrected its numbers; v3 was not re-read.
  2. The "83% couldn't quote their essay" figure is not in the Kosmyna abstract.
  3. METR's "18% speedup" is not in METR's post.
  4. Faros's "+441.5% review time" comes from secondary coverage only.
  5. The Balepur claim matches in direction, but secondary posts omit that participants were students.

## Deviations from the task

- **Some numbers come from search or fetch summaries, not full texts.** Examples: the Balepur recall table values, the Undo and Lightrun survey figures, the Octoverse 2026 agent-PR share, and the Sourcebot features. They are marked "from summary", or labelled [mkt] until verified. No recommendation rests on them alone.
- **Anthropic arXiv v3 was not read.** The blog's numbers are reported with that caveat, and the document says to cite v3 when publishing.
- **The Stack Overflow 2025 respondent count was not re-checked** (given as about 49,000 from the survey pages).
- **Pricing for Greptile and Swimm, and the JetBrains AI change explanation, were not confirmed from official pages.** They are marked as such.
- **No peer-reviewed study was found** on explaining code to managers, or on interviews and audits as moments. The document says so instead of filling the gap with practitioner sources.
- The Gorman and Osmani links point to the blog index pages, not the exact posts. Those posts were found via search, not fetched.

## Definition of Done (CLAUDE.md)

1. **Tests pass:** not applicable. No code, test, fixture or config changed, so `npm run compile/lint/test:unit` were not run.
2. **Called from a real production entry point:** not applicable (no code).
3. **No orphaned imports:** not applicable (no code).
4. **Scratch artifacts cleaned up:** yes. Nothing was written outside `docs/`. The two pre-existing `scripts/repro_*.js` files are untouched.
5. **Relevant docs updated:** yes for the research outputs. REQUIREMENTS.md content was not changed by this task; its proposals are listed in PROBLEM_RESEARCH 4.5 for owner approval. The REQUIREMENTS.md diff committed here is Cowork's earlier C4 wording fix (see below).
6. **Ledger reflects reality:** no change needed. This task found no new issue in code or in documented claims about code. The quote mismatches concern outside sources and are recorded in PROBLEM_RESEARCH.md.

**Task-specific checks:**
- `git diff --stat HEAD -- src test fixtures eval_data eslint.config.mjs` is empty [verified-live].
- There are no absolute local paths or user names in the committed files [verified-live grep].
- No code was sent anywhere. Only web searches and public pages were read, and nothing was signed up for.

## Cowork docs committed with this task

These were already modified in the working tree before this task:
- `STATUS.md`: scale line references #109/#110; T-010 research line; next milestone.
- `docs/design/REQUIREMENTS.md`: C4 wording, "default cap of 2,000 files (setting…)".
- `docs/tasks/README.md`: T-002 Step 0 marked done; T-010 marked Done; T-015 row; run order.
- `docs/tasks/T-002-cleanup.md`: note that Step 0 is done.
- `docs/tasks/T-015-problem-research.md`: the task file, untracked until now.

## Commits

- One commit, subject `docs: T-015 problem statement research`. It contains:
  - the three research files and this report;
  - the `docs/BUILD_LOG.md` line;
  - the five Cowork files listed above.

  Its SHA is the commit that contains this file (`git log -1 -- docs/tasks/T-015-problem-research.report.md`).

## Left uncommitted

- `scripts/repro_knowledge_hotspots_hang.js` and `scripts/repro_orchestrator_state_rollback.js`: pre-existing; T-002 decides their fate.
- The `docs/tasks/README.md` row for T-015 still says "Ready". Cowork updates the index and `STATUS.md` after verifying.
