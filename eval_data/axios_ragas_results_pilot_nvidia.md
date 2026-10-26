# RAGAS accuracy report: axios_ragas_export_pilot22.jsonl

- Questions scored: 22
- Judge: nvidia / nvidia/nemotron-3-super-120b-a12b
- NaN rate: 1.5%

## Overall

| Metric | Score |
|---|---|
| faithfulness | 0.525 |
| answer_relevancy | 0.624 |
| llm_context_precision_with_reference | 0.317 |
| context_recall | 0.477 |
| factual_correctness(mode=f1) | 0.258 |
| semantic_similarity | 0.650 |

## By question type

| Type | faithfulness | answer_relevancy | llm_context_precision_with_reference | context_recall | factual_correctness(mode=f1) | semantic_similarity |
|---|---|---|---|---|---|---|
| explanation | 0.344 | 0.457 | 0.264 | 0.467 | 0.178 | 0.491 |
| flow | 0.408 | 0.369 | 0.346 | 0.917 | 0.198 | 0.643 |
| location | 0.775 | 0.819 | 0.270 | 0.361 | 0.430 | 0.783 |
| orientation | 0.403 | 0.590 | 0.363 | 0.500 | 0.097 | 0.626 |
| staleness | 0.286 | 0.820 | 0.000 | 0.000 | 0.530 | 0.718 |
| uncertainty | 0.767 | 0.887 | 0.519 | 0.278 | 0.200 | 0.660 |

**Read this alongside docs/ACCURACY_EVALUATION_METHODOLOGY.md before quoting a single number** -- `factual_correctness` is the closest metric to plain-language "was the answer right," but low `context_precision`/`context_recall` alongside a reasonable `faithfulness` score means the dominant failure mode is retrieval, not generation, and vice versa.