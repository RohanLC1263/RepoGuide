# RQ-08 Background work and model contention

**Task:** T-010 Part B. **Date:** 2026-12-01. **Feeds:** D8 (background work). **Requirements:** P6 (answers never wait on background work), P2, P5, C2, C7.

**Labels:** [peer], [docs], [pract], [mkt] as in RQ-01.

## Problem

After indexing, three timers start model work: file annotations on the 7B (`indexManager.ts:726-740`), community summaries on the 7B (`:659-665`), Q&A pre-generation on the 3B (`:743-749`), plus the brain rebuild and comprehension job [source, AB 3.2]. Nothing pauses them while a question is answered; no guard exists in `src/` [verified-live grep, gap matrix A1]. During one stage-2 question, 6 of 7 `/api/chat` calls were annotations (AB 4.2). `streamChat` unloads the model before every call when `resetModelBeforeSynthesis` is on (`inferencer.ts:55`), so background calls also pay, and cause, reloads. The repo's own setting text records a live measurement: routing background Q&A through the 7B added ~15.6 s to a concurrent interactive query vs ~0.4 s on the CPU 3B (`package.json:79`) [source].

## Options

**A. Foreground-first scheduler.** One in-process queue for every model call with two priorities. Interactive calls go first; background calls run only when no question is in flight and stop between items when one arrives (cooperative: finish or abort the current request, then yield). Background batches are small (one file per call) so the wait is bounded.

**B. Separate the hardware.** Background work on CPU models only (as the Q&A generator does), interactive on the GPU 7B; or a different, smaller model for annotations.

**C. Do less background work.** Cut generators nobody reads (RQ-07); make the rest lazy (annotate a file only when retrieval first needs it, cache by content hash).

**D. Rely on Ollama's own scheduling.** `OLLAMA_NUM_PARALLEL` lets one loaded model serve several requests concurrently; `OLLAMA_MAX_LOADED_MODELS` controls how many models stay resident; `keep_alive` controls unloading; queued requests wait (`OLLAMA_MAX_QUEUE`).

## Published evidence

- **Ollama FAQ:** `keep_alive` per request overrides the server default; there are server settings for parallel requests, loaded models and queue length; parallel requests multiply the context memory. [docs] https://docs.ollama.com/faq. Defaults differ across versions and secondary sources (one says `NUM_PARALLEL` defaults to 1, another to 4 or 1 depending on memory) [pract], so the product cannot assume a value; it can only control its own call order.
- Ollama is maintained (v0.40.19 "26 Nov" 2026, MIT) [docs] https://github.com/ollama/ollama.
- **Our own:** the 15.6 s vs 0.4 s measurement (`package.json:79`) and the 6-of-7 observation (AB 4.2). [source, verified-live in T-001]
- How other local assistants schedule background indexing against chat (Continue, Cline, Tabby): not established from primary sources in this research; Unknown.

## Fit with our constraints

| | P6 | C2 (8 GB VRAM) | C7 determinism | Effort |
|---|---|---|---|---|
| A scheduler | Meets it by construction | No extra memory | Helps: synthesis no longer shares the model with unrelated calls | Medium (one queue around `streamChat` and `/api/generate`) |
| B separate hardware | Helps | CPU RAM is the scarce resource (2-4 GB free) | Neutral | Low |
| C do less | Reduces the problem | Saves memory and time | Neutral | Low |
| D Ollama parallel | Concurrent calls share GPU time and multiply KV-cache memory | Risky at 8 GB with a 16k context | Concurrent batching can change outputs | None |

## Risks

- A cooperative scheduler cannot interrupt a long background generation already running; cap background `num_predict` and batch size so the worst wait is a few seconds, and measure it.
- Cloud mode (D9) changes the picture: background work should never go to a cloud provider by default (cost, rate limits of ~40 requests per minute reported for NVIDIA's free tier, R4, and privacy), so the scheduler must also route by provider.

## What to measure to decide

- On the hardware floor: P2 latency for the same question with background work idle vs active, before and after the scheduler (a small script around the stored stage-2 questions; not in any phase-2 task, proposed).
- T-007 can record model-seconds and RSS of background stages at size, if they run.

## Tentative recommendation

**C then A:** first remove the background generation nobody reads (RQ-07), then put every model call behind one foreground-first queue with small, abortable background units; keep any remaining background generation local-only, never on a cloud provider unless the user enables it explicitly. Do not rely on Ollama's parallelism on the 8 GB floor. **Confidence: high.**
