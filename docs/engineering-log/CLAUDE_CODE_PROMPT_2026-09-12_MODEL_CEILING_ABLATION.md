# Claude Code prompt: measure how much of the judgment/reasoning gap is the model, not the pipeline — using NVIDIA NIM as the stronger generator, evaluation-only

## Purpose and framing (read this before touching code)

Two prior investigations this week established three distinct failure classes in RepoGuide:
**(a) bounded engineering gaps**, **(b) design gaps** (mostly the RepositoryBrain judgment
lifecycle), and **(c) a model-capability ceiling** — the local 7B model inverting conditional
logic even on correct, complete evidence (`LIMITATIONS.md` §1.1/§1.3). One existing data point
already suggests (c) is real and separable: replaying the exact same evidence packets through
Claude Sonnet fixed the known branch-inversion failures [prior].

This prompt turns that one-off control into a real, bounded experiment: **swap only the
generator model, keep retrieval and evidence packing identical, and measure how much of the gap
closes.** The chosen model for this pass is **NVIDIA NIM's free tier** (already integrated in
this repo for RAGAS judging) — decided for zero incremental cost, not because it's expected to
be as strong as Sonnet. Report the result honestly either way, including if NVIDIA's available
models don't close the gap the way Sonnet did — that would itself be an informative, reportable
result about where the ceiling actually sits.

**This is an evaluation-only change. It must not alter what ships as the product.** RepoGuide's
actual extension and MCP server keep answering exclusively through the local Ollama model, per
its privacy-first, local-first positioning (`VISION.md`). Everything built in this prompt lives
in evaluation tooling (`scripts/`, `eval_data/`), gated behind an explicit flag, off by default.

## Part 0 — A methodological trap to avoid, named explicitly

`scripts/ragas_score.py` already refuses to run if `--judge-model` equals `--generator-model`,
specifically to prevent self-evaluation bias. **If this experiment's generator model is the same
NVIDIA model already used to judge RAGAS runs, that guard will correctly block reusing the RAGAS
pipeline for this comparison — and reusing it anyway by working around the guard would reintroduce
exactly the bias it exists to prevent.**

Two ways to avoid this, pick based on what's actually available and cheap:

1. Use a **different** NVIDIA NIM model for generation than whichever is currently configured as
   the RAGAS judge (`nvidia/nemotron-3-super-120b-a12b`, per `docs/ACCURACY_EVALUATION_METHODOLOGY.md`) —
   check the NIM catalog for another free-tier-eligible model and use that for generation, judge
   with the existing one, no guard conflict.
2. **Preferred for this pass, simpler and avoids needing an LLM judge at all**: score this
   experiment using the existing **heuristic `eval:mini` scorers** (location accuracy, grounding,
   flow, honest uncertainty, provenance) rather than RAGAS. These don't involve any judge model,
   so there's no self-evaluation question. Use RAGAS only as an optional stretch goal, with option
   1's model separation, if time and rate limits allow.

State plainly which path was taken and why.

## Part 1 — Add a pluggable generator backend, evaluation-only

The real answer-synthesis path (`EvidenceAnswerSynthesizer` via `src/ollama/inferencer.ts`) is
currently the only inference path in production — confirmed in
`HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md` §3.5. Do not modify that production path. Instead:

