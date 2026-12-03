# ADR-012 Evaluation and published accuracy (section 5b)

**Status:** Proposed (2026-12-03). **Task:** T-011. **Requirements:** section 2 (T1-T9 on frozen, pre-registered sets with a sealed part, reported for local and cloud), section 5b (public accuracy page; no accuracy claim without it), principle 7; risks R2, R5; ledger #83, #104.

## Summary for the owner

RepoGuide will publish a page that says how accurate it is, how that was measured, on how many questions, with honest ranges (for example "47 of 54, 74% to 93%"), separately for the local model and any cloud setup we recommend. No accuracy claim may appear anywhere (README, marketplace, posts) unless this page supports it. The measurement uses fixed question sets written before the run, keeps one repository sealed so we cannot tune on it, keeps every run's evidence so anyone can replay it, and has a second person grade a sample so we can report how often two graders agree. The first release adds three sets: change briefings, claims for the fact-checker, and structured questions with enough per class to give useful ranges. Real questions from the "clueless log" are used to check that we test the right kinds of questions; they are not published because they come from private work.

## Context

- **Existing practice** [verified-live, ledger #83]: the frozen benchmark (54 questions, 3 repos, agenda sealed; BENCH) and the stage-2 set (28 questions; S2) retain prompts, packets, drafts, check outcomes and final text under `eval_data/runs/` and are replayable (`scripts/replay_prompt_from_run.js`, `scripts/run_benchmark.js`); Wilson intervals; pre-registration files; one adjudicator.
- **Scorer limits** [ledger #104]: the strict mechanical scorer agrees with humans on 9 of 28 / 6 of 28 7B drafts; symbol-only on 23 / 19; strict is meaningful only for deterministic answers.
- **Research** [research, RQ-13]: SWE-QA (720 questions, 15 Python repos), CoReQA, CodeRepoQA, Loc-Bench; common practice reports per-category accuracy without intervals or sealed splits; ours is stronger; add a second adjudicator with kappa; ownership questions frequent (Ko et al., ICSE 2007).
- **Validation with people** (REQUIREMENTS section 9, 2026-12-01): clueless log (at least 4 weeks) and 5 interviews.

## Options considered

| | Option | Verdict |
|---|---|---|
| A | External benchmark as the primary measure (SWE-QA slice) | Comparable, but Python-only, fuzzy references, likely in cloud models' training data |
| B | Grow our own pre-registered sets as primary; external slice as secondary | Exact rubric, sealed share, covers U2/U4 which no external set does |
| C | LLM-judge scoring | Cheap; breaks comparability with the hand rubric; allowed only as a secondary column |

## Decision

**B, with A as a secondary comparison after the first release.**

### 1. Sets

| Set | Content | Status | Used for |
|---|---|---|---|
| S0 Frozen benchmark | 54 questions, 3 repos, agenda sealed | Exists; frozen | T1-T7 trend; never edited |
| S1 Stage-2 | 28 call-graph questions | Exists | Q2 answerer regression |
| S2 Structured per class (new) | At least 20 questions per class Q1, Q2, Q3, Q4, Q8, Q9 on the 3 public dev repos plus one new public repo held out; one third sealed | To write | T1, T2, T3, T6, P1 with useful intervals |
| S3 Open questions (new) | 30 Q5/Q6/Q7 questions, same repos | To write | T4, T7, T8, T9 |
| S4 Change briefings (new) | 10 real multi-file commits + 5 working-tree snapshots from public repos, hand-made change lists | To write (the briefing spike) | U2: mapping accuracy, contradictions (T9), reader test (T8) |
| S5 Claims for the checker (new) | At least 100 claims (half true, half false) taken from real assistant answers about the public repos, each labelled by hand | To write | U4: `check_claims` thresholds (ADR-010) |
| S6 Clueless-log-derived (private) | The owner's logged real questions (at least 4 weeks) | Collecting | Taxonomy coverage and question mix only; aggregate counts published, never the questions |
| S7 External (after the first release) | 50 SWE-QA questions on 2-3 repos, our rubric | Later | Comparability |

Rules for every set: pre-registered (questions, ground truth, scorer, predictions, refutation condition) before any run; one sealed repo or share that no development looks at; every run retains its artifacts (prompts, packets, computed results, check reports, final text) under `eval_data/runs/<date>_<set>/`; local paths stripped.

### 2. Scoring and adjudication

- Deterministic answers: strict mechanical scorer (symbol + file:line) plus human review of every disagreement.
- Model-written answers: the frozen rubric (CORRECT / PARTLY / WRONG / ABSTAINED) by hand, plus per-sentence check verdicts audited.
- **Second adjudicator:** independently grades a random sample of at least 50 answers (or 30% of a set, whichever is larger) per published set; Cohen's kappa reported; disagreements resolved and the resolution rule published.

### 3. The public accuracy page

Content, per release: what was measured and how (link to the pre-registrations); set sizes; per model setup (local 7B as shipped; each cloud setup we name): T1 structured accuracy, T2 false claims, T3 honest "cannot determine" rate, T6 share of "Checked against your code" answers that are correct, T7 overall, T8/T9 clarity and faithfulness, U2 and U4 numbers; Wilson 95% intervals; date, RepoGuide version, model names and versions; adjudicator agreement; **what was not measured** (languages, repo sizes, question kinds); known failure kinds with ledger references.

### 4. What may be claimed

- Only numbers that appear on the current page, with their denominator, interval and setup.
- "Checked against your code" may be used as a product label only with ADR-006's definition linked; the headline "every claim checked" may be used only if T4 (every code-naming claim checked or labelled) is measured at 100% on S3 (owner question on wording).
- No "best", "most accurate" or comparison with another product without a measured comparison on the same set.
- No accuracy claim for Java, repositories larger than those measured, or cloud providers not on the page.

## Consequences

**Good.** Claims are defensible and reproducible; sets cover the first-release features, not just Q&A; the sealed share protects against tuning.
**Bad.** Writing S2-S5 is real work (about 270 hand-labelled items); a second adjudicator needs a person; the page will show weaknesses publicly (intended).

## Conditions and measurements

- No planned measurement changes this ADR. T-008 and T-013 add columns (coverage ceiling, cloud accuracy) to the first page.
- If no second adjudicator is available by the first release, the page says so and publishes single-adjudicator numbers labelled as such (owner question).

## Migration notes

- **Changed:** `scripts/run_benchmark.js` and the scorers gain the computed-answer and check-report outputs; `docs/ACCURACY_EVALUATION_METHODOLOGY.md` updated to this ADR.
- **New:** `eval_data/benchmark_fr/` (S2-S5 pre-registrations, questions, ground truth), the page source (`docs/accuracy/` or the project site; location decided with the README changes).
- **Kept:** S0, S1 unchanged; retained-artifact practice; Wilson intervals.
