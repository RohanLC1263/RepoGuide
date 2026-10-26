# Issue #1: reranker code-vs-prose bias — correction shipped

**Date:** 2026-09-07
**Scope:** Ship the correction designed and gap-closed across the two prior rounds
(`ALL_8_ISSUES_EVIDENCE_2026-09-06.md` #1, `ISSUES_1_3_5_GAP_CLOSURE_2026-09-06.md` #1 Gaps A/B).
This round assembles the two proven ingredients (shape classifier v2, per-channel rank
passthrough) into one real correction mechanism, calibrates its threshold against real data, and
verifies it live against the real production pipeline. Per CLAUDE.md's Definition of Done: tests
pass, the code is wired into the real production entry point (not just its own tests), no
orphaned scratch files remain, and docs are updated in this same change.

## What was already proven (not re-derived here)

- **Shape classifier v2**: comment-density signal, indentation ratio excluding comment-syntax
  lines, and a fix for a bare `*/` closer line being miscounted. Full-population validation
  against 1,374 real prose candidates and 18,124 real code candidates (CraftConnect, axios,
  RepoGuide's own source): 6.6% false-positive rate, 97.0% precision, 99.5% recall — versus
  80.8% FP / 72.9% precision for the naive (indentation-only) version. One disclosed residual:
  vocabulary-free docstring body content (no comment-syntax markers at all) still misclassifies.
- **Per-channel rank passthrough design**: keyed by chunk id (a `Map<chunkId, {bm25Rank?,
  vectorRank?}>`), not attached to each channel's chunk object directly. A chunk found by BOTH
  BM25 and vector search exists as two separate `CodeChunk` instances (they're resolved from two
  independent store calls), and only one instance's object reference survives into
  `combinedScores` — decorating the object itself silently loses the other channel's rank.
  Prototyped, verified compile-clean with the full test suite unchanged, then reverted in the
  prior round; re-implemented for real in this one.

## What this round built

### 1. Landed the two ingredients for real

- `src/retrieval/passageShapeClassifier.ts` (new): `classifyPassageShape()` /
  `isCodeShaped()`, the validated v2 formula, as a named, tested, importable module.
- `src/query/hybridRetrievalFusion.ts`: the rank-passthrough design, re-implemented (not
  reverted this time). The id-keyed-map construction was extracted into an exported pure
  function, `buildPreFusionRankMap()`, for the same reason `computeDegradedChannels` was already
  extracted in this file — direct unit testing without needing `retrieveContext()`'s full
  dependency chain (`IntentClassifier`, `StrategyRouter`, both of which reach out to Ollama).
- `src/query/hybridRetrievalProvider.ts`: `assemblyToEvidenceItems()` now copies
  `bm25Rank`/`vectorRank` from the chunk's passthrough fields into
  `provenance.metadata`, alongside the existing `fusedScore`/`rank`.

### 2. Correction design: a bounded corrective floor, not an override or a blend

`src/retrieval/crossEncoderReranker.ts` gained `applyShapeRankCorrection()`, applied to the
reranked shortlist right after the min-max score normalization, inside `rerank()`. Three designs
were considered and the reasoning is recorded in the code itself:

1. **Override the reranker score outright** for a flagged item. Rejected: this fully discards
   the reranker's judgement even for a code-shaped candidate the reranker correctly downranked
   for being genuinely irrelevant despite a coincidental strong BM25/vector hit — lexical or
   semantic overlap does not guarantee relevance, and this pass has no evidence ruling that risk
   out.
2. **Blend with a rank-derived score** (weighted average). Rejected: a blend can still pull DOWN
   an already-correctly-high rerank score if the rank-derived term is itself mediocre, which a
   floor cannot do by construction.
3. **A bounded corrective floor via `Math.max`** (chosen): can only raise a score, never lower
   one, and only for the narrow population gated by both conditions (code-shaped AND strongly
   pre-ranked). This mirrors `evidencePrompt.ts`'s `HIGH_SCORE_PACKING_FLOOR` (issue #2) — an
   already-shipped, safe, non-displacing pattern in this exact codebase, applied here to
   shape+rank instead of raw score.

The gate: `bestPreRerankRank(item) <= STRONG_PRE_RERANK_RANK` (best of BM25/vector rank) AND
`isCodeShaped(item.content)`. `bestPreRerankRank` reads `provenance.metadata`, treating its
absence as "no signal available" (correctly disqualifying, never treated as "found at an
infinitely bad rank") — this is what makes the disclosed scope limit (only `hybrid_retrieval`
items carry this metadata) a safe no-op for every other provider rather than a silent
misclassification.

### 3. Threshold calibration against real data

Ran the real production retrieval + rerank path (`HybridRetrievalFusion` + `CrossEncoderReranker`,
`bge` backend, real ONNX model) against all 21 real golden queries — 16 from
`craftConnectGolden.ts`, 5 from `axiosGolden.ts` (`heuristicClassificationOnly: true` to skip
live LLM intent-classification calls, so this measures the retrieval/rank/rerank layer directly).
Every reranked candidate's real BM25/vector rank, real shape classification, and real post-rerank
score were captured (186 candidates from the calibration pass, 195 from the later live-
verification pass with one added targeted query).

| best-channel rank cutoff | code-shaped candidates qualifying | currently scoring < 0.5 |
|---|---|---|
| ≤ 3 | 41 | 14 (34%) |
| ≤ 5 | 63 | 31 (49%) |
| ≤ 8 | 98 | 52 (53%) |
| ≤ 10 | 112 | 59 (53%) |

**`STRONG_PRE_RERANK_RANK = 5`** was chosen: it comfortably includes the primary motivating case
(`get_backend()`, real vector rank 4), captures a real, material fraction of code-shaped
candidates (63) without loosening so far that specificity collapses (the marginal qualifying
population barely grows past rank 8-10), and respects the vector channel's real pool size
(15 results per query) — rank 5 is a genuine top-third hit there, not a weak signal stretched to
qualify.

**`CODE_SHAPE_RANK_FLOOR = 0.5`** was chosen, not a value near 1.0: real strongly-ranked
PROSE candidates in the same calibration data mostly scored 0.78–1.0. Flooring code candidates
up to that same range would just invert the bias into an equally blunt code-favoring one instead
of correcting it. 0.5 (the midpoint of `[RERANK_FLOOR, 1]`) restores "not compressed near the
floor purely for being code-shaped" without asserting a confidence this pass has no evidence for.

## Live end-to-end re-verification

### Motivating case 1: `get_backend()` (real production pipeline, both channels real)

Ran a query targeted at this function (`"What is the priority order for LLM backend fallback in
get_backend?"`) through the real `HybridRetrievalFusion` against CraftConnect's real index, then
the real `CrossEncoderReranker` (bge), twice: once with the correction line commented out
(`before`), once as shipped (`after`), same compiled code otherwise, id-keyed comparison (not
file+line — see the regression-check note below for why that distinction mattered):

| file (all real CraftConnect content) | BM25 rank | vector rank | before | after |
|---|---|---|---|---|
| `llm_router.py` (get_backend body, line 68) | 66 | **4** | 0.4250 | **0.5000** |
| `base_backend.py` (line 11) | 18 | 5 | 0.4862 | **0.5000** |
| `gemini_backend.py` (line 17) | 60 | 3 | 0.3000 | **0.5000** |
| `llm_router.py` (line 134, already strong) | 2 | 2 | 0.9009 | 0.9009 (untouched) |
| `nova2_backend.py` (line 110, rank 7 — outside gate) | 42 | 7 | 0.5299 | 0.5299 (untouched) |

The exact motivating case's vector rank (4) matches the original investigation's reported number
for this function. It, and two sibling backend files retrieved for the same query, were lifted
from below the calibrated floor; items already scoring well, or outside the rank gate, were left
alone — the gate and the floor both behaved exactly as designed against real content.

### Motivating case 2: synthetic rate-limiting control (real bge model, no stub)

`ALL_8_ISSUES_EVIDENCE_2026-09-06.md` #1's second motivating pair was deliberately synthetic (not
from any real repo, to rule out "this codebase's docstrings are just well-written"). Re-ran it
directly against the real bge model (not the stubbed pipeline the unit tests use):

| passage | shape score | before | after |
|---|---|---|---|
| rate-limiting prose paragraph | −15 (prose) | 1.0000 | 1.0000 (untouched — never eligible) |
| `check_rate_limit()` | 6.925 (code) | 0.3000 | **0.5000** |

This reproduces the original bias exactly against the real model (prose 1.0 vs. code at
`RERANK_FLOOR`, 0.3) and confirms the correction fires correctly on a pair with real,
simulated-strong rank metadata (rank 1 on both channels, matching how a decisive, clearly-on-
topic function would actually retrieve for its own describing question).

### Broader regression: all 21 golden queries, id-keyed

Compared all 195 real candidates common to both the `before` and `after` runs, joined by chunk
**id** (unique), not file+startLine:

- **0** prose-shaped candidates changed score at all.
- **0** code-shaped candidates had their score lowered.
- **34** code-shaped candidates (17% of 195) were raised — a real, material rate, not a rare
  edge case.

**A real false alarm, investigated and resolved, disclosed honestly rather than silently
corrected**: an earlier pass at this same comparison, joined by `file + startLine` instead of
chunk id, reported 2 prose-score changes and 1 code-score decrease — which would have been a
genuine regression if real. Investigated before concluding anything: re-ran the same query twice
with identical code, both within one process and across two separate process launches, and got
byte-identical results both times — ruling out pipeline nondeterminism. The actual cause: several
distinct chunks (different real content, different real BM25/vector ranks) legitimately share
the same `(file, startLine=0)` pair in two markdown documentation files, so the file+startLine
join silently compared mismatched chunks between the two runs. Re-running the comparison keyed
by the chunk's own unique id (already available, just not used in the first cut of the
comparison script) produced the clean 0/0/34 result above. No code change was made in response to
this — it was a measurement-script bug, not a product bug — but it is recorded here because a
future person re-deriving this measurement should key by id from the start.

