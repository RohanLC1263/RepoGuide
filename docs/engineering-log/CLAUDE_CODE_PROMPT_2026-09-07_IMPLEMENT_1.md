# Claude Code prompt: implement #1 — reranker code-vs-prose correction

Read `ALL_8_ISSUES_EVIDENCE_2026-09-06.md` (issue #1) and
`ISSUES_1_3_5_GAP_CLOSURE_2026-09-06.md` (both gaps) first. Evidence-gathering for this issue is
done — this prompt ships code. Apply CLAUDE.md's Definition of Done in full: tests pass, wired
into the real entry point, no orphaned scratch files, docs updated in the same change.

## What's already proven, don't re-derive it

- **Shape classifier v2**: comment-density signal + indentation ratio excluding comment-syntax
  lines + the `*/`-closer fix. Validated at full population scale on real CraftConnect/axios/
  RepoGuide extractions: 6.6% false-positive rate, 97% precision, no recall loss vs. the original
  (80.8% FP) heuristic. One disclosed residual: vocabulary-free docstring bodies with no comment
  syntax still slip through — accepted as a known miss, not a blocker.
- **Per-channel rank passthrough**: prototyped in `hybridRetrievalFusion.ts`, proven safe
  (compiles clean, 804/804 tests unchanged), then reverted. The design (a `Map<chunkId,
  {bm25Rank?, vectorRank?}>` built before scoring, keyed by id not object identity, attached via
  the existing `(chunk as any).__x` passthrough-metadata pattern already used for
  `__preFusionScore`/`__symbolScore`/`__seedFileScore`) is fully specified in the gap-closure
  report — re-implement it exactly as designed there, don't redesign it.
- **Known scope limit, disclosed**: the rank passthrough only covers items sourced from the
  `hybrid_retrieval` provider. `LogicalUnitBm25Store`-sourced and graph-expansion items reaching
  the reranker through other providers are NOT covered by this pass. Ship v1 for the
  `hybrid_retrieval` path only — do not attempt to extend to other providers in this pass, and
  say so plainly in the docs update rather than implying universal coverage.

## What still needs to be designed (this is the actual implementation work)

The prior passes proved the two ingredients (shape signal, rank signal) independently. This pass
has to assemble them into one real correction mechanism and calibrate it — that assembly has not
been done yet.

1. **Land the two ingredients for real** (not prototypes): shape classifier v2 as a named,
   tested function (e.g. `classifyPassageShape()` or similar, your call on naming/location —
   probably `crossEncoderReranker.ts` or a new small module it imports); the rank passthrough,
   re-implemented (not reverted this time) with the id-keyed-map fix already found.

2. **Design the correction trigger and apply it at the right stage.** The bias lives in the
   reranker's own score, so the correction should adjust confidence in that score before it
   propagates downstream, not paper over it later in packing. Concretely: when an item is
   code-shaped (per v2) AND has a strong pre-rerank rank on at least one channel (BM25 or
   vector) AND the reranker scored it low relative to a competing prose/docstring item for the
   same query — restore some of that confidence. Decide and justify: does this mean overriding
   the reranker score outright for the flagged item, blending it with the rank-derived signal, or
   applying a bounded corrective boost (similar in spirit to `evidencePrompt.ts`'s existing
   `HIGH_SCORE_PACKING_FLOOR` pattern from issue #2, but operating on shape+rank rather than raw
   score)? Pick one, with reasoning, rather than the first idea that compiles.

3. **Calibrate the "strong pre-rerank rank" threshold against real data**, not a guessed number.
   Use the same kind of real score/rank distribution sampling the packing-floor fix (#2) used to
   calibrate `0.95` — pull real BM25/vector ranks across a real sample of queries and pick a
   threshold with evidence behind it, not just the one known case's numbers (BM25 rank 30, vector
   rank 4 for `get_backend`).

4. **Live end-to-end re-verification, real cases plus a broader regression sample.** Confirm the
   two motivating cases now resolve correctly (`get_backend` vs. the stale docstring;
   `check_rate_limit` vs. its prose control), and run a broader real-question sample (aim for
   20-30, mixing CraftConnect and axios, reusing the existing evaluation harness/golden sets
   where possible) to confirm no currently-correct answer gets wrongly demoted by the correction.
   Report the real before/after, not the offline prediction restated as fact.

## Test coverage

Unit tests for the shape classifier v2 against a representative slice of the real extracted
sample (both correctly-classified and the known residual-failure category), unit tests for the
rank-passthrough plumbing (the id-keyed-map fix specifically, since that's the bug that was
caught and fixed), and an integration-level test exercising the full correction path on at least
one of the two known motivating cases so a future regression is caught automatically, not just by
re-running this investigation by hand.

## Docs to update in the same change

- `LIMITATIONS.md`: add or update the entry for this bias (issue #1) — state what's now fixed,
  the calibrated threshold and how it was chosen, the disclosed residual (vocabulary-free
  docstring bodies) and the disclosed scope limit (`hybrid_retrieval` provider only).
- `CHANGELOG.md`: real before/after numbers, same standard as the #2 and #7 entries.
- `ROADMAP.md`: if extending rank-passthrough coverage to other providers is worth naming as a
  future item, add it there rather than leaving it only in this engineering-log report.

## Deliverable

Report: the exact correction design chosen and why, the calibrated threshold and its evidence,
full test-suite status, the live re-verification numbers for both motivating cases plus the
broader regression sample, and the doc updates made. If live re-verification surfaces a
regression the offline validation didn't predict, report that honestly and don't ship past it.
