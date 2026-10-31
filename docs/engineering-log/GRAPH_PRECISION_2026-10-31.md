# Call-graph precision (ledger #93, #94): measured before and after

**Date:** 2026-10-31. **Type:** stage 1 of 2. A precision fix for both call graphs, measured before and after, with no model runs.
Stage 2 (explicit "A calls B" facts in the prompt, #91/#92) is out of scope and was not started.

**Pre-registration:** `GRAPH_PRECISION_PREDICTIONS_2026-10-31.md`.
- Written before any graph was built. mtime 2026-10-31 12:14:48 +0530.
- SHA-256 `9a212c05dd6b1f37b92e21887598096cbaaab654995d25763da288b1928e0387`, unchanged since.

**Data:** `eval_data/graph_precision/`.
- `sample_baseline.json` and `sample_after.json`: the drawn edges, with their strata and ranks.
- `adjudication.json`: one verdict and a reason per edge.
- `metrics.json`: the figures below, plus every paired change.
- `manifest.json`: pins, seed, and the sampling rule.

**Labels:**
- **[verified-live]:** measured in this session from fresh builds.
- **[source]:** read from the code.

## Summary

1. **Precision rose in every repo and both graphs, including held-out tinydb.** [verified-live] FALSE-resolved edges fell in every cell. Recall on the 15 ground-truth edges did not fall: program graph 14 → 14, `call_graph_v1` 12 → 13. The pre-registered refutation condition is not met.
2. **Baseline precision was worse than predicted.** On the stratified samples it was 24% to 79%; the prediction was ~45% to 80%. The program graph on diskcache was 24%: 28 of 40 sampled edges were FALSE.
3. **The fix trades coverage for honesty.** Of the 116 TRUE edges in the baseline samples, 15 (13%) now become unresolved instead of resolved. Every one of them was resolved by a receiver-blind name match that happened to be right.
4. **#93b (nested functions) is not fixed.** The unit extractor produces no units for nested functions, and this task did not allow new extraction. The program graph still has 0 nodes for 48 / 31 / 27 nested functions (diskcache / ws / tinydb).
5. **Gate replay:** no check outcome changed on the 36 stored diskcache and ws answers when the old call graph was swapped for the new one.
6. **Stage 2 is safe to build on most edge kinds, not all.** See the verdict at the end.

## Method [verified-live]

- **Repos:**
  - diskcache `ebfa37cd` and ws `b54ca101`: the benchmark pins. Development data; these repos shaped the diagnosis.
  - tinydb `edff96ae`: held-out. Python, 21 files, 4,867 lines, not in any earlier eval set.
  - All three were shallow clones outside the repository, deleted afterwards. agenda (sealed) was not used.
- **Builds:** only the production code: `walkFiles`, `extractLogicalUnitsFromFile` + `extractFacts`, `ProgramGraphStore.build`, `analyzeFileStructure`, `CallGraphBuilderV2.build`. No model was loaded.
  - The program graph stores no call line. A harness-side wrapper around `addFactEdge` recorded each fact's line, with no source change.
- **Population, sampling, adjudication rule and metrics:** exactly as pre-registered.
  - Seed `20261031`. Hash rank. 40 edges per repo and graph, at least 14 from S1 (shared name) and at least 5 from S2 (receiver-method).
  - One adjudicator, reading every call site.
- **"After" figures:**
  - **(B):** a fresh draw with the same seed from the post-fix population. This is the primary figure.
  - **(A):** a paired re-score of the baseline call sites.
- **Two deviations, both found and fixed before any verdict was recorded:**
  1. A harness bug: `call_graph_v1` callee text was looked up by caller id, and JS `anonymous` ids collide. The baseline samples were redrawn. 5 of 6 were unchanged; ws `call_graph_v1` changed (its S2 stratum went from 97 to 955 edges).
  2. The 2026-10-26 scoping build indexed diskcache's `tests/test_*.py`. Production `walkFiles` excludes `test_*` (`src/indexing/fileWalker.ts:16`), so these populations follow production: diskcache has 32 files, not 36.
- **Builds:**
  - Baseline: HEAD `fc16ce5a`, with a clean `src/`.
  - After: the working tree that became the source commit. Dirty at measurement time; the same bytes were committed.

## Results [verified-live]

### Precision on the sample: TRUE / (TRUE + FALSE), 95% Wilson interval

| Repo | Graph | Before | FALSE before | After (fresh sample B) | FALSE after | Paired re-score (A) |
|---|---|---|---|---|---|---|
| diskcache (dev) | program graph | 9/37 = 24% [13-40], 3 UNDECIDABLE | 28 | 40/40 = 100% [91-100] | 0 | 20/20 |
| diskcache (dev) | `call_graph_v1` | 24/40 = 60% [45-74] | 16 | 39/40 = 98% [87-100] | 1 | 21/22 |
| ws (dev) | program graph | 19/40 = 48% [33-63] | 21 | 39/40 = 98% [87-100] | 1 | 21/22 |
| ws (dev) | `call_graph_v1` | 16/40 = 40% [26-55] | 24 | 40/40 = 100% [91-100] | 0 | 12/12 |
| **tinydb (held-out)** | **program graph** | **18/34 = 53% [37-69], 6 UNDECIDABLE** | **16** | **38/40 = 95% [83-99]** | **2** | 22/22 |
| **tinydb (held-out)** | **`call_graph_v1`** | **30/38 = 79% [64-89], 2 UNDECIDABLE** | **8** | **39/40 = 98% [87-100]** | **1** | 26/26 |

**tinydb is the only clean number.** The diskcache and ws figures are development data:
- they shaped the diagnosis;
- two rules were added after reading their post-fix edges (see Caveats).

**By stratum:**
- **Before:**
  - S1 (shared name): 16%, 56%, 19%, 14%, 27%, 75%.
  - S2 (receiver-method): 18%, 29%, 36%, 24%, 15%, 50%.
- **After:**
  - S1: 100%, 100%, 93%, 100%, 86%, 93%.
  - S2: 8/8, 4/5, 7/8, 7/7, 5/5, 5/5.
- **Same row order:** dc PG, dc v1, ws PG, ws v1, tinydb PG, tinydb v1.
- **Not a whole-graph estimate:** the sample deliberately over-represents the hard shapes. All per-stratum cells are flagged and per-cell intervals are wide: S2 has n = 5 to 8 after.

### What the fix did to the baseline call sites (paired, A)

Each baseline-sampled call site falls into one of four outcomes:
- **kept:** the same target is still emitted.
- **retargeted:** a different target is emitted.
- **unresolved:** an unresolved record (program graph), or an `unresolvedCalls` entry (`call_graph_v1`).
- **dropped:** nothing is emitted, because the call provably reaches no repo definition: a builtin, an external module, or a method signature misread as a call.

| Repo / graph | kept | retargeted | now unresolved | dropped | baseline FALSE removed | baseline TRUE lost |
|---|---|---|---|---|---|---|
| diskcache PG | 8 | 12 | 19 | 1 | 16 | 1 |
| diskcache v1 | 21 | 1 | 18 | 0 | 14 | 4 |
| ws PG | 18 | 4 | 6 | 12 | 17 | 1 |
| ws v1 | 12 | 0 | 28 | 0 | 24 | 4 |
| tinydb PG | 17 | 5 | 14 | 4 | 11 | 1 |
| tinydb v1 | 26 | 0 | 14 | 0 | 8 | 4 |

- **Retargeted:** all 22 were FALSE before. All 22 point to the right definition now, for example `self.get` in `FanoutCache.read` → `FanoutCache.get` (was `Disk.get`) and `this._sender.ping` → `Sender.ping` (was a `WebSocket.ping` self-loop).
- **The 15 TRUE edges lost** (now unresolved), and why:
  - **The receiver's type is known only from a parameter default, a property annotation, or a field** (8):
    - program graph: diskcache `self._disk.get`, tinydb `self.storage.write`;
    - `call_graph_v1`, which has no field types at all: diskcache `self._cache.memoize/transact/peekitem` and tinydb `self.storage.write/read` ×2.
  - **An untyped receiver whose method name builtins also have** (5): diskcache `index.popitem`, ws `websocket.close`, `wss.address` ×3.
  - **The target is an object-literal method, which `call_graph_v1` models as a plain function, so the unique-method rule does not apply** (1): ws `ws.addEventListener`.
  - **A nested function that a lambda calls by bare name, which `call_graph_v1` records as a class method** (1): tinydb `test` at `queries.py:498`.
  - All are listed in `metrics.json` (`paired.*.changes`).

### Population and unresolved counts

| Repo | PG call edges (unique) | PG unresolved records | v1 edges (unique) | v1 `unresolvedCalls` |
|---|---|---|---|---|
| diskcache | 1,095 → 286 | 0 → 281 | 351 → 197 | 1,297 → 1,458 |
| ws | 421 → 193 | 0 → 95 | 1,629 → 773 | 15,725 → 19,127 |
| tinydb | 210 → 89 | 0 → 61 | 124 → 88 | 254 → 303 |

### Post-fix program-graph precision by resolution basis (fresh samples, 3 repos pooled)

`metadata.resolution` is new on every program-graph call edge.

| Basis | TRUE / FALSE | Post-fix edges (3 repos) |
|---|---|---|
| `self_method` (`self.m` / `this.m`, enclosing class or its bases) | 49 / 1 | 224 |
| `same_file` (bare name) | 39 / 0 | 187 |
| `import` (bare name bound by an import) | 7 / 0 | 49 |
| `field_type` (`this.f.m`, `f`'s type from an instantiation) | 4 / 0 (n<5) | 23 |
| `super_method` | 4 / 0 (n<5) | 8 |
| `unique_method_name` (untyped receiver, the only method of that name) | 5 / 0 | 21 |
| `class_member` / `module_member` | 3 / 0, 1 / 0 (n<5) | 10, 5 |
| `variable_type` (local typed by an instantiation) | 3 / 1 (n<5) | 22 |
| `unique_name` (bare name, the only definition in the repo) | 2 / 1 (n<5) | 19 |

### Recall on the 15 ground-truth edges

| | Program graph | `call_graph_v1` |
|---|---|---|
| Before | 14/15 | 12/15 (reproduces the 2026-10-26 scoping) |
| After | 14/15 | 13/15 |

**Every ground-truth edge that changed:**
- **`dc_cg_2` `decr` → `self.incr`:**
  - Program graph: was Cache + DjangoCache + FanoutCache `incr`; now `Cache.incr` only.
  - `call_graph_v1`: unchanged.
- **`dc_cg_3` `wrapper` → `self.get`:**
  - Program graph: was `Disk.get` + `JSONDisk.get` + `Cache.get`; now `Cache.get` only. Still attributed to `memoize` (#93b).
  - `call_graph_v1`: was unresolved (`Cache.get` and `Disk.get` share `core.py`); **now `Cache.get` (gained)**.
- **`dc_cg_3` `wrapper` → `self.set`:**
  - Program graph: was Cache/DjangoCache/FanoutCache `set`; now `Cache.set` only.
- **`ws_cg_3` `send` → `this._sender.send`:**
  - Program graph: was `Sender.send` + `WebSocket.send` (the latter from the class unit); now `Sender.send` only. The field type comes from `const sender = new Sender(...)` and `this._sender = sender`.
  - `call_graph_v1`: was a false `WebSocket.send` self-loop (not counted as found); now unresolved.
- **`ws_cg_2` `verifyClient`:** missed by both graphs, before and after. It is an option callback. Both graphs do have `abortHandshake` at that line, which is a different, true call.
- **The other 9:** unchanged, a single correct target before and after.

### Nested functions (#93b)

| Repo | Named nested functions | Program-graph node | `call_graph_v1` node |
|---|---|---|---|
| diskcache | 48 | 0 | 31 (recorded as methods of the enclosing class) |
| ws | 31 | 0 | 11 |
| tinydb | 27 | 0 | 7 |

Unchanged by the fix. The unit extractor yields no units for them, so a node would need new extraction (out of scope).

### FALSE edges remaining in the post-fix samples (5 of 240)

| Repo / graph | Edge | Shape |
|---|---|---|
| tinydb PG | `self.get` in `Table.contains` → the first `@overload` stub of `Table.get` | Python overload stubs; the runtime definition is the last one |
| tinydb PG and v1 | `storage(*args, **kwargs)` in `TinyDB.__init__` → pytest fixture `tests/conftest.py::storage` | a local variable that shares its name with a unique repo definition (`unique_name`) |
| ws PG | `ws.close()` in the browser example `examples/.../public/app.js` → `WebSocket.close` | a repo class named like a platform global (`new WebSocket(...)` is the browser's) |
| diskcache v1 | `sequence.rotate` (a `collections.deque`) → `Deque.rotate` | `unique_method_name` on an untyped builtin receiver |

The paired re-score shows one more of the browser-example shape (`new WebSocket` → `lib/websocket.js` WebSocket).
- **None of these were fixed.** The tinydb ones are held-out data, and the rest have no principled rule that would not just tune to these cases.
- Logged as ledger #96.

## Fixes (test-first) [source]

**Shared policy:** `src/graph/callTargetRules.ts` parses the callee text into a receiver kind (`none`, `self`, `super`, `self_field`, `identifier`, `expression`) and holds the language tables (builtins, builtin receivers, common builtin method names). Both resolvers apply the same rule:

- **Bare name:**
  - It is a lexical binding, never a method (Python and JS).
  - Resolution order: same file, then an import binding, then the only repo definition, unless the name is a builtin.
  - An external import drops the call.
- **`self`/`this`:** the method on the enclosing class or its repo bases.
- **`super`:** the base class's method. An external base drops the call.
- **`this.f.m`:** resolved only when `f`'s type is known.
- **`X.m`:** in order, X is:
  - an imported or same-file class → its member;
  - a module binding → that file's function;
  - a typed variable;
  - a builtin global → the call is dropped.
  - Otherwise the call is unresolved, unless `m` is the only definition of that name and is not a common builtin method name.
- **Constructors:** only a class or function of exactly that name.
- **Names are case-sensitive.** The old lowercased match sent `Cache(` to `FanoutCache.cache` and `new Error` to an `error` getter.

**Program graph (`programGraphBuilder.ts` + new `programGraphCallResolver.ts`), #93a/#93c:**
- `call_site`, `calls_method` and `instantiation` facts go through `ProgramGraphCallResolver`, not `targetIds.slice(0, 3)`.
- An undecided call becomes one `ProgramGraphUnresolvedCall` in the new `graph.unresolvedCalls`.
  - It is deliberately not an edge to a phantom node, because `getDependencies`, the transitive/impact/risk walkers and `programGraphStore` index edges by real target nodes.
- Field and variable types come from tree-sitter instantiation facts, and from `this.f = v` assignment facts where `v` is a typed local.
- Regex-fallback instantiation facts (`confidence: 'medium'`) are ignored for typing. They match doctest lines such as `>>> cache = Cache()`.
- A JS method unit's own signature line, misread as a call (new ledger #95), is skipped.

**`call_graph_v1` (`edgeResolver.ts`), #94:**
- The `self.<obj>.<method>` file-name heuristic is removed. It matched `'_disk'.split('_')[0] === ''` against every file.
- `this.<field>.<method>()` is always unresolved, because this graph has no field types.
- The same receiver rules apply, with `FunctionNode.className` as the enclosing class.
- A function nested in another function is a bare-name target only from inside that function. This was added after diskcache's loop variable `decorator` resolved to a nested `decorator` in `recipes.py`.
- `staticAnalyzer.ts` adds `isConstructor` to `new X(...)` calls, and `extendsName` for Python (`class X(Base):`).

**Tests:**
- `src/test/graph/programGraphCallPrecision.test.ts` (15 tests) and `src/test/comprehension/callGraphEdgePrecision.test.ts` (14 tests).
- Fixtures are trimmed real excerpts of diskcache and ws in `src/test/fixtures/graph-precision/`. tinydb is deliberately not used.
- **Before the fix:**
  - all 12 true-positive tests passed: direct calls, `this.m`/`self.m`, an imported function, a uniquely named method, and the benchmark ground-truth edges;
  - all 15 regression tests failed.
- **The two later rules were each shown failing first:** the doctest typing rule and the nested-function rule.
- **After:** 29/29 pass.

## Gate replay [verified-live]

`scripts/replay_gate_on_stored_runs.js` had never supplied a call graph, so check 6c2 never ran in a replay. It gained an optional `--call-graph <cloneDir>=<graph.json>` argument; without it, behaviour is unchanged.

**What was replayed:** the 36 stored diskcache and ws answers from 2026-10-25 (not agenda), with three inputs:
- **no graph;**
- **the old `call_graph_v1`:** built with the HEAD resolver, 384 and 5,721 edges, the same as baseline;
- **the new one.**

**Result:**
- **0 of 36 answers changed any check, outcome or unsupported claim between the old and new graph.**
- 6c2 is `not_applicable` or `skipped` on all 10 call-graph and control-flow answers in both arms. The old-graph replay reproduces every recorded 6c2 result.
- Check 6b uses only the program graph's import edges, which the fix does not touch, and the replay does not supply that graph.

## Who consumes these graphs (behaviour change) [source]

**Production wiring:**
- `src/extension.ts:65,671` and `src/mcp/mcpServer.ts:55,326` → `ProgramGraphStore` → `ProgramGraphBuilder` → `ProgramGraphCallResolver` → `callTargetRules`.
- `extension.ts:417` and `mcpServer.ts:291` → `ComprehensionEngine` → `CallGraphBuilderV2.build` / `.updateForFile` → `resolveEdges` → `callTargetRules`.

**Program graph (`graph.json`):**
- **Fewer `calls`/`calls_method`/`instantiates` edges.** This changes:
  - the MCP tools `get_dependents`/`get_dependencies`: shorter caller/callee/instantiator lists, with false targets gone and some true ones now unresolved;
  - `ProgramGraphProvider` "Graph relationship" evidence items;
  - `transitiveGraphWalker`, `dependencyPathEngine`, `blastRadiusExplanationEngine`, `structuralImpactAnalyzer` and `riskEngine`: impact and blast-radius sets shrink.
- **New fields:** `metadata.resolution` on each edge, and a new optional top-level `unresolvedCalls`. No consumer reads them yet.
- **Unchanged:** import, reads, assigns and framework edges; `deadFileDetector` and check 6b, which read imports.
- **Old `graph.json` files:** load unchanged until the next reindex (`unresolvedCalls` is optional).

**`call_graph_v1`:**
- **Fewer edges, more `unresolvedCalls`.** This changes:
  - `FlowContextProvider` `flow_trace` items and `FlowExtractor` traces;
  - check 6c2 (no change on the stored answers);
  - `artifactDependencyGraph` edge ids;
  - the manifest stats (`resolvedEdges` of `totalCallSites`), which now fall, e.g. ws 5,721 → 2,319 of about 21,446 call sites.
- **`file-structures.json`** gains `isConstructor` and Python `extendsName`.

**Duplication, stated plainly:**
- The parsing and the tables are shared.
- The resolution flow is still implemented twice, in `programGraphCallResolver.ts` and `edgeResolver.ts`, over two different symbol models (logical units vs `FunctionNode`).
- Merging them needs a common symbol-table interface. Not done here.

## Verdict: is stage 2 safe to build?

**Yes, on the edge kinds measured as precise** (program-graph fresh samples, 3 repos pooled):
- `self_method`: 49 TRUE / 1 FALSE. The FALSE is a Python `@overload` stub; see below.
- `same_file`: 39 / 0.
- `import`: 7 / 0.
- `unique_method_name`: 5 / 0.

These had 0 FALSE, but n<5:
- `field_type`, `super_method`, `class_member` and `module_member`.

**Not safe without a caveat, or excluded:**
- **`unique_name` and `variable_type`:** 1 FALSE each in a handful. Their shapes are locals that shadow a unique repo name, and a repo class named like a platform global.
- **`unique_method_name`:** 0 FALSE in the program-graph samples, but `call_graph_v1`'s `sequence.rotate` shows the same rule failing on an untyped builtin receiver.
- **Dynamic dispatch through an abstract or declared type** (tinydb `Storage`): now unresolved.
- **Callbacks and option functions** (`verifyClient`): absent in both graphs.
- **Decorator- and closure-produced functions:** no program-graph node (#93b), so calls are attributed to the outer function.
- **Python `@overload` stubs:** in the program graph.
- **Absence:** stage 2 must never state "nothing calls X". 15 of 116 sampled TRUE edges are now unresolved, nested functions have no nodes, and callbacks are invisible (#89).

**Effort estimate for stage 2: 4 to 6 days.**
- Subject-symbol extraction for #92: 1 to 2 days.
- Edge facts naming both ends with file:line and basis, and kept through packing, for #91: 1 to 2 days.
- Tests, plus a pre-registered measurement with model runs (the 6 retained dev prompts, then the held-out repo): 1 to 2 days.

## Caveats

- **One adjudicator.** UNDECIDABLE fell from 11 to 0, partly because the fix leaves exactly those receivers unresolved.
- **Small samples:** 40 per cell, stratified, so precision is a sample figure, not a whole-graph estimate. Per-stratum S2 cells are 5 to 8 after the fix. Intervals are wide.
- **Two development repos and one held-out repo.**
- **Two rules were added after reading diskcache's post-fix edges:** ignoring doctest instantiations for typing, and the nested-function scope rule. All tinydb post-fix verdicts were recorded after the last code change.
- **The tinydb baseline sample was read before the rules were written,** as the design requires (baseline before fixes). tinydb is therefore held out from fix iteration, but not unseen. The builtin-method-name lists were written after all three baseline samples had been read.
- **A program-graph population this small changes the sample.** The fresh sample (B) covers different edges than the baseline sample; (A) gives the paired view.
- **`analyzeFileStructure` is not deterministic within a process.** The first pass over ws yields 1,872 signatures and later passes 1,873. This is ledger #97; it affects ws `call_graph_v1` by 1 node.
- **Caller attribution was not adjudicated.** `call_graph_v1` node ids collide for same-named functions (many JS `anonymous`), and doctest instantiations attribute a docstring line to its function.
- **The diskcache population excludes `tests/test_*.py`** (production `walkFiles`), unlike the 2026-10-26 scoping build.
- **The build was dirty at measurement time.** The bytes measured are the bytes in the source commit.

## Frozen files

These are unchanged by this task and match the 2026-10-25 benchmark record:
- `src/query/answerGate.ts`: SHA-256 `b988152576f80f981b644e2a8f662534a55036beca01e886f0354e39e869c700`.
- `src/prompts/evidencePrompt.ts`: SHA-256 `0dc203495bbeba30f6ea8ea002d3540b552e7bd9e2ba56760226c0b310d2b148`.

`eval_data/benchmark/` is untouched.

## Reproduction and cleanup

- The build, sampling, metrics and replay scripts were scratch files outside the repository. This report summarises them rather than keeping them.
- The samples, verdicts and metrics are kept in `eval_data/graph_precision/`.
- The clones were deleted afterwards.
