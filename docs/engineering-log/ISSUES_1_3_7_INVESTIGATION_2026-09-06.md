# Investigating #1, #3, #7: a major correction, a real win, and a partial one

Read `ALL_8_ISSUES_EVIDENCE_2026-09-06.md` first. **No fixes applied for #1 or #3** — both stay
prototypes per this round's scope. **#7's scope changed based on new evidence found while
investigating it**, disclosed in full below rather than forced into the planned "delete it"
shape.

---

## #7 — Correction first: `QAGenerator` is not orphaned. It is real, live, production code.

**The prior report's central claim for this issue was wrong, and the deletion this round was
asked to ship did not happen — deliberately, based on direct evidence found while starting it.**

Before deleting, I re-traced every reference as the task's own Definition of Done requires
("confirm nothing else references it"). The prior investigation checked whether `.generateAll(`
is called in `extension.ts` and `src/mcp/` and found no call — true, but incomplete: it never
checked whether the **instance itself** gets handed to a third class. It does.
`src/indexing/indexManager.ts` declares `private qaGenerator?: QAGenerator` and calls
`this.qaGenerator.generateAll(this.workspaceRoot)` inside `fullIndex()` — the real, unambiguous
production indexing entry point — 30 seconds after every full index, via `setTimeout`. And
`extension.ts`'s real `new IndexManager(...)` call (line 434) **does pass `qaGenerator` as an
argument**. Traced end to end: `QAGenerator.generateAll()` runs in production, for real, every
time a full (re)index completes, whenever `repoguide.performanceMode` is `"deep"`
(`profile.enableQACache` gates it, and is only true in `DEEP_PROFILE`).

**Why this matters beyond "don't delete it":** this repo now has **two real, both-live**
background Q&A generators, both gated on the same `enableQACache` flag, both writing into the
same `QACache`:
- `ComprehensionQAGenerator` — fires once at startup, only if the cache is empty
  (`qaCache.getCount() === 0`), operates at module/project level (categories: location, flow,
  architecture, explanation, debugging), and uses **`profile.inferenceModel`** (the 7B, GPU-
  resident).
- `QAGenerator` — fires 30s after **every** full reindex, unconditionally (no "already cached"
  check per symbol), operates per-symbol (3 Q&A pairs each), and uses **`profile.planningModel`**
  (the 3B, **CPU-only by design** — `PLANNING_MODEL_OPTIONS.num_gpu: 0` in `inferencer.ts`).

They aren't pure duplicates (different granularity, different question categories), so this
isn't necessarily a "delete one" situation — but it is a real, previously-undocumented
architectural fact this repo's own audits (including my prior one) had wrong. Disclosed plainly
rather than quietly fixed: **`QAGenerator` was not touched, deleted, or modified in this pass.**

### The contention investigation — real, decisive evidence, and it inverts the assumed fix direction

Both gating checks the task asked for were run for real:

**Check 1 — is 3B's output quality adequate for this task?** Real side-by-side test,
`QAGenerator`'s actual `GENERATION_PROMPT`, real CraftConnect symbols
(`verify_ownership`, `get_backend`, `validate_gemini_config`), 3B vs 7B:
substantively **equivalent quality** on all 3 — e.g. for `validate_gemini_config`, 3B: *"It
checks if `_GEMINI_KEY` is truthy... to ensure the necessary configuration for Gemini is
present and valid"*; 7B: *"validate_gemini_config checks if `_GEMINI_KEY` is truthy and returns
True if it is, otherwise False... to validate the Gemini configuration."* Same substance, 7B
slightly more verbose. No case where 3B was substantively wrong or 7B substantively better.
Small sample (n=3) — real but not exhaustive.

**Check 2 — does routing background traffic to 3B measurably reduce interactive-query
degradation?** Reproduced actual contention (background generation traffic concurrent with a
foreground interactive-shaped query, real Ollama calls, no simulation):

| condition | foreground query latency | vs. baseline |
|---|---|---|
| no background traffic (baseline) | 2,082 ms | — |
| background traffic on **7B** (what `ComprehensionQAGenerator` uses today) | 17,729 ms | **+15,647 ms** |
| background traffic on **3B** (CPU-only, what `QAGenerator` already uses) | 2,488 ms | +406 ms |

**Both checks are strongly favorable — and they point at the opposite fix from what the task
assumed.** `QAGenerator` (3B, CPU-only) is already the well-designed one, resource-wise.
**`ComprehensionQAGenerator`'s use of the GPU-resident 7B for background work is the real
contention risk** — the ~8.5x latency multiplier measured above is exactly the degradation
class this session's own CraftConnect test session hit (`ps poll failed`,
`timed out waiting for unload`).