## Test coverage

Full suite: **826/826 passing** (was 804 before this change; +22 new tests), `tsc` and `eslint`
both clean (0 errors; pre-existing warning count elsewhere in the repo is unaffected).

- `src/test/retrieval/passageShapeClassifier.test.ts` (new, 9 tests): real content from
  CraftConnect/axios for both correctly-classified cases and the disclosed residual-failure
  category (the `llm_client.py` vocabulary-free docstring body).
- `src/test/query/hybridRetrievalFusion.preFusionRank.test.ts` (new, 6 tests): direct coverage
  of `buildPreFusionRankMap`, specifically the id-keyed-map bug this design exists to avoid — a
  dedicated test constructs two separate object instances sharing one id (mirroring exactly how
  `bm25Results`/`vectorResults` really produce overlapping hits) and asserts both channels'
  ranks survive.
- `src/test/retrieval/crossEncoderReranker.test.ts` (extended, +7 tests): `applyShapeRankCorrection`
  tested directly as a pure function (lift-when-qualifying, never-lower, prose-never-touched,
  no-signal-never-fires, weak-rank-never-fires, best-of-two-channels-is-enough), plus one
  integration-level test exercising the full `rerank()` path end to end (stubbed ONNX pipeline,
  real motivating-case content) so a future regression is caught automatically rather than only
  by re-running this investigation by hand.

## Docs updated in this change

- `LIMITATIONS.md` §3.7 (new): the bias, the fix, the calibrated threshold and its evidence, the
  live verification numbers, and both disclosed residuals (vocabulary-free docstrings; provider
  scope limit). §3.5's cross-reference to this bias updated to point at the new section instead
  of describing it as still fully open.
- `CHANGELOG.md`: `[Unreleased]` → `Fixed`, same standard as the #2 and #7 entries — real
  before/after numbers, not a restated design.
- `ROADMAP.md`: new scoped-but-not-started section for extending rank-passthrough coverage to
  the other providers that can feed the reranker (`LogicalUnitBm25Store`-sourced,
  graph-expansion, symbol-hint items) — named as real future work with its actual scope, not
  left implicit.

## Verdict

**Shipped.** Both gaps from the prior round closed with real evidence, the correction is wired
into the real production reranking path (not just its own tests), calibrated against real data,
and verified live against both motivating cases plus a 21-question regression sample with zero
prose regressions and zero code-score decreases. The disclosed scope limit (only the
`hybrid_retrieval` provider's items carry rank metadata) is real and left for the roadmap item
above, not silently implied to be complete.
