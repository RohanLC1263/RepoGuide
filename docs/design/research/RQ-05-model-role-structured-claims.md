# RQ-05 The model's role and structured claims

**Task:** T-010 Part B. **Date:** 2026-12-01. **Feeds:** D5 (model role), D6 (trust). **Requirements:** T2, T4, T6, T9, Q5-Q7; principles 2 and 3.

**Labels:** [peer], [docs], [pract], [mkt] as in RQ-01.

## Problem

The model writes free prose; the gate then pattern-matches claims in that prose (numbers, quotes, fences, "A calls B" shapes). The gate's reason matched the real error in 7 of 29 wrong drafts and it withheld or caveated 7 of 22 correct ones (BENCH); check 6c2 cannot parse the call claims stage-2 answers make (#98); the model almost never emits citation ids (#82). T4 needs every code-naming claim labelled verified or unverified, and T2 needs zero false claims on structured questions. The question is what the model should be asked to produce so its claims can be checked mechanically, and whether a 7B can produce it.

## Options

**A. Model phrases verified facts only (structured questions).** The deterministic answerer (RQ-01) produces the facts; the model rewrites them in plain words; a checker confirms the rewrite introduces no new code-naming claim and drops no required fact (T9). For open questions the model still writes freely, and the gate labels what it can.

**B. Claims-first generation (schema-constrained).** The model emits JSON: a list of claims, each with a type (defined_in, calls, value_of, condition, behaviour), subject, object, file, line, evidence id and a verbatim quote, plus a one-sentence plain claim. Each claim is verified mechanically by type; the answer is rendered from verified claims, with unverified ones in a separate section.

**C. Prose first, then extract claims.** The model writes prose; a second pass (a model call or rules) extracts atomic claims; each is verified (the FActScore pattern).

**D. Self-verification (Chain-of-Verification).** The model drafts, plans verification questions, answers them independently, and revises.

**E. Monitor-guided decoding.** During generation, a monitor queries static analysis at trigger points (for example after `.`), masking tokens so the model can only name real identifiers.

## Published evidence

- **Ollama structured outputs:** the `format` field accepts a JSON schema; the OpenAI-compatible endpoint accepts `response_format` with `json_schema`. [docs] https://docs.ollama.com/capabilities/structured-outputs. Whether the schema is enforced by grammar-constrained decoding in all versions is stated by blogs, not by the docs page I read. [pract]
- **Constrained decoding quality:** JSONSchemaBench (10k real schemas; Guidance, Outlines, llama.cpp, XGrammar, OpenAI, Gemini) found frameworks differ twofold in schema coverage and that constrained decoding **improved** downstream task scores by up to 4%. [peer] https://arxiv.org/abs/2501.10868. XGrammar reports up to 3x lower JSON-schema overhead than the best baseline (its own benchmark). [peer] https://arxiv.org/abs/2411.15100
- **But format restrictions can hurt reasoning:** "Let Me Speak Freely?" (Tam et al., EMNLP 2024 Industry) found JSON mode and strict format instructions reduced reasoning accuracy, more so the stricter the format, while helping classification; a two-step "answer in natural language, then convert to the format" recovered much of it. [peer] https://aclanthology.org/2024.emnlp-industry.91. Reading: put a reasoning/quote field before each value, or use option C's two-step shape. The two findings are compatible: constraints help well-specified extraction and can hurt open reasoning.
- **Claims-level factuality:** FActScore splits long text into atomic facts and checks each against a source; its automatic estimator had < 2% error with a strong model. [peer] https://arxiv.org/abs/2305.14251. A later pipeline used GPT-3.5 to extract claims and a 7B model to verify them (arXiv 2311.08401). [peer] Reading: verification by a small model is plausible; claim **extraction** by a 7B is not established.
- **Self-verification:** CoVe reduced hallucinations on list questions and long-form text; the factored variant (verification answered without seeing the draft) works better; the authors note the gain is bounded by the model's own knowledge. [peer] https://aclanthology.org/2024.findings-acl.212. Huang et al. (ICLR 2024) found models cannot reliably self-correct reasoning without external feedback, and often get worse. [peer] https://arxiv.org/abs/2310.01798. Our own same-model re-ask caught 0 of 14 (#29, Declined). [ledger] Reading: self-verification is not a substitute for checking against the index.
- **Monitor-guided decoding** (Agrawal et al., NeurIPS 2023): static analysis masks invalid identifiers during decoding; SantaCoder-1.1B with the monitor beat text-davinci-003 on compilation rate and identifier match for Java method completion. [peer] https://papers.nips.cc/paper_files/paper/2023/hash/662b1774ba8845fc1fa3d1fc0177ceeb-Abstract-Conference.html. Code: `microsoft/monitors4codegen`. It needs token-level control of decoding, which Ollama's HTTP API does not expose (schema constraints are the closest available hook).

## Fit with our constraints

| | 7B local (C3) | Cloud (C3) | T2/T4 | Latency (P2) |
|---|---|---|---|---|
| A phrase verified facts | Easy task for a 7B | Same | T2 by construction for the facts; T9 check needed | Short prompt, short output |
| B claims-first JSON | Unknown: schema adherence, invented ids, quote fidelity (T-009) | Likely good | Strong if the 7B can do it | Similar to prose |
| C prose then extract | Two calls; 7B extraction unproven | Good | Good | Two calls |
| D CoVe | Several calls; weak on a 7B (#29) | Better | Weak alone | 3-4x calls |
| E monitor-guided | Not possible through Ollama's API | No | Identifier-level only | — |

## Effort

A: low-medium once answerers exist. B: medium (schema, verifier per claim type, renderer; T-009 builds the verifier as a spike). C: medium. D: low to build, high runtime cost. E: high (needs our own decoding loop, e.g. llama.cpp bindings).

## Risks

- B on a 7B may produce valid JSON with wrong ids or paraphrased "verbatim" quotes; the renderer must treat those as unverified, which may leave little verified content on open questions.
- A rewrite in plain words can still change meaning (R5); the faithfulness check (RQ-10) is part of A, not optional.
- Two output formats (structured for some classes, prose for others) mean two rendering paths; keep one renderer that takes claims plus prose sections.

## What to measure to decide

- **T-009** measures B on the 7B (JSON validity, verifiability, verification accuracy, catch rate on known-wrong drafts). Proposed refinement (dated note added to T-009): add a third arm with the two-step shape (prose, then the same model converts its own prose to the claim schema), because the format-restriction literature predicts the one-step JSON arm may lose accuracy on Q5/Q6.
- **T-014** measures A's plain-language rewrite and its faithfulness.
- **T-013** shows whether a cloud model makes B viable even if the 7B cannot.

## Tentative recommendation

**A for structured classes (the model phrases facts it did not compute), and B or C for open classes depending on T-009**, always verified against the index, never by the model checking itself. Drop D as a trust mechanism; set E aside (no decoding hook in Ollama). **Confidence: high** for A on structured classes; **low** for B on the 7B until T-009 reports.
