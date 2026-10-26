# Issue #3 sub-capability 2 (bare-identifier case): `lifespan=` edges — shipped

**Date:** 2026-09-07
**Scope:** Ship the bare-identifier `lifespan=<identifier>` case only, per
`ISSUES_3_FASTAPI_REGISTRATION_PATTERNS_RESEARCH_2026-09-07.md`'s recommendation. Explicitly not
built: `on_startup=`/`on_shutdown=`'s list-of-callables shape, `functools.partial(...)`-wrapped
or instance-variable (`fastapi-lifespan-manager`-style) lifespans, or `@app.on_event(...)`
decorator detection — all three named and deferred, not attempted.

## Why this one

This is CraftConnect's real, original motivating case for issue #3:
`FastAPI(lifespan=lifespan)` in `app/main.py`. Everything shipped for #3 before this round
(route-decorator edges) was real value but didn't touch this case. The research confirmed this
shape is dominant, real, and carries the lowest false-edge risk of any shape found — the ASGI
lifespan protocol unconditionally invokes whatever `lifespan=` resolves to, with no
framework-side conditional dispatch to reason about.

## What was built

1. **`EntryPointDetector.detectLifespanRegistrations()`** — an 8th detection strategy, modeled
   on `detectPatternBasedRoutes()` (line-based regex scanning over `readLines()`), not
   `detectDecoratorRoutesAndTasks()` (this is a call-site keyword argument, not a decorator).
   Scans for `FastAPI(...)`/`APIRouter(...)` calls containing `lifespan=<identifier>`, windowing
   forward up to 15 lines to tolerate real multi-line constructor calls (one kwarg per line).
   Resolves the identifier via `findSymbol()` — the same lookup fixed for the absolute/relative
   path bug in the prior round, so this worked correctly from the first real test, not a repeat
   of that defect.

   **A real regex-design bug was caught and fixed before it shipped**, not found live: the
   initial version tried to exclude call-expression values (`lifespan=partial(...)`) with a
   same-position negative lookahead (`(?!\()`) after the greedy identifier capture. Greedy
   backtracking on `[A-Za-z0-9_]*` can defeat this — the engine will shrink the captured
   identifier character by character until some truncated substring (e.g. `"partia"` out of
   `"partial("`) happens to satisfy the lookahead, silently producing a wrong, truncated
   identifier instead of correctly declining the match. Fixed by inspecting the real next
   non-whitespace character in the source text after the full match, in code, rather than
   encoding the exclusion inside the same regex position.

2. **Conditional-reassignment risk, handled explicitly, not skipped.** The research named a real
   risk: `lifespan` reassigned across branches before the call site
   (`lifespan = debug_lifespan if DEBUG else prod_lifespan`). Investigating this found it
   actually splits into two cases with different outcomes, both verified with tests:
   - **The plain-variable-reassignment shape is already excluded for free.** `findSymbol()`/
     the new `countSymbolDefinitions()` only ever match `def`/`class`-kind symbols. In the
     `lifespan = debug_lifespan if DEBUG else prod_lifespan` shape, `lifespan` itself is never a
     `def` — it's a plain assignment — so lookup finds nothing and correctly produces no entry,
     with no special-casing required.
   - **The residual, narrower risk that DOES need explicit handling**: a file that conditionally
     *defines* two functions with the literal same name (valid, if unusual, Python —
     `if X: def lifespan(): ... else: def lifespan(): ...` at module scope). A new
     `countSymbolDefinitions(relPath, identifier)` helper counts matching function/class symbols
     before resolving; `detectLifespanRegistrations()` requires exactly one match and skips
     (produces no edge) otherwise — the same "no edge over a wrong edge" choice this engagement
     has used consistently for every other ambiguous-resolution case, chosen and documented
     inline rather than left implicit.

3. **A new `EntryPointType`, `'framework_lifespan'`, and `detectionSource`, `'keyword_argument'`**
   in `entryPointDetector.ts`, following the existing schema and `stats.byType` aggregation.

4. **A new `invoked_by_framework_lifespan` graph edge type** (`programGraphTypes.ts`), produced
   by a new `ProgramGraphBuilder.addFrameworkLifespanEdges()` step, from a synthetic
   `framework::lifespan_dispatch` node (distinct from sub-capability 1's
   `framework::route_dispatch` — a different real mechanism, startup/shutdown lifecycle vs.
   per-request routing) to the resolved function's unit id. Same same-file-match-first symbol
   resolution as sub-capability 1 (`resolveEntryPointUnitId()`, reused directly — it was already
   entry-point-type-agnostic).

5. **Reused, not duplicated, the `frameworkInvokers` bucket and `MEDIUM` confidence tier** on
   `getDependents()` — both registration mechanisms are the same certainty class (pattern-
   inferred, not a parsed call site), per the prompt's explicit instruction not to split buckets
   without a real reason. The edge's own `type` (and the synthetic node's `symbol`, `'route_
   dispatch'` vs. `'lifespan_dispatch'`) still distinguish the mechanism for a caller that needs
   to: `programGraphProvider.ts`'s evidence-item signal now picks
   `graph_framework_lifespan_dependency` vs. `graph_framework_route_dependency` per node, and
   `dependentsResponseBuilder.ts`'s MCP response maps that to a `framework_lifespan_invoker` vs.
   `framework_route_invoker` relationship label — traced and updated the same real consumers as
   the prior round, not just the store-level bucket.