- Add an **evaluation-only** generator option (e.g. a `--generator-provider nvidia` flag on the
  existing `eval:mini` harness or a new sibling script) that routes the synthesis call through
  NVIDIA NIM instead of Ollama, reusing the same connection pattern already proven in
  `scripts/ragas_score.py` (`langchain_nvidia_ai_endpoints.ChatNVIDIA`,
  `NVIDIA_API_KEY` from `.env`, the existing rate-limiter pattern — this repo already has hard
  lessons documented about NVIDIA's undocumented ~40 RPM ceiling).
- Keep the evidence pipeline (planning, retrieval, packing) **byte-identical** between the two
  conditions — the entire point is isolating the generator, not re-testing retrieval. Verify this
  explicitly (e.g., log and diff the evidence packet used for the same question under both
  conditions) rather than assuming it.
- Do a small connectivity sanity check (a handful of calls) before committing to a full run —
  this repo has extensive, painful history with providers silently failing at scale (deprecated
  models, undocumented rate ceilings, token-limit walls). Confirm the chosen model actually works
  before running the real experiment.
- **Default behavior of the real extension and `eval:mini` without the new flag must be
  unchanged.** Add a test or explicit check confirming the flag is opt-in only.

## Part 2 — The systematic replay (cheap, do this first)

Before any broad run, replay the **specific, already-documented branch-logic failure cases**
through the new NVIDIA generator path, on the exact same evidence packets the local model saw:

- `buildFullPath.js` / `allowAbsoluteUrls === false` (axios, reproduced live twice already).
- `settle.js`'s `if (!response.status || ...)` case.
- The CraftConnect `process_answer` retry-index and `_filter_story_against_facts` cases, if the
  original evidence packets are still recoverable; if not, say so rather than reconstructing them
  approximately.

For each: does the NVIDIA model get it right, on the identical evidence? This is cheap (a handful
of calls) and directly generalizes the existing Sonnet control to a second, cost-free model
family. Report per-case results plainly, including any case where NVIDIA's model reproduces the
same inversion the local model did — that would suggest the ceiling isn't specific to model size
alone.

## Part 3 — A bounded broader comparison

If Part 2's connectivity and results justify it, run a broader but **explicitly bounded**
comparison — do not attempt all eight repos' full question sets given this repo's own documented
history of provider throughput collapse under load. Reasonable scope: the existing 22-question
axios pilot set (already has a local-model baseline on record), scored with the heuristic
`eval:mini` scorers (per Part 0) under both generator conditions.

Report, per dimension, local-model vs. NVIDIA-model:

- Which dimensions improve substantially (this would be evidence the gap there is reasoning,
  not retrieval).
- Which dimensions stay flat or don't improve (this would be evidence the gap there is retrieval/
  understanding-pipeline-limited, and no model swap fixes it without more evidence to reason
  over — e.g., `flow`'s null-instrument problem won't be fixed by a better model, and the call
  graph's ~18% resolution rate limits what any model can be shown regardless of its own
  reasoning quality).
- Honest reporting either way: if NVIDIA's chosen model performs worse than the local model on
  some dimension, say so — this is a measurement, not a foregone conclusion.

## Part 4 — What this experiment can and cannot tell us

Write this section of the report explicitly, not just the numbers: which of the three failure
classes from `JUDGMENT_GAP_DEEP_DIVE_2026-09-12.md` does a stronger generator model plausibly
address (the reasoning ceiling, §1.1/§1.3 class) versus which it structurally cannot (the
retrieval/comprehension gaps — an empty RepositoryBrain, unresolved call-graph edges, missing
`module_understanding`/`concept_map` — none of which a smarter generator can compensate for if
the evidence was never retrieved or built in the first place). Be explicit that this experiment
targets one axis of the problem, not all of it.

## Constraints

- No changes to the production extension/MCP query path. The generator swap is evaluation-only,
  flag-gated, off by default.
- Stay within NVIDIA's free-tier rate limits; if the run needs to be paced or split across
  sessions because of this, that's expected — report it plainly rather than forcing it and
  reporting a degraded or partial result as clean.
- Same evidence-labeling convention as the prior two documents: [live] / [source] / [prior].
- Deliverable: `docs/engineering-log/MODEL_CEILING_ABLATION_2026-09-12.md`.

## What to report back

- Which self-evaluation-bias avoidance path was used (Part 0) and why.
- Part 2's per-case replay results.
- Part 3's per-dimension comparison, if attempted, with honest results either direction.
- Part 4's explicit accounting of what this experiment does and doesn't settle.
- Confirmation the production path is unchanged (a quick diff/check, not just an assertion).
- Any place real API behavior (rate limits, model availability, cost) diverged from this prompt's
  assumptions.

I'll independently spot-check the production-path-unchanged claim and at least one replayed case
before treating this as settled.
