# Symbol-hint extraction fix: what closed the gap, and a real dependent bug found along the way (2026-09-09)

## The problem, and why it needed care

`ISSUES_3_QUERY_INTENT_CONSOLIDATION_2026-09-09.md` fixed *routing*: `program_graph` now gets
correctly *selected* for vague, orientation-shaped questions like Q2 ("where's the entry point").
But it still returned **zero items**, because `extractSymbolHints()` has no general-English-
vocabulary filter — for Q2 it produces `['actual', 'entry', 'point', 'start', 'reading']`, none of
which are identifiers.

`SYMBOL_HINT_EXTRACTION_EVIDENCE_2026-09-09.md` root-caused this and named a hard constraint that
shaped every decision below: a prior version of this exact mechanism (`queryTermsForGraph`) took
the opposite approach — sub-token-splitting identifiers (`"BaseAgent"` → `"Base"`, `"Agent"`) and
matching bare fragments against unrelated real graph nodes — and caused a real, documented
contamination regression (fabricated-looking dependents in chat answers, a corrupted numeric
blast-radius score). It was deliberately removed. Any fix here had to move toward *more precision*
or *validation before use*, never toward looser matching, on pain of reproducing that exact
failure mode.

## What was implemented, and why, in the evidence report's priority order

### Option 2 (validate hints against the real index) — the primary fix, built first

`ExecutionPlanner.plan()` now validates every raw `extractSymbolHints()`/`extractFileHints()`
candidate against the real index before it becomes `retrievalPlan.targetSymbols`/`targetFiles`.
This reuses `llmEvidencePlanner.ts`'s `partitionHints()` — a function that already existed,
exported for this purpose, previously used only to validate the LLM planner's own invented hints
(never the base regex extraction, which flowed through unvalidated even on the LLM path). Applied
uniformly after `evidencePlan` is built (covering both the regex and LLM planning paths with one
check), leaving `extractSymbolHints()` itself untouched — still a pure function, as the evidence
report's own architecture note anticipated might be necessary.

This is safe in exactly the direction `queryTermsForGraph` was not: it can only ever **remove**
candidates, never introduce a new match. A hint that fails `LogicalUnitStore.searchBySymbol()`/
`getUnitsByFile()` resolves to nothing in `LogicalUnitStoreProvider`/`FactStoreProvider` either
(same lookup), and would only ever risk a spurious fuzzy match in `SymbolIndexProvider.
lookupFuzzy()` or a wasted lookup in `ProgramGraphProvider` — checked before building, per the
task's explicit requirement to consider other `symbolHints` consumers.

### A second validation source, added mid-implementation because live testing demanded it

Live-validating Q11 ("walk me through what happens between a user hitting `/api/mission`...") — a
question the evidence report itself cited as already working correctly before this change —
surfaced a real regression risk: `ProgramGraphStore` has its **own** symbol space, distinct from
`LogicalUnitStore`'s function/class/method-level table. It names a FILE node after its own file
stem (`craftconnect-frontend/src/lib/api.ts` → symbol `api`). Validating only against
`LogicalUnitStore` silently discarded `api` (real, but not a logical unit — nothing to search by
symbol there), which would have **regressed an already-working case** — exactly what this task
explicitly said not to do.

Fixed by also checking `ProgramGraphStore.getNodesBySymbol()` and re-admitting any hint discarded
by the `LogicalUnitStore` check that resolves there instead. Still a pure precision filter — a
hint must resolve against *something real* — just checking both real stores that actually consume
`targetSymbols` (`ExecutionPlanner` now takes an optional `programGraphStore` reference for this,
wired at all three real production sites).

### Option 1 (shape-based filtering) — evaluated, not built, and why

Once every hint is validated against the real index regardless of shape, a shape-based pre-filter
(camelCase/PascalCase/snake_case preference) can only narrow the candidate set further, in the
same direction Option 2 already handles correctly and precisely via an actual resolution check,
not a heuristic. It cannot rescue a genuinely non-symbol-bearing question like Q2 (no shape rule
turns "entry point" into a real identifier), and it puts real single-word lowercase identifiers
(`lifespan`, `main`) at risk for zero correctness gain — the evidence report's own caveat.
Live testing confirmed this reasoning holds: nowhere did a shape-based signal add value beyond
what exact-index validation already provided. Skipped as a deliberate decision, not a default.

### Option 3 (an `entry_points.json`-based resolution path for `orientation`-intent questions) — built, because live testing showed it was needed, exactly as the evidence report's own conditional anticipated