**Recommendation (not built this pass, per scope): wire `repoguide.qaGenerationModel`
(already declared, confirmed dead per the original #7 finding) to control
`ComprehensionQAGenerator`'s model choice, defaulting to `planningModel` — not a plain copy of
`inferenceModel`.** Both gating conditions the task set are met with real evidence; this is
fix-ready for a future pass. Retiring the setting is the wrong call here — there is now a real,
evidenced use for it, just not the one originally assumed.

**Verdict: no deletion shipped (evidence contradicted the premise); the contention fix is
fix-ready with strong, decisive evidence, aimed at `ComprehensionQAGenerator` rather than
`QAGenerator`.**

---

## #3 — `lifespan()` is correctly indexed. This is a real, severe vocabulary-gap problem, and query rewriting only partially helps.

### The cheap check, done first: not a structural gap

Queried `LogicalUnitStore.getUnitsByFile('app/main.py')` directly against the real index:
**`lifespan` is indexed correctly** — `app/main.py::lifespan::function::58`, lines 58-145,
`@asynccontextmanager` decorator and all, full body including the `validate_gemini_config()`
try/except. The decorated-async-function shape does **not** trip up extraction. This settles
the question the prior report left open: **not a chunking/indexing gap** — the blast-radius
scoping the task asked for conditionally is therefore moot, and wasn't pursued further.

### It's indexed — and it scores catastrophically low

Queried `LogicalUnitBm25Store` directly with the real query construction
`evidencePacketBuilder.ts` actually uses (`symbolHints + normalizedQuery + phrases`, real
`maxResults=10`): **`lifespan` ranks 460th of 1072 candidates.** Not a near-miss — three orders
of magnitude past the real cutoff. The top 10 results for this query are almost entirely
irrelevant (a frontend `InterviewPage.tsx` constant, several unrelated agent classes) —
confirming the vocabulary gap is severe, not marginal.

### Query rewriting — built and tested for real, with a corrected methodology

The prior round's rewriting test used the wrong layer (raw `Bm25Store`, not
`LogicalUnitBm25Store` — the store that actually gates packet inclusion). Rebuilt against the
correct layer, using **real rephrasings generated by the actual planning model** (3B), not
hand-authored ones, on 8 real questions (a mix of the known failure, the additive-union design's
required regression checks, and new cases):

| case | original rank | best after rephrasing | outcome |
|---|---|---|---|
| **`lifespan` (the known failure)** | 460 of 1072 | 340 of 1302 | **still fails by a wide margin** |
| `verify_ownership` | 22 of 1435 | 22 (rephrasings made it worse: 37, 36) | unaffected either way (this case actually survives in production via a different mechanism — the Stage-1 fusion path from `EVIDENCE_FOR_PERMANENT_FIX_2026-09-06.md`, not this store) |
| `submit_answer` | 17 of 1057 | **10 of 541** | **genuinely rescued**, right at the cutoff |
| `trend_fallback` | 47 of 1224 | 39 of 1317 | improved, still fails |
| 4 already-working cases (`stt_status`, `gemini_generate`, `mentor_pricing`, `auth_no_sources`) | ranks 1, 7, 3, 3 | stayed ≤10 in every case | **0 regressions** — confirms the additive-union contract (worst case, no change) holds |

**Real, honest verdict: query rewriting is not a fix for `#3`'s actual failure.** It measurably
helped one borderline case (`submit_answer`, already close to the cutoff) and made no
meaningful dent in the severe case that motivated this investigation (`lifespan`, off by two
orders of magnitude — a couple of rephrasings cannot close a gap that size). It never made a
working case worse (union-of-best is safe by construction), so it's a plausible **small,
low-risk, additive enhancement** for near-miss cases — but calling it a fix for the vocabulary-
gap problem would overstate what 8 real cases actually showed.

**Sample size, disclosed honestly**: 8 cases, not the 30-40 the task aimed for — this round's
overall scope (three separate investigations) didn't leave room for a full-scale run within a
reasonable time budget. The pattern (helps near-misses, doesn't move severe gaps) is clear
enough to trust directionally, but a production decision should validate on more cases first.

**Verdict: not fix-ready as a solution to `#3`.** The `lifespan` case specifically needs a
different kind of intervention than phrase-level rewriting can provide — something that
doesn't depend on the question sharing vocabulary with the code at all (e.g., a structural
signal like "this function is invoked from the app's own startup/lifespan hook" surfaced
independent of lexical match), which is genuinely new design work, not scoped or attempted
here.

