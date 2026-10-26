# Issues #3 and #5: build/defer/retire decision

**Date:** 2026-09-07
**Scope:** Both investigations (`ISSUES_1_3_5_GAP_CLOSURE_2026-09-06.md`) already concluded the
current approach has hit a real ceiling — #3 needs a graph capability that doesn't exist, #5
needs a matching technique that doesn't exist. This pass does not retest either heuristic; it
scopes what building the missing piece would actually take and makes an explicit build/defer/
retire call per sub-capability. **No code is shipped in this pass.**

---

## 1. Issue #3 — framework-registration edges in the graph builder

### The real starting point is worse than "one orphaned class"

Investigating what wiring `EntryPointDetector` would actually require surfaced a materially
bigger gap than "instantiate a 420-line class." Its constructor needs a `LexicalMap`, a
`DecoratorMap`, and an `InheritanceMap` — and **none of the three are ever built during real
indexing today**, confirmed two ways:

- `comprehensionEngine.ts` imports `DecoratorMapBuilder`, `EntryPointDetector`, and
  `buildLexicalMap` but never calls `new DecoratorMapBuilder(...)`, `new EntryPointDetector(...)`,
  or `buildLexicalMap(...)` anywhere in the file (`grep` for each returns zero real call sites —
  the one real `buildLexicalMap` call site, in `fileChangeHandler.ts`, builds an ephemeral,
  single-file map for incremental import-graph updates and discards it; it never produces or
  persists a full-repo snapshot).
- Direct inspection of a real, fully-indexed repo (CraftConnect, `.repoguide/understanding/`)
  confirms it on disk: `file-structures.json`, `files.json`, `module_understanding.json`,
  `modules.json` exist; `lexical_map.json`, `decorator_map.json`, `inheritance_map.json`,
  `type_annotation_map.json`, `entry_points.json`, `concept_map.json`, `behavioral_paths.json`,
  `import_graph.json`, and `call_graph_v2.json` do not. `artifactDependencyGraph.ts`'s own
  declared DAG marks every one of those missing artifacts `required: true` for the pipeline
  stages downstream of them (`entry_points.json` is a declared prerequisite for
  `behavioral_paths.json`, itself a real, already-wired input to `BehavioralPathSearcher`, which
  degrades silently — `isLoaded()` false, empty results — when its file is absent, exactly as it
  is on every real repo checked). This is a second, independent, previously uncatalogued gap:
  the artifact-dependency graph documents an intended pipeline stage that was never actually
  built, not just a single unused consumer class.

**One real mitigating fact**: the expensive part — full-repo structural analysis — already runs.
`analyzeFileStructure()` executes per file during the real `static_analysis` stage and its output
is retained in memory and persisted (`file-structures.json`). `buildLexicalMap()` takes exactly
that `FileStructure[]` as input. Building a full-repo `LexicalMap` is therefore an *additive*
pipeline stage reusing already-computed data, not a new parsing subsystem — it changes the effort
estimate from "build AST analysis from scratch" to "add an orchestration stage and a persistence
step," which is real but bounded work.

### Sub-capability 1: route-decorator edges

