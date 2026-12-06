# Token-savings spike harness (T-018)

Measures Claude Code token use, cost, time and correctness on a fixed task set in three conditions: A without MCP, B with only the RepoGuide MCP server, C = B plus a fixed one-line hint to use the RepoGuide tools. Pre-registration and results: `docs/design/research/TOKEN_SAVINGS_SPIKE.md`. Task report: `docs/tasks/T-018-token-savings-spike.report.md`.

Kept as a reproducible measurement, not product code: nothing under `src/` imports it.

## Files
- `tasks.json` / `tasks.md`: the 16 frozen tasks, ground truth and grading rules (`tasks.md` is generated from `tasks.json`; same content).
- `run.js`: harness (`plan`, `backup`, `run`).
- `grade.js`: auto grading and the blind sheet for manual grading (`sheet`, `merge`).
- `summarize.js`: per-task table and the H1/H2 verdict.
- `results/`: `order.json` (frozen run order), `pilot.jsonl`, `overhead.jsonl`, `runs.jsonl` (one sanitized record per run: tokens, cost, time, tool calls, answer, diff), `blind_sheet.md`, `blind_key.json`, `manual_grades.json`, `grades.json`, `summary.json`, `summary.md`.

## Prerequisites
- `npm run compile` (the B condition runs `out/mcp/mcpServer.js`).
- Clones of the frozen benchmark repos python-diskcache @ `ebfa37cd` and ws @ `b54ca101` in one folder, each with a fresh `.repoguide` index built in VS Code (the MCP server cannot build one, ledger #113).
- Ollama running locally with the models the index used (`nomic-embed-text`; `qwen2.5-coder:7b` for `ask_repoguide`).
- `claude` installed (npm global), signed in. Set `CLAUDE_BIN` to override the binary.

## Run
```sh
node scripts/token-spike/run.js plan                                  # once; refuses to overwrite
node scripts/token-spike/run.js backup --clones <clones> --work <scratch>
node scripts/token-spike/run.js run --clones <clones> --work <scratch> --overhead
node scripts/token-spike/run.js run --clones <clones> --work <scratch> --pilot
node scripts/token-spike/run.js run --clones <clones> --work <scratch> --next 8   # repeat until 144 runs
node scripts/token-spike/grade.js sheet      # then grade manual tasks into results/manual_grades.json
node scripts/token-spike/grade.js merge
node scripts/token-spike/summarize.js
```
Each `run` call stops starting new runs after 240 s (`--start-window`) so it fits in a 10-minute foreground call; it resumes from `runs.jsonl`. Raw stream-json transcripts stay in `<scratch>/raw` (they contain local paths); `runs.jsonl` is sanitized.

Every run resets the clone (`git checkout -- .`, `git clean -fd -e .repoguide`) and restores `.repoguide` from the backup if any file in it changed.
