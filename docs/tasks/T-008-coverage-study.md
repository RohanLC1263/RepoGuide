# T-008: Coverage study (are the facts each question needs already in the index?)

> **Note 2026-12-01 (T-010):** also record, for each question, the query type and category the current regex planner assigns (`ExecutionPlanner.plan`, no model; `allowLLMPlanning: false`) next to your pre-registered taxonomy class. This measures routing accuracy for the routing ADR (D1) at no extra cost. Add it to the preregistration before computing anything. Source: `docs/design/research/RQ-01-answer-routing.md`.

- **Phase:** Redesign phase 2 (evidence)
- **Goal metric:** a measured ceiling for deterministic answers per question class (Q1 to Q10 in `docs/design/REQUIREMENTS.md`), and an estimate of how far that ceiling is from T1 (80% structured) and T7 (80% overall). Feeds the routing and model-role ADRs and risk R2.
- **Recommended model:** Sonnet
- **No model runs. No changes under `src/`, tests, fixtures, eslint, or the frozen benchmark files.**

## Inputs
- Frozen benchmark: `eval_data/benchmark/` (54 questions, 3 repos; agenda is SEALED), its ground truth and the retained runs in `eval_data/runs/2026-10-25_benchmark/`.
- Stage-2 set: `eval_data/benchmark_stage2/` (28 questions on diskcache, ws, tinydb) and its runs.
- Requirements: `docs/design/REQUIREMENTS.md` sections 2 and 5.

## Rules
- Sealed repo (agenda): you may compute its aggregate counts only. Per-question detail for agenda goes in a separate file `docs/design/research/T-008_SEALED_APPENDIX.md`, and nothing about agenda may shape any design conclusion.
- Explicit paths for git add; no push; check for a stale `.git/index.lock`; `git --no-optional-locks` for read-only git in scripts.

## Part 0: pre-register (before computing anything)
Write `docs/design/research/T-008_PREREGISTRATION.md`: the classification rule for assigning each question to one taxonomy class (Q1 to Q10; one primary class), the matching rule for "a required fact is present in the index" (same symbol and file, line within the unit span; state exactly), the three outcome labels (FULL: every required fact present as a fact, graph edge, symbol or unit the deterministic path can use; PARTIAL: some; NONE), and your predictions per class. State the refutation condition. Do not edit it afterwards.

## Part 1: classify
Assign every question (82 total: 54 benchmark plus 28 stage-2) a taxonomy class, from the question text and frozen ground truth only. Report the class distribution, and note any question that fits none of the 10 classes or fits one of the three candidate classes (ownership, tests, configuration).

## Part 2: coverage
Re-clone the repos at their pinned SHAs outside the repo and index them with the current build without comprehension stages, as earlier measurements did (no model; embeddings may be skipped if not needed for the check). For each required fact in each question's ground truth, check whether it is present in: facts.db (which fact type), the program graph (which edge), the symbol table, or a logical unit. Label each question FULL / PARTIAL / NONE, and for each missing fact give the reason (fact type not extracted, extraction gap, resolution gap, needs cross-function assembly, needs runtime knowledge, needs history or docs, other).

## Part 3: ceilings
Per class and overall, with denominators and 95% Wilson intervals, dev repos separate from the sealed aggregate:
- FULL share (the deterministic ceiling if routing and answer templates were perfect).
- FULL plus "could honestly abstain" share (questions whose true answer is "cannot determine statically" or "the code does not do that").
- Compare with what the 7B and the graph-only answers actually scored on the same questions.
- Estimate the best reachable T7 under the design principle "compute what can be computed, model for the rest" given today's index, and the gap to 80%. Say plainly if 80% is out of reach with the current extraction and which extraction work would close most of the gap.
Flag cells under 5.

## Output and Definition of Done
- `docs/design/research/T-008_COVERAGE_STUDY.md` (main report, labels [verified-live]/[source]/[ledger]/Unknown), the preregistration file, the sealed appendix, and a small results JSON under `eval_data/benchmark/coverage_2026-11/` (new folder; do not touch existing frozen files) plus any script under `scripts/`.
- Report `docs/tasks/T-008-coverage-study.report.md` per CLAUDE.md "Task workflow"; append the `docs/BUILD_LOG.md` line; ledger rows for new findings.
- Clones deleted; nothing under `src/` changed (state how you verified).
- One commit with explicit paths: `docs: T-008 coverage study`. Then `git status --short`.
