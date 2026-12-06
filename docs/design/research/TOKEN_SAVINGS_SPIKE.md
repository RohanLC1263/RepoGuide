# Token-savings spike (T-018)

Question: does adding the existing RepoGuide MCP server to Claude Code reduce token use on fixed codebase tasks at equal correctness?

Status: **pre-registered 2026-12-06; no measurement run yet.** Sections below "Results" are filled in after the full run. Everything above "Results" was written before any measurement and must not change; any later amendment is appended under "Amendments" with its date and reason.

## Pre-registration

### Hypotheses
- **H1 (tokens):** on the 8 lookup tasks (L1-L8 in `scripts/token-spike/tasks.md`), the median over tasks of the per-task change in median total tokens, (median_B - median_A) / median_A, is **-25% or lower**.
  - Total tokens per run = input + output + cache-read + cache-write tokens, summed over every model the run used (`modelUsage` in Claude Code's JSON result). The components are also reported separately.
  - Cache reads count at full weight in H1 (as the task file requires), although they are billed at about a tenth of the input price. Cost (USD, API-equivalent, as Claude Code reports it) is reported next to tokens; a token result that does not hold in cost is called out.
- **H2 (correctness):** runs are paired by (task, repeat). With CORRECT = 1, PARTLY = 0.5, WRONG = 0, let *down* = pairs where B scores lower than A and *up* = pairs where B scores higher. H2 holds if down <= up **both** over all 48 pairs **and** over the 24 lookup pairs.
- **Verdict:** "Supported" if H1 and H2 both hold; "Mixed" if exactly one holds; "Not supported" if neither holds. Negative results are reported in full.
- **Secondary, no pass bar:** the same numbers for the "changed" group (C1-C4; RepoGuide has no what-changed tool, so no saving is expected) and the control group (N1-N4; expected: B costs more by roughly the fixed MCP overhead).

### Design
- **Repos:** python-diskcache @ `ebfa37cd` and ws @ `b54ca101`, frozen benchmark repos with fresh `.repoguide` indexes (built 2026-11-01; every file hash in the index manifest matches the checked-out tree: 32/32 and 47/47). The third frozen dev repo (agenda) is sealed and not cloned; tinydb is used only in stage-2 and is left out to keep one Python and one JavaScript repo.
- **Tasks:** 16, fixed in `scripts/token-spike/tasks.md` / `tasks.json` with ground truth and grading rules: 8 lookup, 4 changed, 4 control.
- **Conditions:** A = Claude Code with no MCP server; B = the same with only the RepoGuide MCP server (`out/mcp/mcpServer.js --workspaceRoot <clone> --repoguideDir <clone>/.repoguide`). Everything else identical:
  - `claude -p` with the prompt on stdin, `--output-format stream-json --verbose`, `--model claude-sonnet-5-5` (one fixed model, default effort), `--no-session-persistence`, fresh session per run;
  - `--safe-mode` (no CLAUDE.md, plugins, skills, hooks, auto-memory or configured MCP servers) plus `--strict-mcp-config --mcp-config <file>` (A: empty server list; B: repoguide only);
  - built-in tools limited to the same list in both conditions (`--tools`: Bash, Read, Grep, Glob, Edit, Write, and the tool-search tool if Claude Code needs it to reach MCP tools); no subagents, no web tools;
  - `--permission-mode acceptEdits --permission-prompts none` and the same `--allowedTools` list in both conditions (read-only git and shell commands, plus `mcp__repoguide`; it is inert in A);
  - working directory = the repo clone; `--max-budget-usd 2` per run as a safety cap; 9-minute timeout per run (each harness call must fit in one 10-minute foreground tool call; a run that the harness cuts short because its call ran out of time is discarded as a harness interruption and re-run from scratch, and is listed).
  - If `--safe-mode` turns out to drop `--mcp-config` servers, the fallback is no `--safe-mode` and `--setting-sources ""` with plugins off; this would be recorded as an amendment before the pilot.
- **Repeats and order:** 3 repeats per task per condition = 96 runs. The 48 (task, repeat) pairs are shuffled with a fixed seed (18) and the A/B order inside each pair is random, so A and B are interleaved; the order is written to `scripts/token-spike/results/order.json` before the first run. All runs are sequential in the foreground.
- **Between runs:** the clone is reset (`git checkout -- .`, `git clean -fd` excluding `.repoguide`), and `.repoguide` is compared by hash with a backup taken before the study and restored if any file changed (the server's `ask_repoguide` writes chat evidence there, which `get_last_chat_evidence` would otherwise leak into later runs).
- **Failures:** a run that ends in an API error, a timeout, or (B only) an MCP server that did not connect is an infrastructure failure: it is re-run once at the end of the order and both attempts are recorded; the re-run is the one analysed (and if it fails again it is analysed as it stands, graded WRONG if there is no answer). Any other bad ending (budget cap, wrong answer, max turns) is a result and is graded as it stands.
- **Fixed overhead:** the token cost of the MCP tool definitions is measured as the difference in first-request input (input + cache-read + cache-write) between one A and one B run of a trivial prompt ("Reply with the single word OK."). It is also computed from the tool definitions' text for a cross-check.
- **Pilot:** 2 runs (L1 in A and in B, outside the 96, not used in results) to estimate cost; the full run waits for the owner's approval of the estimate.
- **Grading:** `scripts/token-spike/grade.js` applies the auto rules; manual rules are applied from a blind sheet (runs shuffled, condition hidden). The owner spot-checks 10 runs listed in the results.

## Results

Pending.

## Amendments

None yet.
