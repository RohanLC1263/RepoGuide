# Claude Code prompt: investigate all 8 known issues until each has a fix-ready design

Read, in order, before starting: `REPOGUIDE_CRAFTCONNECT_ANSWER_VERIFICATION_2026-09-06.md`,
`CRAFTCONNECT_FAILURE_ROOT_CAUSE_REPORT_2026-09-06.md`, `EVIDENCE_FOR_PERMANENT_FIX_2026-09-06.md`,
and `LOCAL_MODEL_FIT_REPORT_2026-09-06.md` (all in `docs/engineering-log/`). Together they
establish 8 distinct, real issues, at very different levels of readiness. This task's job is to
bring **every one of the 8** to the same evidence bar the packing-formula issue (#2) already
reached: real numbers, tested candidate designs, honest disclosure of what would and wouldn't
regress — not to fix them yet. **No fixes applied in this pass**, including the two that look
trivial (#6, #7) — investigate them to the same rigor, and if a fix genuinely turns out to be
zero-risk, say so explicitly and name it precisely rather than applying it silently.

Work through these in whatever order is efficient given shared infrastructure (several reuse the
same instrumentation approach), but report on all 8 distinctly — don't merge them back into
fewer categories than the evidence supports, the way the earlier passes correctly refused to
collapse 4 shapes into 2 mechanisms.

## 1. Reranker score itself wrong (Track A, Case 1 shape)

The cross-encoder reranker scored a stale docstring (0.950) higher than the correct logic
(0.784) for the `llm_router.py` fallback-chain question. Find out **why the reranker itself
prefers the wrong passage**, not just that it does:
- `crossEncoderReranker.ts` truncates each passage to `PASSAGE_CHARS = 1200` chars before scoring
  — get the actual truncated text fed to the reranker for both the docstring chunk and the real
  `get_backend` logic chunk in this exact case. Does truncation cut off the part of `get_backend`
  that would make it obviously more relevant, or is the reranker seeing the full decisive content
  and still preferring the docstring?
- Test both backends (`bge-reranker-base` and `ms-marco-MiniLM-L-6-v2`) on this exact
  (question, passage) pair — does the choice of reranker backend change the outcome, or is this
  bias shared across both?
- Sample 5-8 more cases with the same shape (a prose/docstring passage vs. a functionally
  decisive code passage, both plausible matches for the question) to see if "reranker favors
  prose-shaped text over logic-shaped text" is a general, quantifiable bias or specific to this
  pair. If general, is it query-phrasing-dependent (rephrase the question and see if the
  preference flips)?

## 2. Packing formula override (Track A, Case 2 shape) — broaden the existing validation

This one already has a tested candidate (lexRel weight 0.75 → ~0.1-0.2) validated on 10 cases.
Broaden it before calling it design-ready: run the same re-sort test against a larger real
sample — 30-40 questions across both CraftConnect and axios, if axios's golden set/index
supports this cheaply — and report the full regression picture (not just "6/6 still pass").
Also test the alternative floor-rule design named in the prior report (guarantee packing for
items whose raw score exceeds ~0.95) against the same broader sample, so there's a real
comparison between the two candidate designs, not just one tested option.

## 3. Vocabulary gap (Track B, sub-cause 1)

Design and **test** (not just propose) a query-rewriting or expansion strategy against the real
logged failures (`validate_gemini_config`/`lifespan`, `pdf_generator.py`'s font fallback, and any
of the other ambiguous cases from the 8-sample set). Candidate directions to actually try, not
just list: generating 2-3 synthetic rephrasings of the question before retrieval (e.g., via the
existing planning-model call, if latency allows) and taking the union/best of their retrieval
results; or giving docstrings/comments extra indexing weight specifically for BM25. Measure real
BM25/vector rank shift for the known-failing cases under each candidate, and check the same
candidates against 5-8 currently-working questions to confirm no regression (mirroring exactly
how #2's validation was done).

## 4. Fusion-weight discard (Track B, sub-cause 2)

The prior report identified this precisely but didn't instrument it. Add the equivalent of
Track A's diagnostic dump to `hybridRetrievalFusion.ts`'s `combinedScores` computation (gated,
reverted after use, exactly like the prior pass's `evidencePrompt.ts` instrumentation). Get real
per-channel and combined scores for the `verify_ownership` case and 5-8 new samples targeting
`flow_tracing`-routed queries specifically (PageRank weight 0.6). Test a candidate fix the same
way #2's was tested: either a lower PageRank weight for this strategy, or a "per-channel topK
survivor floor" — apply both candidates offline to the same logged numbers and report which
(if either) rescues the known failures without demoting anything that currently survives fusion
correctly.

## 5. No evidence-vs-evidence contradiction detection

This is a design question, not a parameter search — scope what a fix would even look like before
concluding one is worth building. Note the relevant prior failure: `LIMITATIONS.md` §1.3 tried
an LLM-based self-consistency re-ask and found the verifier shares the generator's plausibility
bias (0/3 caught) — so "ask the model if these two chunks agree" is a known dead end, not a
fresh option. Investigate whether a **deterministic** check is feasible for the narrow case that
actually occurred here: same-file docstring/comment vs. the function body it describes
disagreeing (e.g., a lightweight heuristic — does the packed docstring's stated behavior overlap
with control-flow keywords present in a co-located function body, flagged for the model to
address explicitly rather than silently trust). Report whether this narrower, deterministic
version seems buildable and worth it, or whether it's likely to be as unreliable as the LLM-based
attempt — with reasoning, not a guess.

## 6. `planningModel` has no override path

Check for a deliberate reason it might have been left unconfigurable (grep commit history/
comments near `getProfile()` and the 3B model's usage sites) before concluding this is simply an
oversight. If no deliberate reason surfaces, the design is straightforward — mirror
`inferenceModel`/`embeddingModel`'s existing pattern (`repoguide.planningModel` setting +
`REPOGUIDE_PLANNING_MODEL` env override) exactly. Confirm there's no hidden coupling (e.g., other
code assuming `planningModel` is always `qwen2.5-coder:3b` specifically, such as a hardcoded
context-length or prompt-format assumption) that an override could silently break — grep every
one of the 12 files that use `planningModel` for such assumptions.

## 7. `qaGenerationModel` dead setting

Before designing the fix, resolve the actual product question: does background QA-cache
generation genuinely warrant a **separate** model from general planning (different latency/
quality tradeoff — it runs in the background, off the interactive path, so a larger/slower model
might be tolerable there in a way it isn't for interactive planning), or was this setting
aspirational scaffolding that should just be retired in favor of reusing `planningModel`? Look at
`QAGenerator`'s actual real usage pattern (how often it runs, what it's used for, current
latency) to inform which direction is the better permanent design — wire the setting up for real,
or remove it and update `package.json`'s description to stop advertising a control that doesn't
exist.

## 8. No JSON schema/structured-output enforcement

Confirm Ollama 0.33.3 (the version already measured as installed in the local-model-fit report)
actually supports schema-constrained decoding (the `format` field accepting a JSON schema, not
just `"json"`) — check Ollama's real current docs/API reference, don't assume from memory.
Prototype it against one real call site in `fileAnnotationEngine.ts` (the file already named as
using the 2-attempt retry pattern) — same schema the prompt already requests in text, expressed
as a real JSON schema passed via `format`. Measure: does malformed-JSON retry frequency actually
drop in a real side-by-side sample (run N annotation calls with and without schema enforcement,
compare retry-trigger rate), and does latency change meaningfully? Report whether this is a
clean drop-in improvement or has real trade-offs (e.g., some models' quality degrading under
strict schema constraints — check if this is a documented concern for `qwen2.5-coder:7b`
specifically).

## Deliverable

One dated report, `docs/engineering-log/ALL_8_ISSUES_EVIDENCE_<date>.md`, with one section per
issue in the numbering above. For each: an explicit, honest **fix-ready or not** verdict (issue
#2 should end this pass more thoroughly validated than before; some of the other 7 may reach
fix-ready here, some may not — report each on its own merits). Where a design is tested,
show the real before/after numbers the way #2's weight-0.1 test did. Where a fix turns out
trivial and zero-risk (most likely candidates: #6, #7), name the exact change precisely rather
than applying it — that decision is Rohan's to make, not this pass's. Definition of Done for
this task is evidence and design quality per issue, not code shipped; note any issue where you
genuinely cannot reach fix-ready clarity within this pass, and say what specific next step would
close the remaining gap, rather than stretching a thin finding into a false "ready" verdict.
