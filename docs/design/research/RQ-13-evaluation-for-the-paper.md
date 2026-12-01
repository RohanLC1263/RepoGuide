# RQ-13 Evaluation for the paper

**Task:** T-010 Part B. **Date:** 2026-12-01. **Feeds:** the evaluation plan for the migration and any publication. **Requirements:** section 2 targets measured on frozen, pre-registered sets with a sealed part; principle 7; the "candidate classes" check in section 5.

**Labels:** [peer], [docs], [pract], [mkt] as in RQ-01.

## Problem

Our evidence comes from a frozen benchmark of 54 questions on 3 repositories (one sealed) and a 28-question stage-2 set, adjudicated by one person (BENCH, S2). That is enough to steer, not enough to claim "best understands a project" in a paper. We need external benchmarks that complement ours, a reporting style comparable with related systems, and a check of our question taxonomy against real developer questions.

## Options

**A. Add an external repository-QA benchmark** as a second evaluation.

**B. Grow our own benchmark** (more repositories, tier-1 Java, more questions per class, a second adjudicator, a sealed share kept unseen).

**C. Localisation benchmarks** (file/function localisation from an issue) to evaluate retrieval separately from answering.

## Published benchmarks and how they report

- **SWE-QA** (arXiv 2509.14635, 2025): repository-level code questions built from GitHub issues; later version 720 questions from 15 Python repos (an earlier version 576 from 12). [peer, preprint] https://arxiv.org/abs/2509.14635. Closest in spirit to our open classes (Q5-Q7); Python only.
- **CoReQA** (arXiv 2501.03447, 2025): QA from GitHub issues and comments across 176 repositories in four languages; stresses cross-file dependencies. [peer, preprint] https://arxiv.org/abs/2501.03447. Answers are issue-thread text, so "correct" is fuzzier than our rubric.
- **CodeRepoQA** (arXiv 2412.14764, WWW 2025): 585,687 multi-turn entries from 30 repositories, five languages. [peer] https://arxiv.org/abs/2412.14764. Large; useful for a sampled slice.
- **Loc-Bench** (with LocAgent, ACL 2025) and **SWE-bench Lite** localisation: report file/module/function accuracy at top-k. [peer] https://aclanthology.org/2025.acl-long.426
- **Reporting practice in this line of work:** accuracy with a fixed scorer (often an LLM judge for open answers), per-category breakdowns, model and cost per question; few report intervals or a sealed split. Our pre-registration, Wilson intervals, sealed repo and retained artifacts are stronger than typical practice; keep them.
- **Developer question taxonomies** (for the candidate classes): Sillito, Murphy and De Volder catalogued 44 question types programmers ask during change tasks, in four groups by scope (FSE 2006, TSE 2008) [peer] https://bibtex.github.io/FSE-2006-SillitoMV.html; Ko, DeLine and Venolia found awareness of artifacts and **coworkers** among the most sought information, and that design and behaviour questions ("why was it written this way", "what caused this state") were the most often deferred, often because the only source was an unavailable coworker (ICSE 2007) [peer] https://www.microsoft.com/en-us/research/publication/information-needs-in-collocated-software-development-teams/. Reading for section 5's candidates: **ownership/"who knows this"** is a real, frequent need (Ko et al.); **tests** and **configuration** questions appear in Sillito's catalogue as kinds of "what affects X" questions. All three are worth keeping as candidates; ownership is the best supported.

## Fit and effort

| | Comparable with others | Fits our rubric | Languages (C5) | Effort |
|---|---|---|---|---|
| A SWE-QA slice | Yes | Needs rubric mapping; open answers | Python | Medium (sample 50, adjudicate) |
| A CoReQA / CodeRepoQA slice | Yes | Fuzzy references | Multi | Medium-high |
| B grow our own | No (ours) | Exact | Add Java | Medium-high, ongoing |
| C localisation | Yes (retrieval only) | Separate metric | Python mostly | Low-medium |

## Risks

- Contamination: popular repositories are in model training data; our sealed, less-known repos help. External benchmark repos are likely seen by cloud models (T-013 caveat).
- LLM-judge scoring would break comparability with our hand rubric; report both where used.
- One adjudicator: add a second for a sample and report agreement (kappa) before any paper.

## What to measure to decide

Nothing in phase 2. After T-012: a pilot of 50 SWE-QA questions on 2-3 of its repositories with our rubric, to see whether the answer format and scorer transfer.

## Tentative recommendation

**B as the primary evaluation (grow the frozen benchmark: Java, more classes, a second adjudicator, keep the sealed share), plus a sampled SWE-QA slice as the external comparison and C (localisation accuracy) to report retrieval separately.** Add ownership as an 11th class candidate for the owner to decide; tests and configuration stay candidates. **Confidence: medium.**
