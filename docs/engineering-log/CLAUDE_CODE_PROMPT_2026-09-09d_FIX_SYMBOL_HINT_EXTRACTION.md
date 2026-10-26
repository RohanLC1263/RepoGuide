# Claude Code prompt: fix symbol-hint extraction so routing-fixed questions actually get graph evidence

Read `SYMBOL_HINT_EXTRACTION_EVIDENCE_2026-09-09.md` (all of it) first, and
`ISSUES_3_QUERY_INTENT_CONSOLIDATION_2026-09-09.md` for the gap this closes. This ships code.
Apply `CLAUDE.md`'s Definition of Done in full.

## The problem, restated precisely

`program_graph` now correctly gets *selected* for vague questions like Q2 ("where do I start
reading") after the routing consolidation, but returns 0 items, because `extractSymbolHints()`
treats almost any English word as a symbol candidate (`['actual', 'entry', 'point', 'start',
'reading']` for Q2), none of which resolve against the real graph.

## Scope discipline, stated up front

**Do not loosen matching.** A previous version of this exact mechanism (`queryTermsForGraph`,
removed — see the evidence report) took the opposite approach — sub-token-splitting identifiers
and matching fragments loosely — and it caused a real, documented contamination regression
(fabricated-looking dependents in chat answers from unrelated nodes sharing a fragment). Any fix
here must move toward *more precise* symbol-candidate selection or *validation before use*, not
toward accepting more, looser matches. If a candidate approach would have caught the old
`queryTermsForGraph` bug's exact failure mode, it's the wrong direction — check this explicitly
before shipping.

Build from the evidence report's three options, in this priority order, not all three blindly:

1. **Validate hints against the real symbol index before they become graph targets** (Option 2 in
   the evidence report). This is the safest, lowest-risk change — it can only ever *remove* bad
   candidates, never introduce a new false-positive match, since it's a precision filter, not a
   new matching mechanism. Implement this first. Where exactly to add the check (inside
   `extractSymbolHints` itself — but note it's a pure function with no store access today, so this
   may need to move the check into `ProgramGraphProvider.retrieveGraphEvidence()` or a new
   pre-filter step with the symbol store injected — your call on the cleanest seam, but state the
   reasoning) needs to be decided against the real architecture, not assumed.
2. **Shape-based filtering as a secondary signal** (Option 1) — if, after (1), there's still real
   value in distinguishing identifier-shaped tokens from plain English *before* hitting the index
   (e.g. for performance, or for other consumers of `symbolHints` beyond `program_graph` — check
   whether `symbolIndexProvider.ts`/`factStoreProvider.ts` or others also consume `symbolHints` and
   would benefit or be harmed by either change). Only build this if (1) alone doesn't fully close
   the gap on live testing.
3. **A separate `entry_points.json`-based resolution path for `orientation`-intent questions**
   (Option 3) — explicitly out of scope for this pass unless (1) and (2) together still leave
   `orientation`-classified questions with no graph evidence on live testing. This is a
   structurally different mechanism (querying a different index, not fixing symbol-hint
   extraction) and deserves its own scoped decision if it turns out to be needed — don't build it
   speculatively.

## Validation — do not skip this, given the contamination history

1. Re-run the same live validation this thread has used throughout: Q2, Q6, and the derivative
   lifespan question, against CraftConnect's real index. Confirm `program_graph` now returns real,
   relevant items for Q2 specifically (it's the clearest case: "entry point" should resolve toward
   `app/main.py`'s `lifespan` or `main()`-shaped entry points, not generic noise).
2. **Explicitly re-run the contamination regression check** that motivated removing
   `queryTermsForGraph` in the first place — if there's an existing test for that old bug
   (`git log`/`grep` for `queryTermsForGraph` in test files, or the fragment-contamination example
   cited in the evidence report — likely something involving `BaseAgent`/`Base`/`Agent` or a
   similarly-shaped case), confirm it still passes. If no such test exists, write one before
   shipping this change, not after.
3. Run the fixed extraction across the full 27-question `craftconnect_new_developer_questions_
   2026-09-06.md` corpus (same corpus used for the routing consolidation validation) and report,
   per question: old hints vs. new hints, and whether `program_graph` now returns real items where
   it previously returned 0 despite being correctly selected. Don't just check Q2/Q6 in isolation —
   confirm no other question's hint extraction got *worse* (fewer real symbols found) as a side
   effect of whatever filtering was added.
4. Spot-check at least 2 questions where `extractSymbolHints` was already working correctly before
   this change (a question with a real, literal identifier in it, e.g. anything referencing
   `lifespan()` or a named file) and confirm the fix doesn't regress those — the validation-filter
   approach should be a strict subset/refinement of current behavior for the cases that already
   worked, not a full rewrite that risks the good cases too.

## Test coverage

- Unit tests for whatever filtering/validation mechanism is built, covering: a vague
  non-symbol-bearing question (Q2-shaped), a question with a real literal identifier (should still
  extract it), and the specific `queryTermsForGraph`-era contamination shape (a fragment of a real
  identifier that happens to also be a real-but-unrelated symbol name elsewhere) confirmed to NOT
  produce a match.
- If the validation step needs store access and moves out of `extractSymbolHints` (a pure
  function today), confirm the seam change doesn't break any existing caller that relies on
  `symbolHints` being computable without a store (check `evidencePlanner.test.ts` and any caller
  building an `EvidencePlan` outside the full pipeline, e.g. smoke scripts).
- Full suite must remain green — report the before/after count.

## Docs to update in the same change

- `LIMITATIONS.md` §2.9: update the "symbol-hint extraction" caveat this section currently
  discloses — state plainly whether it's now closed, partially closed, or what specifically
  remains (e.g. if option 3 is deferred, name it as still open, the same way the lifespan work
  named its three deferred shapes explicitly rather than claiming full closure).
- `CHANGELOG.md`: real before/after example (Q2's hints and `program_graph` item count, before vs.
  after) under `[Unreleased]`.
- `ROADMAP.md`: log what was built, the validation results, and explicitly whether option 3 is
  still open and why.

## Deliverable

One report: what was implemented and why (which of the 3 options, and the reasoning for stopping
there or going further), the real before/after symbol hints and graph-item counts for Q2/Q6/
derivative and the full 27-question corpus, confirmation the `queryTermsForGraph`-era
contamination failure mode does not reproduce, full test-suite status, and the doc updates made.
If live testing shows the chosen approach doesn't fully close the gap, report that honestly and
name precisely what's still missing — don't round up to "issue closed."
