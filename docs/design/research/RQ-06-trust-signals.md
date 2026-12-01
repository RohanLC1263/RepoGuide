# RQ-06 Trust signals that separate right from wrong

**Task:** T-010 Part B. **Date:** 2026-12-01. **Feeds:** D6 (trust). **Requirements:** T3, T4, T5, T6 ("verified" answers ≥ 95% correct), U1; principles 3 and 4.

**Labels:** [peer], [docs], [pract], [mkt] as in RQ-01.

## Problem

The badge is `high` when at least 3 gate checks applied and none flagged (`queryDispatcher.ts:224, 271-302`) [source]. Two of those checks (6d evidence volume, 5 fallback chain) apply almost always and almost never flag, so `high` often rests on one substantive check (#78). Measured on the frozen benchmark, `high` was right 10 of 16 times (63%); wrong or partly wrong delivered answers carried `high` 6 of 19 times against 10 of 17 for correct ones, with overlapping intervals (BENCH, #78). A re-weighting of the existing checks on 30 labelled answers met no pre-set bar (#78). The checks see surface errors (numbers, quotes, fences), not reasoning errors, which are most of the failures (16 of 29 misreads, BENCH). U1 makes this critical: a wrong answer said aloud in a meeting is worse than none.

## Options

**A. Confidence from what was verified (claim coverage).** The label describes the answer's claims, not the gate's activity: "verified" only if every code-naming claim was checked against the index and passed, and the answer came from a deterministic answerer or claims-first output; "partly verified" with a count ("3 of 4 statements checked"); "not verified" otherwise. The label is per claim in the detail view (T4) and summarised in the opening.

**B. Model-reported confidence.** Ask the model how sure it is (verbalised) or measure agreement across samples (self-consistency).

**C. Calibrated abstention.** Learn a threshold on some score from labelled data so that, among answered questions, the error rate stays below a target; abstain otherwise (conformal / selective prediction).

**D. Typed abstention messages.** Replace the generic "could not verify" with distinct, honest states: "not in the code" (searched the whole index, no match), "not indexed yet" (C4), "cannot be determined statically" (dynamic dispatch, callbacks, configuration), "found but not verified".

## Published evidence

- **Verbalised confidence is overconfident.** Xiong et al. (ICLR 2024) compared verbalised, consistency-based and hybrid confidence across five task types: models tend to be overconfident when stating confidence; consistency-based methods mostly do better; prompting gains shrink with model scale. [peer] https://arxiv.org/abs/2306.13063
- **Selective prediction with guarantees.** Mohri and Hashimoto (ICML 2024) make outputs less specific until a conformal guarantee holds (80-90% correctness while keeping most content). [peer] https://proceedings.mlr.press/v235/mohri24a.html. Conformal abstention with self-consistency gives hallucination-rate guarantees (Abbasi Yadkori et al., 2024). [peer] https://arxiv.org/abs/2405.01563. Both need a calibration set drawn from the same distribution and several samples per question.
- **Self-correction without external feedback does not work reliably** (Huang et al., ICLR 2024) [peer] https://arxiv.org/abs/2310.01798, and our same-model re-ask caught 0 of 14 (#29). [ledger]
- **Our own:** graph-only answers had 0 false claims on 28 questions (GO); every graph-only miss was a partial or misdirected answer that a status field could flag (#102, #103). [verified-live] The current badge's failure is measured (#78). [ledger]

## Fit with our constraints

| | C2/C3 (7B) | C7 determinism | T6 | Effort |
|---|---|---|---|---|
| A verified-claim coverage | No extra model calls | Deterministic | Directly what T6 measures | Medium; depends on D5 |
| B verbalised / self-consistency | Self-consistency needs several samples at temperature > 0 | Breaks C7 unless seeds fixed | Weak evidence for 7B | Low to build, high runtime |
| C conformal abstention | Needs a calibration set per repo/model; several samples | Breaks C7 | Statistical, not per-claim | High |
| D typed abstention | No model | Deterministic | Supports T3 | Low-medium |

## Effort

A: medium (needs claim structure from RQ-05; for deterministic answers it is immediate). D: low-medium (an index-wide existence search, the "not indexed" state from RQ-03, and the "dynamic" reasons the answerers already know: unresolved sites, callbacks). B and C: not worth it at our scale of labelled data (tens of answers per repo).

## Risks

- A label that says "verified" on a deterministic answer is only as good as the index: a graph precision of 95% means 1 in 20 edges could still be wrong. T6's 95% bar matches GP's post-fix precision, which leaves no margin; show unresolved and lower-confidence edges separately (rule 10 already asks the model to).
- Users stop reading labels if every answer has one. Keep the opening label short ("Checked against the code" / "Partly checked" / "Not checked: explanation") and the per-claim detail one click away.

## What does #78 imply?

1. Counting checks is the wrong unit; the unit should be claims, and a check only counts if it verified a claim the answer makes.
2. Checks that cannot fail (6d, 5) must not contribute to confidence.
3. No re-weighting of today's checks reached the bar, because they do not see reasoning errors. Only an answer whose claims came from the index (A) or were each verified (RQ-05 B/C) can carry "verified" honestly.

## What to measure to decide

- **T-009**: precision of VERIFIED claims (the share that is actually correct) is the direct T6 measurement for claims-first.
- **GO-style deterministic answers on all structured classes**: the share of answers whose status is "complete" that are correct (expected near graph precision).
- A badge-vs-correctness table must be in every future benchmark report, against hand labels, not a heuristic composite (#78's warning about #49).

## Tentative recommendation

**A + D.** Replace the badge with a label derived from verified-claim coverage, and replace generic withholding with typed abstention states. Do not use model-reported confidence, self-consistency or conformal methods for the product label. **Confidence: high** that A+D is the right shape; **medium** that it reaches T6 ≥ 95% (bounded by index precision).
