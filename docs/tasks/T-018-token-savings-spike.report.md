# T-018 report: token-savings spike

Status: **in progress.** Pre-registration written 2026-12-06 before any measurement; pilot and full run pending.

## Pre-registration (written before any measurement run)

The hypotheses, pass bar, design and grading rules are pre-registered in `docs/design/research/TOKEN_SAVINGS_SPIKE.md` (section "Pre-registration") and `scripts/token-spike/tasks.md` / `tasks.json`. Summary:

- **H1:** on the 8 lookup tasks, the median per-task change in median total tokens (input + output + cache-read + cache-write, all models) from A (no MCP) to B (RepoGuide MCP only) is -25% or lower.
- **H2:** paired by (task, repeat), runs where B scores lower than A are no more frequent than runs where B scores higher, over all 48 pairs and over the 24 lookup pairs.
- **Verdict:** Supported = H1 and H2; Mixed = exactly one; Not supported = neither.
- **Tasks:** 16 (8 lookup, 4 what-changed, 4 negative controls) on python-diskcache @ `ebfa37cd` and ws @ `b54ca101`, ground truth from `git grep` / `git diff` and the frozen benchmark ground truth.
- **Runs:** 3 per task per condition (96 as first registered; 144 after the condition-C amendment), one fixed model (`claude-sonnet-5-5`), shuffled and interleaved, fresh isolated session per run.

## Amendments before the full run
See "Amendments" in `docs/design/research/TOKEN_SAVINGS_SPIKE.md`: (1) `--safe-mode` drops `--mcp-config` servers, so the pre-registered fallback isolation is used; (2) owner added condition C (B plus a fixed hint line), 144 runs, H1/H2 evaluated separately for B and C, pilot excluded from results. Both committed before the full run started.

## Preconditions checked [verified-live]
- Index freshness: the `.repoguide` indexes of both clones were built 2026-11-01 at the pinned commits; every content hash in the index manifests matches the working tree (python-diskcache 32/32, ws 47/47; tinydb 20/20 also checked, not used). The only product change since then (T-017) produced zero index differences. Ledger #113 (server cannot build an index) therefore does not block.
- `claude` 2.1.337 is on PATH (npm global); flags used were read from `claude --help`.
- Ollama is running locally with `nomic-embed-text` and `qwen2.5-coder:7b` (the MCP server's retrieval and `ask_repoguide` need it).

## Results

Pending pilot and owner approval of the cost estimate.
