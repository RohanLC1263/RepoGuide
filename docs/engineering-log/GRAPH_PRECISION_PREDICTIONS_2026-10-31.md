# Graph precision (ledger #93, #94): pre-registered design and predictions

**Written 2026-10-31, before any graph was built and before any edge list was opened.**
Not edited after the first measurement; its SHA-256 is recorded in `GRAPH_PRECISION_2026-10-31.md`.

**What I had read when writing this:**
- The builder and resolver source: `src/graph/programGraphBuilder.ts`, `src/comprehension/callGraph/edgeResolver.ts`, `src/comprehension/staticAnalyzer.ts`, the call-fact code in `src/indexing/factExtractor.ts`, and the unit extractor's nesting behaviour.
- The 2026-10-26 scoping report and its predictions, and the frozen ground truth for `dc_cg_*` and `ws_cg_*`.
- Two source lines in the clones, to set the recall expectation: how ws assigns `this._sender` (`const sender = new Sender(...)`, then `this._sender = sender`), and how tinydb assigns `self._storage`.

**What I had not seen:** any graph or edge list for any of the three repos, at any version.

## 1. Measurement design (fixed now)

### Repos and versions

| Repo | Role | Language | SHA | Why |
|---|---|---|---|---|
| diskcache | development (shaped the #93 diagnosis) | Python | `ebfa37cd99d7ef716ec452ad8af4b4276a8e2233` (benchmark pin) | frozen ground truth |
| ws | development (shaped the #94 diagnosis) | JavaScript | `b54ca101d1c6927b318f8748523e54c998cdd63e` (benchmark pin) | frozen ground truth |
| tinydb (`github.com/msiemens/tinydb`) | **held-out** | Python | `edff96aeb2616402e9489d46e90a592c05565621` (HEAD of the default branch at clone time, 2026-10-31) | Not diskcache, ws or agenda, and not in `eval_repos/`, `tmp_repos/` or any earlier eval set (checked by name against `eval_data/` and `docs/`). 21 `.py` files, 4,867 lines (inside 3k to 20k). It has the #93 shape (`read`/`write`/`close` defined on several Storage and Middleware classes) and the Python form of #94 (`self._storage.read()`). |

- All clones are shallow, outside the repository, and deleted at the end.
- **Sealed repo:** agenda is not used in any way.
- **Build:** only the production extractors and builders: `walkFiles`, `extractLogicalUnitsFromFile`, `extractFacts`, `ProgramGraphStore.build`, `analyzeFileStructure`, `CallGraphBuilderV2.build`. No model is loaded.

### Edge population (per repo, per graph)

- **Program graph:** edges of type `calls`, `calls_method` and `instantiates`.
- **`call_graph_v1`:** every edge. All of them are `isResolved: true`.
- **Edge identity:** `(call-site file, call-site line, callee text, target)`.
  - The target is keyed by `file::Class.symbol`, so it is stable across builds.
  - The program graph emits the same call site from several units: the method, its class unit, and any branch unit. Those duplicates collapse to one identity.
  - The caller recorded is the innermost emitting unit (the smallest span); all emitting callers are kept.
  - The program graph stores no call line, so the harness records each fact's line while the builder runs, by wrapping `addFactEdge`. This is a harness-side wrapper, with no source change.

### Strata

- **S1, shared name (the #93 shape):** the target's bare name, case-insensitive (the baseline's own matching rule), is defined by 2 or more symbols in the repo.
  - Program graph: function, method and class units.
  - `call_graph_v1`: function nodes.
- **S2, receiver-method (the #94 shape):** the callee text has a receiver other than a bare `self`/`this`/`cls`. Either the root is another expression (`obj.m`, `os.path.join`), or the root is `self`/`this` with 3 or more segments (`this._sender.send`).

### Sampling

- **Seed:** `20261031`.
- **Rank of an edge:** the first 8 hex digits of `sha256("20261031|<repo>|<graph>|<file>|<line>|<callee text>|<target key>")`, sorted ascending.
  - A hash rank, not an array shuffle, so an edge that survives the fix keeps its rank.
- **Selection, per repo and graph, 40 edges:**
  1. Take S1 edges in rank order until the sample holds 14 S1 edges (at least a third of 40).
  2. Take S2 edges in rank order until the sample holds at least 5 S2 edges.
  3. Fill to 40 from the remaining population in rank order.
  - If a stratum is smaller than its quota, take all of it and say so.
  - The sample over-represents the hard shapes, so its precision is a stratified-sample figure, not a whole-graph estimate. Per-stratum figures are reported too.
- **Two post-fix measurements:**
  - **(A) Paired re-score:** for each baseline-sampled call site, record what the fixed graph emits there: the same target (keep the verdict), a different target (adjudicate it), an unresolved record, or nothing.
  - **(B) Fresh post-fix sample:** the same procedure and seed on the post-fix population. Edges shared with the baseline sample keep their verdicts.
  - **(B) is the primary "after" figure**, because it also catches false edges the fix creates.

### Adjudication rule (written before sampling)

Read the code at the call site in the pinned source and decide whether the edge's target is the definition the call invokes:

- **TRUE:** the target is the definition the call executes, given what the code establishes statically.
  - A bare name means its lexical binding: a local or module definition, or an import.
  - `self.m`/`this.m` means the method found on the enclosing class or its bases. A subclass override somewhere else does not make the edge FALSE.
  - `obj.m` with a receiver whose type the code establishes (an instantiation, a module import, a class name, a same-file fixture in a test) means that type's method.
  - A constructor call means the class.
- **FALSE:** the target is not the invoked definition. Examples:
  - another class's same-name method when the receiver's type is established and different;
  - a builtin, stdlib or third-party function or method (`dict.get`, `list.append`, `new Error`, `new Set`, `socket.end`) linked to a repo symbol;
  - a self-loop where the call is on another object;
  - a method targeted by a bare-name call in Python or JavaScript;
  - a parameter call (`func(...)`) linked to an unrelated definition.
- **UNDECIDABLE:** the receiver's type cannot be determined statically from the repo, and the target is a plausible callee. Examples: an unannotated parameter used as the receiver with several plausible repo classes, a callback, a dynamic attribute. If the receiver is evidently a non-repo type, the verdict is FALSE, not UNDECIDABLE.
- **Not adjudicated here:** caller attribution. It is measured separately, as nested-function nodes missing.
- **One adjudicator (Claude).** The baseline adjudication is finished and saved before any fix code is written.

### Metrics

- **Edge precision:** `TRUE / (TRUE + FALSE)` with a 95% Wilson interval, plus the UNDECIDABLE count. Reported for the whole sample and per stratum.
- **FALSE-resolved count:** the dangerous kind. Before the fix, every emitted edge in both graphs is "resolved" (the program graph has no unresolved concept; `call_graph_v1` edges are all `isResolved: true`), so this is the FALSE count in the sample.
- **Recall on the 15 ground-truth edges:** the same definition as the 2026-10-26 scoping. An edge is found when a unit containing the call site has an outbound call edge to the correct definition. Nested-function calls attributed to the outer function count as found, as before.
  - Baseline expected from the scoping: program graph 14/15, `call_graph_v1` 12/15.
- **Nested functions:** count the function definitions nested inside another function (Python `def`, JS `function` declarations and named function expressions), and how many have a node in each graph.
- **Small cells:** any cell with a denominator under 5 is flagged and not read as a rate.

## 2. Predictions

### Baseline (current code), precision on the 40-edge sample

| Repo | Program graph | `call_graph_v1` | Reasoning |
|---|---|---|---|
| diskcache | ~45% | ~80% | The program graph links every `get`/`set`/`incr` to up to 3 of Cache/FanoutCache/DjangoCache/Disk; `dict.get` also links to repo `get`s. `call_graph_v1` gives up on same-file ambiguity, but its `self.X.Y` file-name heuristic can match the empty string (`'_disk'.split('_')[0]`). |
| ws | ~55% | ~70% | Program graph: `new Error`/`new Set` and common names (`send`, `close`, `end`). `call_graph_v1`: `this.<field>.<m>` self-loops, and receiver-blind same-file matches. |
| tinydb (held-out) | ~45% | ~80% | `read`/`write`/`close` on several Storage/Middleware classes; dict and list methods (`get`, `update`, `items`) colliding with Table/Document methods. |

FALSE-resolved per 40-edge sample:
- Program graph: about 15 to 22.
- `call_graph_v1`: about 4 to 10.

### What each fix should change

- **#93a (receiver-aware program graph).**
  - `self.m`/`this.m` resolves to the enclosing class or its bases.
  - A bare name in Python/JS never resolves to a method.
  - A class-name or module receiver resolves to that class or module.
  - A `self.f.m`/`this.f.m` call resolves only when `f`'s type is known from an instantiation fact (directly, or through one same-unit local variable).
  - Names matching 2 or more candidates that are not decided become **one unresolved record** (a separate `unresolvedCalls` list, not up to 3 edges).
  - Name matching becomes case-sensitive.
  - Expected: precision ≥ 85% on all three repos; FALSE-resolved ≤ 4 per sample.
- **#93b (nested-function nodes).** The unit extractor does not produce units for nested functions (it emits top-level functions, classes, methods and branch units only). Under this task's constraint (no new extraction), I expect #93b **cannot be fixed here** and stays open, with the counts measured.
- **#93c (builtin constructors).** `new Error`, `new Set` and other builtin or undefined constructor names stop linking to same-named repo symbols, in both graphs.
- **#94 (`call_graph_v1`).**
  - `this.f.m`/`self.f.m` becomes unresolved, since `call_graph_v1` has no field-type information.
  - The file-name heuristic in `resolveContainerPattern` goes, because it is a guess.
  - The same receiver rules as the program graph apply where `call_graph_v1` has the data (the enclosing class from `FunctionNode.className`; bare names never resolve to methods).
  - Expected: precision ≥ 90%; FALSE-resolved ≤ 3 per sample.

### Expected recall on the 15

- **Program graph: 14 → 14.**
  - `self.incr`, `self._cull`, `self.get`/`self.set` (in memoize) resolve to Cache through the enclosing class.
  - Bare `setCloseTimer`, `sendAfterClose`, `args_to_key` stay same-file.
  - `this.shouldHandle`/`this.completeUpgrade` resolve to the class methods.
  - The at-risk edge is `this._sender.send`. It survives only if the one-hop field-type inference (`this._sender = sender`, `sender = new Sender(...)`) works. If it does not, recall is 13 and the loss is the price of not guessing.
  - `verifyClient` stays missed.
- **`call_graph_v1`: 12 → 13.**
  - Gain: `self.get` in memoize's `wrapper`, which was unresolved because `Cache.get` and `Disk.get` share `core.py`. It becomes resolved through `wrapper`'s class.
  - `this._sender.send` stays missed: it was a false self-loop, and becomes unresolved.
  - `verifyClient` stays missed.

### Acceptance bar

- Precision on the post-fix sample (B) is higher than baseline for each repo and graph.
- FALSE-resolved edges strictly fall for each repo and graph.
- Recall on the 15 is not reduced in either graph. Any lost edge is listed and justified.
- The held-out tinydb result is judged separately and is the only clean number.

### Refutation condition

The fix is refuted if, on held-out tinydb, either graph's post-fix precision is not higher than its baseline or its FALSE-resolved count does not strictly fall, or if recall on the 15 drops in either graph for a reason other than removing a guess.
