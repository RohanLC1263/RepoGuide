# T-018: Token-savings spike (does RepoGuide's MCP server reduce Claude Code token use at equal correctness?)

- **Phase:** Release 0 side measurement (owner idea, 2026-12-06). Decides whether "fewer tokens" becomes a second pillar of the positioning. Does not change the Release 0 scope.
- **Goal metric:** one table: tokens, cost, wall time and correctness for the same fixed tasks run with and without the existing RepoGuide MCP server. Answers: is there a saving that survives repeats, and does correctness hold?
- **Recommended model:** Sonnet or Opus in a fresh session. The runs themselves use ONE fixed model, named in the report.
- **Read-only for the product:** no changes under `src/`, tests, fixtures, eslint or `eval_data/`. No new RepoGuide code. Scripts go under `scripts/token-spike/` (kept, documented) or are deleted.

## Hypothesis and pre-registered pass bar (write these into the report BEFORE running anything)
- H1: with RepoGuide's MCP tools, the median per-task total token use (input + output + cache reads and writes, as reported by Claude Code) is at least 25% lower than without, on the tasks where lookups apply.
- H2: correctness with the tools is not lower than without (paired comparison, no task flips from correct to wrong more often than the reverse).
- The result is "Supported" only if H1 and H2 both hold. Otherwise report "Not supported" or "Mixed" and say why. Negative results are valid and get reported in full.

## Design (fix all of this before the first run)
1. **Repos:** the frozen benchmark repos at their pinned commits (see `eval_data/` and `docs/engineering-log/` for the commits). Each needs an existing, fresh `.repoguide` index. If an index is missing or stale, STOP and tell the owner (ledger #113: the MCP server cannot build one itself; it must be built in VS Code); do not improvise.
2. **Tasks:** 12 to 16 tasks, fixed and written to `scripts/token-spike/tasks.md` before running, each with a ground-truth answer derived from `git grep` or the code, and a one-line grading rule. Mix:
   - about 8 where lookups should help: who calls X; where is X defined; what does changing Y affect; what is the value of Z;
   - about 4 "what changed" tasks on a real commit range;
   - about 4 negative controls where the tools should NOT help (a small local edit, a question answered by reading one file).
   Do not tune tasks after seeing results.
3. **Conditions:** A = Claude Code with no RepoGuide MCP; B = Claude Code with only the RepoGuide MCP server added. Same model, same prompt text, same working directory, same permission mode, fresh session per run, no memory or prior-session context, no other MCP servers (use the CLI options for strict MCP config; read `claude --help` and the docs to find the exact flags and verify them, do not guess).
4. **Repeats and order:** 3 runs per task per condition (so 72 to 96 runs). Randomise the order and interleave A and B to avoid cache or time-of-day bias; record the order. Note prompt-caching effects: report cache-read and cache-write tokens separately and the total, and say how you treated them.
5. **Measurement:** use Claude Code's machine-readable output (print mode with JSON output) to capture per-run input, output, cache read and cache write tokens, cost, duration and number of tool calls. Also record the size in tokens of the MCP tool definitions added in condition B (the fixed overhead).
6. **Grading:** answers are graded against the ground truth by a script where possible, otherwise by you with the rule written in advance. Mark each run correct, partly correct or wrong. The owner will spot-check 10 runs; list them.
7. **Budget:** before running, estimate cost and usage for the full set from a 2-run pilot, tell the owner the number and STOP for approval if it exceeds 15 USD API-equivalent or a noticeable share of the subscription limits. Do not run anything in the background.

## Report
`docs/tasks/T-018-token-savings-spike.report.md` and a results table `docs/design/research/TOKEN_SAVINGS_SPIKE.md`:
- Per-task table (A vs B: median tokens, cost, time, tool calls, correctness) and a summary with the median per-task change and a range, and the fixed MCP overhead.
- A verdict against H1 and H2 using the pre-registered bar, with denominators. Separate the tasks where lookups apply from the negative controls.
- What a sceptic would attack (small sample, one model, one repo type, prompt caching, MCP overhead) and which were controlled.
- Observations about the current MCP tools: which were used, which were ignored, and where RepoGuide returned wrong or stale results (record as ledger rows).
- Label claims [verified-live], [source], [ledger] or Unknown. No absolute local paths or usernames.

## Definition of Done
The `CLAUDE.md` checklist, stated item by item (items that do not apply: say so). In particular: no changes under `src/` and tests (`git diff --stat` empty there); scratch outputs cleaned or kept under `scripts/token-spike/` with a README; `docs/ISSUE_LEDGER.md` rows for anything found; `docs/BUILD_LOG.md` line; commit with explicit paths only, never `git add -A`, never push; `git --no-optional-locks` for read-only git; check for a stale `.git/index.lock`. Subject: `docs: T-018 token-savings spike`.
