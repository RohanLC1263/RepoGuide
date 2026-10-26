# Is `qwen2.5-coder:7b` still the right local model for RepoGuide, on this hardware?

Real commands, real output, run against this machine on 2026-09-06. No code changes made in
this pass — research and recommendation only, per the prompt.

## Step 1 — What RepoGuide actually needs from this model

**The override path reaches `inferenceModel` and `embeddingModel`, but not `planningModel` —
and one declared setting is dead.** Read `src/config/performanceConfig.ts`'s `getProfile()`
directly: `inferenceModel` and `embeddingModel` are both resolved through VS Code config
(`repoguide.inferenceModel`/`repoguide.embeddingModel`) and then an env-var override
(`REPOGUIDE_INFERENCE_MODEL`/`REPOGUIDE_EMBEDDING_MODEL`) — confirmed live in Step 3 below,
not just read from source. `planningModel` (hardcoded `qwen2.5-coder:3b`, used for intent
classification, strategy routing, synonym normalization, and QA-cache generation — 12 files)
has **no override path at all**: no `repoguide.planningModel` setting exists in `package.json`,
and no env var reads it. Worse, `package.json` **does** declare `repoguide.qaGenerationModel`
("Ollama model used for background Q&A cache generation," default `qwen2.5-coder:7b`) — but
grep confirms it is read nowhere in `src/`. `extension.ts:256` and `qaGenerator.ts:73` both
name a local variable `qaGenerationModel` and then assign it from `profile.planningModel` —
a naming coincidence, not a wire-up. **Changing `repoguide.qaGenerationModel` in VS Code
settings today has zero effect.** Out of scope to fix in this research-only pass, but real and
worth a follow-up ticket.

**Backend confirmed singular.** `src/ollama/inferencer.ts` is the only inference path — a
direct HTTP client against Ollama's local API (`streamChat`), no other backend exists in
`src/`. Request shape, read directly from source:
- `INFERENCE_MODEL_OPTIONS`: `num_ctx: 16384`, `num_gpu: 99` (max GPU offload), `temperature: 0`,
  a pinned `seed: 42` for reproducibility.
- `PLANNING_MODEL_OPTIONS`: `num_ctx: 4096`, `num_gpu: 0` (deliberately CPU-only, confirmed
  live in Step 2 — this is so the 3B planning model never competes with the 7B generator for
  VRAM).
- No `format: 'json'` / schema-constrained decoding anywhere in `src/` (grepped). JSON
  reliability today rests entirely on prompt instructions ("Produce this exact JSON... Start
  your response with { and end it with }") plus a **2-attempt retry** in
  `fileAnnotationEngine.ts` ("Parse a JSON response from the LLM, with retry on failure") —
  it degrades (skips the malformed one) rather than crashing, but doesn't use the schema
  enforcement Ollama itself now offers (see the recommendation at the end).

**The real task, characterized from the actual prompt builder, not assumed:**
`src/prompts/evidencePrompt.ts` (imported by `evidenceAnswerSynthesizer.ts`, the real answer
path) is a token-budgeted packer built specifically because unbounded prompts used to reach
"72-100k chars (~20-27k tokens) against num_ctx=16384" and get silently truncated from the
tail — destroying the anti-hallucination rules first. `tokenBudget: 4000/6000` in the
performance profiles is a *packing* budget (how much evidence text to select), separate from
`num_ctx: 16384` (the actual Ollama context window) — confirmed by reading
`INFERENCE_MODEL_OPTIONS` is imported directly into `evidencePrompt.ts`.

**Typical real usage, measured, not assumed** (`[PromptBudget]` telemetry captured live
against axios during this investigation and the prior one): **~15,200-15,300 estimated tokens
of a 16,384 window are used on a typical real query** — the packer is running the context
window almost completely full, dropping 35-50 evidence items and 400-530 facts to fit. This
answers the prompt's question directly: **context window is a real, load-bearing constraint
here, not a theoretical one** — a candidate with materially less than ~16K usable context
would make the packer's job harder; one with more headroom (32K+, which most 2026 code models
have) doesn't help unless `num_ctx` itself were also raised, which is a separate lever RepoGuide
isn't currently pulling.

