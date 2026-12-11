# RepoGuide status

**Last updated:** 2026-11-29 (requirements approved; no code changes since 2026-11-01)

## Goal
Approved and revised 2026-11-29 in `docs/design/REQUIREMENTS.md`: the tool that best understands a project's code and explains it in plain language anyone can follow; accurate and verifiable; any size up to monorepo scale (5M+ lines); honest about what cannot be determined; local model by default, cloud model as an explicit opt-in. Key targets: structured questions at least 80% correct with zero false claims; overall user-visible accuracy at least 80% (interim 65%); "verified" answers at least 95% correct; plain opening understandable by a non-specialist in at least 80% of answers and never contradicting the facts. Tier-1 languages: TS/JS, Python, Java. Use cases in order: change digest, typed meeting answers, voice later.

## Where we stand (last measured)
- **Frozen benchmark (2026-10-25, 54 questions, 3 repos, 7B):** 22 of 54 drafts correct (41%); users saw 17 correct and 19 wrong or partly wrong answers. 22 of 29 errors had the needed code in the prompt. Call-graph 1 of 9 correct, control-flow 0 of 6. Not re-run since.
- **Call graph precision (2026-10-31):** held-out repo 53% to 95% (program graph), 79% to 98% (call_graph_v1); no recall lost on the 15 ground-truth edges.
- **Edge facts in the prompt (stage 2, 2026-10-31):** edges reach the model (14 of 15) but 7B accuracy barely moved (12 to 13 of 28). Failed its pre-registered bar.
- **Deterministic graph-only answers (2026-11-01):** 19 of 28 correct (symbol-only) vs 12 for the 7B, 0 false claims. Not in the product yet.
- **Scale:** untested beyond 40k lines. Indexing stops at a default of 2,000 files (setting `repoguide.maxIndexedFiles`); this is logged and shown in answers, not silent (corrected 2026-12-01, ledger #109), but the kept files are chosen by recency, not by the area you work in. First git-history import may fail on very long histories (#110). Measured in T-007.
- **Research (T-010, 2026-12-01):** gap matrix for 35 requirements (16 never measured), 13 research briefs, three candidate architectures in `docs/design/research/RESEARCH_SYNTHESIS.md`; tentative recommendation "compute first, the model explains plainly, every claim checked". Also found: unverified "Change Impact Analysis" text appended after the answer check (#111); the daily brief cannot produce the change digest (#112).
- **Compounding understanding:** not reaching answers (ledger #79 to #81).
- **Code (T-001, 2026-11-01):** 619 non-test files in `src/`, 431 reachable, 187 orphaned; 37% of lines are on the answer path. Retrieval runs twice per question; two call graphs both in use; the planner has no non-model answer route. See `docs/ARCHITECTURE_AS_BUILT.md`.

## Top problems
1. The model is the only answer producer, and the 7B cannot use structured evidence reliably.
2. Code sprawl: about 50 top-level folders, unreachable subsystems, four very large files, two call-graph implementations.
3. The trust signals (gate reasons, badge) do not reliably separate right from wrong answers.

## Next milestone
**Updated 2026-12-05.** Done: T-001, T-003, T-010, T-015, T-011 (12 ADRs, all Proposed) and T-016 (independent product review: "build after specific changes", 26 findings, 18 required changes, `docs/design/PRODUCT_DESIGN_REVIEW.md`). No product code has changed since 2026-11-01.

Owner decisions on T-016 so far: headline becomes "...with the facts checked against your code" with the stricter checkmark rule; 2-week briefing prototype on own agent sessions plus briefing questions in the 5 interviews; main agent is Claude Code in a terminal (file watcher is required); job and paper are must-have goals (open source assumed, to confirm). Release 0 scope (cut-down first release, about 55-80 days) not yet confirmed.

Done 2026-12-05: T-017 replaced `node-tree-sitter@0.0.1` (a republished copy of official `tree-sitter@0.21.1`) with the official tarball under an npm alias; zero index differences on 4,815 files (ledger #115 fixed; #121 parser stuck at 0.21.1 until grammar peer ranges align; #122 stale `.js` files; #123 Ollama-dependent test timeout).

Done 2026-12-11: T-005 (repo-relative evidence ids): 0 absolute paths in ids, packets, prompts and MCP replies after the change (ws: 509 of 11,506 ids before, 0 of 11,500 after); ledger #88/#108 fixed. Side effect: packed prompt set matches on only 5 of 18 ws questions vs 15 of 18 between two runs of the same build (#125, chat path only; deferred); absolute paths still stored inside `.repoguide/` (#124). T-018 (token savings) on hold by owner.

Owner confirmed Release 0 first, then the rest (2026-12-07). Next: T-019 (model-free index, git-ignored `.repoguide/`), then trimmed cleanup (T-002), the briefing core and the rest of Release 0; Cowork folds the accepted T-016 changes into the ADRs and design. Phase 2 measurements (T-008 first, a small T-007 at 50k and 200k lines) feed which question classes are published. See `docs/tasks/README.md`.
