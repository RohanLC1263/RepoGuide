# T-021: Answerer contract and the `relations` answerer in the product (who calls X, what does X call)

- **Phase:** Release 0, step R0-7 (design step B3; ADR-001, decision D1). Runs after T-020 (done). Independent of the 2-week prototype.
- **Goal metric:** the deterministic call-graph answers (measured 19 of 28 correct, 0 false claims, on 2026-11-01, commit 909272c0, ledger #90 and #98 to #104) are produced **through the product's real question path** (dispatcher, planner, MCP), with no model call for the answer itself, and score the same or better on the same 28 questions with 0 false statements. Answers: does the measured research result survive being wired into the product?
- **Why:** today every answer is written by the 7B model, which misreads facts it is handed (13 of 28 with the right edges in the prompt). The deterministic template over the same index got 19 of 28. It has never run inside the product ("Not in the product yet", STATUS). This is also the foundation for the MCP lookup tools and `check_claims`.
- **Recommended model:** Opus, fresh session. Read ADR-001 (the `AnswererResult` interface near line 75 and the routing rules), ADR-006 and ADR-007 (labels and templates), and `docs/design/FIRST_RELEASE_DESIGN.md` (answerer table, B3 to B5) first.

## What to build
1. **The answerer contract** exactly as ADR-001 defines it (`AnswererResult` and the answerer interface): an answerer takes a typed question (subject symbol, relation) plus the stores and returns structured facts, a coverage note, an abstention state (`answered`, `cannot_determine` with the reason, `not_in_code`, `unresolved_subject`), and evidence ids that are repo-relative (T-005). No model call inside an answerer.
2. **The `relations` answerer (Q2):** direct callers and direct callees of a resolved symbol, with the precision label (`precise` or `heuristic`) and the coverage note (which files are indexed, which are not, and why). Use the existing program graph and the template builder from the 2026-11-01 measurement; do NOT write a third call-graph implementation. If the code you need exists only in the measurement script, move the logic into `src/answerers/` and have the script call it.
3. **Routing:** the planner decides whether the index can answer; for Q2 questions it routes to the answerer and returns a **deterministic template answer** (plain opening naming the symbol and counts, then the list with file and line, then the coverage line). If the subject symbol cannot be resolved or is ambiguous, say which candidates exist; never guess. Questions not recognised as Q2 keep today's path unchanged. The planner's `deterministic` strategy name currently means "regex planning" (`executionPlanner.ts`, see ADR-001 context): rename or document it so the two meanings are not confused, with the minimum change needed.
4. **Same path for MCP:** the MCP server shares the QueryDispatcher; confirm `ask_repoguide` and the lookup tools get the same answerer result for the same question, and the same `AnswerRoute` information in the response (which answerer, what it covered).
5. **Labels:** until the ADR-006 sentence checker exists, the answer carries a plain label "Computed from your code's call graph (no model used)" and no "✓ checked" badge. Do not add a new trust badge.

## Pre-registration (write and commit BEFORE building)
`eval_data/benchmark_fr/relations_T021_prereg.md`: the 28-question stage-2 set and its scorer (reuse the 2026-11-01 definitions: symbol-only scoring and the audited false-edge rule), the pass bar (at least 19 of 28 correct AND 0 false claims; "false claim" = a caller or callee not in the ground truth), and the regression bar (the other question classes route as before; compare 20 existing non-relation benchmark questions before and after: same route, same prompts).

## Verification
- Run the 28 questions through the product path (dispatcher or MCP, not the old script). Report correct, partly correct, wrong and abstained with denominators, and every false claim by name. Compare with the 2026-11-01 numbers and explain any difference (T-005 and T-019 changed ids and the index since).
- Assert in a test that no model or network call happens for a Q2 answer.
- Route regression: the 20 non-relation questions give the same route and the same packed prompt as before, apart from the known T-005 packing change (#125); say which differ and why.
- Latency: time a Q2 answer on a 50k-line repo, cold and warm.
- Ambiguity and unknown-symbol cases: at least 10 hand-written cases with expected abstention states.

## Not in scope
`locate` and `existence` (next task), `value`, `impact`, conditions, the sentence checker, model phrasing, the Changes view, MCP schema v2, fixing ledger #125.

## Definition of Done
The `CLAUDE.md` checklist, item by item (tests; reached from `src/extension.ts` and `src/mcp/mcpServer.ts`, trace the imports; the old model-written path for Q2 is removed or unreachable, not left running in parallel; docs updated including `docs/ARCHITECTURE_AS_BUILT.md`; ledger rows updated or added; scratch files cleaned). Report `docs/tasks/T-021-answerer-contract-relations.report.md`, `docs/BUILD_LOG.md` line, commits with explicit paths only (never `git add -A`, never push), `git --no-optional-locks` for read-only git, check for a stale `.git/index.lock`. Subjects: `feat: answerer contract and relations answerer (T-021)` and `docs: T-021 report, build log and task index`.
