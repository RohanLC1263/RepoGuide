# RQ-10 Explaining code with clarity, keeping the important terms

**Task:** T-010 Part B. **Date:** 2026-12-01. **Feeds:** D10 (answer format), D5. **Requirements:** T8 (a non-specialist can restate the answer from its opening; essential terms kept and explained), T9 (the plain opening contradicts no verified fact), U1, principle 0, risk R5.

**Labels:** [peer], [docs], [pract], [mkt] as in RQ-01.

## Problem

Today's prompt has one clarity sentence and no answer format (`evidencePrompt.ts:150`) [source]. The five examples in `REQUIREMENTS_GAP_MATRIX.md` A3 show the main clarity failures are the product's own framing: caveats first and in internal words, withheld answers that give nothing usable, "evidence does not determine" where the plain answer is "it doesn't exist", unverified text appended. T8 and T9 ask for the opposite: a plain opening first, the important terms kept and explained once, and nothing in the simple version that the facts contradict. R5 names the danger: simplification quietly changes meaning ("never" becomes "rarely", a condition is dropped, the searchable name is lost).

## Options

**A. Layered answer with a templated opening for structured classes.** For Q1-Q4, Q8, Q9, the opening sentence is generated from the deterministic result by a template (an invented illustration, not a real lookup: "The retry timer waits twice as long after each failed try — that pattern is called exponential backoff. The wait never goes above 120 seconds (`DEFAULT_BACKOFF_MAX`, `<file>:<line>`)."); the model optionally smooths wording; a checker compares the opening with the facts. Then "Details" (steps, conditions, unresolved parts), then "Where in the code" (file:line list), then caveats in user words.

**B. Model-written plain opening from verified facts, then a faithfulness check.** The model writes one or two plain sentences from the fact list and a term list; a checker verifies every symbol, number and condition in the opening appears in the facts and every essential term is present.

**C. Model writes the whole answer in plain language from raw evidence.** Prompt-only change (style rules, examples).

**D. Glossary-style term support.** Terms in the answer get a short everyday definition, inline the first time or on hover, from a per-repo lexicon (symbol docstrings, identifier splitting, a small curated concept list such as "backoff", "debounce", "idempotent").

## Published evidence

- **Readability formulas are weak measures.** A 2025 study compared eight readability metrics with human judgments: most, including Flesch-Kincaid grade level (the most used one in plain-language summarisation papers), correlated poorly; language-model judges did better and captured background knowledge. [peer, preprint] https://arxiv.org/abs/2508.19221. Plain-language practice (ISO 24495-1:2023, as summarised by the Government of Canada) has moved from formulas to "can readers find, understand and use it". [docs] https://www.noslangues-ourlanguages.gc.ca/en/blogue-blog/readability-formulas-eng. Reading: use a formula only as a secondary signal (T-014 already lists one); the primary T8 measure must be readers restating the answer.
- **Simpler text loses facts.** FactPICO (ACL 2024): LLM plain-language summaries of medical trials showed a trade-off between simplicity and factuality, more added non-factual content, and existing automatic metrics correlated poorly with experts. [peer] https://aclanthology.org/2024.acl-long.459. FaReBio (Findings of EMNLP 2024): more abstractive summaries were less faithful. [peer] https://aclanthology.org/2024.findings-emnlp.578. This is R5, measured in another domain.
- **Automatic faithfulness checkers** (SummaC, AlignScore) work at summary or sentence level with NLI-style models; AlignScore reports ~88.6 AUC on the SummaC benchmark (its own paper); they do not show which span is wrong. [peer] https://arxiv.org/abs/2305.16739. For code facts, a symbolic check (every symbol, number, file and condition in the opening must match a verified fact) is stricter and cheaper than an NLI model; NLI is a fallback for paraphrased behaviour claims.
- **Defining jargon is not enough on its own.** In an online experiment with ~650 readers, giving definitions of jargon did not reduce how hard people found the text; the presence of jargon itself lowered engagement. [peer, reported by the authors' university] https://news.osu.edu/the-use-of-jargon-kills-peoples-interest-in-science-politics/. On-demand definitions (ScholarPhi tooltips) helped researchers read papers, but readers were reluctant to look terms up. [peer] https://arxiv.org/abs/2009.14237. Personalised jargon detection is feasible (NAACL 2024, 10k term-familiarity annotations). [peer] https://aclanthology.org/2024.naacl-long.255. Reading: keep only the terms the reader needs (the searchable name and the one concept), explain each in a short clause, and push the rest into details.
- **LLM code explanations for learners:** CS1 students rated LLM explanations as more accurate and easier to understand than peers' (Leinonen et al., ITiCSE 2023) [peer] https://arxiv.org/abs/2304.03938; other studies report verbosity and lower readability for novices [peer]. Evidence is small-sample, single-course.
- **Human evaluation:** the FactPICO and FaReBio designs (domain experts annotate each sentence against the source) and the restatement test in T8 are the practical protocols; crowdsourced understandability studies of LLM plain-language summaries exist (arXiv 2505.10409). [peer, preprint]

## Fit with constraints

| | 7B (C3) | T9 faithfulness | T8 clarity | U1 (say it aloud) |
|---|---|---|---|---|
| A templated opening | No model needed | By construction for the facts; check any smoothing | Template wording can be stiff | Best: deterministic, fast |
| B model opening + check | Feasible: a short rewrite of given facts | Checkable symbolically | Better wording | Good if fast |
| C prompt-only | Uses the 7B for everything | Unchecked; R5 risk is the measured failure in other domains | Unknown | Risky |
| D term lexicon | No model for definitions from docstrings; curated list for concepts | Definitions are claims too: from docstrings or a curated list only | Helps only if few terms | Neutral |

## Effort

A: low-medium once answerers exist. B: medium (the checker is the work). D: medium (lexicon building; deciding the 1-3 essential terms per answer: the subject symbol, the concept name, the file).

## Risks

- A template that always names the symbol and file may read as jargon to a non-programmer; the opening should name the thing in words first and the symbol second ("the retry timer (`Retry.sleep`)").
- The checker may block good paraphrases; measure its false-block rate like the gate's (T5).
- "Non-specialist" is undefined for code: a product manager and a new developer need different openings. T-014's reader sheet should state the reader profile.

## What to measure to decide

**T-014** is the measurement. Proposed refinements (dated note added to T-014): make the reader restatement test the primary T8 measure and the readability formula secondary (with the 2025 evidence as the reason); cap the opening at 1-3 technical terms and count terms beyond the essential set as "needless jargon"; for faithfulness use the symbolic check first and an NLI checker only for paraphrased behaviour; record each opening's reader profile.

## Tentative recommendation

**A for structured classes and B for open ones, plus a small D**: layered answers (plain opening → details → code locations → caveats in user words), the opening built from verified facts, the 1-3 essential terms kept and each explained in a short clause, a symbolic faithfulness check on every opening, and no appended unverified sections. **Confidence: medium-high** on the format (it follows directly from A3 and the medical-domain evidence); the 7B's ability to write B-style openings faithfully is **unknown** until T-014.
