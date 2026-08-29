#!/usr/bin/env python3
"""
RAGAS-based accuracy scorer for RepoGuide.

Consumes a RAGAS-schema JSONL file (one {question, answer, contexts, ground_truth}
object per line) produced by the harness-extension export described in
docs/ACCURACY_EVALUATION_METHODOLOGY.md, scores it with the real `ragas` package,
and writes a summary report (overall + per-question-type breakdown) as both JSON
and a human-readable Markdown table.

Judge model: Claude (Sonnet), NOT the local qwen2.5-coder:7b model RepoGuide uses
to generate answers -- using the same model to both answer and judge would be
self-evaluation bias. This script requires ANTHROPIC_API_KEY in the environment.

Usage:
    pip install ragas langchain-anthropic datasets --break-system-packages
    export ANTHROPIC_API_KEY=sk-...
    python3 scripts/ragas_score.py \
        --input eval_data/axios_ragas_export.jsonl \
        --meta eval_data/axios_golden_ragas.json \
        --output eval_data/axios_ragas_results

Notes:
- `--meta` is optional but recommended: it's the original GoldenQuestionSet JSON
  (id -> type mapping), used to produce the per-type breakdown. Without it, only
  the overall aggregate is reported.
- Does not call RepoGuide or Ollama. This script only *scores* an already-produced
  export -- generation happens earlier, inside RepoGuide's own harness run.
"""
import argparse
import json
import sys
from pathlib import Path


def load_jsonl(path: Path) -> list[dict]:
    rows = []
    with open(path, "r", encoding="utf-8") as f:
        for i, line in enumerate(f, 1):
            line = line.strip()
            if not line:
                continue
            try:
                rows.append(json.loads(line))
            except json.JSONDecodeError as e:
                raise SystemExit(f"{path}:{i}: invalid JSON ({e})")
    return rows


def load_type_map(meta_path: Path | None) -> dict[str, str]:
    if meta_path is None:
        return {}
    data = json.loads(meta_path.read_text(encoding="utf-8"))
    return {q["id"]: q["type"] for q in data.get("questions", [])}


