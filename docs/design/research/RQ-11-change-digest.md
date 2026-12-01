# RQ-11 Change digest for AI-generated code (U2)

**Task:** T-010 Part B. **Date:** 2026-12-01. **Feeds:** the U2 design in T-012 (with D1, D5, D10). **Requirements:** U2 (first use case), Q10, T2, T9, C4.

**Labels:** [peer], [docs], [pract], [mkt] as in RQ-01.

## Problem

People increasingly own code they did not write (AI agents, teammates). U2 asks for a plain-language digest of what changed since a date or commit: files, symbols and behaviour. Today `DailyBriefService` lists changed files with commit subjects since the last time the brief was opened, committed changes only, with no symbols and no summary (`REQUIREMENTS_GAP_MATRIX.md` A4, #112); the commit store has per-file line counts nobody reads; first-run history ingestion loads everything into one 50 MB buffer (#110).

## Options

**A. Deterministic digest only.** For a chosen range (date, commit, branch point, plus uncommitted work): run `git diff`, map each hunk to the logical units whose line spans it touches (old and new versions), classify each changed unit (added, removed, signature changed, body changed, moved/renamed), list callers of changed units from the program graph, and group by module. Show it as a structured list with file:line links.

**B. A + model-written summary checked against the facts.** The model turns A's facts into a short plain summary per group (an invented illustration: "The payment retry now gives up after 3 tries instead of 5 (`MAX_RETRIES` in `<file>`)"). Each sentence is checked against the change facts: every symbol it names changed, every number matches a before/after value fact, nothing it says is absent from the diff.

**C. Model summarises raw diffs** (commit-message-generation style) with no symbol mapping.

**D. Behaviour-level diff.** Compare facts before and after (value facts, conditions, call edges) by indexing both versions of the changed files, and report fact-level changes ("default timeout 30 s → 10 s", "`send()` no longer calls `validate()`").

## Published evidence

- **Commit message generation with LLMs:** a human study found ChatGPT-class messages were preferred in about 78% of 366 samples, and BLEU/ROUGE disagreed with humans (Zhang et al., 2024, arXiv 2401.05926) [peer, preprint]; CommitBench-based work compares prompting, retrieval and fine-tuning with human adequacy ratings [peer, preprint]. These evaluate fluency and adequacy, not factual faithfulness.
- **Hallucination in code-change-to-text:** a 2025 IJCNLP-AACL paper quantifies hallucinations in generated commit messages and review comments and finds existing reference-based metrics weak at detecting them (https://aclanthology.org/2025.ijcnlp-long.137) [peer]; a 2026 MSR study of AI-agent pull requests measures "message-code inconsistency" with simple checks (does the description mention file types that were actually modified; does its size fit the churn) and calls for verification mechanisms (arXiv 2601.04886) [peer, preprint]. Reading: unverified change summaries are a known failure; checks against the diff are the proposed remedy, which is option B.
- **Structural diffing:** AST differencing (GumTree and successors, ChangeDistiller's change types) gives syntax-aware edit scripts; a 2024 study notes AST matching by node type ignores semantic roles (arXiv 2403.05939). [peer] For our purpose the logical-unit spans already give symbol-level mapping without a tree-diff library; tree differencing becomes useful for "moved" and "renamed" detection.
- **Our own:** units carry file and line spans and stable UUIDs from the entity registry (`store/storagePipeline.ts:22-49`) [source], which is what diff-to-symbol mapping needs; facts carry values for TS/JS and Python (`factExtractor.ts`) [source].

## Fit with constraints

| | Determinism | T2/T9 | C4 | Effort |
|---|---|---|---|---|
| A deterministic | Yes | No claims beyond facts | Diff size bounded by the range, not the repo | Medium |
| B A + checked summary | Facts deterministic; wording model-dependent | Checked | Same | Medium (reuses the D10 checker) |
| C raw-diff summary | No | Unchecked: the known failure | Long diffs exceed a 7B context | Low |
| D fact-level diff | Yes | Strongest | Re-extract only changed files at the old version (`git show`) | Medium-high |

## Risks

- Large AI-generated changes (thousands of lines) need grouping and ranking (by module, by number of callers affected) so the digest stays short.
- Uncommitted work changes during the day; the digest must say which snapshot it describes.
- History ingestion at monorepo scale (#110) must be incremental and bounded before any history-based feature is offered there.

## What to measure to decide

Not covered by any phase-2 task. Proposed (a future spike after T-012): take 10 real multi-file commits from the public benchmark repos' histories, produce A and B digests, and measure (i) symbol-mapping accuracy against a hand-made list, (ii) summary sentences contradicted by the diff (T9), (iii) a reader's ability to say what changed from the digest alone (T8-style).

## Tentative recommendation

**A first, then B, then D.** U2 is ranked first because it can be largely deterministic: build the range picker (including uncommitted changes), diff-to-unit mapping, change classification and caller lists on the existing index; then add the checked plain summary using the same faithfulness checker as D10; add fact-level before/after diffs when the per-file store (RQ-03) makes re-extracting old versions cheap. Reuse `DailyBriefService`'s panel and git plumbing; fix its "viewing consumes the marker" behaviour. **Confidence: high** for A; **medium** for B's quality on a 7B.
