# Claude Code prompt: run RAGAS with Gemini/Groq split judge, then scale golden sets

**Supersedes** `CLAUDE_CODE_PROMPT_2026-08-29b_RAGAS_SCALE_AND_RUN.md` on the judge-model
question only — steps 3-5 of that prompt (scaling both golden sets, running the full
pipeline, Definition of Done) still apply exactly as written. Only step 1 ("pick a judge
model") and step 2 ("score the pilot") are replaced by this prompt.

**What changed:** after the local-Ollama-judge decision, Rohan asked for free-tier hosted
alternatives instead. That surfaced a real distinction worth splitting on: the judge sees the
*retrieved evidence context* for every question, not just question+answer — and axios
(public) and CraftConnect (Rohan's private repo) have different stakes for where that
context goes. Final decision:

- **axios → Gemini** (Google AI Studio free tier, `gemini-2.5-flash`, no card). Frontier-
  quality judge. Trade-off: Google's free tier trains on free-tier inputs/outputs —
  acceptable here because axios is public.
- **CraftConnect → Groq** (free tier, e.g. `llama-3.3-70b-versatile`, no card). Groq's terms
  prohibit training on customer inputs, free or paid — the property that matters for
  evaluating a private repo. Judge quality solid but a step below Gemini's frontier tier.

**Correction since this prompt was first drafted:** the free-tier limits are tighter than
first stated. `gemini-2.5-flash`'s real free tier is **10 RPM / 250 RPD / 250K TPM**, not the
1,500/day figure floated earlier (that number is real but belongs to a different tier). Groq's
`llama-3.3-70b-versatile` free tier is **30 RPM / 1,000 RPD / 12,000 TPM / 100,000 TPD**.
`scripts/ragas_score.py` has been updated accordingly — it now passes a `RunConfig` with
conservative default concurrency (`max_workers=2` for gemini, `5` for groq, override with
`--max-workers`) and generous retry/backoff (`max_retries=15, max_wait=90`), so a run
throttles and recovers instead of 429-ing out. You don't need to add your own throttling —
just be aware the 50-100-question run may legitimately need to span multiple days per repo to
stay under the daily caps, especially Gemini's 250 RPD.

`docs/ACCURACY_EVALUATION_METHODOLOGY.md` ("Judge model: split by provider, per repo, not
Claude", and the new "Free-tier limits are the real constraint" section) and
`scripts/ragas_score.py` (`--judge-provider {ollama,gemini,groq}`, `--max-workers`) have both
already been updated on this end. Pull the latest versions before starting — don't rely on
numbers quoted earlier in this conversation/prompt history.

## 1. Get free API keys

- Gemini: https://aistudio.google.com/apikey — no credit card. `export GOOGLE_API_KEY=...`
- Groq: https://console.groq.com/keys — no credit card. `export GROQ_API_KEY=...`

Both keys stay on whichever machine runs `scripts/ragas_score.py` — never commit them, never
put them in a file under `eval_data/` or anywhere else that gets committed.

## 2. Score the existing 22-question axios pilot first (sanity check)

```bash
pip install ragas langchain-google-genai langchain-huggingface sentence-transformers --break-system-packages
python3 scripts/ragas_score.py \
  --input eval_data/axios_ragas_export.jsonl \
  --meta eval_data/axios_golden_ragas.json \
  --output eval_data/axios_ragas_results_pilot \
  --judge-provider gemini --judge-model gemini-2.5-flash
```

Report the pilot's overall + per-type scores before moving on — this confirms the whole
pipeline (harness → export → Gemini-judge scoring) actually works before the bigger authoring
effort in step 3 below, AND gives a real, measured judge-call count instead of the estimate
above. Watch for Gemini's free-tier rate limit — only 10 RPM / 250 RPD. RAGAS's metrics make
multiple judge calls per question (Faithfulness decomposes the answer into claims and checks
each one, Context Precision/Recall reason over every retrieved context — axios already
measured at ~24.8 packed contexts per question), so even 22 questions across 5 LLM-scored
metrics could plausibly exceed 250 calls on its own. The script now throttles and retries
automatically (see correction above) rather than failing outright, so let it run and report
how long it actually took and whether it hit the daily cap — that number is what determines
whether the full 50-100-question run needs to be split across multiple days.

## 3-5. Everything else unchanged

Follow `CLAUDE_CODE_PROMPT_2026-08-29b_RAGAS_SCALE_AND_RUN.md` steps 3 (scale both golden
sets to 50-100 questions), 4 (run the full pipeline), and 5 (Definition of Done) as written,
with ONE substitution in step 4's commands — use the split judges, not a single
`--judge-model`:

```bash
# axios
npm run eval:mini -- --repo <axios path> --questions eval_data/axios_golden_ragas.json --prepare
npm run eval:ragas-export -- --repo <axios path> --questions eval_data/axios_golden_ragas.json --output eval_data/axios_ragas_export.jsonl
python3 scripts/ragas_score.py --input eval_data/axios_ragas_export.jsonl --meta eval_data/axios_golden_ragas.json --output eval_data/axios_ragas_results --judge-provider gemini --judge-model gemini-2.5-flash

# CraftConnect
pip install langchain-groq --break-system-packages
npm run eval:mini -- --repo <craftconnect path> --questions eval_data/craftconnect_golden_ragas.json --prepare
npm run eval:ragas-export -- --repo <craftconnect path> --questions eval_data/craftconnect_golden_ragas.json --output eval_data/craftconnect_ragas_export.jsonl
python3 scripts/ragas_score.py --input eval_data/craftconnect_ragas_export.jsonl --meta eval_data/craftconnect_golden_ragas.json --output eval_data/craftconnect_ragas_results --judge-provider groq --judge-model llama-3.3-70b-versatile
```

## What to report back

Same as the superseded prompt: pilot scores, full scaled RAGAS scores (overall + per-type)
for both repos, lowest-scoring questions with retrieval-vs-generation diagnosis, full paths
to every generated file, Definition of Done status with real test pass/fail counts, plus —
new for this round — confirmation that CraftConnect's export never went to Gemini (only
Groq) and axios's never needed to avoid Gemini, so the privacy split was actually honored in
practice, not just in the commands as written.
