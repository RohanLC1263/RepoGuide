# Claude Code prompt: implement #3's original motivating case — bare-identifier `lifespan=` edges

Read `ISSUES_3_FASTAPI_REGISTRATION_PATTERNS_RESEARCH_2026-09-07.md` (all of it) and
`ISSUES_3_ROUTE_DECORATOR_EDGES_2026-09-07.md` (for the patterns to reuse) first. This ships
code. Apply CLAUDE.md's Definition of Done in full.

**Scope discipline, stated up front, matching the research report's own recommendation**: this
pass builds the bare-identifier `lifespan=<identifier>` case ONLY. It explicitly does NOT build:
`on_startup=`/`on_shutdown=`'s list-of-callables shape (materially larger, separate scope),
`partial(...)`-wrapped or instance-variable (`fastapi-lifespan-manager`-style) lifespans (real but
only incidentally sampled, not broadly enough to build against), or `@app.on_event(...)` decorator
detection (belongs with sub-capability 1's decorator mechanism, not this keyword-argument work —
a genuine but separate, smaller follow-up if you want to note it in `ROADMAP.md`, not build it
here). Don't let any of these creep into this change.

## Why this one, specifically

This is CraftConnect's real, original motivating case for issue #3: `FastAPI(lifespan=lifespan)`
in `app/main.py`, where `lifespan` is an `@asynccontextmanager`-decorated function defined in the
same file. The research confirmed this bare-identifier shape is the dominant, real-world pattern
(FastAPI's own official example uses it identically), carries the lowest false-edge risk of any
shape found (the ASGI lifespan protocol unconditionally invokes whatever `lifespan=` resolves to —
no framework-side conditional dispatch to worry about), and is resolvable with the same
bare-identifier-to-in-file-function logic sub-capability 1 already shipped and tested. Closing
this is the actual, original point of issue #3 — everything shipped for #3 so far (route-decorator
edges) was real value but didn't touch this case.

## What to build

1. **A new detection strategy in `EntryPointDetector`**: `detectLifespanRegistrations()` (or your
   preferred name — match the class's existing method-naming convention). This needs
   call/instantiation-site scanning, not decorator scanning, so it doesn't fit
   `detectDecoratorRoutesAndTasks()`'s existing shape — model it on
   `detectPatternBasedRoutes()`'s approach instead (line-based regex scanning via
   `readLines(relPath)`, the same pattern already used for a non-decorator detection strategy in
   this class). Scan for `FastAPI(...)` / `APIRouter(...)` constructor calls containing a
   `lifespan=<identifier>` keyword argument where the value is a bare identifier (not a call
   expression, not a list, not a lambda — those are the explicitly-deferred shapes). Resolve the
   identifier to an in-file function definition using `findSymbol()` — the same lookup already
   fixed for the absolute/relative path bug in sub-capability 1's pass, so this should work
   correctly from day one rather than repeating that defect.

2. **Handle the conditional-reassignment risk the research named, explicitly, don't skip it.**
   If the identifier resolves to more than one candidate definition in the file (e.g., reassigned
   under an `if`/`else` before the `FastAPI(...)` call — the exact shape the research flagged),
   decide and document: produce no edge (the safe-failure-mode default this engagement has used
   consistently — "no edge" over "wrong edge"), or produce an edge only to the textually-nearest
   preceding assignment with reduced confidence. State your choice and reasoning in the code,
   the same way `applyShapeRankCorrection`'s design choice was recorded inline for issue #1.

3. **A new entry point type in `entry_points.json`** (e.g. `type: 'framework_lifespan'`,
   `detectionSource: 'keyword_argument'`) produced by the new strategy, following the existing
   `EntryPointsIndex` schema and `stats.byType` aggregation pattern.

4. **A new edge type in `programGraphBuilder.ts`**: e.g. `invoked_by_framework_lifespan`, distinct
   from sub-capability 1's `invoked_by_framework_route` (different registration mechanism, worth
   distinguishing for future debugging/filtering even if surfaced through the same API bucket —
   see next item), from a synthetic `framework::lifespan_dispatch` node to the resolved function's
   unit id. Same exact-same-file-match-first symbol resolution discipline as sub-capability 1: no
   edge rather than a cross-file guess.

5. **`getDependents()` bucket**: reuse the existing `frameworkInvokers` bucket and `MEDIUM`
   confidence tier from sub-capability 1 — both represent "framework-driven invocation, not a
   literal call site," the same certainty class. Don't introduce a second bucket unless testing
   surfaces a real reason the two need different confidence treatment; if it does, name that
   reason explicitly rather than splitting buckets by default.

## Live re-verification — this is the actual deliverable

Run `ComprehensionEngine.runFullComprehension()` against CraftConnect's real, already-indexed
repo. Confirm `entry_points.json` now contains a `framework_lifespan`-type entry for `app/main.py`'s
real `lifespan` function. Then confirm the exact original #3 motivating case:
**`getDependents('lifespan')` against the real index, before this change returns nothing but the
routine file-`contains` edge (confirmed in `ISSUES_3_5_BUILD_DECISION_2026-09-07.md`'s original
investigation); after this change, it should return `lifespan` correctly bucketed under
`frameworkInvokers`.** This is the specific before/after that closes the loop this entire
investigation arc (build-decision → route-decorator edges → FastAPI research → this) was built
around — report it explicitly, the same way `start_mission`'s before/after was reported for
sub-capability 1.

## Test coverage

- `EntryPointDetector` tests for the new strategy: a real `FastAPI(lifespan=lifespan)` case
  (matching CraftConnect's actual shape), the conditional-reassignment case (explicit test for
  whatever choice was made in item 2), a `lifespan=` value that's a call expression or list (should
  NOT match — confirms this pass correctly declines the deferred shapes rather than misfiring on
  them), and `APIRouter(lifespan=...)` in addition to `FastAPI(...)`.
- Graph/edge test mirroring `frameworkRouteEdges.test.ts`'s structure for the new edge type and
  bucket end to end.
- Full suite must remain green (was 840/840 before this change).

## Docs to update in the same change

- `LIMITATIONS.md` §2.8: update to state that the bare-identifier `lifespan=` case — issue #3's
  original motivating example — is now closed, while explicitly naming what remains open:
  list-of-callables (`on_startup=`/`on_shutdown=`), `partial`-wrapped and instance-variable
  lifespans, and `@app.on_event(...)` decorator detection. Don't let this read as "issue #3 fully
  solved" when three real shapes are still explicitly deferred.
- `CHANGELOG.md`: real before/after `getDependents('lifespan')` numbers, same standard as every
  other entry in this engagement.
- `ROADMAP.md`: update the existing sub-capability 2 entry to reflect the bare-identifier case as
  shipped, and list the three deferred shapes as separate, named future items (each could
  plausibly need its own future research/implementation pass, per the FastAPI research report's
  own framing) rather than one vague "extend lifespan support" bucket.

## Deliverable

Report: what was implemented, the live `getDependents('lifespan')` before/after (the actual point
of this whole sub-thread), how the conditional-reassignment risk was handled and why, full
test-suite status, and the doc updates made. If live verification surfaces anything unexpected
(e.g., CraftConnect's real `lifespan` function turns out to have a shape slightly different from
what the research sampled), report that honestly rather than adjusting the claim to fit.