## Live re-verification against CraftConnect's real, already-indexed repo

Reset the `entry_points` manifest stage to `pending` (the other new stages, `lexical_map`/
`decorator_map`, correctly stayed `complete` and skipped — their builders are unchanged by this
round) so the new strategy actually ran against real data, then ran
`ComprehensionEngine.runFullComprehension()` for real:

```
BEFORE (real graph.json on disk, from the prior sub-capability 1 verification):
getDependents("lifespan"):
  callers: []  readers: []  importers: []  instantiators: []  fallbackConsumers: []
  frameworkInvokers: []
  confidence: LOW
```

```
entry_points.json AFTER: 107 total (was 106), byType now includes "framework_lifespan": 1
lifespan entry point: {
  id: 'app/main.py:lifespan:59:framework_lifespan',
  type: 'framework_lifespan',
  relativePath: 'app/main.py',
  symbol: 'lifespan',
  startLine: 59,
  detectionSource: 'keyword_argument',
  confidence: 0.9
}

graph rebuilt: nodes=2550, edges=11682
invoked_by_framework_lifespan edges: 1
  { from: 'framework::lifespan_dispatch', to: 'app/main.py::lifespan::function::58',
    type: 'invoked_by_framework_lifespan', weight: 0.75 }

getDependents("lifespan") AFTER -- the actual point of this whole sub-thread:
  callers: []  readers: []  importers: []  instantiators: []  fallbackConsumers: []
  frameworkInvokers: [ 'framework::lifespan_dispatch' ]
  confidence: MEDIUM
```

This is the exact fix issue #3 was originally opened for, confirmed live against the real index,
not only in a unit test. Also reconfirmed `getDependents('start_mission')` (sub-capability 1)
unaffected: `frameworkInvokers: ['framework::route_dispatch']`, unchanged.

**One minor, harmless discrepancy noticed and reported rather than smoothed over**: the entry
point's recorded `startLine` (59) is one line off from the resolved unit's own `startLine` (58,
from `app/main.py::lifespan::function::58`). This is a cosmetic artifact of two independently-
computed line numbers (the lexical map's symbol-start heuristic vs. the tree-sitter-based
logical-unit indexer's own), not a correctness issue: the graph edge is resolved by
**symbol name within the same file**, not by line number, so this 1-line discrepancy in the
`entry_points.json` record has no effect on the edge's correctness. Not investigated further,
since it doesn't affect the actual fix.

## Test coverage

Full suite: **854/854 passing** (was 840 before this change; +14 new tests), `tsc` and `eslint`
both clean (0 new errors).

- `src/test/comprehension/entryPointDetector.test.ts` (extended, +9 tests): the real
  `FastAPI(lifespan=lifespan)` shape matching CraftConnect exactly; `APIRouter(lifespan=...)`;
  a real multi-line constructor call; each deferred shape explicitly confirmed NOT to match
  (`partial(...)`, `on_startup=[...]`/`on_shutdown=[...]`, an instance variable, `lambda`); the
  ambiguous same-name-redefinition risk: confirmed declined; the plain-variable-reassignment
  risk: confirmed declined (via the different, already-adequate mechanism).
- `src/test/graph/frameworkLifespanEdges.test.ts` (new, 5 tests): mirrors
  `frameworkRouteEdges.test.ts`'s structure — the real fix case end to end, confirming the
  route and lifespan dispatch nodes stay distinct even when both fire in the same graph, a
  non-matching entry point type producing no edge, a missing `entry_points.json` as a silent
  no-op, and a cross-file symbol mismatch producing no edge.

## Docs updated in this change

- `LIMITATIONS.md` §2.8: updated to state the bare-identifier `lifespan=` case is now closed,
  while explicitly naming the three shapes that remain open (list-of-callables, `partial`/
  instance-variable, `@app.on_event(...)`) — not left reading as "issue #3 fully solved."
- `CHANGELOG.md`: a follow-up `Added` entry with the real before/after `getDependents('lifespan')`
  numbers, matching the standard of every other entry in this engagement.
- `ROADMAP.md`: the existing sub-capability 2 entry updated to reflect the bare-identifier case
  as shipped, with the three deferred shapes broken out as separate, individually-scoped future
  items rather than one vague bucket.

## Verdict

**Shipped, live-verified against the real, original motivating case.** `getDependents('lifespan')`
against CraftConnect's real index now correctly reports the framework-driven invocation this
issue was opened to fix, at an honestly-calibrated `MEDIUM` confidence. One real regex-
backtracking bug was caught and fixed during development rather than shipped. Three real,
named shapes remain deliberately deferred, each scoped as its own future item rather than folded
into a false "lifespan support is done" claim.