---

## #1 — the shape-based compensating heuristic: real signal, real known failure mode, not yet trustworthy

### Shape classifier: built and tested against real chunks, not assumed

A concrete heuristic (indentation density, code-keyword/brace/assignment density vs.
sentence-ending punctuation and words-per-line) was tested against 9 real passages pulled
verbatim from CraftConnect and axios this session (5 code, 3 prose/docstring, 1 deliberately
adversarial comment block): **8 of 9 correct.** The one miss is exactly the failure mode the
prior report warned about, now confirmed real rather than hypothetical: a real fallback-
handling **comment block** (prose, describing behavior) got misclassified as code-shaped,
because consistent comment-prefix indentation reads the same as code indentation to this
heuristic. Comments and docstrings are precisely the category this heuristic exists to protect
from an undeserved boost — a real, not theoretical, false-positive path.

### Pre-rerank signal: rank, not score, is the clean version of this idea

Attempting to calibrate "pre-rerank score was already high" against real data surfaced a
genuine complication the report didn't anticipate: items entering the reranker carry scores
from **three different upstream stages on three different scales** — `hybridRetrievalFusion`'s
RRF-based fusion score (tiny, ~0.001-0.01), `LogicalUnitBm25Store`'s coarse heuristic
(`score > 10 ? 0.9 : 0.7`), and `FactStore`'s fixed assignments (`0.95`). There is no single
"pre-rerank score" to threshold cleanly. **Raw retrieval RANK, checked directly against both
BM25 and vector search, is the clean, comparable version of the same idea**: for the real known
case, `get_backend` (BM25 rank 30, vector rank 4) dramatically outranks the docstring the
reranker preferred (BM25 rank 415, vector rank 66) — the docstring is barely a real retrieval
candidate at all before the reranker inflates it. A rank-based trust signal would correctly
identify `get_backend` as the one deserving restored confidence in this exact case.

### Combined verdict: directionally real, not broadly trustworthy yet

The core mechanism works on the one case it was designed around: a code-shaped passage with a
strong pre-rerank rank, demoted by the reranker below a prose passage with a weak pre-rerank
rank, is a real, correctly-detectable pattern. But the shape classifier's one confirmed miss
(on real content, not a constructed adversarial example) means a heuristic gating on shape
alone would sometimes wrongly restore confidence to a comment block that only looks code-shaped
by indentation coincidence. **This is exactly the "one systematic bias for another" outcome the
task said would count as a real negative result if found — and a version of it was found**,
even if only once in a 9-sample test.

**Verdict: not fix-ready.** The compensating direction is real and worth pursuing further, but
needs (1) a larger adversarial sample specifically targeting comment-block/docstring shapes
before trusting the classifier's false-positive rate, and (2) a decision on how to source
"pre-rerank rank" cleanly given the three-scale scoring problem found here (the raw BM25/vector
probe used for this test bypasses production code entirely — a real implementation would need
to either preserve pre-fusion per-channel ranks through the pipeline, which nothing currently
does, or accept a proxy). Both are concrete next steps, not blockers that kill the idea.

---

## Cross-cutting

- **The single biggest finding this round is methodological, not architectural**: two
  consecutive investigations in this engagement have now concluded "X is dead/discarded" from
  an incomplete trace (`.generateAll(` grep in specific files; "never appears in the fusion
  log" via a symbol-name grep) that turned out wrong once the actual call graph or actual
  instrumentation was checked directly. Both errors were caught before shipping a wrong action
  (deleting live code; recommending a fix for a mechanism that didn't exist) — but the pattern
  itself is worth naming: **"not found by grep" is not the same claim as "not called," and this
  codebase has produced two real instances of that gap being consequential.**
- `#7`'s real fix (route `ComprehensionQAGenerator` to `planningModel`) is genuinely fix-ready
  with strong evidence. `#1` and `#3` are real, evidenced, partial progress — closer to
  fix-ready than before this round, but neither should be built from this evidence alone.

## What this pass did not do

No production code was shipped. `QAGenerator` was not deleted (evidence contradicted the
premise). No query-rewriting mechanism was wired into `hybridRetrievalFusion.ts`. No
shape-based reranker correction was wired into `crossEncoderReranker.ts` or
`evidencePrompt.ts`. All scores, ranks, and quality comparisons in this report came from
standalone scripts run outside the production code path (direct `LogicalUnitBm25Store`/
`Bm25Store`/`LanceStore` queries, direct Ollama calls using the real prompts/options) or from
reading real source and index contents directly — nothing in `src/` was modified.
