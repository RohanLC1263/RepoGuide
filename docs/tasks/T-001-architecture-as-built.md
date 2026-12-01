# T-001: As-built architecture document and reachability

- **Phase:** Understand
- **Goal metric:** none moved directly; answers "where do we stand" before cleanup (T-002) and reanalysis (T-003). Its reachability table decides what T-002 archives.
- **Recommended model:** Opus

## Instructions
Follow `docs/engineering-log/CLAUDE_CODE_PROMPT_2026-11-01_ARCHITECTURE_AS_BUILT.md` in full. It is read-only for `src/`, tests, fixtures, eslint and `eval_data/`, and runs no models.

## Additions to that file
1. Write the completion report to `docs/tasks/T-001-architecture-as-built.report.md`, following the "Task workflow" section of `CLAUDE.md`. Include the Part 1 overview and the Part 2 reachability table in the report, so they can be reviewed without opening the long document.
2. Append the T-001 line to `docs/BUILD_LOG.md`.
3. Commit this task file, `docs/tasks/README.md`, `CLAUDE.md`, `STATUS.md`, `docs/BUILD_LOG.md` and the report together with the outputs listed in the instruction file (explicit paths, no push).
