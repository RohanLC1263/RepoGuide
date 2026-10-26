# Claude Code prompt: implement #3 sub-capability 1 — route-decorator graph edges

Read `ISSUES_3_5_BUILD_DECISION_2026-09-07.md` (issue #3, both sub-capabilities) first — the
design sketch, effort estimate, and risk assessment for this exact work are already there. This
prompt ships code. Apply CLAUDE.md's Definition of Done in full.

**Scope discipline up front**: this ships route-decorator edges only. Sub-capability 2
(keyword-argument registration edges — `lifespan=`, the case that actually motivated issue #3)
stays deferred, pending the separate FastAPI research pass. Don't pull it forward into this
prompt even if it looks easy once the plumbing exists — the report was explicit that it needs
real per-framework verification this pass isn't scoped to do.

## What to build

1. **Three new pipeline stages in `comprehensionEngine.ts`'s existing manifest-tracked stage
   sequence** — match the existing stages' pattern for manifest tracking and error handling
   exactly, don't invent a new convention:
   - `lexical_analysis`: call `buildLexicalMap()` on the already-retained `FileStructure[]`
     (from the existing `static_analysis` stage), persist `lexical_map.json`.
   - `decorator_analysis`: `new DecoratorMapBuilder(root).build(lexicalMap)`, persist
     `decorator_map.json`.
   - `entry_point_detection`: instantiate `EntryPointDetector` with the lexical/decorator maps
     plus the engine's already-in-memory `fileUnderstandings`, persist `entry_points.json`.

2. **A new edge type in `programGraphBuilder.ts`.** Read `entry_points.json`; for each entry
   point classified `'route'` specifically (the anchored,
   `/^(router|app)\.(get|post|put|delete|patch|options|head)$/`-matched classification —
   **not** `'task'`/`'event_handler'`/the other four detection strategies, whose loose
   substring matching hasn't been hardened), add a new edge type — something like
   `invoked_by_framework_route` — from a synthetic or existing framework-dispatch node to the
   handler's unit id. Do not reuse the existing `decorates` edge type; it already means a
   different relationship.

3. **A new `getDependents()` bucket in `programGraphStore.ts`.** Its switch currently handles
   `calls`/`reads`/`imports`/`instantiates`/`fallback_to` only. Add a new bucket (e.g.
   `frameworkInvokers`) rather than folding these into `callers` — a literal call site and a
   framework-dispatched one are different confidence tiers, and blending them would silently
   overstate certainty for every existing caller of `getDependents()`, MCP's `get_dependents`
   tool included. Trace every real consumer of `getDependents()`'s return shape (including
   `dependentsResponseBuilder.ts` and the MCP tool surface) and update them to surface the new
   bucket distinctly — labeled as framework-dispatched, not conflated with a direct call.

4. **Write real tests for `EntryPointDetector`.** It currently has zero test coverage anywhere
   under `src/test`. At minimum: the anchored route regex correctly matching real route
   decorators and correctly NOT matching the narrow false-positive case the risk assessment
   named (a class attribute literally named `app`/`router` decorated with an unrelated `.get()`);
   and an end-to-end test of the three new pipeline stages plus the new edge type and
   `getDependents()` bucket together.

5. **Live re-verification against CraftConnect's real index.** After wiring the new stages,
   confirm on a real reindex that `lexical_map.json`, `decorator_map.json`, and
   `entry_points.json` actually get produced (they don't exist today). Confirm
   `start_mission` — the control case from the #3 investigation, a real `@app.post(...)`
   handler — now shows up correctly in `getDependents()`'s new `frameworkInvokers` bucket where
   it previously showed zero inbound edges of any kind. Also confirm `BehavioralPathSearcher`
   (already wired, currently silently degraded — `isLoaded()` false, empty results — because
   `behavioral_paths.json` never existed) now loads and produces non-empty results against the
   real index, live, not just that the file now exists on disk.

## Test coverage

Full suite must remain green. Add coverage for: the three new pipeline stages (including
failure/partial-failure handling matching the existing stages' conventions), the new edge type
in `programGraphBuilder.ts`, the new `getDependents()` bucket, and `EntryPointDetector` itself
(item 4 above).

## Docs to update in the same change

- `LIMITATIONS.md`: update the entry for issue #3 to state plainly what this ships (route
  handlers are now correctly traceable via `getDependents()`) and what it explicitly does NOT
  fix (the `lifespan`/keyword-argument-registration case that originally motivated this issue —
  still open, pending sub-capability 2 and its separate research pass). Don't let this read as
  "issue #3 fixed" when only half of it is.
- `CHANGELOG.md`: real before/after — e.g., `start_mission`'s `getDependents()` result before
  (zero inbound edges) vs. after (correctly bucketed framework invocation).
- `ROADMAP.md`: update the existing scoped-but-not-started entry for this work to reflect that
  sub-capability 1 has shipped, and that sub-capability 2 awaits the separate FastAPI
  pattern-research pass before it can be scoped for implementation.

## One small addition while you're in the docs: close out issue #5

Issue #5 (contradiction-detection heuristic) was decided against in
`ISSUES_3_5_BUILD_DECISION_2026-09-07.md` — no code was ever shipped for it, and the
recommendation was not to build any of the three matching options at current scale. Add a short,
plain entry to `LIMITATIONS.md` recording this as a closed, investigated-and-declined item
(cite the build-decision report), so a future audit doesn't re-discover and re-investigate it
from scratch the way this engagement already re-discovered the `QAGenerator`-orphaned and
fusion-weight-discard misdiagnoses. This is a docs-only addition — no other action needed for
#5.

## Deliverable

Report: what was implemented, the live re-verification results (`start_mission`'s corrected
`getDependents()` output, `BehavioralPathSearcher`'s now-non-empty results), full test-suite
status, and the doc updates made (including the #5 closure note). If live verification surfaces
anything the design sketch didn't anticipate — e.g., `EntryPointDetector`'s constructor
input types having drifted from what the engine now actually produces, which the build-decision
report flagged as an unverified risk from zero prior test coverage — report that honestly rather
than working around it silently.
