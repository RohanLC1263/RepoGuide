# CLAUDE.md

Guidance for Claude Code (and any other agent) working in this repository.

## Project

RepoGuide is a privacy-first, local-first VS Code extension for codebase understanding (see `README.md`, `VISION.md`). Architecture contracts are frozen in `ARCHITECTURE_FREEZE.md`. Current alignment against both is tracked in `docs/engineering-log/REPOGUIDE_AUDIT.md` and `docs/engineering-log/ARCHITECTURE_CONFORMANCE_REPORT.md` — read those before making architectural claims about what exists.

**`docs/ISSUE_LEDGER.md` is the single-page index of every known open, deferred, declined, and fixed issue in this project.** Check it before starting new investigation work — it tells you in one scan whether something is already known, already decided, or already fixed, instead of re-reading `LIMITATIONS.md`'s stacked correction notes or searching `docs/engineering-log/`'s dated reports. `LIMITATIONS.md`/`ROADMAP.md`/`CHANGELOG.md` remain the detailed backing evidence; the ledger is the map, not a replacement for them.

## Definition of Done

A task is not complete just because code was written and it compiles. Before marking any task done, confirm all of the following:

1. **Tests pass.** `npm run compile && npm run lint` succeeds, and the relevant test suite (`npm run test:unit`, or the specific `test:*` script for the area touched) passes. A feature with no test coverage is not done — add coverage as part of the task, not as follow-up.
2. **The code is called from a real production entry point.** Not just from its own unit test. Trace the import chain back to `src/extension.ts` (or `src/mcp/mcpServer.ts` for MCP-facing work) and confirm it. Code that only test files import is not shipped — it's orphaned, regardless of how well-tested it is. (This repo has a documented history of building whole subsystems — `src/intent/`, `src/evolution/`, `src/drift/`, the `src/causal/` chain — that were fully implemented and tested but never wired into anything that runs. Don't add to that pile.)
3. **No orphaned imports remain.** If the task replaced or superseded something, the old code path is removed, not left running in parallel "just in case." Two implementations of the same capability (see: the legacy vs. evidence query pipeline split documented in `docs/engineering-log/ARCHITECTURE_CONFORMANCE_REPORT.md` #1) is a liability, not a safety net — it means fixes silently don't propagate to one of the paths.
4. **Scratch artifacts are cleaned up.** No debug scripts, log dumps, JSON dumps, or one-off validation docs left at repo root or anywhere outside `test/`, `scripts/`, or an explicit `archive/`. If you generated a report while investigating, either fold its conclusion into a real doc or delete it — don't leave it sitting as a file for someone to mistake for documentation later. (Root previously accumulated 500+ such files before the 2026-07-02 baseline cleanup — see that commit and `/archive`.)
5. **Relevant docs are updated.** If behavior, an API surface, or an architectural decision changed, the doc that claims to describe it (`README.md`, `ARCHITECTURE_FREEZE.md`, `VISION.md`-adjacent audits, or inline comments where the WHY isn't obvious) is updated in the same change, not deferred.
6. **`docs/ISSUE_LEDGER.md` reflects reality.** If this task fixed, partially fixed, deferred, or declined something already on the ledger, its row is updated in the same change. If this task discovered a new issue (fixed or not), a row is added — don't wait for a future reconciliation pass to record it. A fix with no matching ledger update is not done.

Reference this checklist explicitly before marking any future task complete. If a task can't satisfy all six, say so plainly and state which ones are outstanding — don't report it as done anyway.

## Task workflow

Work is organised as numbered task files in `docs/tasks/` (see `docs/tasks/README.md`). Current state is in `STATUS.md` at the repo root.

- When asked to "run task T-NNN" (or given a path like `docs/tasks/T-NNN-<slug>.md`), read that file and do exactly what it says. If it points to a longer instruction file, follow that file too.
- Write the completion report to `docs/tasks/T-NNN-<slug>.report.md`: what was done, results with denominators, deviations from the task, the Definition of Done checklist above with each item stated, commits made (short SHAs), and what is left uncommitted. Keep it factual; label claims [verified-live], [source], [ledger], or Unknown.
- Append one line per finished task to `docs/BUILD_LOG.md` (date, task ID, one-sentence result with the key number, commit SHAs, blockers), newest at the bottom.
- Commit the report and the log line with the task's other docs (explicit paths, never `git add -A`, never push).
- Do not start work that has no task file. If you find something important outside the task's scope, record it in the report and the ledger, don't do it.
- Use `git --no-optional-locks` for read-only git commands in scripts, and check for a stale `.git/index.lock` before committing.
