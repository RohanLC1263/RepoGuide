# Claude Code prompt: implement #7 — route background QA generation off the GPU-resident model

Read `ALL_8_ISSUES_EVIDENCE_2026-09-06.md` (issue #7) and `ISSUES_1_3_7_INVESTIGATION_2026-09-06.md`
first for the exact evidence behind this. This one ships code. Apply CLAUDE.md's Definition of
Done in full: tests pass, wired into the real entry point, no orphaned scratch files, docs
updated in the same change.

## Context (don't re-derive, just confirm still true)

Two independent, both-live background Q&A generators exist:
- `ComprehensionQAGenerator` — fires once at startup if the cache is empty, uses
  `profile.inferenceModel` (7B, GPU-resident, `num_gpu: 99`).
- `QAGenerator` — fires 30s after every full reindex, uses `profile.planningModel` (3B,
  CPU-only by design, `num_gpu: 0`).

Measured, real contention test: background traffic on the 7B added **+15,647ms** to a concurrent
foreground interactive query; identical background traffic on the 3B added **+406ms**. Quality
check (n=3, real CraftConnect symbols) found 3B output substantively equivalent to 7B for this
task. Both of the task's original gating conditions are met — this is fix-ready.

`package.json` already declares `repoguide.qaGenerationModel` but nothing currently reads it
(confirmed dead in the original #7 finding).

## What to implement

1. **Wire `repoguide.qaGenerationModel` for real.** Add it to `performanceConfig.ts`'s
   `getProfile()` following the exact same config-read + env-override pattern already used for
   `inferenceModel`/`embeddingModel`/`planningModel`. Confirm first whether the existing pattern
   treats an empty/unset override as "fall through to a default" (check how the other three
   settings behave when unset) and match that convention rather than inventing a new one.

2. **Default to `planningModel`, not a copy of `inferenceModel`.** Per the evidence, when
   `qaGenerationModel` is unset, `ComprehensionQAGenerator` should use `profile.planningModel`'s
   value — not `profile.inferenceModel` (today's actual behavior) and not a separately hardcoded
   model string. Check `package.json`'s current declared default for `qaGenerationModel`
   (previously found to be `"qwen2.5-coder:7b"`, which would contradict this evidence) and
   correct it if it does.

3. **Point `ComprehensionQAGenerator` at the new setting.** Its two call sites currently reading
   `profile.inferenceModel` (`comprehensionQAGenerator.ts`, confirmed at the lines that build the
   Ollama request) should read the resolved `qaGenerationModel` value instead. Leave
   `QAGenerator` untouched — it already uses `planningModel` correctly and was not part of this
   fix.

4. **Re-verify live, not just offline.** Re-run the actual contention scenario end to end after
   the change: concurrent background comprehension traffic (now routed through the new setting's
   resolved model) plus a foreground interactive query, real Ollama calls. Confirm the measured
   degradation is now in the same low range as the original 3B measurement (~+400ms), not the
   original 7B range (~+15.6s). Also re-run the quality spot-check (3B vs 7B outputs) if not
   already sufficiently covered, and note if `qaGenerationModel`'s default now differs from
   `inferenceModel` in a way that changes real annotation quality in practice, not just in the
   n=3 sample already tested.

5. **Test coverage.** Add or extend tests covering: the new env-override/config-read path for
   `qaGenerationModel` (mirror whatever `performanceConfig.test.ts` already does for
   `planningModel`), and that `ComprehensionQAGenerator` resolves the model correctly when the
   setting is unset (falls back to `planningModel`) vs explicitly set.

## Docs to update in the same change

- `package.json`: correct `qaGenerationModel`'s description to state what it now actually
  controls and its real default/fallback behavior.
- `LIMITATIONS.md` / `ROADMAP.md`: search both for any existing mention of `qaGenerationModel`
  being a dead/unwired setting (from the original #7 audit) and update or remove that entry —
  don't leave stale "this doesn't do anything" language standing next to a setting that now
  works.
- `CHANGELOG.md`: add an entry with the real before/after contention numbers, the same way the
  #2 packing-floor entry cites its real numbers.

## Deliverable

Report: what was implemented, the real live re-verification numbers (not the prior round's
numbers restated as fact), full test-suite status, and the doc updates made. If live
re-verification doesn't reproduce the improvement the offline evidence predicted, say so plainly
rather than shipping on the strength of the investigation-round numbers alone.
