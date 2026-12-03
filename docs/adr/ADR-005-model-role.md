# ADR-005 The model's role: phrasing verified facts, open explanations, claims

**Status:** Proposed (2026-12-03). **Task:** T-011. **Requirements:** T2, T4, T6, T8, T9, Q5-Q7, Q10, Q11, C3, C7, P2; principles 1, 2, 3; risk R5. **Decision D5.** Conditional on T-009, T-013, T-014.

## Summary for the owner

The model stops being the thing that decides what is true about the code. It gets four narrow jobs: (1) put facts RepoGuide has already computed into plain words; (2) explain open questions ("how does this module work") from a small set of code; (3) write the plain summary of a change; (4) pick which of a few index candidates a question means. It never computes facts, never writes queries, and never checks itself (that measurably does not work). Whatever it writes is checked sentence by sentence against the index (ADR-006). Two things are still open: whether the local model may rephrase computed answers or should leave them as templates (T-014), and in what form it should write open explanations so they can be checked (T-009 tests three forms).

## Context

- **Measured:** the 7B misread structured evidence it was given (S2: right edges in 28 of 28 prompts, 12 → 13 correct); 16 of 29 benchmark errors were misreads with all needed facts present, 6 fabrications (BENCH, ledger #1). The model almost never cites evidence ids (#82). Same-model re-ask caught 0 of 14 (#29, Declined).
- **Today** [source]: one free-prose prompt with rules 1-10 (`evidencePrompt.ts:92-160`); synthesis through `streamChat` (`ollama/inferencer.ts:34-135`) at temperature 0, seed 42, 16k context, model reset before synthesis (`:18-23, 55`).
- **Research** [research, RQ-05]: schema-constrained output supported by Ollama `format` and OpenAI-compatible `response_format` (docs); constrained decoding can help extraction (JSONSchemaBench, arXiv 2501.10868) but strict formats can hurt reasoning, recovered by answer-then-format (Tam et al., EMNLP 2024 Industry); FActScore-style atomic claims checked against a source; self-correction without external feedback does not work (Huang et al., ICLR 2024); monitor-guided decoding needs decoding hooks Ollama does not expose. [research, RQ-10]: simpler text loses facts (FactPICO, FaReBio).

## Options considered

| | Option | Verdict |
|---|---|---|
| A | Model phrases computed facts only (structured classes) | Easy job for a 7B; T2 by construction for the facts; needs a faithfulness check (T9) |
| B | Claims-first JSON for open answers | Strong checking if the 7B can do it; Unknown (T-009) |
| C | Prose, then convert to claims (same model, second call) | Keeps reasoning quality; two calls; Unknown on the 7B (T-009 third arm) |
| C' | Prose, then the checker extracts claims by rules (no model) | One call; rules see only code-naming spans; always available |
| D | Self-verification (CoVe) | Declined as a trust mechanism (#29, Huang et al.) |
| E | Monitor-guided decoding | Not possible through Ollama's API |

## Decision

1. **Model tasks are typed.** Every model call is one of these, with a fixed prompt, schema and token cap, submitted through the model queue (ADR-011) to the configured provider (ADR-008):

| Task | Input | Output | Cap (proposed) | Checked by |
|---|---|---|---|---|
| `phrase_facts` | `AnswererResult` + essential terms (ADR-007) | opening (1-2 sentences) + optional details prose | 200 tokens | faithfulness check (ADR-007) + sentence checker (ADR-006) |
| `explain_open` | packed context (ADR-004) + question | per T-009 branch below | 700 tokens | sentence checker (ADR-006) |
| `summarise_change` | `ChangeFact[]` for one group (ADR-009) | 1-3 sentences per group | 150 tokens per group | change-fact checker (ADR-009) |
| `choose_candidate` | question + at most 5 index candidates | one candidate id | 10 tokens, schema enum | must be one of the ids |

2. **Structured classes (Q1-Q4, Q8, Q9): A.** The template opening (ADR-007) is always computed first and is a complete answer on its own. `phrase_facts` may replace the template wording only if it passes the faithfulness check; on failure the template is shown (never a withheld answer).
3. **Open classes (Q5 phrasing, Q6, Q7): branch on T-009** (below). Until T-009 reports, the default is **C'**: prose, then rule-based claim extraction by the checker; sentences without a checkable claim are labelled "not checked".
4. **Never:** model-written graph queries or tool calls; the model deciding whether an answer is verified; model-written definitions of terms that are shown as fact (ADR-007).
5. **Determinism (C7):** every task runs at temperature 0 with a fixed seed where the provider supports it; the provider, model and version are recorded with each answer.

## Consequences

**Good.** The model is used where it adds value (plain wording, explanation) and kept away from where it measurably fails (reading structured facts); every model output has a checker; tasks are small, so P2 improves and a smaller model may suffice.
**Bad.** Template openings can read stiffly in local mode if T-014 is negative; open answers may be mostly "not checked" if claim extraction is weak; four prompts to maintain instead of one.

## Conditions and measurements

- **T-009 (open-answer format, local 7B).** For each arm (claims-first JSON, prose-then-convert, prose-only with rule extraction): adopt the arm for Q5-Q7 in local mode if **VERIFIED claims are at least 95% correct** (Wilson lower bound at least 90%) **and** at least **60%** of the code-naming statements in the answer become checkable claims **and** answer accuracy (frozen rubric) is **not lower** than the prose draft's by more than 2 questions. If more than one arm qualifies, take the one with the higher checkable share. If none qualifies, keep C' (prose plus rule extraction, unextractable sentences "not checked").
- **T-013 (cloud).** The same rule applied to the cloud model's drafts decides the cloud profile's arm separately; if T-013 shows the cloud model is correct on **at least 15 points** more of the open-class questions than the 7B, the product describes cloud mode as "stronger explanations" (ADR-008).
- **T-014 (phrasing).** `phrase_facts` is enabled for a provider only if T-014 shows, for that provider, **0 contradictions** of verified facts on structured questions **and** essential-term retention **at least 90%**; otherwise templates only for that provider.

## Migration notes

- **Changed:** `query/evidenceAnswerSynthesizer.ts` becomes the runner for `explain_open`; `prompts/evidencePrompt.ts` keeps the open prompt and gains three small prompts; `query/intentClassifier.ts` 3B call becomes `choose_candidate` (used only when needed).
- **New:** `src/model/tasks.ts` (task definitions, schemas, caps). Why new: there is no notion of a model task today; each caller builds its own prompt and calls `streamChat`.
- **Removed:** the LLM planner's decomposition path for routed classes (`planning/llmEvidencePlanner.ts`), kept for open questions only until measured unnecessary; investigation and plan-analysis prompts stay as they are (outside the first release, still gated).