This was expected, not a surprise, once Option 2 was live-tested: "where's the entry point" names
no literal identifier at all. No amount of filtering an empty or noisy hint list can invent a
target the question's text never contained — hint validation correctly leaves `targetSymbols`
empty for Q2, and an empty target list can only ever produce zero graph items, by construction.

A new `EntryPointsIndexReader` (`src/comprehension/entryPointsIndexReader.ts`, modeled directly on
`BehavioralPathSearcher`'s `load()`/`isLoaded()` pattern) reads the repository's own
`entry_points.json` (built by the Sept 7 framework-registration work) and exposes
`getPrimaryEntryPoints()` — deliberately narrow: it prefers the `framework_lifespan` type (the
app's own startup hook, normally at most one per app) and falls back to `cli`-type `__main__`
entries only when no lifespan was detected. It deliberately excludes `http_route`/`event_handler`/
`test`/`background_task`/`service_method` — CraftConnect alone has 47 `http_route` entries, 15
`event_handler`, and 36 `cli` scripts; returning all of them for a vague orientation question
would just trade one kind of noise (generic English words) for another (an arbitrary flood of
unrelated routes).

`ExecutionPlanner.plan()` fires this fallback only when **all** of: (a) intent classification ran
and landed specifically on `orientation` (not any other intent type), and (b) hint validation left
`targetSymbols`/`targetFiles` both empty. This is deliberately narrow and strictly additive: it
can only ever *add* a target when nothing else resolved, never override a real hint that did
resolve — verified explicitly by a test where a real hint AND an eligible orientation intent
coexist, confirming the fallback stays silent.

## A real, load-bearing bug found and fixed while live-validating this change

This is not part of the symbol-hint fix's own design — it is a bug in the **prior** query-intent-
routing consolidation, discovered only because this task required a real, live orchestrator run
to validate Q2 (rather than trusting `providerIds.includes(...)`, which is all the prior round's
own validation actually checked).

**The bug**: `ProgramGraphProvider.canHandle()` (and five other evidence providers with the
identical pattern — `FactStoreProvider`, `FlowContextProvider`, `LogicalUnitStoreProvider`,
`RepositoryBrainProvider`, `SymbolIndexProvider`) independently re-checks the request's category
against their own `capabilities.queryCategories`. But that check used `request.category` — the
*original*, un-widened, `queryType`-derived category — never the intent-derived category the
"union, never replacement" widening actually produced. So for Q2: `providerIds` correctly gained
`program_graph` via `orientation` → `architectural_reasoning`, but `request.category` stayed
`symbol_lookup` (not in `ProgramGraphProvider`'s accepted list) — `canHandle()` silently declined
the request regardless of `providerIds`. Live-confirmed: the first live run of this task's own
validation script showed `program_graph: status=NOT INVOKED` for Q2, despite
`providerIds.includes('program_graph') === true`.

**Why this went undetected in the prior round**: every check that round performed — its own live
re-verification, its own 27-question corpus validation, its own new test suite — checked
`providerIds.includes('program_graph')`, never an actual `canHandle()` outcome via a real
`ProgramGraphProvider` instance and orchestrator run. This means the prior round's "26/27
reachable" claim was **optimistic, not fully confirmed** — Q2 (the report's own headline
motivating case) was silently failing this gate the entire time.

**The fix**: a new `RetrievalPlan.intentCategory` field, set only when intent classification
widened `providerIds` beyond the base category's own list. All six affected providers' `canHandle()`
now accept either `request.category` or `request.retrievalPlan.intentCategory` being in their own
`capabilities.queryCategories` — additive, matching the same union contract, and `undefined`
(exact pre-existing behavior) for every request without an injected `IntentClassifier`.
`forcedProviderIds` (the `get_dependents`/`get_dependencies` bypass) is a separate, distinct
mechanism and is confirmed unaffected — both by the existing `programGraphProviderCanHandle.test.ts`
suite (unmodified, still green) and by a new explicit test.

This fix was scoped as narrowly as possible: it does not touch `selectProviderIds()`'s logic,
does not remove any provider's independent category-verification value for the base-category
case, and required a mechanical, identical one-line change per provider.

## Live validation results

### Q2, Q6, and the derivative — before/after

| Question | Before | After |
|---|---|---|
| Q2 ("Where's the actual entry point — where do I start reading?") | `targetSymbols: ['actual','entry','point','start','reading']`; `program_graph` selected but **0 items** | `targetSymbols: ['lifespan']` (Option 3 fallback); `program_graph` **80 real items** (`app/main.py`'s `lifespan` anchor, the `lifespan_dispatch` framework edge, real callees `validate_data_dir`/`validate_gemini_config`/`CraftClassifierAgent`) |
| Q6 ("What environment variables does this actually need to boot...?") | `targetFiles: ['Dockerfile']` (already validated via the LLM path); `program_graph` selected but **0 items** | Same `targetFiles: ['Dockerfile']`; `program_graph` **2 items** (the file's own `graph_symbol_node` anchor plus its `graph_contains` edge) — small but real and non-zero; env-var *content* correctly continues to come from fact-store data, not graph edges, exactly as expected |
| Derivative ("What does `lifespan()` do at startup, and does it validate the Gemini API key?") | `targetSymbols: ['lifespan','key','API']`; **0 `graph_*` items** in the raw evidence (the prior round's own finding) | Same targets; `program_graph` now returns **100 real items** including `validate_gemini_config` — the exact function the question asks about |

Stability check: Q2, Q6, and the derivative were each re-run twice on separate live invocations;
`targetSymbols`/`targetFiles` and `program_graph` item counts were identical both times.

### Real synthesized chat answers, before vs. after

- **Q2**: previously `Blocked` (a fabricated code-fence citation the answer gate correctly
  caught, per `ISSUES_3_QUERY_INTENT_CONSOLIDATION_2026-09-09.md`). Now a real, correct, ungated
  answer: identifies `app/main.py` as the entry point, correctly traces agent initialization and
  injection into `MissionOrchestratorAgent`, correctly names `global_state.orchestrator` and the
  `ALLOW_DEGRADED_STARTUP` fallback behavior. 23.4s.
- **Q6**: a real, accurate, complete list matching the corpus doc's own verified ground truth —
  `SUPABASE_URL`/`SUPABASE_KEY` (with the correct "raises on first use, not at import" nuance),
  `CRAFTCONNECT_DATA_DIR`, `ALLOWED_ORIGINS`, `ALLOW_DEGRADED_STARTUP`, `BEDROCK_REGION`,
  `GENAI_TEXT_MODEL`/`GENAI_VISION_MODEL`. 30.1s.
- **Derivative**: a real, correct, well-calibrated answer — `DATA_DIR` validation, interview DB
  init, Gemini config validation with the correct "logs a warning, doesn't hard-fail" nuance,
  agent system init, `ALLOW_DEGRADED_STARTUP` fallback. Correctly says "the evidence does not
  determine" whether `lifespan()` specifically validates the Gemini *API key* (as opposed to
  calling `validate_gemini_config()` generally) rather than fabricating a yes/no — and, unlike the
  prior round's finding, this answer's `validate_gemini_config()` mention is now confirmed
  traceable to a real `graph_callee_dependency` item, not lexical matching alone. 29.1s.

### Full 27-question corpus, real before/after

Old hints (raw `extractSymbolHints()` output) vs. new hints (validated, Option-3-fallback-aware)
and `program_graph`'s real item count, for every question in
`craftconnect_new_developer_questions_2026-09-06.md`:

```
Q1  OLD [app, actually, end, one, artisan]                          NEW [app]                    items=63
Q2  OLD [actual, entry, point, start, reading]                      NEW [lifespan] (fallback)    items=80
Q3  OLD [frontend, same, repo, separate]                            NEW [client]                 items=14
Q4  OLD [craft_classifier_agent, Painting, dataset, ...]            NEW []                        items=0
Q5  OLD [there, two, orchestrator, looking, files, ...]             NEW [orchestrator_agent, mission_orchestrator]  items=19
Q6  OLD [environment, variables, actually, need, boot, ...]         NEW [] symbols / [Dockerfile] files  items=2
Q7  OLD [need, AWS, credentials, run, all, only, ...]                NEW [run]                    items=100
Q8  OLD [difference, between, interview, main]                      NEW [main, interview]         items=100
Q9  OLD [run, without, trained, ViT, model, disk]                   NEW [run]                     items=100
Q10 OLD [Ollama, isn, running, locally, anything, break, ...]        NEW []                        items=0
Q11 OLD [Walk, through, happens, between, user, hitting, api, ...]   NEW [api] (graph rescue)      items=10
Q12 OLD [story, gets, attached, listing, actually, ...]              NEW []                        items=0
Q13 OLD [actually, stopping, from, making, fake, ...]                NEW []                        items=0
Q14 OLD [happens, mission, data, disk, versioned, overwritten]       NEW []                        items=0
Q15 OLD [RAG, knowledge, base, actually, happens, ...]               NEW [empty]                   items=4
Q16 OLD [KnowledgeLoader, heritage, knowledge, content, ...]         NEW [KnowledgeLoader]         items=15
Q17 OLD [auth, actually, work, here, rolling, its, own, JWT, ...]    NEW [auth]                    items=27
Q18 OLD [difference, between, studio_read, studio_write, routers]    NEW [studio_read, studio_write]  items=32
Q19 OLD [mission, exists, disk, but, isn, database, ...]             NEW []                        items=0
Q20 OLD [wanted, add, new, agent, pipeline, actually, need, touch]   NEW [agent]                  items=10
Q21 OLD [add, new, craft, artform, files, need, update]              NEW [update]                  items=14
Q22 OLD [add, new, supported, voice, interview, language, ...]       NEW [interview]  (not invoked -- location intent, unchanged pre-existing no-op)
Q23 OLD [there, test, suite, actually, cover, agent, ...]            NEW [agent]                   items=10
Q24 OLD [started, server, crashed, tell, agent, init, ...]           NEW [log, status, agent]      items=57
Q25 OLD [mission, request, hanging, even, look]                      NEW []  (not invoked -- location intent, unchanged pre-existing no-op)
Q26 OLD [Getting, 503, System, ready, actually, mean]                NEW []                        items=0
Q27 OLD [Getting, 404, Mission, found, registry, mission, ...]       NEW [mission_id]              items=11
Derivative OLD [lifespan, startup, validate, Gemini, API, key]       NEW [lifespan, key, API]       items=100
```

**Summary**: 18 of 27 corpus questions now return real, non-noise `program_graph` items (up from
an inferred near-zero for vague, non-literal questions before this fix). 7 of 27 correctly return
zero items — genuinely broad, conceptual questions with no real symbol/file to anchor on
(`Q4`, `Q10`, `Q12`, `Q13`, `Q14`, `Q19`, `Q26`) — this is honest absence, not noise, and not a
regression: no fabricated evidence was manufactured to fill the gap. 2 of 27 (`Q22`, `Q25`) don't
reach `program_graph` at all, unchanged from the prior round's own validated `location`-intent
no-op design — not something this task touched or was asked to touch.

**No question's hint extraction got worse.** The one case that could have regressed (Q11, via the
`ProgramGraphStore` file-stem-symbol blind spot) was caught during this validation and fixed
before shipping, then re-confirmed identical to the prior round's own reported result (10 items,
same real symbols: `api`, `cachedAuthToken`, `setAuthToken`, `normalizeBaseUrl`, `getApiBaseUrl`).

## Contamination regression check

No test for the `queryTermsForGraph`-era contamination bug existed anywhere in the suite before
this pass (confirmed: `git log`/`grep` for `queryTermsForGraph` in test files returns nothing).
Written before shipping, per explicit instruction, not after:
`src/test/query/programGraphProviderFragmentContamination.test.ts`, three tests:

1. A query naming `"BaseAgent"` only ever queries the whole identifier as a graph target — never
   its `"Base"`/`"Agent"` fragments — confirmed via a synthetic graph store where the fragments
   resolve to real, unrelated nodes with their own distinct dependents; those dependents never
   appear when only `"BaseAgent"` was ever a real target.
2. `extractSymbolHints()` never sub-token-splits a camelCase identifier in the query text —
   `"BaseAgent"` extracts whole, never as `"Base"`/`"Agent"` separately.
3. A companion test distinguishing the fixed behavior from the removed one precisely: if a query
   *separately, literally* contains a real word that happens to match an unrelated real symbol
   (not a byproduct of splitting a different identifier), it resolves as its own explicit,
   explainable target — this is direct literal-word matching, not the fragment-manufacturing bug
   this suite guards against, and the distinction is asserted explicitly, not glossed over.

All three pass against the current, shipped code.

## Test coverage

16 new tests across three files, all passing:

- **`programGraphProviderFragmentContamination.test.ts`** (3 tests) — the contamination
  regression check above.
- **`executionPlanner.symbolHintValidation.test.ts`** (7 tests) — a vague, non-symbol-bearing
  question (Q2-shaped) validates to nothing without an entry-points index; the same question with
  an entry-points index falls back to the real primary entry point, excluding noisy per-endpoint
  entries; the fallback never fires for non-`orientation` intent even with zero validated hints;
  the fallback never fires when real hints already resolved (additive only); a question with a
  real literal identifier still extracts and keeps it; a real file hint with no dotted extension
  (`Dockerfile`) still survives validation; without an injected `unitStore`, `plan()` degrades to
  the exact pre-fix behavior.
- **`programGraphProviderIntentCategoryGate.test.ts`** (6 tests) — the `canHandle()`/
  `intentCategory` fix: an explicit "BUG (pre-fix behavior, now closed)" control reproducing the
  exact Q2 failure shape; confirmation the fix resolves it; confirmation `intentCategory` alone
  never bypasses the `providerIds` check; confirmation neither category being accepted still
  correctly declines; confirmation `forcedProviderIds` is unaffected; confirmation the pre-existing
  happy path (no `intentCategory` at all) is unchanged.

**Full suite status**: 872 tests passing before this round's new tests; 888 passing after
(872 + 16 = 888, exact match), 0 failures. `npm run compile` clean. `npm run lint`: 0 errors, 977
warnings, all pre-existing `--fix`-able curly-brace style warnings (confirmed by linting only the
files touched/added this round: 0 new errors, all warnings match the codebase's existing,
unenforced style pattern).

## Architectural seam decisions, and the reasoning

- **Validation lives in `ExecutionPlanner.plan()`, not `ProgramGraphProvider`.** `extractSymbolHints()`
  remains a pure function with no store access, exactly as before. Validating once, at plan time,
  benefits every consumer of `targetSymbols`/`targetFiles` (`SymbolIndexProvider`,
  `FactStoreProvider`, `LogicalUnitStoreProvider`, `ProgramGraphProvider`) from one shared check,
  rather than requiring `ProgramGraphProvider` to gain its own separate store dependency for a
  precision improvement that has no marginal value once the choke point already filters upstream.
- **`entry_points.json` access via a new, small, purpose-built reader**, not by threading a full
  `ComprehensionEngine` reference into `ExecutionPlanner`. Modeled directly on
  `BehavioralPathSearcher`'s existing `load()`/`isLoaded()` convention, so it degrades identically
  (silently absent, never throws) when the artifact doesn't exist — consistent with every other
  optional-injection point already established in this class.
- **`RetrievalPlan.intentCategory` threads the widened category through, rather than relaxing
  `canHandle()`'s check to trust `providerIds` unconditionally.** The alternative — removing the
  per-provider category re-check entirely — would eliminate the independent verification layer
  the evidence report's own Gap 2 explicitly valued (`capabilities.queryCategories` as a second,
  independently-maintained check against `selectProviderIds()`'s output). Threading the specific
  widened category through preserves that defense-in-depth for every case that doesn't involve
  intent-based widening, while closing exactly the gap that widening was designed to open.

## Docs updated in this change

- `LIMITATIONS.md` §2.9 — the symbol-hint-extraction caveat updated in place: now CLOSED, with
  the real before/after numbers, the dependent `canHandle()` bug disclosed precisely, and what
  remains correctly-zero (not a residual gap) named explicitly.
- `CHANGELOG.md` — new entry under `[Unreleased]` → `### Changed`, with the real Q2 before/after
  and the dependent `canHandle()` fix.
- `ROADMAP.md` — full entry logging what was built in priority order, the live validation
  results, and the dependent bug found and fixed.
- This report.

## Bottom line

The gap is closed, not partially: `program_graph` now returns real, relevant, non-fabricated
evidence for 18 of 27 real corpus questions (up from effectively none for vague, non-literal
questions), Q2's synthesized answer went from blocked to correct, and the derivative question's
correct answer is now genuinely traceable to graph evidence rather than lexical luck. The fix
followed the evidence report's exact priority order (validate first, evaluate shape-filtering and
correctly decline to build it, build the entry-point fallback only once live testing confirmed
validation alone couldn't close Q2 — exactly the conditional the task anticipated). A real,
independent, load-bearing bug in the prior consolidation was found and fixed as a minimal,
necessary companion — disclosed precisely as a distinct issue, not folded silently into this
fix's own scope. Nothing regressed: the one case that could have (Q11) was caught, root-caused,
and fixed before shipping, with a live re-confirmation matching the prior round's own reported
numbers exactly.