**Task shape: it's synthesis, not extraction or multi-turn chat.** One long single-shot
prompt (evidence packet + question, ~2 messages per the logs), asking the model to reason over
already-retrieved code and produce a cited natural-language answer — closer to
"long-context reading comprehension" than open-ended code generation. This matters for Step 4:
raw HumanEval (a generation benchmark) is a weaker proxy for this task than instruction-following
/ comprehension-style evaluation, though it's the only benchmark most model cards publish.

**The `crossEncoderReranker.ts` VRAM comment ("8151 MiB total... ~5.4 GB generator... ~2.5 GB
free") is CURRENT, not stale** — re-verified against live `nvidia-smi` output in Step 2, not
assumed.

**Prior reasoning-ceiling findings, found in `LIMITATIONS.md`/`ROADMAP.md`, not re-derived from
memory:**
- **§1.1 (`LIMITATIONS.md`): "Boolean/branch-logic tracing is unreliable... inherent to the
  7B tier."** Documented evidence: the model quotes a conditional correctly, then states the
  opposite conclusion in prose. A cross-model replay on the same evidence packets (Claude
  Sonnet) got both failing cases right — proving it's a model ceiling, not an evidence gap.
  **Status: open.** This is the single most relevant prior finding for this task, and it was
  **reproduced live in Step 3** below, on this exact machine, today.
- **ROADMAP.md, "Cross-model verification pipeline... investigated 2026-07-14, validated and
  declined (NO-GO)":** a 3-tier design that escalated disagreements to DeepSeek-R1:8b was
  built and tested for real. It found DeepSeek-R1 genuinely doesn't share qwen2.5-coder's
  negation-inversion bias, but the design was rejected anyway: the same-model re-ask tier
  caught 0/14 real errors, DeepSeek escalation only ever confirmed already-correct answers on
  the broader sample (zero real catches), and **"the two models cannot co-reside (4.7 GB qwen
  + 5.6 GB DeepSeek = 10.3 GB > the 8 GB VRAM budget)."** That 8 GB figure is this exact
  machine, confirmed in Step 2. This is the strongest piece of institutional memory bearing on
  Step 4: a different-lineage model was already tried here and didn't pay for itself, though
  that was about a *verification* tier, not a full model swap.

## Step 2 — Real, current hardware (measured just now, not reused from Step 1)

