# RQ-07 Compounding understanding over time

**Task:** T-010 Part B. **Date:** 2026-12-01. **Feeds:** D7 (keep, rebuild or cut the brain and Q&A cache). **Requirements:** Q6, Q7, Q10, P6, C2; VISION principle 3 ("compounding value"); principle 7 (measure, remove the old path only when the new one is measured better).

**Labels:** [peer], [docs], [pract], [mkt] as in RQ-01.

## Problem

RepoGuide spends model time on knowledge that never reaches an answer: the Q&A cache is generated on the 3B and never read (#79); community summaries reach packets but are never packed (#80); `repository_knowledge` has 0 rows (#3); 10 of 13 brain builders write tables nothing reads (AB 2.4); user notes are passed into fusion and unused (#81); file annotations (7B) are packed at most 2 per prompt. The vision asks for understanding that compounds over time. The question is which kinds of accumulated knowledge measurably help answers, and how to keep them fresh.

## Options

**A. Cut what is unread.** Stop Q&A cache generation, the 10 unread brain builders and community summaries; keep the stores' code archived (T-002 style) until a reader exists.

**B. Hierarchical summaries (function → file → module → repo).** Build bottom-up summaries, deterministic fields first (exports, imports, entry points, callers, size), model-written purpose sentences second, each tied to a content hash; use them for navigation (narrowing retrieval) and for Q6 "what is this module for".

**C. Verified Q&A memory.** Keep answers only when they were verified (deterministic or all claims verified) and the user did not reject them; key them by question intent and the content hashes of the cited units; reuse on a hash match, invalidate on change.

**D. Human knowledge capture.** Notes, ADRs and commit messages as first-class sources for Q7 ("why"), cited as "the team wrote …", never as verified facts about code.

## Published evidence

- **RAPTOR** (Sarthi et al., ICLR 2024): a tree of recursive cluster summaries over text chunks; retrieval across levels improved QA, +20% absolute on QuALITY with GPT-4. [peer] https://arxiv.org/abs/2401.18059. Prose documents, strong models.
- **Code-specific hierarchical summaries:** Code-Craft/HCGS (bottom-up summaries over a code graph) reports up to 82% relative improvement in top-1 retrieval precision on five codebases (7,531 functions) (arXiv 2504.08975) [peer, preprint]; a function → file → package summarisation study with local LLMs reports better coverage (arXiv 2501.07857) [peer, preprint]; HCAG aggregates file summaries up through directories (arXiv 2603.20299) [peer, preprint]. **None measures end-to-end answer accuracy on repository questions**; the evidence is for retrieval precision and summary coverage.
- **Faithfulness of model-written summaries degrades with abstraction** (medical plain-language work: FaReBio, a negative correlation between abstractiveness and faithfulness) [peer] https://aclanthology.org/2024.findings-emnlp.578 (see RQ-10). A summary of summaries compounds that.
- **Our own:** #47 notes that module understanding is largely a deterministic roll-up of the existing annotations (5 of 6 fields deterministic) [ledger]; the 2026-09-13 knowledge-quality experiment settled that the brain has no data source (#3) [ledger]; the Q&A cache costs 3B time every session with no reader (#79) [ledger]. There is no measurement in this repo that any accumulated knowledge improved an answer.

## Fit with our constraints

| | P6 (no contention) | C4 scale | Faithfulness (T2, T9) | Evidence that it helps |
|---|---|---|---|---|
| A cut unread | Removes background model load | Removes per-repo work | Neutral | It removes cost with no measured benefit lost |
| B hierarchical summaries | Background model time; must be scheduled (RQ-08) | Grows with repo; area-first | Model sentences are unverified claims | Retrieval gains in preprints; no answer-accuracy evidence |
| C verified Q&A memory | No model time (reuse only) | Small | Only verified content stored | None published for code; low risk by construction |
| D notes, ADRs, commits | None | Small | Labelled as human-written | Needed for Q7; no measurement |

## Effort

A: low (it is mostly removing timers and archiving; T-002 leaves this explicitly to the design). B: medium (deterministic roll-up is low; purpose sentences need scheduling and a staleness rule). C: low-medium. D: low-medium (sources exist: ADR ingestion, commit store, notes).

## Risks

- Cutting the brain looks like abandoning "compounding value". The honest framing: what compounds today is the index (facts, graph, history), which is deterministic and fresh; model-written layers come back only when a measurement shows they help.
- Summaries used for navigation can steer retrieval away from the right code when stale or wrong. Keep them as a ranking signal, never as evidence for a claim.

## What to measure to decide

- A **retrieval ablation** on the 82 questions: does adding file/module summaries (deterministic roll-up only; then with purpose sentences) as a narrowing stage raise the rank of the needed unit? No model synthesis needed. Not in any phase-2 task; proposed after T-008.
- **Background cost**: model-seconds spent on annotations, summaries and Q&A per indexing session on the T-007 repos (T-007 can record this if the background stages run).

## Tentative recommendation

**A now (stop and archive the unread generators: Q&A cache, the 10 unread builders, community summaries), D for Q7 and U2 (commits, ADRs, notes cited as human-written), C later as a cheap verified-answer memory, and B only as a deterministic roll-up first, with model-written summaries added only if the retrieval ablation shows a gain.** **Confidence: high** on cutting unread generation (no reader, measured cost); **medium** on the rest.
