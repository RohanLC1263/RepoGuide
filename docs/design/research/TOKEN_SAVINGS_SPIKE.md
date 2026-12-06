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
- **Conditions:** A = Claude Code with no MCP server; B = the same with only the RepoGuide MCP server (condition C was added by amendment, see below) (`out/mcp/mcpServer.js --workspaceRoot <clone> --repoguideDir <clone>/.repoguide`). Everything else identical:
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

- **2026-12-06, before the pilot (no task measured yet):** `--safe-mode` also drops servers given with `--mcp-config` (verified: the B overhead run started with `mcp_servers: []`). As pre-registered, the fallback is used: no `--safe-mode`, `--setting-sources ""` (no user, project or local settings, so no user plugins, hooks or settings permissions), plus the environment switches `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1` and `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` (found in the 2.1.337 binary; checked by the first-request size dropping and no memory file appearing). Built-in plugins that ship with Claude Code still load, identically in both conditions. The harness also checks the per-project memory folder after every run. The invalid overhead pair was discarded and re-run. [verified-live]
- **2026-12-06, owner amendment after the pilot and before the full run (no full-run result seen):**
  - **Condition C added** = condition B (RepoGuide MCP server only, same model, prompts, flags and fresh sessions) plus one fixed line appended to the prompt after the suffix, separated by a blank line. Exact text: `For questions about callers, definitions, impact of a change, or what changed, use the RepoGuide tools first, then answer.`
  - **Runs:** 3 per task per condition for A, B and C = **144 runs**. The 48 (task, repeat) triples are shuffled with seed 18 and the A/B/C order inside each triple is random, so the three conditions are interleaved. `results/order.json` was regenerated for this; the earlier 96-run A/B order (committed in 96b80582) is superseded and was never run.
  - **H1 and H2 are evaluated separately for B vs A and for C vs A** with the same bar (lookup median per-task change in median total tokens -25% or lower; paired down <= up over all 48 pairs and over the 24 lookup pairs). Each comparison gets its own verdict (Supported / Mixed / Not supported).
  - **Pilot excluded:** the 2 pilot runs (P-L1-A, P-L1-B in `results/pilot.jsonl`) were used only for the cost estimate and are not part of any result.
  - **Fixed MCP overhead:** 729 tokens per request (first request of the trivial prompt: 8,341 with RepoGuide vs 7,612 without, `results/overhead.jsonl`); applies to B and C alike and is reported with the results.
  - **Recorded per run:** whether any RepoGuide tool was called and how many calls (`repoguideCalled`, `repoguideCallCount` in `runs.jsonl`).
  - **Cost estimate for 144 runs:** pilot mean $0.020 per run (A $0.019, B $0.021) gives about $2.90 API-equivalent; allowing 4x for longer tasks and RepoGuide-heavy C runs, up to about $12. Under the $15 bar, so the run proceeds without a further approval (owner instruction).
