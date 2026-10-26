# RAGAS accuracy report: axios_ragas_export.jsonl

- Questions scored: 22
- Judge: gemini / gemini-2.5-flash

## Overall

| Metric | Score |
|---|---|
| faithfulness | 1.000 |
| answer_relevancy | 0.463 |
| llm_context_precision_with_reference | nan |
| context_recall | 0.000 |
| factual_correctness(mode=f1) | 0.000 |
| semantic_similarity | 0.680 |

## By question type

| Type | faithfulness | answer_relevancy | llm_context_precision_with_reference | context_recall | factual_correctness(mode=f1) | semantic_similarity |
|---|---|---|---|---|---|---|
| explanation | nan | nan | nan | nan | nan | 0.465 |
| flow | nan | nan | nan | nan | nan | 0.682 |
| location | nan | nan | nan | nan | nan | 0.798 |
| orientation | 1.000 | 0.463 | nan | 0.000 | 0.000 | 0.816 |
| staleness | nan | nan | nan | nan | nan | 0.754 |
| uncertainty | nan | nan | nan | nan | nan | 0.641 |

**Read this alongside docs/ACCURACY_EVALUATION_METHODOLOGY.md before quoting a single number** -- `factual_correctness` is the closest metric to plain-language "was the answer right," but low `context_precision`/`context_recall` alongside a reasonable `faithfulness` score means the dominant failure mode is retrieval, not generation, and vice versa.