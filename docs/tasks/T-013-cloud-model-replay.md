# T-013: Stronger cloud model on the stored prompts (how much of the gap is the 7B?)

> **Note 2026-12-01 (T-010):** before any call, read the NVIDIA API Trial terms shown for your account and record the version/date and the data-use clause in the preregistration (secondary sources disagree on whether prompts may be used to improve NVIDIA products), and record the rate limit shown on the account page instead of the reported ~40 requests per minute. If the terms do not clearly allow evaluation on public code, stop and ask the owner. Source: `docs/design/research/RQ-09-model-providers-local-and-cloud.md`.

- **Phase:** Redesign phase 2 (evidence)
- **Goal metric:** draft accuracy of a large cloud model on exactly the prompts the 7B saw, against the frozen rubric, so we know how much of the accuracy gap (T7) is the local model and how much is retrieval, packing or the question. Feeds the model-provider and model-role ADRs (C3, risk R4).
- **Recommended model:** Sonnet
- **No product code changes.** Scripts in `scripts/`, evaluation only.

## Rules
- **Public repositories only.** Use the stored prompts for diskcache, ws (benchmark dev repos, `eval_data/runs/2026-10-25_benchmark/`), the stage-2 runs (`2026-10-31_stage2_baseline/` and `_after/`, diskcache, ws, tinydb). Never agenda (sealed), never CraftConnect or any private code. Before sending, scan every prompt: abort if it contains CraftConnect content.
- **Strip local paths before sending** (ledger #88/#108: evidence ids embed absolute local paths and the username): replace them with repo-relative paths, record that the prompt was changed only in this way, and keep a hash of both versions.
- Provider: NVIDIA's API catalog (OpenAI-compatible endpoint), free endpoint models only. Read the key from the `NVIDIA_API_KEY` environment variable; never print it, log it or write it to a file. Pace to stay under the account's rate limit (about 40 requests per minute reported; check the dashboard value); no retry loops beyond one retry on a transient error.
- Pick two models and record exact names: (a) the strongest free general or reasoning model available, (b) the strongest free code model (prefer the Qwen coder family to isolate size from family). Same temperature 0 and the same messages as the 7B saw.
- Explicit paths for git add; no push; stale-lock check; `git --no-optional-locks`.

## Part 0: pre-register
`docs/design/research/T-013_PREREGISTRATION.md`: the prompt set and count, the two models, the scoring method (the frozen benchmark rubric with human contradiction review, and the mechanical scorer views used in the stage-2 work), predictions per question class, and the refutation condition. Frozen before any call.

## Part 1: run and score
Run each prompt once per model. Retain outputs under `eval_data/runs/2026-11_cloud_replay/` (gitignored; gzipped copy in the archive folder outside the repo). Score every draft. Report, with denominators and Wilson intervals, per repo and question class: CORRECT / PARTLY / WRONG for the 7B (stored adjudications), model (a) and model (b); paired improved/worsened counts; false claims; the share of 7B misreads (needed code present in the prompt) that the cloud models get right; questions where even the cloud models fail with the evidence present (the remaining true hard cases); latency per call.

## Part 2: what it means
Estimate what T7 would be with a cloud model and the current retrieval, and what is left for retrieval, packing and deterministic answers to fix. Compare with the graph-only results on the call-graph questions. Note any answer where the cloud model is more confidently wrong than the 7B. State plainly the limits: about 90 prompts, public repos in one domain, one adjudicator, free models that may change.

## Output and Definition of Done
- `docs/design/research/T-013_CLOUD_MODEL_REPLAY.md`, preregistration, scripts, a small scores JSON under `eval_data/benchmark_stage2/cloud_replay_2026-11/` (new folder; no key, no local paths).
- Report `docs/tasks/T-013-cloud-model-replay.report.md`; `docs/BUILD_LOG.md` line; ledger rows for new findings.
- Nothing under `src/` changed. One commit with explicit paths: `docs: T-013 cloud model replay`. Then `git status --short`.
