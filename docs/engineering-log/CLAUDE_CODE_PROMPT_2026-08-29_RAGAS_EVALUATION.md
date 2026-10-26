# Claude Code prompt: implement + run the RAGAS accuracy evaluation

**Context:** Rohan asked for a standardized, community-accepted accuracy evaluation for
RepoGuide, with a real number at the end. The methodology (RAGAS, why it was chosen, the
metrics used, and how they map onto RepoGuide's architecture) is fully specified in
`docs/ACCURACY_EVALUATION_METHODOLOGY.md` -- read that first, it is the source of truth for
design decisions and this prompt will keep referring back to it rather than repeating it.

Already delivered, ready to use as-is (do not regenerate these):
- `docs/ACCURACY_EVALUATION_METHODOLOGY.md` -- the methodology doc.
- `eval_data/axios_golden_ragas.json` -- a 22-question pilot golden set for axios, grounded
  in direct reading of `eval_repos/axios` source at v1.16.1, in the existing
  `GoldenQuestionSet` schema. Distribution: 3 orientation / 6 location / 4 flow /
  5 explanation / 3 uncertainty / 1 staleness. Validated as parseable JSON with `python3 -m
  json.tool`; not yet run through the actual pipeline.
- `scripts/ragas_score.py` -- a real, runnable RAGAS scorer using `ragas` + `langchain-anthropic`
  (Claude Sonnet as judge, deliberately distinct from the local `qwen2.5-coder:7b` generator)
  + local sentence-transformers embeddings for the SemanticSimilarity metric. Syntax-checked
  (`python3 -m py_compile`), not yet executed against real data.

What's NOT done yet, in dependency order:

## 1. Harness-extension: capture actual retrieved-context text

This is the one genuine code change this task requires. Read
`docs/ACCURACY_EVALUATION_METHODOLOGY.md`'s "Harness integration" section for the reasoning;
this section is the concrete spec.

**Problem:** `PipelineQuestionOutput`/`EvalQuestionResult` (`src/evaluation/types.ts`)
capture `capturedContext` with `retrievedChunkIds`/`citedFiles`/`retrievedArtifacts` --
identifiers, not the actual evidence text the model saw. RAGAS's `contexts` field needs real
text. `queryEvidenceExporter.ts` is deliberately reference-only by design (its own header
comment says so) and is not the right reuse target.

**What to build:** an eval-only capture path that records the actual evidence
text/facts returned by `EvidencePacketBuilder.buildPacket()` (or wherever the equivalent
current entry point is -- read the current call chain from `queryPipelineHarness.ts` through
to wherever it invokes the query dispatcher; do not assume the class/method names above are
still exactly current without checking) for each golden question run through the harness.

Constraints, non-negotiable per this repo's own `CLAUDE.md` Definition of Done:
- This must be a real code path called from `queryPipelineHarness.ts` (the harness's actual,
  already-production entry point for `npm run eval:mini`), not a new orphaned module only a
  unit test imports. Trace the import chain and confirm it, the same way every prior task in
  this engagement has had to.
- Do not modify the production (non-eval) query path's behavior or output shape to accommodate
  this. If exposing the packet content requires a new optional parameter/callback, make it
  additive and opt-in, gated to the eval harness's own call site.
- Add unit test coverage for the new capture path itself (not just an end-to-end smoke test) --
  e.g. that a captured context list is non-empty and contains the expected file's content for
  a known evidence packet.
- Extend `EvalQuestionResult`/`PipelineQuestionOutput` (or add a sibling type used only by the
  RAGAS export path, your call -- state which you chose and why) to carry this text, and wire
  it through `queryPipelineHarness.ts`'s existing run loop.

## 2. RAGAS export function

Given the harness's existing `EvalRunResult` (now carrying the new context-text field from
step 1), write a function that emits one JSONL line per question in the exact schema
`scripts/ragas_score.py` expects:
```json
{"id": "...", "question": "...", "answer": "...", "contexts": ["...", "..."], "ground_truth": "..."}
```
- `question` = the golden question's `question` field (should already be on the result).
- `answer` = the harness's captured final answer text.
- `contexts` = the new captured evidence text list from step 1 (one string per retrieved
  item/chunk; do not collapse them into a single string -- RAGAS expects a list).
- `ground_truth` = the golden question's `expectedAnswer` (this is exactly why the existing
  schema was chosen as the base -- no new field was needed for this one).
- `id` is extra, not part of RAGAS's schema, but `scripts/ragas_score.py` uses it (alongside
  `--meta`) to produce the per-question-type breakdown, so keep it.

