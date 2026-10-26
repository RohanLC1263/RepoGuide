# Turning RepoGuide into a Research Project: Publication Plan

**Status:** planning draft, 2026-09-11. Not started. Written while the RAGAS scoring run
(NVIDIA judge, both repos) is in flight — several items below depend on its output.

## 1. What's actually publishable here (and what isn't yet)

RepoGuide is not, on its own, a research contribution — "a VS Code extension that does RAG
over your repo" has no venue. What *is* unusual and worth writing up is the by-product of how
this project has been built: months of adversarially-probed, live-verified failure-mode data
(`LIMITATIONS.md`, the `docs/engineering-log/` reports) plus a real evidence-verification
mechanism (`AnswerGate` — numeric cross-checks, relation-claim verification, fence/quote
attribution) that has measured precision/recall against real fabrications, not synthetic ones.
Most academic work in this space either uses small synthetic hallucination benchmarks or
evaluates a model in isolation, not a deployed grounding pipeline against real adversarial
probes on real (one public, one private) repositories over time.

**Recommended framing:** not "RepoGuide the product," but *an empirical study of grounding and
hallucination-mitigation for repository-level code QA*, using RepoGuide's pipeline as the
system under study. Two things get published, not one:
1. A **mechanism paper**: does AnswerGate's evidence-verification layer measurably catch
   fabrications, and what's its false-positive/false-negative rate?
2. A **failure taxonomy**: where do small-model-tier code LLMs still fail even with grounding
   (branch-logic inversion, plausible-structure padding), backed by the model-replay and
   identifier-neutralization experiments already run.

Combined, this is a standard empirical-SE paper shape: motivation → system → evaluation →
limitations → discussion. That's a stronger, more honest story than either half alone.

## 2. Close related work (read in full before drafting — not just cited by title)

Two papers found are close enough to require explicit differentiation, not just a citation:

- **"Beyond Code Snippets: Benchmarking LLMs on Repository-Level Question Answering"**
  (arXiv 2603.26567) — evaluates LLM-only vs LLM+File-RAG vs LLM+File-RAG+Graph-RAG on
  repo-level QA. Overlaps directly with the evaluation-harness question-type taxonomy here.
  Differentiate on: their work benchmarks *retrieval configurations*; this work benchmarks a
  *verification layer* sitting downstream of retrieval, and reports what it catches.
- **"Beyond Document Grounding: Span-Level Hallucination Detection over Code, Tool Output, and
  Documents"** (arXiv 2607.00895) — span-level hallucination detection across code, tool
  output, and documents, best model a fine-tuned detector. Overlaps directly with
  `AnswerGate`'s fence/quote/relation verification. Differentiate on: their detector is a
  separate trained model; AnswerGate is deterministic/rule-based verification against the
  actual retrieved source (file re-read, AST-derived numeric facts, graph structure) — cheaper,
  fully explainable, no training data needed, but narrower in what claim types it can check.
  This contrast (learned detector vs. grounded deterministic verifier) is itself worth a
  paragraph in the paper — it's a real trade-off, not just a difference to disclose.

Also worth citing as context rather than direct competitors: RAGAS itself (the metric
framework already used here), SWE-bench and CrossCodeEval (repo-level code benchmarks, code
generation rather than QA), and the general RAG-faithfulness benchmarking literature
(FaithJudge / evolving leaderboards paper) for how faithfulness scoring is normally validated.

**Action:** read both close papers fully, pull their exact evaluation numbers and question
counts, and write a half-page differentiation note before drafting starts — reviewers will ask
"how is this different from X" and a title-only citation won't survive that.

## 3. Gaps between current state and a submittable paper

Rated by what's blocking vs. what strengthens:

**Blocking (paper cannot honestly claim results without these):**
- The RAGAS scaled run (both repos, NVIDIA judge, 50-100 questions each) has to actually
  finish and produce a clean (<5% NaN) result — currently running. The old 22-question pilot's
  `0.000 factual_correctness` is known-stale and must not appear anywhere near a paper draft.
- **A labeled fabrication/gate-precision dataset does not exist yet.** `LIMITATIONS.md` §2.1/
  §2.2 report gate catches qualitatively ("10 of 10 fabricated claims flagged" on one recorded
  answer) but there is no held-out set of N known-fabricated + M known-correct answers with a
  reported precision/recall/F1 for AnswerGate as a classifier. This is the single most valuable
  number the paper can report and it has to be built from scratch — likely from the existing
  adversarial probes (`adv-hot-3` and siblings) plus new ones, scored by hand against real
  source, not by RepoGuide itself.