**Design sketch**: three new pipeline stages in `comprehensionEngine.ts`'s existing
manifest-tracked stage sequence — `lexical_analysis` (call `buildLexicalMap` on the retained
`FileStructure[]`, persist `lexical_map.json`), `decorator_analysis` (call
`new DecoratorMapBuilder(root).build(lexicalMap)`, persist `decorator_map.json`), and
`entry_point_detection` (instantiate `EntryPointDetector` with those maps plus the engine's
already-in-memory `fileUnderstandings`, persist `entry_points.json`). Separately, in
`programGraphBuilder.ts`: read `entry_points.json` and, for each `http_route` entry point, add a
**new** edge — not the existing-but-unused `decorates` type, which already means something
different (a decorator relationship, not "invoked by") — something like
`invoked_by_framework_route`, from a synthetic or existing framework-dispatch node to the
handler's unit id. In `programGraphStore.ts`, `getDependents()`'s switch has no case for this
today (it only handles `calls`/`reads`/`imports`/`instantiates`/`fallback_to`) and would need a
**new bucket** in its return shape (e.g. `frameworkInvokers`) rather than folding these into
`callers` — a literal call site and a framework-dispatched one are different confidence tiers,
and blending them would make `getDependents()` quietly overstate certainty for every existing
caller of it (MCP's `get_dependents` tool included).

**Effort: medium-large.** Concretely: 3 new orchestration stages with manifest/error-handling
plumbing matching the existing pattern; a new edge type touching the shared
`ProgramGraphEdgeType`/`ProgramGraphNode` schema that `programGraphStore.ts`,
`programGraphProvider.ts`, and the MCP `get_dependents`/`get_dependencies` tools all depend on;
a new return-shape field on `getDependents()` (a public API multiple real callers already use);
and — because `EntryPointDetector` has **zero existing test coverage** (confirmed: no
`src/test/**/entryPointDetector*` file exists at all) — a full test suite would need to be
written from scratch for code that has sat unexercised long enough that its constructor's input
types could plausibly have drifted from what the engine now actually produces (not confirmed
either way; this is exactly the kind of risk that having zero tests leaves unverified).

**Risk assessment — read directly from the decorator-classification code, not assumed**:
`inferDecoratorRole()` (`typeDecoratorInheritanceBuilders.ts`) classifies `'route'` with an
anchored regex, `/^(router|app)\.(get|post|put|delete|patch|options|head)$/` — precise, low false-
positive risk; the practical failure mode is a class attribute literally named `app` or `router`
decorated with an unrelated `.get()`, a real but narrow risk. The `'task'` and `'event_handler'`
classifications are materially looser: `inferDecoratorRole` matches `'event_handler'` via
`decoratorName.toLowerCase().includes('event')` (unanchored — `@log_event_metrics` or
`@event_sourced_repository` would both match), and `EntryPointDetector.detectDecoratorRoutesAndTasks`
layers an even looser fallback on top for tasks: `dec.inferredRole === 'task' ||
dec.decoratorName.includes('task')` — a bare substring check that would classify `@retry_task`,
`@task_context`, or `@log_task_duration` as a background task with zero relation to scheduling.
Turning a *classification label* into a *graph edge* raises the stakes on this looseness
directly: a wrongly-inferred entry point becomes a wrongly-answered "what invokes this" query,
which is precisely the "confidently wrong is worse than honestly silent" failure this engagement
has been built around avoiding.

**Recommendation: build, scoped to route decorators only, not the full 7-strategy detector at
once.** The upstream plumbing gap (LexicalMap/DecoratorMap never built) is real cost, but it's
additive over already-computed data, not new capability, and it has a second beneficiary already
wired and waiting (`BehavioralPathSearcher`, currently silently degraded on every real repo).
Ship the new edge type and `getDependents()` bucket gated on the anchored, low-risk `'route'`
classification only; leave `'task'`/`'event_handler'`/the other 4 detection strategies emitting
classification labels (in `entry_points.json`, which has independent value for
`BehavioralPathSearcher` regardless of graph wiring) without also promoting them to graph edges
until their looser substring matching is tightened and independently tested — a smaller, safer
first slice than "wire up the whole detector," with the option to extend once the loose
classifications are hardened. Write real tests for `EntryPointDetector` as part of this work; it
currently has none.

### Sub-capability 2: keyword-argument registration edges (`lifespan=`, `on_startup=`, …)

**Design sketch**: nothing in the codebase attempts this today, confirmed directly —
`EntryPointDetector`'s 7 strategies cover decorators, naming conventions, and file-understanding
roles, none of which look at keyword-argument *values* at a call/instantiation site. A v1 would
need: a call-site scanner (reusing the same lexical/AST-adjacent scanning `DecoratorMapBuilder`
already does) that, at a call or instantiation expression, checks each keyword argument's *name*
against a known registration-keyword list and, if it matches, resolves the argument's *value* — a
bare identifier — against symbols defined in the same file or import graph.

**Generalizability, reasoned through rather than assumed**: a *generic* rule ("any keyword
argument whose value is an identifier resolving to an in-file function is an invocation edge")
was considered and rejected outright. Code passes function references as keyword-argument values
for many reasons that are not "the receiving code will call this": a config dict entry stored for
later conditional dispatch (`config = {"validator": validate_fn}`), a plugin-registry entry that
only *logs* available handlers without invoking them, a value captured purely for introspection
or testing. Distinguishing "will actually be invoked, unconditionally, by this library" from "is
merely referenced or stored" is not resolvable from static analysis of the *call site* alone
without semantic knowledge of what the *receiving* function/class does with the argument — the
same category of uncertainty that makes call-graph analysis hard for any sufficiently dynamic
language feature. **A v1 must therefore be framework-specific**: a small, explicit, hand-verified
list of `(library, keyword)` pairs independently confirmed to represent real, unconditional
invocation (e.g., FastAPI's `lifespan=` parameter to the `FastAPI(...)` constructor) — not a
generic keyword-argument-to-identifier rule. This directly matches the "small, explicit list"
option the task named as the safer alternative, and this pass explicitly recommends it over the
generic version specifically because of the false-edge risk above.

Even the framework-specific version needs real per-pattern verification before trusting it: the
common real FastAPI pattern for startup/shutdown registration is often a *list* of callables
(`on_startup=[fn1, fn2]`) or a separate `add_event_handler()` call, not always a bare single
identifier — a hand-written keyword list without testing against real FastAPI code in the wild
would plausibly miss the actual common shapes it's meant to catch, or misfire on adjacent ones.

**Effort: small-medium as an isolated increment on top of sub-capability 1's plumbing** (same
new edge type, same new `getDependents()` bucket, same pipeline stage), **but not independently
cheap** — built standalone, without sub-capability 1's graph-schema and orchestration-stage work
already in place, it would have to duplicate that plumbing rather than share it.

**Risk assessment**: higher than sub-capability 1's, for the reason argued above — even a
hand-curated, framework-specific keyword list encodes an assumption about a third-party library's
runtime behavior that this codebase cannot verify by reading the target repo's own source; a
wrong or stale entry in the list produces a graph edge asserting "the framework invokes this,"
with no mechanism here to catch when that assertion is false.

**Recommendation: defer.** Not because it's not valuable — `lifespan` was the issue's own
motivating case — but because shipping it responsibly requires real, per-framework research this
pass did not do (verifying the actual common call shapes for at least FastAPI, ideally against a
handful of real open-source FastAPI projects, not just CraftConnect) and it is genuinely cheaper
to build once sub-capability 1's schema/orchestration work already exists than to build it first
in isolation. This is a real, differentiated call, not a blanket "neither" — sub-capability 1 is
worth building now; sub-capability 2 is worth building next, after 1 lands and after the
framework-pattern research it needs.

---

## 2. Issue #5 — synonym-tolerant matching for the contradiction heuristic

**Status check first**: the ordered-list-vs-`.append`/`.extend` heuristic has never been shipped
as real `src/` code in any round of this engagement — every version of it has existed only as a
scratchpad prototype script, consistent with this engagement's "no fixes shipped in an
evidence-gathering pass" discipline (confirmed by search: no module implementing this logic
exists anywhere under `src/`). The question below is therefore "is this worth building for the
first time," not "should an existing shipped feature be removed."

### Option 1: embedding-similarity comparison between matched phrase pairs

The stack already has this cheaply available (`embedText()`, `profile.embeddingModel`, no new
dependency) — but cheap-to-call is not the same as safe-to-trust here, and the two real failures
found in the expanded test are exactly the shape that makes it look tempting: `"named entity
validation"` vs. `"ungrounded entities"`, and `"the secondary filter"` vs. the variable name
`alt_results`.

**Reasoned explicitly against the §1.3 dead end, not assumed safe because it isn't an LLM
call.** `LIMITATIONS.md` §1.3's failure was a *different task shape* — multi-step logical
inference over a boolean condition, where real-world identifier names triggered a plausibility
prior that overrode correct evaluation. Judging whether two short phrases denote the same
real-world concept is closer to what embedding models are actually trained for (semantic textual
similarity), so it is not the *same* failure mechanism. But the underlying epistemic risk is
structurally similar, and worth naming directly rather than waved past: embedding similarity
measures general topical/semantic closeness, not "refers to the identical specific check." Take
`output_validator.py`'s own docstring — `"named entity validation"`, `"citation validation"`, and
`"confidence alignment verification"` are three genuinely *different* steps, but they share
enough domain register and phrasing structure ("X validation" / "Y verification" in a
validation-pipeline context) that an embedding model would plausibly rate several of these pairs
as reasonably similar to *each other*, not just to their true match. A similarity threshold
tuned to catch the real synonym pair risks also blurring together genuinely distinct steps
described in a similar register — trading one failure mode (literal-matching misses a paraphrase)
for a related one (semantic-matching conflates two different things that merely sound alike),
without a way to tell, from the outside, which one just happened.

There is also no realistic way to calibrate a threshold responsibly here: of the 7 real cases
this engagement found, only 3 had any real prose-to-code correspondence to test a similarity
threshold against at all (the other 4 are true negatives with no signal to compare), and one of
those 3 is the original case the heuristic itself was built and tuned against. That leaves **2
genuinely independent data points** to calibrate or validate any embedding threshold against —
not a serious basis for shipping a numeric cutoff.

### Option 2: curated synonym/alias table

Cheap, and correctly framed in the task prompt as not generalizing — confirmed by the two real
examples themselves. `"named entity"` ⇄ `"ungrounded entities"` and `"the secondary filter"` ⇄
`alt_results` are idiosyncratic to this one codebase's own phrasing choices; no general-purpose
synonym resource (WordNet-style or otherwise) would contain either pairing. A table that *did*
catch these two would have to be hand-built per-project, at which point a person has already
manually resolved the exact contradiction the heuristic exists to detect — the table doesn't
generalize to the *next* real case, it just encodes the ones already found.

### Option 3: confidence-gating (require strong literal overlap before firing)

The cheapest option — no new component, just tightening the existing match condition. The
trade-off must be stated plainly, not presented as free, per the task's own instruction: this
is a precision-for-recall trade, not a free lunch. It would suppress the 2 false positives found
in the expanded test, but by the same mechanism it would also suppress a real contradiction
phrased with different words — exactly the paraphrased-drift scenario that is, if anything, the
*likely* way documentation and code actually drift apart in practice (nobody keeps a docstring
and its implementation in perfectly matching vocabulary as both change over time). For a check
whose entire purpose is catching evidence that silently disagrees with itself, converting real
misses into silence is a specifically bad trade for this project's own stated trust principle —
a silent false negative here is arguably worse than the loud, checkable false positives the
expanded test found, since a wrongly-flagged agreement is at least visible and correctable, while
a missed real contradiction lets bad evidence reach the model unflagged.

### The entity-vocabulary-sourcing question

Checked three real candidate sources in this codebase, not assumed:

- **`SymbolIndex`** (`getAllSymbols()`/`lookupFuzzy()`): indexes declared code symbols (functions,
  classes, variables) by name. The entities that matter here (`"gemini"`, `"groq"`,
  `"nova2"` as string-literal backend names; `"Length"`, `"Forbidden pattern"` as words inside
  error-message strings) are frequently *not* symbols at all — they're literal values or prose
  words, which `SymbolIndex` has no way to surface. It would occasionally help indirectly (a
  sibling file named `gemini_backend.py` hints "gemini" is a real entity in this domain), but
  that's a narrow, naming-convention-dependent proxy, not a general answer.
- **`EntityRegistryStore`** (`entity_registry.db`, real and present on every indexed repo):
  checked directly, despite the promising name — this is a *symbol-identity* stability mechanism
  (assigning a stable UUID to "the function that used to be called `foo`, now called `bar`, is
  the same entity" across refactors, per this session's CP3D determinism work), not a
  natural-language named-entity extraction system. It does not apply here at all.
- **`ProgramGraphStore`**: structural code relationships (calls/reads/imports), not prose-entity
  extraction.

No subsystem in this codebase produces "the list of domain-concept names mentioned in this file's
prose and code" as a first-class artifact. The only source this pass could construct without new
hand-curation — deriving the vocabulary from the numbered list's own items — was already shown in
the gap-closure round to under-reproduce the original validated case's full signal (it missed the
`nova2` set-mismatch entirely, since `nova2` is mentioned in surrounding prose but never inside
the numbered list itself). Every option surfaced here either requires hand-curation that doesn't
scale past the cases already found, or accepts a demonstrably incomplete automatic source. This
is a real, unresolved gap, not a detail this pass simply didn't get to.

### Population size, weighed honestly

7 real cases total, all from CraftConnect; **zero** in axios despite a real search of its full
`lib/` tree. Of the 7, only 3 had any real prose-to-code correspondence to evaluate at all — the
other 4 are true negatives that don't exercise the matching logic under test. This is a genuinely
narrow, low-frequency shape (an explicit enumerated claim in a docstring/comment, paired with a
same-file, same-order construction via `.append`/`.extend`), not a shape that becomes common with
more mining effort — it's bounded by how many codebases happen to write documentation this way,
not by how thoroughly this pass searched. And unlike issues #1 and #3, this is explicitly a
defense-in-depth layer (catching evidence that contradicts itself *within* an already-assembled
packet), not a primary source of wrong answers — its expected value per real query is the product
of an already-low frequency and a currently-unreliable detector.

### Recommendation

**Do not build any of the three options as currently understood.** Ranked reasoning:
confidence-gating (option 3) is cheapest but trades a silent-failure-prone recall loss for a
precision gain, which is the wrong direction for this specific project's trust principle; the
synonym table (option 2) doesn't generalize past the cases already found, by the task's own
correct framing and confirmed here by inspecting the actual two mismatches; embedding similarity
(option 1) is the most promising on paper but carries a real, structurally-related risk to the
one this codebase has already written off in §1.3, and cannot be responsibly calibrated on the 2
independent data points available. Combined with a population this narrow and a role this
peripheral (defense-in-depth, not primary retrieval), **this is a "probably not worth it at
current scale"** case, stated plainly rather than left as an open "needs more testing" item. Do
not carry the current prototype forward into shipped code on the strength of one validated case
and a 0-for-2 record on the rest; do not invest further in the synonym-tolerant layer either. If
a future round independently finds a materially larger real population (a different codebase
corpus, or a different narrow shape with the same "enumerated claim vs. constructed order"
structure), the entity-vocabulary-sourcing gap and the embedding-similarity risk documented here
are the two things that would need real answers before revisiting this — not "test the existing
heuristic against more cases," which this and the prior round have already done.

---

## Summary

| Item | Recommendation | Why |
|---|---|---|
| #3 sub-capability 1 (route-decorator edges) | **Build**, scoped to the anchored `'route'` classification only | Upstream plumbing is additive over already-computed data, not new capability; a real downstream consumer (`BehavioralPathSearcher`) is already wired and silently degraded without it; the specific classification recommended for graph-edge promotion is the one with demonstrated low false-positive risk, unlike `'task'`/`'event_handler'`'s loose substring matching |
| #3 sub-capability 2 (keyword-argument registration edges) | **Defer**, build after sub-capability 1 | Genuinely new detection logic with an unresolved invoked-vs-merely-referenced ambiguity; needs real per-framework research this pass did not do; cheaper to build once #1's schema/orchestration plumbing already exists than to build standalone now |
| #5 (synonym-tolerant contradiction matching) | **Do not build** (no existing shipped code to retire; do not promote the prototype) | 0-for-2 on genuinely-agreeing real cases even before considering a fix; every fix option has a real, named flaw (embedding risk, non-generalizing table, or a recall-for-precision trade that's backwards for this project's trust principle); entity-vocabulary sourcing has no clean production-viable answer; population is narrow, bounded, and peripheral (defense-in-depth, not primary) |
