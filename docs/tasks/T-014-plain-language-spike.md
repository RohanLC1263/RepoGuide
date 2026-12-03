# T-014: Plain-language explanation spike (can answers be simple and still correct?)

> **Note 2026-12-03 (Cowork):** also evaluate a small local grounding fact-checker (MiniCheck, EMNLP 2024, 770M parameters, https://arxiv.org/abs/2404.10774) as the faithfulness checker for paraphrased sentences the symbolic check cannot decide: run it on CPU, report agreement with the human faithfulness judgements and its speed and memory on the C2 laptop. Source: `docs/adr/ADR-006-verification-and-trust.md` addendum.

> **Note 2026-12-01 (T-010):** (1) make the reader restatement test the primary clarity (T8) measure and the readability formula a secondary signal: a 2025 study found Flesch-Kincaid and most formulas correlate poorly with human readability judgments; (2) cap the opening at 1-3 essential terms and count any other technical term as needless jargon (defining jargon did not reduce perceived difficulty in reader studies); (3) check faithfulness (T9) symbolically first (every symbol, number, file and condition in the opening must match a verified fact) and use an NLI-style checker only for paraphrased behaviour; (4) state the reader profile on the reader sheet. Source: `docs/design/research/RQ-10-plain-language-clarity.md`.

- **Phase:** Redesign phase 2 (evidence)
- **Goal metric:** a measured answer format and method that meets T8 (a non-specialist can restate the answer from its opening) and T9 (the plain opening contradicts no verified fact), on the local 7B and on a cloud model. Feeds the answer-format and model-role ADRs and use case U1 (meeting answers).
- **Recommended model:** Opus
- **No product code changes.** Scripts in `scripts/`.
- **Run after T-013** (it reuses that task's provider setup and path-stripping).

## Rules
- Public repos only (diskcache, ws, tinydb; never agenda, never CraftConnect). Strip local paths before any cloud call, as in T-013. API key from `NVIDIA_API_KEY`, never printed or stored.
- Explicit paths for git add; no push; stale-lock check; `git --no-optional-locks`.

## Part 0: pre-register
`docs/design/research/T-014_PREREGISTRATION.md`, frozen before any generation:
1. **Question sample:** 30 questions with known-correct answers from the stage-2 and benchmark dev sets, spread over classes (locate, relations, values, conditions, flow, explain, changes if any).
2. **Answer format to test:** (a) a plain opening of one or two sentences that answers the question in simple human language while **keeping the important technical terms** (the function or component name, the concept) and explaining each in everyday words the first time it appears; needless jargon is dropped; (b) a "details" part; (c) code locations (file:line). Also a "say it aloud" variant for meetings (U1): one sentence.
3. **Methods to compare:** (i) the 7B writes the plain opening from the evidence; (ii) the 7B writes the plain opening from verified facts only (for structured questions, the deterministic answer from `scripts/graph_only_answers.js` style output); (iii) the same two with the cloud code model from T-013.
4. **Measures:** a readability score computed by a script (state which formula); **essential-term retention** (for each question, pre-register the 1 to 3 technical terms a correct answer must keep, such as the function name or the concept, and check each opening keeps them); **unexplained-term count** (technical terms in the opening with no everyday explanation, from a defined lexicon); needless-jargon count; faithfulness (T9): each plain opening checked against the verified facts, by a script where possible and a human for the rest; clarity (T8): a pre-registered rubric for a reader who does not know the code. If no non-specialist readers are available in the session, prepare a short reader sheet for the owner to give to two or three non-programmers, and report the script measures now and the human measure later.
5. Predictions and the refutation condition.

## Part 1: generate and measure
Generate all variants once. Retain outputs under `eval_data/runs/2026-11_plain_language/` (gitignored; gzipped copy outside the repo). Report per method and class, with denominators: readability, jargon count, faithfulness failures (with examples, the most important result), and the human clarity results if available. Note every case where simplifying changed the meaning (dropped a condition, turned "sometimes" into "always", named the wrong component).

## Part 2: recommendation
The answer format and generation method to adopt (for example: deterministic facts first, then the model phrases them plainly, then a faithfulness check), the prompt wording, how it should look in the chat panel, and the open risks. Say plainly if the 7B cannot simplify faithfully and the cloud model can, or neither.

## Output and Definition of Done
- `docs/design/research/T-014_PLAIN_LANGUAGE_SPIKE.md`, preregistration, the reader sheet, scripts, a small scores JSON under `eval_data/benchmark_stage2/plain_language_2026-11/` (new folder).
- Report `docs/tasks/T-014-plain-language-spike.report.md`; `docs/BUILD_LOG.md` line; ledger rows for new findings.
- Nothing under `src/` changed. One commit with explicit paths: `docs: T-014 plain-language spike`. Then `git status --short`.