Wire this as a new npm script, e.g. `npm run eval:ragas-export -- --repo <path> --questions
<path> --output <path.jsonl>`, following the existing CLI-flag conventions in
`miniEvalRunner.js`'s argument parsing rather than inventing a new style.

## 3. Scale the golden sets to the requested "full benchmark" tier

Rohan explicitly chose "Full benchmark (~50-100 questions)" when this task was scoped. The
delivered `axios_golden_ragas.json` is a 22-question pilot, intentionally sized to validate
the pipeline first rather than hand-write 100 questions against a harness that hadn't been
proven to work yet.

- **Scale `eval_data/axios_golden_ragas.json`** from 22 to the 50-100 range, keeping (and
  scaling up proportionally) the required type-distribution minimums from
  `docs/evaluation-harness.md`. Same authorship discipline as the existing 22: read the actual
  current `eval_repos/axios` source directly, do not use RepoGuide or any LLM to generate the
  `expectedAnswer` reference text -- these are the ground-truth answers the whole evaluation
  is measured against, so their correctness is the single most load-bearing thing in this
  entire task.
- **Author `eval_data/craftconnect_golden_ragas.json` from scratch**, same schema, same scale
  (50-100), same authorship discipline, grounded in direct reading of the actual CraftConnect
  source (Rohan's own repo). This is intentionally not something I (Claude Desktop) attempted
  to draft myself -- I've only skimmed CraftConnect's top-level listing, and you have direct,
  fast access to read it properly. Cover CraftConnect-specific areas that matter (whatever its
  core pipeline/model-serving/data-handling logic actually is -- read `README.md` and
  `RepoGuide_LongTerm_Vision.md` there first for orientation) rather than guessing at generic
  categories from outside.

## 4. Install dependencies and run

```bash
pip install ragas langchain-anthropic langchain-huggingface sentence-transformers --break-system-packages
export ANTHROPIC_API_KEY=...   # Rohan's key, from wherever he already has Claude API access configured
```

For each repo (axios, CraftConnect):
```bash
npm run eval:mini -- --repo <path> --questions eval_data/<repo>_golden_ragas.json --prepare
npm run eval:ragas-export -- --repo <path> --questions eval_data/<repo>_golden_ragas.json --output eval_data/<repo>_ragas_export.jsonl
python3 scripts/ragas_score.py --input eval_data/<repo>_ragas_export.jsonl --meta eval_data/<repo>_golden_ragas.json --output eval_data/<repo>_ragas_results
```

This requires your resident Ollama model exactly the way `eval:mini`/`eval:adversarial`
already do -- nothing new there.

## 5. Definition of Done checklist, applied explicitly to this task

Before reporting back, confirm and state the status of each of the five points in this
repo's own `CLAUDE.md`:
1. `npm run compile && npm run lint` and the relevant test suite pass, including new coverage
   for the step-1 capture path.
2. The step-1/step-2 code is called from a real entry point (`queryPipelineHarness.ts` via
   `npm run eval:mini`/the new `eval:ragas-export` script) -- not just from its own test.
3. No orphaned/parallel implementation left behind -- if you touch
   `EvidencePacketBuilder`/`QueryDispatcher` to expose content, don't leave a second,
   unused capture mechanism sitting alongside it.
4. No scratch artifacts (debug scripts, one-off JSON dumps) left outside
   `eval_data/`/`scripts/`/`test/` -- the `eval_data/*.jsonl` exports and `*_ragas_results.*`
   reports are legitimate outputs of this task and belong in `eval_data/`, not root.
5. Update `docs/evaluation-harness.md` and/or `docs/ACCURACY_EVALUATION_METHODOLOGY.md` with
   the new `eval:ragas-export` command and any design decisions you made in step 1 that
   deviated from this prompt's sketch (the exact capture-hook location was deliberately left
   to you, since it needs live-source judgment).

## 6. What to report back

Real, complete `overall` and `by_type` RAGAS scores (Faithfulness, Response Relevancy,
Context Precision, Context Recall, Factual Correctness, Semantic Similarity) for BOTH repos,
plus:
- Which specific questions (by id) scored lowest on Factual Correctness, and your read on
  whether that's a retrieval or a generation failure per that question's Context
  Precision/Recall vs. Faithfulness split.
- Any place the actual current source diverged from what this prompt assumed (class names,
  call chains, file locations) -- correct it plainly rather than silently working around it.
- Full paths to the generated `.jsonl` and results files so they can be independently
  re-opened and checked, not just summarized.

I'll independently re-verify the golden question sets (spot-checking a sample against the
real source) and the RAGAS run's methodology before presenting a final accuracy figure to
Rohan, consistent with how every other finding in this engagement has been handled.
