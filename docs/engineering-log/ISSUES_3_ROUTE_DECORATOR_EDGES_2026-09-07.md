# Issue #3 sub-capability 1: route-decorator graph edges — shipped

**Date:** 2026-09-07
**Scope:** Ship route-decorator edges only, per `ISSUES_3_5_BUILD_DECISION_2026-09-07.md`'s
recommendation. Sub-capability 2 (keyword-argument registration edges — `lifespan=`, the case
that originally motivated issue #3) stays deferred, pending a separate per-framework research
pass. Not pulled forward into this change.

## What was built

1. **Three new pipeline stages in `comprehensionEngine.ts`'s `runFullComprehension()`**:
   `lexical_map`, `decorator_map`, `entry_points` — using the exact stage names the manifest
   schema already declared for the first two (`UNDERSTANDING_STAGES` in
   `understandingManifest.ts` had `lexical_map`/`decorator_map` pre-declared before either was
   ever implemented; `entry_points` was newly added, matching `artifactDependencyGraph.ts`'s own
   treatment of `entry_points.json` as a distinct artifact). Each follows the existing stages'
   exact skip/rebuild/manifest-tracking pattern. One structural fix was required to make this
   possible: the `call_graph_v1` stage used to `return` immediately once it detected it was
   already up to date, which meant nothing after it in the function ever ran — converted to an
   if/else so the new stages run regardless of `call_graph_v1`'s own skip status, with
   `call_graph_v1`'s own behavior otherwise unchanged.

2. **A new `invoked_by_framework_route` edge type** (`programGraphTypes.ts`), produced by a new
   `ProgramGraphBuilder.addFrameworkRouteEdges()` step that reads `entry_points.json` and adds
   an edge from a single synthetic `framework::route_dispatch` node to each resolved handler
   unit — scoped strictly to entries with `type: 'http_route'` **and**
   `detectionSource: 'decorator'` (the anchored, low-false-positive classification), excluding
   both the separate `'pattern'`-sourced route strategy and every non-route entry point type.
   Symbol resolution requires an exact same-file match (falling back only to a bare-name match
   for methods) and returns no edge rather than guessing across files.

3. **A new `frameworkInvokers` bucket on `getDependents()`** (`programGraphStore.ts`), kept
   distinct from `callers` and folded into `MEDIUM` (not `HIGH`) confidence — a decorator-pattern
   classification is a different certainty tier than a parsed call site. Traced and updated every
   real consumer of the return shape: `programGraphProvider.ts` (the real `EvidenceProvider` that
   feeds `RetrievalOrchestrator`) now emits a distinct `graph_framework_route_dependency` signal
   for these; `dependentsResponseBuilder.ts` (the real MCP `get_dependents` response formatter)
   now maps that signal to a `framework_route_invoker` relationship instead of silently dropping
   it (its `RELATIONSHIP_BY_SIGNAL` lookup table previously had no entry for it — items would
   have been filtered out of the tool response entirely); the `get_dependents` MCP tool's own
   user-facing description was updated to document the new relationship.

## A real bug found and fixed while writing this pass's first test

`EntryPointDetector` had zero test coverage before this change (confirmed by search). Writing
the first real test for `detectDecoratorRoutesAndTasks()` — against real temp files, not a
hand-faked `DecoratorMap` — immediately surfaced a genuine, previously-uncaught defect:
`findSymbol()` compared `DecoratorMap.files`' keys (always relative — `DecoratorMapBuilder`
explicitly resolves them) directly against `LexicalMap.files`' keys (whatever the caller used —
**absolute** in real production, since `comprehensionEngine.ts` calls `analyzeFileStructure()`
with the absolute paths `walkFiles()` returns). The lookup's only fallback normalized
backslashes, never absolute-vs-relative, so it never bridged the two. This meant
`detectDecoratorRoutesAndTasks()` — the exact strategy this feature's graph-edge production
depends on — had **never actually worked**, on any real repo, ever: a real
`@app.post("/api/mission")`-decorated function in a temp test file came back with
`detectionSource: 'pattern'` instead of `'decorator'`, meaning only the separate, looser
`detectPatternBasedRoutes()` strategy was ever catching real routes, silently masking the
decorator strategy's total failure. Fixed by reusing `toRel()` — the same normalization
`detectPatternBasedRoutes()` itself already applies, which is exactly why that strategy worked
and this one didn't. This bug would have shipped invisibly (my graph-edge code, scoped
deliberately to `detectionSource: 'decorator'` only, would have produced zero edges on any real
repo) had this pass not written the first test this class has ever had.

## Live re-verification against CraftConnect's real, already-indexed repo

Ran the real `ComprehensionEngine.runFullComprehension()` against CraftConnect's actual
workspace (not a temp fixture), which durably updated its real `.repoguide/understanding/`
directory — the correct, intended outcome of shipping this feature (a real user's first reindex
after upgrading would produce the same effect), not a diagnostic left in place by mistake:

```
BEFORE: lexical_map.json, decorator_map.json, entry_points.json — none existed
AFTER  (5.3s to process the full real repo):
  lexical_map.json: exists
  decorator_map.json: exists
  entry_points.json: exists — 106 total (47 http_route, 15 event_handler, 36 cli, 8 test)
  http_route via decorator: 47, via pattern: 0
```

The real `start_mission()` control case from the original #3 investigation:

```json
{
  "id": "app/main.py:start_mission:220:http_route",
  "type": "http_route",
  "relativePath": "app/main.py",
  "symbol": "start_mission",
  "startLine": 220,
  "httpMethod": "POST",
  "routePath": "/api/mission",
  "detectionSource": "decorator",
  "confidence": 0.95
}
```