- **No baseline/ablation exists.** Every current number is RepoGuide-with-gate on
  RepoGuide-with-retrieval. A reviewer's first question is "compared to what?" Minimum viable
  ablation: same golden questions, same retrieval, gate disabled — cheap, since the flag
  already exists in the pipeline. Stronger: also run naive single-shot (no RAG at all) as a
  floor. Comparing against a *different* tool (Cursor, Copilot Chat, Sourcegraph Cody) would be
  the strongest external validity signal but is optional/stretch given one-person bandwidth.
- **Single point-estimates, no variance.** `docs/engineering-log/` already documents real
  session-to-session non-determinism (same question, different `IntentType` classification
  across runs). A paper reporting one run's RAGAS score with no repeated-run variance will not
  survive review. Needs 3-5 repeats per question on a subsample, reported with spread.
- **Automated scoring itself is unvalidated against humans.** `evaluation-harness.md` discloses
  `provenanceAccuracy` is "a regex-based heuristic approximating a genuinely qualitative
  judgment." A paper leaning on this metric needs a small human-annotated subsample (even
  20-30 questions, 2 raters) with agreement reported (Cohen's kappa or similar) against the
  automated scorer — otherwise the metric itself is an unvalidated instrument.

**Strengthens but not blocking:**
- A third repo, ideally a non-JS/Python language, for generalization — §2.6 already discloses
  Ruby/PHP/Swift degrade to plain-text chunking, so claiming language-agnostic results needs at
  least one repo outside the two currently used.
- Releasing the axios golden set + harness as an open benchmark artifact alongside the paper
  (CraftConnect stays private — see §5).

## 4. Venue options, with real dates (checked today, 2026-09-11)

| Venue | Fit | Deadline | Read |
|---|---|---|---|
| **arXiv preprint** | Best first move regardless of anything else below — no bar, no deadline, establishes priority, citable immediately, doesn't preclude any later venue. | Anytime | [arxiv.org](https://arxiv.org) |
| **ICSE 2027 SEIP / Tool Demo** | Good fit — industry-practice framing, tolerant of single-author/non-academic submissions, shorter paper length. Aligns well with "here's a real evidence-verification mechanism and what it measurably catches." | **Oct 23, 2026** | [conf.researchr.org/track/icse-2027/icse-2027-seip](https://conf.researchr.org/track/icse-2027/icse-2027-seip), [.../icse-2027-demonstrations](https://conf.researchr.org/track/icse-2027/icse-2027-demonstrations) |
| **FSE 2027 research track** | Highest bar (double-blind, needs strong baselines/stats) — realistically not reachable in 3 weeks from today. Worth targeting for a *later*, more mature version of this work, not this cycle. | Oct 2, 2026 | [getpaperpilot.com/deadlines/fse-2027](https://www.getpaperpilot.com/deadlines/fse-2027.html) |
| **ICSE 2027 full research track** | Already closed for 2027 (June 30, 2026 deadline passed). Note for the *next* cycle. | passed | [conf.researchr.org/dates/icse-2027](https://conf.researchr.org/dates/icse-2027) |
| **DL4C workshop** (Deep Learning for Code — ICLR/NeurIPS/ICML rotating) | Best topical fit of any workshop (4 prior editions specifically on this exact area), lower bar than a full conference track, real peer review. 2026 edition (ICML, Seoul) deadline already passed (May 19, 2026). Next edition's venue/CFP not yet announced. | watch [dl4c.github.io](https://dl4c.github.io/) | — |

**Recommendation:** arXiv first, unconditionally — it's a strict superset of value and has no
opportunity cost. Then aim for ICSE 2027 SEIP/Tool-Demo (Oct 23) as the realistic conference
target, scoped to what §3's blocking items can actually deliver in ~6 weeks; treat FSE 2027 and
a future DL4C edition as aspirational stretch targets for a more mature follow-up version
rather than this cycle's plan. Six weeks is tight for a short paper if the blocking items in
§3 start now, in parallel with the current RAGAS run — it is not tight enough to also add a
baseline comparison against a third-party tool; that should be explicitly scoped out for this
cycle, not attempted and rushed.

## 5. Reproducibility and data-release plan

- **axios** (public repo): golden question set, harness code, RAGAS scores, gate
  precision/recall dataset can all be released openly alongside the paper — no confidentiality
  issue.
- **CraftConnect** (private/proprietary repo): source cannot be published. Options, in order of
  preference: (a) report CraftConnect numbers as a private validation set, explicitly labeled
  non-reproducible by external readers, with axios as the fully-open half of the evaluation;
  (b) if Rohan is willing, get explicit sign-off to release a redacted/anonymized version of
  just the golden questions (not the source) for partial reproducibility; (c) drop CraftConnect
  from the paper entirely and add a second *public* repo instead, trading proprietary-signal
  realism for full reproducibility. Recommend (a) — CraftConnect's realism (a real production
  codebase family) is valuable enough to keep, as long as it's honestly labeled.
- The harness, `AnswerGate`, and gate-precision test set should live in a clearly separated,
  citable artifact (e.g. a tagged release or a dedicated `eval_data/` snapshot) rather than an
  ever-moving `main` branch, so the paper's numbers stay reproducible against a fixed commit.

## 6. Proposed paper skeleton

1. **Introduction** — the grounding/hallucination problem for repo-level code QA; framed around
   a concrete example from `LIMITATIONS.md` §1.1 (the `buildFullPath.js` branch inversion,
   reproduced live twice, six weeks apart, with a Sonnet model-replay control isolating it to
   the model rather than the evidence).
2. **System** — evidence pipeline architecture (planner → retrieval providers → evidence
   packet → synthesis → AnswerGate), with the gate's specific check families (numeric
   cross-check, file-scoped relation verification, fence/quote attribution).
3. **Evaluation** —
   a. RAGAS scores (faithfulness, context precision/recall, factual correctness) on both repos,
      with repeated-run variance and NaN-rate reported honestly.
   b. Gate precision/recall/F1 against the labeled fabrication set (the new contribution).
   c. Ablation: gate-disabled vs. gate-enabled on the same questions.
   d. Human-vs-automated scorer agreement on a subsample.
4. **Failure taxonomy** — branch-logic inversion, plausible-structure padding, the
   self-contradiction-check ceiling investigation (§1.3's negative result: the verifier shares
   the generator's plausibility bias unless identifiers are neutralized) — a genuinely
   interesting negative result worth its own subsection.
5. **Limitations** — model-tier dependence (7B local default), the still-open gate blind spots
   (§2.1's un-file-scoped relation claims), single-developer/two-repo external validity,
   CraftConnect's non-reproducibility.
6. **Related work** — the differentiation notes from §2 above.
7. **Discussion/conclusion** — deterministic grounded verification vs. learned hallucination
   detectors as a design-space axis; what generalizes beyond this specific system.

## 7. Timeline (starting now, parallel with the current eval run)

- **Now – ~1 week:** RAGAS scaled run finishes and is verified clean; read both close related
  papers in full and write the differentiation note; start scoping the labeled fabrication set
  from existing adversarial probes.
- **Week 2:** build and hand-score the gate precision/recall dataset; run the gate-disabled
  ablation on the same golden questions.
- **Week 3:** repeated-run variance pass on a subsample; human-vs-automated scorer agreement
  check.
- **Week 4:** first full draft, arXiv-ready.
- **Week 4-6:** arXiv submission (no gate to this); in parallel, decide honestly whether the
  ICSE SEIP/Tool-Demo scope (Oct 23) is realistic given what's actually in hand by week 4 — if
  not, don't force it; the arXiv version stands on its own and a conference version can follow
  later without losing anything.

## 8. Honest risks to name up front, not discover in review

- Single author, no academic co-author/affiliation — not disqualifying for arXiv, SEIP, or a
  workshop, but worth having in mind; a co-author with review experience in empirical SE would
  materially de-risk the "will this survive peer review" question if one is reachable.
- The "small local LLMs invert boolean logic sometimes" finding alone is not novel — the paper
  has to lead with the *measurement rigor and the gate mechanism's measured catch rate*, not
  with "LLMs hallucinate on code," which is already well established in the literature.
- CraftConnect's proprietary status caps how much of the evaluation is externally reproducible;
  needs to be stated plainly in a limitations/data-availability section, not glossed over.