def validate_rows(rows: list[dict]) -> None:
    required = {"question", "answer", "contexts", "ground_truth"}
    for i, row in enumerate(rows):
        missing = required - row.keys()
        if missing:
            raise SystemExit(
                f"Row {i} (id={row.get('id', '?')}) is missing required RAGAS "
                f"field(s): {sorted(missing)}. Every row needs question/answer/"
                f"contexts/ground_truth -- see docs/ACCURACY_EVALUATION_METHODOLOGY.md "
                f"'Harness integration' for where contexts (actual retrieved text, "
                f"not just file paths/chunk ids) must be captured from."
            )
        if not isinstance(row["contexts"], list) or not row["contexts"]:
            raise SystemExit(
                f"Row {i} (id={row.get('id', '?')}): 'contexts' must be a non-empty "
                f"list of retrieved text strings. An empty contexts list usually means "
                f"the harness-extension capture hook did not run, or retrieval genuinely "
                f"returned nothing for this question (itself worth flagging, not silently "
                f"scoring)."
            )


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--input", required=True, type=Path, help="RAGAS-schema JSONL export")
    ap.add_argument("--meta", type=Path, default=None, help="Original GoldenQuestionSet JSON, for per-type breakdown")
    ap.add_argument("--output", required=True, type=Path, help="Output path prefix (writes <output>.json and <output>.md)")
    ap.add_argument("--judge-model", default="claude-sonnet-5", help="Anthropic model id to use as judge (default: claude-sonnet-5)")
    args = ap.parse_args()

    try:
        from ragas import evaluate, SingleTurnSample, EvaluationDataset
        from ragas.metrics import (
            Faithfulness,
            ResponseRelevancy,
            LLMContextPrecisionWithReference,
            LLMContextRecall,
            FactualCorrectness,
            SemanticSimilarity,
        )
        from ragas.llms import LangchainLLMWrapper
        from ragas.embeddings import LangchainEmbeddingsWrapper
        from langchain_anthropic import ChatAnthropic
    except ImportError as e:
        print(
            "Missing dependency: {e}\n\n"
            "Install with:\n"
            "  pip install ragas langchain-anthropic langchain-huggingface sentence-transformers --break-system-packages\n".format(e=e),
            file=sys.stderr,
        )
        return 1

    import os
    if not os.environ.get("ANTHROPIC_API_KEY"):
        print("ANTHROPIC_API_KEY is not set. Claude is used as the independent judge model "
              "(deliberately distinct from RepoGuide's local qwen2.5-coder:7b generator, to "
              "avoid self-evaluation bias) -- see docs/ACCURACY_EVALUATION_METHODOLOGY.md.",
              file=sys.stderr)
        return 1

    rows = load_jsonl(args.input)
    if not rows:
        raise SystemExit(f"{args.input} contained no rows")
    validate_rows(rows)
    type_map = load_type_map(args.meta)

    judge_llm = LangchainLLMWrapper(ChatAnthropic(model=args.judge_model, temperature=0))

    # Embeddings for SemanticSimilarity: local sentence-transformers, not another
    # Claude call -- this metric is a cheap non-LLM sanity check by design (see
    # docs/ACCURACY_EVALUATION_METHODOLOGY.md), not a second judge opinion.
    try:
        from langchain_huggingface import HuggingFaceEmbeddings
        embeddings = LangchainEmbeddingsWrapper(HuggingFaceEmbeddings(model_name="sentence-transformers/all-MiniLM-L6-v2"))
    except ImportError:
        embeddings = None
        print("Warning: langchain_huggingface/sentence-transformers not installed; "
              "SemanticSimilarity will be skipped.", file=sys.stderr)

    samples = []
    for row in rows:
        samples.append(SingleTurnSample(
            user_input=row["question"],
            response=row["answer"],
            retrieved_contexts=row["contexts"],
            reference=row["ground_truth"],
        ))
    dataset = EvaluationDataset(samples=samples)

    metrics = [
        Faithfulness(llm=judge_llm),
        ResponseRelevancy(llm=judge_llm, embeddings=embeddings) if embeddings else ResponseRelevancy(llm=judge_llm),
        LLMContextPrecisionWithReference(llm=judge_llm),
        LLMContextRecall(llm=judge_llm),
        FactualCorrectness(llm=judge_llm),
    ]
    if embeddings:
        metrics.append(SemanticSimilarity(embeddings=embeddings))

    result = evaluate(dataset=dataset, metrics=metrics)
    df = result.to_pandas()

    # Attach id/type back on for the per-type breakdown (ragas result rows are
    # positional-order-preserving relative to the input dataset).
    ids = [row.get("id", f"row{i}") for i, row in enumerate(rows)]
    types = [type_map.get(qid, "unknown") for qid in ids]
    df.insert(0, "id", ids)
    df.insert(1, "type", types)

    overall = {col: float(df[col].mean()) for col in df.columns if col not in ("id", "type", "user_input", "response", "retrieved_contexts", "reference")}
    by_type = {}
    for t in sorted(set(types)):
        sub = df[df["type"] == t]
        by_type[t] = {col: float(sub[col].mean()) for col in overall}

    report = {
        "input_file": str(args.input),
        "n_questions": len(rows),
        "judge_model": args.judge_model,
        "overall": overall,
        "by_type": by_type,
        "per_question": df.to_dict(orient="records"),
    }

    args.output.parent.mkdir(parents=True, exist_ok=True)
    json_path = args.output.with_suffix(".json")
    md_path = args.output.with_suffix(".md")

    json_path.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")

    lines = [
        f"# RAGAS accuracy report: {args.input.name}",
        "",
        f"- Questions scored: {len(rows)}",
        f"- Judge model: {args.judge_model}",
        "",
        "## Overall",
        "",
        "| Metric | Score |",
        "|---|---|",
    ]
    for k, v in overall.items():
        lines.append(f"| {k} | {v:.3f} |")
    lines += ["", "## By question type", "", "| Type | " + " | ".join(overall.keys()) + " |", "|---|" + "---|" * len(overall)]
    for t, scores in by_type.items():
        lines.append(f"| {t} | " + " | ".join(f"{scores[k]:.3f}" for k in overall.keys()) + " |")
    lines += [
        "",
        "**Read this alongside docs/ACCURACY_EVALUATION_METHODOLOGY.md before quoting a "
        "single number** -- `factual_correctness` is the closest metric to plain-language "
        "\"was the answer right,\" but low `context_precision`/`context_recall` alongside a "
        "reasonable `faithfulness` score means the dominant failure mode is retrieval, not "
        "generation, and vice versa.",
    ]
    md_path.write_text("\n".join(lines), encoding="utf-8")

    print(f"Wrote {json_path}")
    print(f"Wrote {md_path}")
    print()
    print("Overall:")
    for k, v in overall.items():
        print(f"  {k}: {v:.3f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