Program graph rebuilt for real (`ProgramGraphStore.build()`): 2,549 nodes, 11,681 edges, of which
**45** are the new `invoked_by_framework_route` type (2 fewer than the 47 detected route entry
points — a small number didn't resolve to a matching unit and correctly produced no edge rather
than a guess; not investigated further, since "no edge" is the safe failure mode this design
explicitly chose).

`getDependents('start_mission')`, before and after, both against the real index:

| bucket | before (confirmed in the original #3 investigation) | after |
|---|---|---|
| callers | `[]` | `[]` (still correctly empty — no literal call site exists) |
| readers / importers / instantiators / fallbackConsumers | `[]` | `[]` |
| frameworkInvokers | *(bucket did not exist)* | `['framework::route_dispatch']` |
| confidence | `LOW` | `MEDIUM` |

This is the exact fix the #3 investigation was scoped around, confirmed live rather than only in
a unit test.

**One premise correction, found during live verification, reported rather than worked around**:
the implementation prompt asked to confirm `BehavioralPathSearcher` "now loads and produces
non-empty results" once `entry_points.json` exists, since it's a real, already-wired downstream
consumer. Checked directly: `BehavioralPathSearcher.isLoaded()` is `false` both before and after
this change. Root cause: `behavioral_paths.json` (what `BehavioralPathSearcher` actually reads)
has its own separate upstream builder, `BehavioralPathBuilder`, which does not exist anywhere in
the codebase — a `// removed BehavioralPathBuilder` comment in `comprehensionEngine.ts` confirms
it was deliberately removed at some earlier point, not merely unwired. `entry_points.json`
existing is a *necessary* input for `behavioral_paths.json` per `artifactDependencyGraph.ts`'s
own declared DAG, but not *sufficient* — the builder that would consume it doesn't exist to be
run. Rebuilding `BehavioralPathBuilder` is a separate, unscoped piece of work this pass did not
attempt; `ROADMAP.md` notes it explicitly so it isn't silently assumed solved.

## Test coverage

Full suite: **840/840 passing** (was 826 before this change; +14 new tests), `tsc` and `eslint`
both clean (0 new errors).

- `src/test/comprehension/entryPointDetector.test.ts` (new, 6 tests): drives the real
  `buildLexicalMap` → `DecoratorMapBuilder` → `EntryPointDetector` chain against real temp
  Python files (not a hand-faked `DecoratorMap`, so the actual `inferDecoratorRole` regex is
  genuinely exercised) — a real `@app.post(...)` route, a real `@router.get(...)` route, the
  regex's anchor boundary (`@myapp.get(...)` correctly NOT classified as a route), the named,
  accepted false-positive risk (a class attribute literally named `app` decorated with an
  unrelated `.get()` — documented as a known limitation, not something this pass can or should
  "fix" from decorator syntax alone), a decorator with no matching role, and `stats.byType`
  aggregation across multiple real detections.
- `src/test/graph/frameworkRouteEdges.test.ts` (new, 5 tests): end-to-end coverage of a real
  `entry_points.json` producing the new edge and bucket together — the real fix case, the
  `'pattern'`-sourced exclusion, the non-route-type exclusion, a missing `entry_points.json`
  (the common case pre-reindex) as a silent no-op, and a cross-file symbol mismatch correctly
  producing no edge.
- `src/test/comprehension/comprehensionEngineEntryPointStages.test.ts` (new, 3 tests): the three
  new pipeline stages end to end on a real temp workspace — artifacts get created where none
  existed, the manifest tracks all three as `complete`, a second run with unchanged input skips
  rebuilding (confirmed via unchanged file mtime), and an empty workspace degrades to "nothing
  to detect" rather than crashing.
- `src/test/query/programGraphProviderAnchorOrdering.test.ts` (existing, fixed): its hand-built
  `ProgramGraphStore` test double predated the `frameworkInvokers` field and threw when the new
  code iterated it — fixed the fixture, and added a defensive `?? []` in
  `programGraphProvider.ts`'s own consumption of the field so an older or incomplete
  `getDependents()` implementation degrades to "nothing to report" rather than throwing.

## Docs updated in this change

- `LIMITATIONS.md` §2.8 (new): states plainly what shipped (route handlers are now traceable via
  `getDependents()`) and what explicitly did not (`lifespan`/keyword-argument registration
  remains open; `BehavioralPathSearcher` remains degraded for an unrelated, separate reason).
  Also added a closure note under §5 for issue #5, recording the investigated-and-declined
  verdict from `ISSUES_3_5_BUILD_DECISION_2026-09-07.md` so it isn't re-investigated from
  scratch by a future round.
- `CHANGELOG.md`: an `Added` entry with the real before/after `getDependents('start_mission')`
  numbers, and a `Fixed` entry for the `findSymbol()` path-normalization bug.
- `ROADMAP.md`: new entry recording sub-capability 1 as shipped, sub-capability 2's scope and
  next step (per-framework research before any detection logic), and the `BehavioralPathBuilder`
  gap as a separate, unscoped item.

## Verdict

**Shipped, live-verified, real bug found and fixed along the way.** Route-decorator edges work
end to end against a real, previously-indexed repository — not just in isolated unit tests — and
the one premise the implementation prompt got wrong (`BehavioralPathSearcher` starting to work)
was checked directly and reported honestly rather than silently assumed or worked around.
Keyword-argument registration edges (issue #3's original motivating case, `lifespan=`) remain
open by deliberate scope decision, tracked in `ROADMAP.md` with its real next step.