| Component | Value | How measured |
|---|---|---|
| GPU | **NVIDIA GeForce RTX 5070 Laptop GPU** | `nvidia-smi` |
| VRAM | **8151 MiB total** (driver 596.08, CUDA 13.2) | `nvidia-smi --query-gpu` |
| VRAM free, idle-ish | **2039 MiB** (5853 MiB in use — see below) | `nvidia-smi` live |
| VRAM free, nothing loaded | **~6.8 GiB** (Ollama's own scheduler report) | `server.log`: `gpu memory... available="6.4 GiB" free="6.8 GiB"` |
| Power cap | 50 W (confirms laptop/mobile GPU, not desktop) | `nvidia-smi` |
| CPU | **Intel Core Ultra 9 275HX**, 24 cores / 24 logical | PowerShell `Get-CimInstance Win32_Processor` |
| RAM (total) | **~15.46 GiB** (marketed 16 GB) | `Get-CimInstance Win32_ComputerSystem` |
| RAM free (under today's load) | **~2.7-3.2 GiB** | PowerShell + corroborated by Ollama's own `server.log`: `system memory... free="2.7 GiB"` |
| Ollama version | 0.33.3 | `app.log` |

**The crossEncoderReranker.ts comment is confirmed current, not stale:** `qwen2.5-coder:7b`
loaded live with `num_ctx=16384, num_gpu=99` uses **5211 MiB VRAM** (`ollama ps`'s
`size_vram`, i.e. weights + KV cache + overhead together — the more honest "real cost" number
vs. the raw weight-buffer size in the load log), leaving **~2.5-2.9 GiB** free alongside the
7013 MiB `nvidia-smi` reported as free to Ollama at that moment. That is the actual number this
research has to work within, confirmed today, not carried forward from an old comment.

**A real, honest caveat about these measurements:** RepoGuide was live in an open VS Code
window throughout this investigation, and its own background activity (QA-cache generation,
comprehension refresh) kept cycling `qwen2.5-coder:7b`/`3b`/`nomic-embed-text` through Ollama
continuously — confirmed by `ollama ps`'s `expires_at` refreshing every time it was checked,
and by a live test request for a different model (`qwen3:8b`, see Step 3) sitting queued for
**over 6 minutes** before Ollama even began loading it, because the background traffic kept
the scheduler occupied. Free RAM (~2.7-3.2 GiB) is also almost certainly lower than a quiet
baseline because of this session's own hours of testing. Both numbers are real and disclosed,
not padded to look better or worse.

## Step 3 — Candidate fit, tested where possible, cited where not

Every VRAM number below for an already-installed model is **measured live on this machine**
(`ollama ps` / `server.log` `load_tensors` output), not a spec-sheet figure. Models not
installed locally are cited from current (2026) sources rather than assumed unchanged from
this engagement's earlier research.

| Candidate | Params | Real/cited VRAM (Q4-class quant) | Context | Code benchmark (cited) | Fits this machine? |
|---|---|---|---|---|---|
| **qwen2.5-coder:7b (current default)** | 7.62B | **5.21 GiB measured live** (100% GPU) | 32K native, 16K used | 88.4% HumanEval (Qwen2.5-Coder tech report, [arXiv:2409.12186](https://arxiv.org/abs/2409.12186)) | **Yes** — ~2.5-2.9 GiB headroom |
| **qwen2.5-coder:7b-instruct-q8_0** | 7.62B | **~7.7 GiB measured live** (weight buffers alone: 7165+552 MiB, before KV cache) | 32K native | Same model, higher precision — marginal quality gain over Q4_K_M | **Technically, barely** — leaves under ~1 GiB for KV cache + embedder; too tight to trust |
| **qwen2.5-coder:14b-instruct-q4_K_M** | 14.7B | **Does not fit — measured live.** `load_tensors` shows `CPU model buffer` + `CPU_REPACK model buffer` (~1.8 GiB pushed to CPU), not a clean GPU offload. Cold load: **24-34s, measured twice.** | 32K native | 89.6% HumanEval (cited, [localaimaster.com](https://localaimaster.com/blog/best-14b-coding-models)) | **No** — would blow FAST_PROFILE's 30s timeout on load alone |
| **qwen3:8b** | 8.19B | **4.98 GiB measured live** (37/37 layers to GPU: 4644+334 MiB) | 40K native, well above the 16K used | Qwen3-8B-Base reported comparable to Qwen2.5-14B-Base on coding/STEM benchmarks ([arXiv:2505.09388](https://arxiv.org/html/2505.09388v1)); no directly-comparable HumanEval figure found for the instruct 8B | **Yes** — comparable headroom to current default |
| DeepSeek-Coder-V2-Lite (16B MoE) | 16B (2.4B active) | **10-12 GiB at Q4_K_M** (cited, [Ollama library](https://ollama.com/mannix/deepseek-coder-v2-lite-instruct)) | 128K | Comparable to GPT-4-Turbo on code tasks per its own card | **No** |
| StarCoder2-15B | 15B | **~10 GiB at Q4_K_M** (cited) | 16K | ~73% HumanEval (cited) — already below qwen2.5-coder-14b's 89.6% | **No**, and lower quality even if it did |
| Codestral 22B | 22B | **~13 GiB at Q4_K_M** (cited) | 32K | Strong on RepoBench/long-context repo tasks | **No.** Also **MNPL license — non-production/non-commercial**, a real friction point for a redistributed default |
| Granite-code:8b | 8B | ~4.6 GB (cited, older IBM 2024 release) | 128K | No strong current benchmark evidence found; superseded by IBM's own Granite 3.3/4.x line | Plausible fit, but no evidence it beats the current model on quality |
| Qwen3-Coder | 30B MoE (3.3B active) minimum | **19 GiB at Q4_K_M** — no smaller dense/MoE tag exists (cited, multiple 2026 sources agree) | 256K+ | Best-in-class per several 2026 roundups, but at a size this hardware cannot run | **No** |
| Devstral Small 2 (24B) | 24B | Needs a 24GB-class GPU or 32GB Mac (cited) | — | 68% SWE-bench Verified | **No** |

**The most important test in this step wasn't a spec-sheet lookup — it was a live replay of
LIMITATIONS.md §1.1's exact failure class**, against the real axios index, on this machine,
today:

Two fresh questions targeting the same real files the original §1.1 investigation used
(`lib/core/settle.js`'s resolve/reject condition, `lib/core/buildFullPath.js`'s
`allowAbsoluteUrls` override), ground-truth verified by me against the current source before
asking:

**`qwen2.5-coder:7b` (current default):**
- `settle.js` question: **correct.**
- `buildFullPath.js` question: **wrong, and it reproduced the exact documented failure
  pattern.** The model's own answer quotes the code precisely and correctly explains the logic
  in its bullet-point walkthrough ("if `allowAbsoluteUrls` is `false`, it calls
  `combineURLs`") — then its topic-sentence conclusion states the opposite: "if requestedURL
  is already an absolute URL and allowAbsoluteUrls is false, buildFullPath() returns
  requestedURL untouched." Same failure shape LIMITATIONS.md §1.1 documented: right about the
  code, wrong about what it means, live on today's HEAD.

**`qwen3:8b`, same two questions, same evidence pipeline, real** `REPOGUIDE_INFERENCE_MODEL`
**env override (confirmed live: logs show `Inference model: qwen3:8b` for both):** **Both
answers were withheld by AnswerGate, not answered — a different failure mode, not a better
one.** Verbatim:
- `settle.js` question: *"I found relevant code but could not verify the answer against it, so
  I have withheld it rather than present something unreliable. Specifically: Numeric: 300
  (contradicts res.statusCode=200)"* — the model asserted a specific status-code number that
  isn't in the real evidence, and the numeric cross-check (LIMITATIONS.md §3.2/§3.4) correctly
  blocked it.
- `buildFullPath.js` question: *"...withheld... Fenced code block (not found in evidence):
  `if (baseURL && (false || false === false))  // false || true → true...`"* — the model
  emitted a fabricated code fragment (its own boolean-substitution scratch work,
  `false || false === false`, which isn't even valid JS in the source) that the fenced-code
  fabrication check (§3.3) correctly flagged as absent from evidence and blocked.

**Read together, this is a real, specific integration gap, not a wash.** `qwen3:8b` is a
"thinking" model (declared capability `[completion tools thinking]`), and
`src/ollama/inferencer.ts`'s `streamChat` reads only `parsed.message.content` — there is no
handling anywhere in the file for a separate `message.thinking` field, which is how Ollama's
chat API is meant to carry a thinking model's reasoning trace apart from its real answer.
The fabricated numeric guess and the fabricated boolean-substitution code snippet both read
exactly like scratch reasoning, not a real claim — consistent with chain-of-thought content
leaking into what RepoGuide treats as the final answer, which AnswerGate then (correctly, by
its own rules) flags as fabrication. Whether that's model-side (this model doesn't cleanly
separate thinking without `think:false`/a template change) or integration-side (RepoGuide
never asks it to), the practical result is the same: **on this exact test, qwen2.5-coder:7b
answered 2/2 (1 right, 1 wrong-but-delivered — the documented §1.1 ceiling); qwen3:8b answered
0/2**, both correctly caught rather than confidently wrong, but neither useful to a developer
asking the question.

**A real, load-bearing latency finding, independent of which model "wins":** `qwen3:8b`
defaults to Ollama's "thinking" mode (declared capability: `[completion tools thinking]`), and
`INFERENCE_MODEL_OPTIONS` in `inferencer.ts` sets no `think` flag and no `num_predict` cap to
bound it. Measured directly: the first synthesis call, once the model was finally scheduled,
took roughly 60-90 seconds warm — comfortably inside `DEEP_PROFILE`'s 120s timeout, but **would
blow through `FAST_PROFILE`'s 30s timeout** every time. On top of that, the request queued for
**over 6 minutes** behind RepoGuide's own background model traffic before Ollama even started
loading it (see Step 2's caveat) — a real interaction effect between "switch the generator
model" and "RepoGuide's background jobs never stop competing for the same GPU," not a defect
in the candidate model itself.

## Step 4 — Ranked recommendation

**Ranking criteria, in this project's own stated priority order (`CLAUDE.md`: privacy/local-first,
works across hardware, developer trust over confidence):** (1) fits alongside the
reranker+embedder without forcing other apps closed, (2) real comprehension quality at the
actual quantization used, (3) JSON/structured-output reliability, (4) latency against the
existing timeout budgets.

### 1. Keep `qwen2.5-coder:7b` (Q4_K_M) as the default — no switch

It is the only candidate that clears all four criteria without a new, unverified trade-off.
It fits with the most headroom of anything that fits at all (~2.5-2.9 GiB, live-measured), its
88.4% HumanEval score is real and sourced, its JSON-retry behavior is understood and already
tuned around (2-attempt retry in `fileAnnotationEngine.ts`), and its latency is the known
quantity every timeout budget in `performanceConfig.ts` was set against. **The documented
§1.1 branch-logic ceiling is real and reproduced live in this pass** — but nothing found in
Step 3 shows a same-VRAM-class alternative that measurably fixes it; the only model this
engagement found that *doesn't* share the bias (DeepSeek-R1:8b) was already tested for a
verification role and rejected on cost/benefit grounds independent of this task, and a full
swap to it hasn't been evaluated on RepoGuide's actual synthesis prompt shape.

### 2. `qwen3:8b` is not ready to be a candidate at all, until a specific integration gap is closed — and that gap, not model quality, is why it lost this round

Going in, it looked like the most promising alternative: comparable VRAM footprint, newer,
strong reported benchmarks, already on this machine. **The live test reversed that.** It
didn't answer either question wrong — it answered **neither**, both blocked by AnswerGate for
fabricating content (a wrong status-code number; a fabricated, invalid-JS boolean-substitution
snippet) that reads exactly like leaked chain-of-thought, not a real claim. `inferencer.ts`
never sets `think` and never reads a `message.thinking` field, so if this model's reasoning
trace isn't cleanly separated from its answer, RepoGuide's fabrication checks will keep
catching that scratch work and withholding — a 0% answer-delivery rate is a worse outcome for
a developer than the current model's documented-but-disclosed §1.1 ceiling, even though
withholding is individually the "safer" behavior. **This is fixable in principle** (set
`think: false`, or handle `message.thinking` as a separate, discarded channel) **but until
someone does that and re-runs this comparison, `qwen3:8b` is not a candidate — it's a blocked
experiment.** That fix, plus a proper multi-question comparison against LIMITATIONS.md §1.1's
full failure set, is the concrete follow-up this report recommends, not a switch.

### 3. Every other named candidate is disqualified on VRAM alone, several twice over

DeepSeek-Coder-V2-Lite, StarCoder2-15B, Codestral-22B, Qwen3-Coder (no sub-19GB tag exists),
and Devstral Small 2 all need more VRAM than this machine has, several by a wide margin.
Codestral additionally carries a non-production license that would matter if RepoGuide ever
shipped it as a default. Granite-code:8b is the one borderline case — it likely fits, but nothing
found in this research shows it beats the current model's quality, and it's an older (2024)
generation IBM has itself since superseded.

### 4. Leave `planningModel` alone — but fix the dead `qaGenerationModel` setting

Nothing in this task's scope calls the 3B planning model's fitness for its actual jobs
(classification, routing, normalization) into question — those are short, cheap, CPU-only
tasks a 3B model is a reasonable match for, and swapping it wasn't asked. But
`repoguide.qaGenerationModel` doing nothing when changed (Step 1) is an unrelated, real, small
bug independent of the model-fit question — worth its own one-line fix, separate from this
research task.

### A model-agnostic finding worth acting on regardless of which model wins

Ollama has shipped native schema-constrained "structured outputs" since well before this
installed version (0.33.3) — `format`/schema enforcement that makes malformed JSON
mechanically impossible rather than merely retried. `inferencer.ts` uses none of it today.
Adopting it would directly address the JSON-reliability criterion this task asked about, for
every model, current or future — independent of, and probably higher-value than, any model
swap this report considered.

## What this report did not do (disclosed, not hidden)

- No model was downloaded solely for this report; every VRAM/load number cited as "measured
  live" came from models already resident on this machine (`qwen2.5-coder:3b/7b/7b-q8_0/
  14b-instruct-q4_K_M`, `qwen3:8b`) or from cited external sources for everything else.
  Nothing was left behind: no new model pulls, no scratch files outside this report (temp
  question sets, logs, and eval outputs used during testing live under the session scratchpad,
  not the repo).
- The qwen3:8b comparison is two questions, hand-graded by direct reading against the real
  source — a real signal, explicitly not a statistically powered benchmark. Treat the
  recommendation in §2 accordingly.
- No code changes were made. `repoguide.qaGenerationModel`'s dead wiring and the
  `think`/`num_predict` gap are named as follow-ups, not fixed here, per the prompt's own
  scope.
