# T-009: Claims-first spike (can the 7B emit structured claims that we verify?)

> **Note 2026-12-01 (T-010):** add a third arm, "prose then convert": the 7B first answers in prose as in production, then a second call with the same model converts its own prose into the claim schema. Research on format restrictions (Tam et al., EMNLP 2024 Industry) found one-step JSON output can reduce reasoning accuracy while a two-step answer-then-format shape recovers much of it; this matters most for flow and explain questions. Pre-register it with the other arms; report all three side by side. Keep the reasoning/quote field before each value in the schema. Source: `docs/design/research/RQ-05-model-role-structured-claims.md`.

- **Phase:** Redesign phase 2 (evidence)
- **Goal metric:** whether asking the 7B for structured claims (JSON, schema-constrained) instead of free prose makes wrong claims mechanically catchable, and at what cost to answer quality. Feeds the model-role and trust-signal ADRs (T2, T4, T6).
- **Recommended model:** Opus
- **No product code changes.** The spike lives in `scripts/` and imports product modules from `out/` where it needs them.

## Inputs
- Retained prompts and drafts: `eval_data/runs/2026-10-31_stage2_baseline/`, `2026-10-31_stage2_after/`, and the dev-repo runs in `2026-10-25_benchmark/` (diskcache, ws only; agenda is SEALED and not used). Human adjudications for those drafts.
- Ollama structured outputs (`format` with a JSON schema). Known caveats: put a reasoning or quote field before each value; cap `num_predict`; repair and reject malformed output.

## Rules
- Model: qwen2.5-coder:7b only, same options as production except the output format. One run per prompt, no retries. Check free RAM first; one repo per invocation.
- Explicit paths for git add; no push; stale-lock check; `git --no-optional-locks`.

## Part 0: pre-register
`docs/design/research/T-009_PREREGISTRATION.md`: the claim schema (at least: claim type in {defined_in, calls, called_by, value_of, condition, behaviour, other}, subject symbol, object, file, line, evidence id, a verbatim quote from the evidence, and a one-sentence plain claim), the prompt wording, the verification rules per claim type (against the packet's facts, items and call-edge facts, and where needed against a fresh no-model index of the same repo at the pinned SHA), the scoring rules, predictions, and the refutation condition. Frozen before any model call.

## Part 1: run
For every selected prompt (target about 64: 28 stage-2 after-run plus the 36 dev benchmark questions; fewer if some prompts cannot be rebuilt, say how many), send the same evidence with the claims schema. Retain raw output, parsed claims and timings under `eval_data/runs/2026-11_claims_spike/` (gitignored, gzipped copy in the archive folder outside the repo).

## Part 2: verify and score
Report with denominators:
- JSON validity and repair rate; claims per answer; share of claims by type.
- Verifiability: share of claims that can be checked mechanically (by type).
- Verification accuracy: of claims marked VERIFIED, how many are actually correct (human check on all, or a seeded sample of at least 60 if more); of claims marked FAILED, how many are actually wrong.
- Catch rate: on drafts previously adjudicated WRONG or PARTLY, how many of their wrong statements appear as claims that FAIL verification.
- Answer quality: an answer rendered from VERIFIED claims only (plus an "unverified" section) vs the original prose draft, scored with the frozen rubric on the same questions. Does accuracy of what is shown as verified reach T6 (95%)? What is lost?
- Latency and tokens vs prose.

## Part 3: verdict
Is claims-first viable on the 7B for which question classes (Q5 flow, Q6 explain especially), what fails (schema adherence, invented ids, quotes that do not match), and what the product design would need. Options for the ADR. Say plainly if the result is negative.

## Output and Definition of Done
- `docs/design/research/T-009_CLAIMS_FIRST_SPIKE.md`, preregistration, scripts under `scripts/`, a small scores JSON under `eval_data/benchmark_stage2/claims_spike_2026-11/` (new folder).
- Report `docs/tasks/T-009-claims-first-spike.report.md`; `docs/BUILD_LOG.md` line; ledger rows for new findings.
- Nothing under `src/` changed; clones deleted.
- One commit with explicit paths: `docs: T-009 claims-first spike`. Then `git status --short`.
