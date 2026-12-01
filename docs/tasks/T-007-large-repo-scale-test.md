# T-007: Large-repo scale test (1M lines and monorepo scale)

- **Phase:** Redesign phase 2 (evidence)
- **Goal metric:** where the current indexing and retrieval break on large repositories, measured against C2 (8 GB VRAM, 16 GB RAM, 2 to 4 GB free), C4 (monorepo scale, 5M+ lines, full quality to 1M) and P3 (1M lines usable within 30 minutes). Feeds the scale ADR and risk R1.
- **Recommended model:** Sonnet (Opus if the results need design interpretation)
- **No product code changes.** If the 2,000-file cap (`DEFAULT_MAX_FILES`, `src/indexing/fileWalker.ts:42`) has no setting to raise it, run the measurement from a scratch copy of the built extension outside the repo with only that constant changed, and say so.

## Rules
- Memory safety first: check free RAM before each run; run with a watchdog that stops the process if free RAM falls below 1 GB; never retry in a loop. Do not have the 7B loaded during indexing (embedding uses nomic-embed-text through Ollama, which is allowed).
- Repos: public, not used before (not any repo in eval_repos/, tmp_repos/, the benchmarks, or docs). Clone outside the repo, shallow, pin the SHA, record why.
- Agenda is sealed and not used. Explicit paths for git add; no push; stale-lock check; `git --no-optional-locks`.

## Part 0: pre-register
`docs/design/research/T-007_PREREGISTRATION.md`: the repos and their sizes, the stages to time, the retrieval questions (below) with ground truth written from reading the code before any run, predictions (where it breaks first), and the refutation condition. Frozen before the first run.

## Part 1: three sizes
1. **About 200k lines** (TS/JS or Python): full current pipeline with the cap raised, including comprehension and background stages if they can run without the 7B; otherwise skip them and say which.
2. **About 1M lines** (TS/JS or Java; tier 1 language): same.
3. **Monorepo scale, 3M to 5M+ lines** (any language): run until it completes or a guard stops it.
For each: wall time and peak RSS per stage (file walk, parse and units, facts, chunk and embed, symbols, PageRank, unit BM25, program graph, comprehension job), disk size per store, file counts indexed vs skipped and why, any crash or timeout, and how the extension behaves (does it say what was skipped?).

## Part 2: retrieval quality at size (no model)
For the 200k and 1M repos, pre-register 10 questions each (locate, relations, values, conditions, changes) with ground-truth files and symbols. Run retrieval and packet building only (no synthesis) and report: needed file in the packet? in the packed prompt? at what rank? Compare with the same measure on a small repo from the stage-2 set to see what degrades with size. Time each retrieval and report latency vs P1/P2.

## Part 3: what breaks and why
For each failure or slowdown: the cause in code (file:line), whether it is a constant, an algorithm (for example something quadratic or a whole-repo structure held in memory), or a design limit (an upfront full index), and the smallest change that would move it. Paper only; do not implement. Specifically address what on-demand, area-first indexing would require (C4) and which stores are already disk-backed.

## Output and Definition of Done
- `docs/design/research/T-007_SCALE_TEST.md`, preregistration, a small metrics JSON under `eval_data/scale_2026-11/` (new folder; no source code from the repos committed, no absolute paths), scripts under `scripts/`.
- Report `docs/tasks/T-007-large-repo-scale-test.report.md`; `docs/BUILD_LOG.md` line; ledger rows for every new scale finding.
- Clones and indexes deleted afterwards (they are large); nothing under `src/` changed.
- One commit with explicit paths: `docs: T-007 large-repo scale test`. Then `git status --short`.
