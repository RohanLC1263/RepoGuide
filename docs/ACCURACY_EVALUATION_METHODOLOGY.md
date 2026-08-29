# RepoGuide Accuracy Evaluation Methodology

**Status: harness + export IMPLEMENTED and run end-to-end against axios 2026-08-29; RAGAS
scoring itself NOT yet executed (needs `ANTHROPIC_API_KEY`, see "Implementation notes"
below). Originally designed and specified 2026-08-23.** This document defines a
standardized, externally-recognized evaluation method for RepoGuide's answer accuracy,
replacing the ad hoc "does this look right" judgment calls that have driven every prior
finding in `LIMITATIONS.md` and `ROADMAP.md` with a named, reproducible framework that
anyone in the AI/RAG community would recognize and could independently re-run.

## Why this framework, specifically

RepoGuide's chat and MCP surfaces are, structurally, a Retrieval-Augmented Generation (RAG)
system: a question comes in, `EvidencePacketBuilder` retrieves and packs evidence, the local
model synthesizes an answer grounded in that evidence, and `AnswerGate` mechanically checks
the result before delivery. That is exactly the shape **RAGAS** (Retrieval Augmented
Generation Assessment) was built to evaluate — it is the most widely cited, actively
maintained open-source evaluation framework for RAG systems, with defined metrics that map
directly onto RepoGuide's own architecture rather than requiring a bespoke rubric invented
for this project. Confirmed current as of this writing (docs updated December 2025,
`github.com/vibrantlabsai/ragas`).

This does not replace `AnswerGate` or the existing `eval:mini` harness — it sits alongside
them, and is deliberately built to reuse the existing `QueryPipelineHarness` execution path
(see "Harness integration" below) rather than duplicate it. What it adds that the existing
tooling does not have:
- A named, external, third-party-recognizable methodology, not a custom in-house rubric.
- **A judge model that is NOT the model being evaluated.** Every existing automated score in
  `scorers.ts` is either a regex heuristic or (for `grounding`) a check against RepoGuide's
  own evidence packet, computed by RepoGuide's own code. Using `qwen2.5-coder:7b` — the same
  model generating the answers — to also judge those answers would be self-evaluation bias, a
  well-documented pitfall in LLM-as-judge literature. This evaluation uses **Claude
  (Sonnet)** as the judge: a materially stronger, architecturally distinct model with no
  stake in the outcome.
- A public, reproducible run against a real open-source repo (axios), so the resulting number
  is not just "trust us" — anyone can clone axios, run this harness, and get a comparable
  score.

## Metrics used, and what each one actually measures for RepoGuide

Per-question, RAGAS is given `{question, answer, contexts, ground_truth}` and computes:

| Metric | What it measures | RepoGuide-specific reading |
|---|---|---|
| **Faithfulness** | Fraction of claims in the answer that can be inferred from the retrieved contexts | An independent, LLM-judged re-measurement of exactly what `AnswerGate` tries to enforce mechanically. If this tracks `AnswerGate`'s own pass/revise/block outcome closely, that's real evidence the gate is doing its job; if it diverges, that's a finding in itself. |
| **Response Relevancy** | Does the answer actually address the question asked | Catches the `LIMITATIONS.md §1.2` failure mode (plausible-sounding answers that pad or drift off the actual question) from a different angle than the existing heuristics. |
| **Context Precision** | Of the retrieved contexts, how many were actually relevant | A direct, external measurement of retrieval quality — bears on `LIMITATIONS.md §3.5`'s disclosed "thin/off-target packets" finding. |
| **Context Recall** | Whether the retrieved contexts contain everything needed to produce the ground-truth answer | Requires a real reference answer (see Golden Question Sets below). Measures whether retrieval failure or generation failure is the dominant error mode — the single most useful diagnostic split this adds over the existing tooling. |
| **Factual Correctness** | Precision/recall of factual claims in the answer against the reference answer | This is the actual **accuracy** number in the colloquial sense the request asked for — not a proxy, a direct claim-level comparison against a human-verified reference. |
| **Semantic Similarity** | Embedding-similarity between answer and reference | A cheap, non-LLM sanity check alongside Factual Correctness — catches cases where the two disagree sharply (e.g., a factually-correct-but-oddly-scored answer) worth a manual look. |

