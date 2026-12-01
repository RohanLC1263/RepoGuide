# RepoGuide status

**Last updated:** 2026-11-29 (requirements approved; no code changes since 2026-11-01)

## Goal
Approved and revised 2026-11-29 in `docs/design/REQUIREMENTS.md`: the tool that best understands a project's code and explains it in plain language anyone can follow; accurate and verifiable; any size up to monorepo scale (5M+ lines); honest about what cannot be determined; local model by default, cloud model as an explicit opt-in. Key targets: structured questions at least 80% correct with zero false claims; overall user-visible accuracy at least 80% (interim 65%); "verified" answers at least 95% correct; plain opening understandable by a non-specialist in at least 80% of answers and never contradicting the facts. Tier-1 languages: TS/JS, Python, Java. Use cases in order: change digest, typed meeting answers, voice later.

## Where we stand (last measured)
- **Frozen benchmark (2026-10-25, 54 questions, 3 repos, 7B):** 22 of 54 drafts correct (41%); users saw 17 correct and 19 wrong or partly wrong answers. 22 of 29 errors had the needed code in the prompt. Call-graph 1 of 9 correct, control-flow 0 of 6. Not re-run since.
- **Call graph precision (2026-10-31):** held-out repo 53% to 95% (program graph), 79% to 98% (call_graph_v1); no recall lost on the 15 ground-truth edges.
- **Edge facts in the prompt (stage 2, 2026-10-31):** edges reach the model (14 of 15) but 7B accuracy barely moved (12 to 13 of 28). Failed its pre-registered bar.
- **Deterministic graph-only answers (2026-11-01):** 19 of 28 correct (symbol-only) vs 12 for the 7B, 0 false claims. Not in the product yet.
- **Scale:** untested beyond 40k lines. The indexer stops at 2,000 files (`DEFAULT_MAX_FILES`, `indexing/fileWalker.ts:42`); a larger repo is silently truncated. Decide in T-003, measure in T-007.
- **Compounding understanding:** not reaching answers (ledger #79 to #81).
- **Code (T-001, 2026-11-01):** 619 non-test files in `src/`, 431 reachable, 187 orphaned; 37% of lines are on the answer path. Retrieval runs twice per question; two call graphs both in use; the planner has no non-model answer route. See `docs/ARCHITECTURE_AS_BUILT.md`.

## Top problems
1. The model is the only answer producer, and the 7B cannot use structured evidence reliably.
2. Code sprawl: about 50 top-level folders, unreachable subsystems, four very large files, two call-graph implementations.
3. The trust signals (gate reasons, badge) do not reliably separate right from wrong answers.

## Next milestone
T-001 and T-003 (requirements) done. Next in Claude Code, one at a time: T-002 cleanup, then phase 2 measurements T-008, T-006, T-009, T-007. In parallel in Cowork: T-010 research briefs. Then phase 3 ADRs (T-011) and phase 4 target design and migration plan (T-012). See `docs/tasks/README.md`.
