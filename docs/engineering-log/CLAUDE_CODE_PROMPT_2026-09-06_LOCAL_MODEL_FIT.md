# Claude Code prompt: is `qwen2.5-coder:7b` still the right local model for RepoGuide on Rohan's hardware?

Rohan wants to know if RepoGuide is running the *correct* local model for what it actually does
and the machine it actually runs on — not a guess, a real investigation. Three steps, in order.
Same discipline as every round before: real commands, real output, real current data — not
recalled defaults or spec-sheet numbers you haven't checked are still current.

## Step 1 — Understand what RepoGuide actually needs from this model

Don't assume you already know from prior context; re-derive it from current source, because the
answer determines what "good" even means for step 3.

- `src/config/performanceConfig.ts` — the two shipped profiles (`FAST_PROFILE`/`DEEP_PROFILE`)
  both currently set `inferenceModel: 'qwen2.5-coder:7b'`, `planningModel: 'qwen2.5-coder:3b'`,
  `embeddingModel: 'nomic-embed-text'`. Both are user-overridable via VS Code settings
  (`repoguide.inferenceModel`/`repoguide.embeddingModel`) or env vars
  (`REPOGUIDE_INFERENCE_MODEL`/`REPOGUIDE_EMBEDDING_MODEL`) — confirm whether that override path
  actually reaches every place the model name is used, or only some.
- `src/ollama/inferencer.ts` — confirm this is genuinely the only inference backend (Ollama's
  local HTTP API), and what request shape it sends (context length used, whether it requires
  reliable structured/JSON output from the model — several builders in this codebase parse model
  output as JSON, and models vary a lot in how reliably they produce valid JSON under
  quantization).
- Find and read wherever the actual synthesis/answer-generation prompt is assembled (likely under
  `src/query/`) to characterize the real task: is it long-context evidence synthesis, short
  extraction, multi-turn chat, or a mix? How long does the assembled prompt typically run (token
  budget — `tokenBudget: 4000`/`6000` in the profiles above is the ceiling, but confirm typical
  real usage) — this determines whether context-window size is even a differentiator between
  candidate models or not.
- `src/retrieval/crossEncoderReranker.ts`'s header comment records a real prior measurement: "the
  real machine has 8151 MiB total with the 7B generator taking ~5.4 GB, leaving ~2.5 GB free" —
  treat this as a lead to re-verify in Step 2, not as current fact; it may be stale or from a
  different machine than the one Rohan is on right now.
- Note the non-generator model load already sharing the GPU/CPU budget: the cross-encoder
  reranker (`bge-reranker-base` or `ms-marco-MiniLM-L-6-v2`, ONNX, CPU-only per that file's own
  design) and the `nomic-embed-text` embedder. A candidate generator model has to fit *alongside*
  these during a real query, not in isolation.
- Check `LIMITATIONS.md`/`ROADMAP.md` for any already-documented reasoning-ceiling findings tied
  to the current 7B model (this engagement's history includes investigations into reasoning
  limits and cross-model validation — search engineering-log for prior context, but if nothing
  persisted survives in the repo, say so and proceed on fresh evidence rather than guessing what
  it might have concluded).

## Step 2 — Get Rohan's actual current hardware, for real

Run real commands on this machine, right now — don't reuse the 8151 MiB figure from Step 1
without confirming it against live output:

- GPU model, VRAM, and driver: `nvidia-smi` if NVIDIA; if it's not NVIDIA (AMD/Intel/Apple
  Silicon/no discrete GPU), say so explicitly and use the appropriate real command
  (`dxdiag`/`wmic path win32_VideoController get name,AdapterRAM` on Windows, or whatever
  actually returns real data on this box) — do not assume NVIDIA just because the existing code
  comment mentions VRAM in MiB.
- CPU model/core count and total system RAM — real values, since a CPU-only or RAM-constrained
  fallback path matters if VRAM turns out to be tight.
- Confirm whether Ollama itself reports GPU offload for the current model (`ollama ps` while a
  query is running, or `ollama show qwen2.5-coder:7b` for its actual quantization/size on disk)
  — the point is to see what's actually loaded and how much headroom is real right now, not
  theoretical.

## Step 3 — Find local model candidates that fit BOTH the use case and this hardware

Search current sources (Ollama's model library, model cards, recent benchmarks) for models that
are plausible fits for code-comprehension/RAG-synthesis at the VRAM budget found in Step 2.
Include the current model (`qwen2.5-coder:7b`) as a baseline in the comparison, not just
alternatives — the point is to find out if it's still the right choice, not to justify switching.
Cover at minimum: other sizes/quantizations of qwen2.5-coder itself (does a smaller/larger
quant meaningfully change quality or headroom), deepseek-coder-v2 (lite variant), codestral,
granite-code, starcoder2, and any newer code-oriented model released since this engagement's
model research was last done — check release dates, don't assume the field hasn't moved. For
each candidate, record real, sourced numbers: parameter count, realistic quantized VRAM/RAM
footprint (not the unquantized fp16 number), context window, and any published code-reasoning
benchmark result (e.g. HumanEval, MBPP, or whatever the model's own card reports) — cite the
source for each claim.

## Step 4 — Rank them

Produce a ranked list with the actual reasoning per rank, not just a table of specs. Ranking
criteria, in the priority order this project's own values imply (see repo `CLAUDE.md`: privacy-
first, local-first, works across hardware, developer trust over confidence): (1) fits in the
VRAM/RAM headroom measured in Step 2 alongside the reranker+embedder, without forcing Rohan to
close other applications; (2) real code-comprehension/instruction-following quality at that
quantization level, not the unquantized benchmark number; (3) JSON/structured-output reliability,
since multiple RepoGuide builders parse model output as JSON and a model that produces malformed
JSON under quantization is a real regression even if its raw benchmark score is higher; (4)
latency — RepoGuide already has timeout budgets in the performance profiles above, so note
whether a candidate would blow past them on this hardware. Say plainly if the answer is "the
current model is already the best available fit, don't change it" — that's a legitimate and
useful conclusion, not a non-answer.

## Deliverable

A dated report (`docs/engineering-log/LOCAL_MODEL_FIT_REPORT_<date>.md`) with: the real hardware
found in Step 2, the ranked candidate list with sourced rationale from Step 3-4, and an explicit
recommendation (keep current model / switch to X / switch only the planning model / etc.) that
Rohan can act on directly. No code changes in this pass — this is a research and recommendation
task; if Rohan later approves a switch, that's a separate follow-up. Definition of Done still
applies to the report itself: no scratch files left outside the one deliverable, and if you find
you need to run something that leaves temp output (e.g. downloading a model to test it), clean
it up unless keeping it was the point.