The RAGAS score most worth quoting as "RepoGuide's accuracy" is **Factual Correctness**,
because it is the metric closest to plain-language "was the answer right." Faithfulness and
the two context metrics are reported alongside it because a single blended number (RAGAS's
own "ragas score" convention) would hide whether a problem is retrieval or generation — and
that distinction is the whole point of running this instead of just asking "did it pass."

## Golden question sets: requirements, not a new invention

Reuses the existing `GoldenQuestionSet` schema and type distribution already documented in
`docs/evaluation-harness.md` (`orientation` / `location` / `flow` / `explanation` /
`uncertainty` / `staleness`, minimum 3/5/4/3/3/1). The only addition: every question's
`expectedAnswer` field is now also literally the RAGAS `ground_truth` for that sample, so no
new authoring format is needed — the existing schema was already RAGAS-shaped, it just wasn't
being used that way.

**Authorship discipline, unchanged from the existing doc and enforced here too:** questions
are written from real, direct reading of the target repository's source, never generated by
RepoGuide itself. `axios_golden_ragas.json` (delivered with this document, see below) was
authored this way — every question and reference answer below cites the specific file and
version (`axios@1.16.1`, the version checked out in `eval_repos/axios` at authoring time) it
was verified against.

### Pilot set delivered now: `eval_data/axios_golden_ragas.json`

22 questions against `eval_repos/axios` (public, reproducible), distributed:
- 3 orientation, 6 location, 4 flow, 5 explanation, 3 uncertainty, 1 staleness.

This clears the documented structural minimum (19) and is offered as a working, runnable
pilot — not the full 50-100 scale requested. Scaling this set, and authoring the CraftConnect
equivalent, is delegated in the handoff prompt below: CraftConnect is Rohan's own project, and
whoever writes those questions needs to read that codebase directly, which is better done by
whoever already knows it than reconstructed by an outside reader working from a folder
listing.

## Harness integration

**Reuses `QueryPipelineHarness` as-is for question execution — do not rebuild the pipeline
runner.** The one real gap: `PipelineQuestionOutput`/`EvalQuestionResult`'s `capturedContext`
(`src/evaluation/types.ts`) carries retrieved-item **identifiers** (`retrievedChunkIds`,
`citedFiles`), not text. RAGAS's `contexts` field needs the actual retrieved text the model
saw. `queryEvidenceExporter.ts` is deliberately NOT the right reuse target for this — its own
header comment states it exports "references only, never evidence content" by design (staleness
safety). Getting real content requires capturing `EvidencePacket.items[].content`/`.facts` at
the point `EvidencePacketBuilder.buildPacket()` returns it during a harness-driven run, before
synthesis — the harness needs a new, eval-only capture hook, not a repurposed production one.
The exact lowest-risk place to add that hook is left to whoever implements it against the
current pipeline call chain (`queryPipelineHarness.ts` → wherever it invokes the dispatcher),
since that call chain is exactly the kind of thing that needs to be read against current
source and verified by running the existing `eval:mini` regression, not guessed at from
outside.

**Export function needed:** given an `EvalRunResult` (already produced by the existing,
working harness) plus the newly-captured per-question context text, produce a RAGAS-schema
JSONL:
```json
{"question": "...", "answer": "...", "contexts": ["...", "..."], "ground_truth": "..."}
```
one line per golden question, keyed by the same `id` for traceability back to the source
`EvalQuestionResult` (needed when triaging a low score — you want to go straight back to the
full captured answer/telemetry, not just the four RAGAS fields).

## Scoring

