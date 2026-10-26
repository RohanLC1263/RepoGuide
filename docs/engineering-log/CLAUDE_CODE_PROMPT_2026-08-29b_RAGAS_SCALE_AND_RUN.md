# Claude Code prompt: scale golden sets, switch judge to local Ollama, run RAGAS end to end

**Context:** your report on `docs/engineering-log/CLAUDE_CODE_PROMPT_2026-08-29_RAGAS_EVALUATION.md`
(sections 1-2, the harness capture hook + export CLI) was independently re-verified and
checks out: `fb6301c2` is real and pushed, `tsc`/`eslint` are clean, the 22-line
`axios_ragas_export.jsonl` is real RAGAS-schema data with the claimed 546/24.8-avg contexts,
the `repositoryReadiness.ts` fix is a genuine minimal 1-liner mirroring the existing
`inspectBm25` pattern, and the three capture call-sites (blocked/approved/`explainSelection`)
are exactly as described. The two schema bugs you found and fixed in the pilot golden set
(`expectedFlow`, `snippet`) were real bugs in the file I originally delivered — confirmed
against `types.ts`, not disputed.

One thing changed since that report, based on a direct conversation with Rohan: **the judge
model is no longer Claude via the Anthropic API.** He asked, reasonably, why an external API
is needed at all when RepoGuide is local-first — and the answer is: it isn't strictly needed,
it was a quality/convenience trade-off. He chose to keep the whole evaluation local instead.

`docs/ACCURACY_EVALUATION_METHODOLOGY.md` and `scripts/ragas_score.py` have both already been
updated on this end to reflect that (see the doc's new "Judge model: local, not Claude"
section, and the script's new `--judge-model`/`--generator-model`/`--ollama-base-url` flags —
it now uses `langchain_ollama.ChatOllama` instead of `langchain_anthropic.ChatAnthropic`, and
refuses to run if `--judge-model` equals `--generator-model`). Pull the latest versions of
both files before starting — don't re-derive this change yourself.

## What to do, in order

### 1. Pick a judge model

Run `ollama list` and pick a model that is:
- Already resident (or worth pulling — this is a one-time local model, no external cost).
- Architecturally distinct from `qwen2.5-coder:7b` (RepoGuide's generator) — a different
  model family/size, not just a different quantization of the same base model.
- Reasonably capable at instruction-following and multi-step judgment (RAGAS's Faithfulness
  and Context Precision/Recall metrics ask the judge to break claims into sub-statements and
  verify each one) — a larger general-purpose model will do better here than a small one, if
  you have the resources resident for it. If nothing suitable is pulled, `ollama pull
  llama3.1:8b` is a reasonable default.

Report which model you chose and why in your final report.

### 2. Score the existing 22-question axios pilot first

Before spending time scaling the golden sets, get one real number to confirm the whole
pipeline — harness → export → local-judge scoring — actually works end to end with the new
judge:

```bash
pip install ragas langchain-ollama langchain-huggingface sentence-transformers --break-system-packages
ollama pull <judge-model>   # if not already resident
python3 scripts/ragas_score.py \
  --input eval_data/axios_ragas_export.jsonl \
  --meta eval_data/axios_golden_ragas.json \
  --output eval_data/axios_ragas_results_pilot \
  --judge-model <judge-model>
```

Report the pilot's overall + per-type scores. If the local judge chokes on RAGAS's expected
output format (a known failure mode for smaller local models — RAGAS's metrics expect
structured JSON-ish intermediate outputs from the judge, and weaker models sometimes drift
from that), say so plainly rather than silently working around it or discarding failed
questions.

### 3. Scale both golden sets to the 50-100 question tier

Rohan confirmed he wants this now, not deferred.

- **`eval_data/axios_golden_ragas.json`**: scale from 22 to 50-100, keeping proportional
  type-distribution minimums from `docs/evaluation-harness.md`. Same authorship discipline as
  the existing 22 — direct reading of `eval_repos/axios` source, hand-written
  `expectedAnswer`/`expectedFlow`/`snippet` fields checked against the ACTUAL current
  `GoldenQuestion`/`ExpectedFlow`/`EvalSnippet` shapes in `src/evaluation/types.ts` (the two
  schema bugs you fixed in the original 22 are exactly the mistake to not repeat — re-read
  those type definitions before writing, don't pattern-match off the old pilot's now-fixed
  shape from memory).
- **`eval_data/craftconnect_golden_ragas.json`**: author from scratch, same schema, same
  50-100 scale, same discipline, grounded in direct reading of the real CraftConnect source
  (read `README.md` and `RepoGuide_LongTerm_Vision.md` there first for orientation, then the
  actual core pipeline/model-serving/data-handling code — not just the top-level file
  listing).

### 4. Run the full pipeline against both repos with the chosen judge

```bash
npm run eval:mini -- --repo <path> --questions eval_data/<repo>_golden_ragas.json --prepare
npm run eval:ragas-export -- --repo <path> --questions eval_data/<repo>_golden_ragas.json --output eval_data/<repo>_ragas_export.jsonl
python3 scripts/ragas_score.py --input eval_data/<repo>_ragas_export.jsonl --meta eval_data/<repo>_golden_ragas.json --output eval_data/<repo>_ragas_results --judge-model <judge-model>
```

### 5. Definition of Done, applied to this round too

Same five points from `CLAUDE.md` as before — in particular: confirm `npm run compile &&
npm run lint` and the relevant test suites still pass (I could not fully confirm this myself
last round — my sandbox's native `@lancedb/vectordb-linux-x64-gnu` binary is missing, which
blocked 13 unrelated test files including both new ones purely on module load, not test
logic; your real environment shouldn't hit that, but actually run and report the pass/fail
counts rather than assuming green). Update `docs/ACCURACY_EVALUATION_METHODOLOGY.md` and
`docs/evaluation-harness.md` with the final judge-model choice and any scaling-authorship
notes worth keeping (e.g. if CraftConnect's structure required a different orientation
question shape than axios's).

## What to report back

- Which judge model, and why.
- Pilot axios scores (from step 2) — a first real signal before the bigger authoring effort.
- Full scaled-run RAGAS scores (overall + per-type) for both axios and CraftConnect.
- Lowest-scoring questions by Factual Correctness, with your read on retrieval vs. generation
  failure per question (via that question's Context Precision/Recall vs. Faithfulness split).
- Full paths to every generated file (`*_golden_ragas.json`, `*_ragas_export.jsonl`,
  `*_ragas_results.*`).
- Any place current source diverged from this prompt's assumptions — correct it plainly.

I'll independently re-verify the scaled golden sets (spot-check against real source) and the
run's methodology before presenting a final accuracy figure to Rohan, same as every other
finding in this engagement.
