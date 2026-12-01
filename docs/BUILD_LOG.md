# Build log

One line per finished task, newest at the bottom. Claude Code appends a line when it finishes a task (see `CLAUDE.md`, Task workflow). The Notion Daily Log is filled from this file and the day's commits.

| Date | Task | Result | Commits | Blockers |
|---|---|---|---|---|
| 2026-11-01 | (pre-task-system) graph-only measurement | Deterministic answers 19 of 28 correct (symbol-only) vs 12 for the 7B, 0 false claims; 14B not measured (hardware) | 909272c0 | none |
| 2026-11-01 | (setup) structured build system | Task files, STATUS.md, BUILD_LOG.md, CLAUDE.md task workflow, Notion Tasks board and Daily Log | uncommitted (committed in T-002 Step 0) | none |
| 2026-11-01 | T-001 | As-built architecture: 431 of 619 non-test files reachable, 187 orphaned, 37% of lines on the answer path; freeze violations and two call graphs documented; ledger #105 to #108 added. Run as a direct prompt, so no task report file | 1551f09a | none |
| 2026-11-29 | T-003 (Cowork) | Requirements approved: monorepo scale (5M+ lines), tier 1 TS/JS, Python, Java, overall accuracy at least 80% (interim 65%), use cases digest then typed then voice; phase 2 task files T-006 to T-009 written. Later the same day: aim revised to "best understands a project and explains it in plain language anyone can follow", with local or cloud models (opt-in); targets T8, T9 added; tasks T-013 (cloud replay) and T-014 (plain-language spike) written | uncommitted (committed with T-002 Step 0) | none |
| 2026-12-01 | T-010 | Requirements gap matrix (35 rows; 16 unmeasured), 13 research briefs and a synthesis recommending "compute first, model explains, every claim checked"; T-001 findings re-verified (7 of 8 hold; the file cap is a setting and not silent, #109); ledger #109 to #112 added; six unrun phase-2 task files refined | d3b9fe0c (T-002 Step 0), T-010 docs commit | NVIDIA trial terms page not retrieved (T-013 must read it on the account) |