`scripts/ragas_score.py` (delivered with this document, see below): a real, runnable Python
script using the actual `ragas` package with an Anthropic (Claude) LLM adapter as judge.
Requires `ANTHROPIC_API_KEY` in the environment on whichever machine runs the score step —
this is the one new external cost this method introduces (Claude API calls for judging;
RepoGuide's own generation stays fully local/Ollama, unaffected).

## What this does and does not tell you

**Does:** produce a real, named, third-party-reproducible number for how often RepoGuide's
answers are factually correct against a verified reference, with retrieval vs. generation
failure attributable separately.

**Does not:** replace the need for `LIMITATIONS.md`'s qualitative findings. RAGAS scores a
sample of questions against a fixed reference; it will not by itself discover a new failure
class the way the branch-logic investigation (`§1.1`) did — that came from noticing a pattern
across failures, not from a metric crossing a threshold. Treat a RAGAS run as validating (or
refuting) the existing qualitative findings with a number, not as a replacement for reading
what actually went wrong on the low-scoring questions.

**Does not, on its own, retire the local-CI-blind-spot problem.** Like `eval:mini` and the
adversarial suite before it, this requires a resident Ollama model and cannot run in GitHub
Actions — it is, and should stay, a manual/scheduled local run, not a per-PR gate. Say so
explicitly in whatever report cites its numbers, so a reader doesn't assume this is
continuously re-verified the way `npm run test:unit` is.


---

## Implementation notes (2026-08-29)

Where the implementation departed from the sketch above, and why. The sketch deliberately
left the capture-hook location open "since that call chain needs to be read against current
source"; this is what reading it produced.

### The capture hook went in `emitFinalAnswer`, not `EvidencePacketBuilder.buildPacket()`

The design doc proposed capturing where `buildPacket()` returns. The better seam turned out
to be the **existing** eval-only `shadowContext` token in `queryDispatcher.ts`, which was
already gated behind `emitEvaluationContext` — a flag only the eval harness sets — and
already parsed by `queryPipelineHarness.ts`. Extending it added the text alongside the
identifiers it already carried, rather than introducing a second capture mechanism (which
`CLAUDE.md`'s Definition of Done #3 forbids).

That seam is also the point where both delivery paths converge: `emitFinalAnswer` is called
by the single-shot path *and* by `runDecomposedQuery` with its merged `unionPacket`, so a
decomposed answer reports the union of evidence its sub-answers used. Hooking the builder
would have fired once per sub-question and needed re-merging anyway.

Two further delivery paths had to be wired before coverage was complete, both found by
running the harness rather than by reading:
- the **gate-BLOCKED** path returns before `emitFinalAnswer`, so withheld answers exported
  no contexts. A withheld answer still retrieved evidence, and "retrieved nothing" is the
  opposite diagnosis from "retrieved, then refused to use it".
- **`explainSelection`** is a separate generator, and every `explanation`-type golden
  question runs through it.

All three now call one `evaluationContextToken(packet)` helper.

### `contexts` is the PACKED subset, not the whole packet

This one materially changes the numbers. `EvidencePacket` is the full retrieval result;
the model only ever sees what `buildEvidenceMessages`'s token-budgeted packer fits into the
prompt. On a real axios run those differ by roughly **30x — ~480 retrieved against ~16
packed**. Exporting the unpacked set would have made Context Precision judge thirty times
more contexts than the model saw and report a retrieval catastrophe that never happened.

`formatPacket` now records the ids it packs (additive to the telemetry it already returned;
the prompt text is byte-identical), `packedEvidenceIds()` exposes them by running the real
prompt builder rather than reimplementing selection, and the capture filters on them.
Measured effect on the axios export: 10,574 contexts → 546, averaging 24.8 per question.

### Type choice

`CapturedContext` gained an optional `retrievedContexts?: RetrievedContextText[]` rather
than a sibling type. The harness already threads `CapturedContext` end-to-end
(`runQuestion` → `EvalQuestionResult` → `reportWriter`); a parallel type would have meant
threading a second object down the same path. Optional so every existing construction site
stays valid — and *absent* vs *empty* are kept meaningfully distinct: absent means the
capture never ran, empty means retrieval genuinely returned nothing. The exporter reports
those separately, because collapsing them would let a silent capture regression read as
"retrieval got worse".

### Running it

```bash
npm run eval:mini -- --repo <path> --questions eval_data/<set>.json --use-existing-artifacts
npm run eval:ragas-export -- --repo <path> --questions eval_data/<set>.json --output eval_data/<repo>_ragas_export.jsonl
python3 scripts/ragas_score.py --input eval_data/<repo>_ragas_export.jsonl --meta eval_data/<set>.json --output eval_data/<repo>_ragas_results
```

`eval:ragas-export` reads the report `eval:mini` already wrote (`<repo>/.repoguide/eval/latest.json`,
overridable with `--input`) rather than re-running the pipeline — re-running would double
local model time and, worse, would score a *different* set of answers than the eval report
the numbers are compared against.
