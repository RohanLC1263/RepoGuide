# Change Log

All notable changes to the "repoguide" extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## Discipline going forward

- Every merged change that a user or contributor would notice (a new command, a
  behavior change, a bug fix, a security fix) gets an entry here **in the same
  change**, not as a follow-up. This mirrors the per-language `docs/engineering-log/*_SEMANTIC_PROVIDER_REPORT.md`
  reports and `docs/engineering-log/RELEASE_ENGINEERING_REPORT.md`: real, dated, specific -- not "various fixes."
- Entries land under `[Unreleased]` as they merge. When `package.json`'s `version`
  is bumped for an actual release, the `[Unreleased]` heading is renamed to that
  version with today's date, and a fresh empty `[Unreleased]` section is added above it.
- Categories, in order, only when non-empty: `Added`, `Changed`, `Fixed`, `Security`, `Removed`.

## [Unreleased]

### Added
- **`npm run demo` (T-029).** Indexes a small bundled repository, applies a scripted edit, prints the briefing and checks three claims through the MCP server, on a temporary copy that it deletes. No model, no network.
- **Explicit call-edge facts for call-graph questions (ledger #91, #92).**
  - **When it applies:** a question asking what calls X, what X calls, or where X is used, where X resolves to a defined function, method or class.
  - **What the packet gets:** one CALL GRAPH EDGES item, built from `ProgramGraphStore` by the new `src/query/callEdgeFacts.ts`. It contains:
    - every resolved caller and callee with the call-site file:line and the definition's file:line;
    - the stage-1 resolution basis, with "lower confidence" on unique-name or inferred-type edges;
    - the UNRESOLVED call sites;
    - a scope line saying dynamic dispatch, callbacks and option functions may add more.
  - **Subjects** are resolved against defined symbols (`Class.method`, file qualifiers, every definition of a shared name labelled).
  - **Packing:** the item is packed in a reserved slot after gap items (capped at 6,000 chars, 12 lines per direction per subject), and prompt rule 10 tells the model to answer from it and never say a function has no callers.
  - **Other questions:** the packet and prompt are byte-identical (0 of 30 dev benchmark prompts changed).
  - **Graph metadata:** program-graph call edges now carry `metadata.line` (and `fromRegexFallback` for regex-fallback facts such as docstring doctests), and nodes carry `className`.
  - **Measured on a pre-registered 28-question set** (`docs/engineering-log/STAGE2_RESULTS_2026-10-31.md`):
    - the needed edges now reach the prompt;
    - false-edge answers fell 12 -> 7;
    - but CORRECT rose only 12 -> 13 (bar +5; held-out tinydb 6 -> 5), so no accuracy gain is claimed.
  - **Pinned by** `callEdgeFacts.test.ts` (16 tests).
- **Call graphs no longer guess call targets by name (ledger #93a, #93c, #94).**
  - **Program graph:** it used to link each call to up to 3 definitions with the same lowercased name. `self.incr` in `Cache.decr` reached three classes, `new Error` reached an `error` getter, and `Cache(` reached `FanoutCache.cache`. Now each call gets one target, chosen by its receiver: `self`/`this`, a field or variable typed by an instantiation, or an imported module or class. A call the receiver does not decide becomes one record in the new optional `graph.unresolvedCalls`, not an edge. Call edges carry `metadata.resolution`.
  - **`call_graph_v1`:** it used to resolve `this._sender.send()` to the enclosing `WebSocket.send` (a self-loop marked `isResolved: true`), and matched `self.<obj>` against file names. It now leaves a `this.<field>.<method>()` call unresolved and applies the same receiver rules (shared in `src/graph/callTargetRules.ts`).
  - **Both graphs:** names are now case-sensitive, and a constructor only reaches a class of exactly that name. JS method signature lines are no longer read as calls (#95).
  - **Measured on pre-registered 40-edge samples** (`docs/engineering-log/GRAPH_PRECISION_2026-10-31.md`):
    - sampled precision rose from 24-79% to 95-100% in both graphs on 3 repos (held-out tinydb: 53% -> 95% and 79% -> 98%);
    - recall on the 15 benchmark call-graph edges went 14 -> 14 (program graph) and 12 -> 13 (`call_graph_v1`);
    - about 1 in 8 sampled true edges is now unresolved instead of resolved.
  - **Gate replay:** no change in check 6c2 on 36 stored answers. `scripts/replay_gate_on_stored_runs.js` gained `--call-graph` to make that replay possible.
  - **Behaviour change:** MCP `get_dependents`/`get_dependencies`, program-graph evidence items, impact/blast-radius walks and `flow_trace` items now see fewer edges.
  - **Pinned by** `programGraphCallPrecision.test.ts` (15 tests) and `callGraphEdgePrecision.test.ts` (14 tests).
- **Gate check 1 no longer pairs a number with a fact whose name only occurs inside another word
  (ledger #74 type D).** `findNearbyNumericFacts` matched a fact's name as a substring of the 150-char
  window, so urllib3's `redirect = 0` "contradicted" every status code in an answer that said
  `redirects` or `REDIRECT_STATUSES`, and axios `ax_loc_11`'s `300` was compared with `res.statusCode`
  because `res` occurs inside "corresponds". A full symbol name must now match a whole identifier, a
  single-word symbol never matches inside a longer word, and each word of a compound symbol must match
  a whole word or the start of one (`min` still matches "minimum"; `backoff` still matches inside
  `backoff_max`). Replay of 856 stored answers: 5 newly pass (all `ax_loc_11`, a correct draft), 0 newly
  block. Pinned by `numericWholeTokenMatching.test.ts` (9 tests).
- **Gate check 3 accepts a docstring quote that differs only in backtick count (ledger #76).** A correct
  quote of an RST docstring (``` ``0`` ```) written with markdown backticks (`` `0` ``) was withheld
  (urllib3 n5). Check 3 alone now treats a run of one or two backticks as the same mark on both sides;
  nothing else is loosened, and checks 3b and 4 are unchanged. No stored answer changed outcome. Pinned
  by `quoteBacktickNormalization.test.ts` (5 tests).
- **Gate check 1 (numeric) no longer compares a number with the fact of a different symbol it is not
  attached to (ledger #72 type C, #39 family).** On the Phase 3 re-run, `max_delay=10`, `exp_base=2`
  and `stop_after_delay(60)` in correct tenacity answers were flagged "contradicts
  `self.attempt_number=1`" only because `attempt_number` appeared within 150 characters.
  `findNearbyNumericFacts` now pairs a number only within its own fenced block, only with a fact
  compatible with the identifier it is attached to (`name=N`, `name(N`, "`name` is N", "`name` (default
  is N)"), and only within its own paragraph when that paragraph names code identifiers; an ambiguous
  pairing keeps the old window. This is attribution, not an exemption: no number leaves the check.
  Five of the six numbers cleared; no answer newly passes (each still carries a type P or U number,
  both still open). Stored-run replay: 825 answers, 821 unchanged, 0 newly passing, 4 newly blocking
  (one axios answer that states `samplesCount` default 50 when it is 10). 20 new tests in
  `numericNearestBinding.test.ts`. `docs/engineering-log/CHECK1_TYPE_C_NEAREST_BINDING_2026-10-22.md`.
- **Gate check 6e no longer anchors claims on quoted code, file paths, or self-referential words
  (ledger #69), and now detects paraphrased conditions.** Replaying the real false-flagged node-retry
  answer showed the claim was anchored on a line of the answer's own code fence, read as a sentence,
  where `timeouts` was both the function name and the guard's effect. A second latent claim matched
  `retry` inside the path `lib/retry.js`. Pass-2 anchoring now ignores fenced code and file paths,
  never counts the function name or a condition leaf as outcome evidence, and excludes the anchoring
  words from the context score. A new pass 3 detects a condition described by its own identifiers
  plus the fate of the guard's distinctive action ("`_run_retry` is not scheduled"). It requires a
  unique best candidate and a single polarity, and makes no claim from counterfactual sentences or
  from an action every guard shares. One condition recorded under both a Python class and its method
  no longer counts as an ambiguity. **One live run of all 13 held-out questions (qwen2.5-coder:7b),
  counting only answers 6e engaged with:** catch 1/1 (tn_bool_5, invisible before this change), false
  flags 0/3. tn_bool_6 is still missed (#70, fall-through code); the pass-3 caveat wording is #71. These
  are development numbers, not a clean held-out measurement. See
  `docs/engineering-log/6E_ANCHORING_AND_PARAPHRASE_DETECTION_2026-10-21.md`.
- **JS/TS assignment-style and anonymous-export definitions are now indexed (ledger #67).**
  `extractTsJsTreeUnits` only recognized `function_declaration`/`class_declaration`/
  `lexical_declaration`/`variable_declaration`, so `exports.x = function(){}`,
  `X.prototype.y = function(){}`, `module.exports = {...}`, `export default {...}` and anonymous
  `export default function/class` produced no logical unit at all — node-retry's entire public API
  (13 functions) indexed as 2 units. All five shapes now produce function/method/class units;
  `const foo = { bar: function(){} }` (a function-valued pair, previously invisible even in the
  const-object path that claimed to handle object methods) is fixed by the same shared
  `buildObjectMethodUnits` helper. Assignment- and pair-defined units span their whole defining
  statement, so a verbatim quote of `RetryOperation.prototype.retry = function(err) {` is in the
  evidence. Anonymous default exports get the placeholder symbol `default` and
  `metadata.anonymousDefaultExport: true`. **Measured against the four repos from the scoping pass
  at the same pinned commits:** previously-uncovered matches node-retry 13/13, axios 6/6, yarn
  18/18, medusa 13/13 now resolve to real units (plus 8/3/5 anonymous default-export functions in
  axios/yarn/medusa); a pre-fix vs post-fix A/B of every JS/TS file found **0 pre-existing units
  removed or changed** in any repo — the only units that disappeared are 4/3/1 `whole_file_fallback`
  blobs replaced by real units. **Phase 3 node-retry re-run (one run):** the two inversions that
  ledger #68 blamed on this gap (nr_bool_4/5) are now indexable, and both were answered correctly.
  Gate check 6e correctly supported nr_bool_4 but false-flagged the correct nr_bool_5 answer by
  anchoring an unrelated, newly-indexed guard. That defect is recorded as ledger #69 and is not fixed
  here. See `docs/engineering-log/LEDGER67_FIX_VALIDATION_2026-10-21.md`.
- **Data-integrity fix: a failed transaction no longer silently discards every later write on the
  same connection.** `executeTransaction` (`src/store/sqliteLoader.ts`) rolled back to its
  savepoint on error but never released it. In SQLite that leaves the savepoint — and the
  enclosing transaction — open, so after *any* exception inside a transactional call every
  subsequent write on that connection joined an uncommitted transaction and was thrown away at
  process exit. Nothing warned; the writing code read its own writes back successfully the whole
  time. This helper is used at **31 call sites across 28 production modules**, including
  `FactStore` and `LogicalUnitStore`, so the leak was a general hazard rather than a
  RepositoryBrain-specific one. Confirmed real damage: RepositoryBrain's rebuild wrote
  `status: COMPLETED` and the row persisted as `RUNNING` with `diagnostics: null` on two separate
  repos seven weeks apart. Fixed by releasing the savepoint after rolling back. Pinned by 5
  regression tests (2 of which fail against the pre-fix code); full suite 901/901.
- **`KnowledgeHotspotBuilder` and `TestCoverageBuilder` no longer abort on a missing optional
  table.** Both query `intent_aware_impacts`, which is created only by
  `IntentAwareBlastRadiusStore` — whose owning engine `IntentAwareBlastRadiusEngine` is
  constructed nowhere in `src/`. On every real repository the table is therefore absent and
  `KnowledgeHotspotBuilder` threw `no such table` ~4 ms into the rebuild, which (via the savepoint
  leak above) silently discarded the rest of the run. Both builders now treat the table as an
  optional input and read the missing value as 0 — the same result they already produce when the
  table exists, since `adr_code_links` has 0 rows on every repo measured. Wiring the engine in was
  rejected as disproportionate: it needs 5 collaborators (one of which, `IntentGraphQueryEngine`,
  is itself unwired), is on-demand-per-node with no batch driver, carries a "Mock versions for
  now" cache placeholder, and would join against an empty table anyway. Pinned by 3 tests that run
  against a database genuinely lacking the table — a gap the builders' existing tests structurally
  could not cover, since each creates the table itself (with different schemas).
- **`AnswerGate` no longer withholds a correct answer just because the generator annotated real
  code with a trailing comment.** A fenced code block whose lines are verbatim evidence except
  for an appended `// ...` / `# ...` comment was blocked as "likely fabricated illustrative
  code", because `fenceLinesMatchInOrder` required byte-identical lines. Measured consequence:
  in `docs/engineering-log/MODEL_CEILING_ABLATION_2026-09-12.md`, a stronger generator answered
  two documented branch-logic cases **correctly** on byte-identical evidence and **both answers
  were withheld** for exactly this reason -- the gate was penalising an output style, not a
  fabrication. A line that fails the verbatim match is now retried with its trailing comment
  stripped (`stripTrailingLineComment`, quote-aware, and `://` is not treated as a comment).
  Deliberately narrow: the stripped remainder must still appear verbatim in evidence, so
  fabricated code stays blocked; a line that is *only* a comment must still match verbatim, so a
  model cannot inject unverified commentary inside a fence; and distinctiveness is judged on the
  stripped line, so `LIMITATIONS.md` §3.3's disclosed "fence of only short generic lines stays
  refused" residual is preserved. Pinned by 5 tests (2 acceptance, 3 blocked-controls including
  a fabrication-with-comment and a `//`-inside-a-string-literal case); all 78 tests in
  `answerGate.contentVerification.test.ts` and all 893 in `npm run test:node` pass.
  **Not fixed, and named rather than silently widened:** the same ablation's second blocked case
  failed for a *different* reason -- the model wrote `reject(...)` as an elision placeholder for
  real multi-line code. Tolerating `...` placeholders is a separate, riskier change (a
  placeholder can hide fabrication) and is out of scope here.
- **RepositoryBrain rebuild now completes with zero failed steps on real repositories (ledger
  #53).** Once the savepoint and `intent_aware_impacts` fixes above let the rebuild run to the
  end, four more steps turned out to fail on every real database. Live on copies of both real
  indexes, the rebuild went from 4 failed steps (axios) and 3 (CraftConnect) to
  `status COMPLETED, failed_at_step null, diagnostics null` on both. Five defects in total:
  - `TEST_COVERAGE`: `no such table: adr_file_links`. That table is created only in a test file,
    so `aggregateAdrCoverage` now treats it as an optional input, meaning no ADR coverage rows.
  - `DECISION_OUTCOMES` and `CAUSAL_REASONING`: `no such table: review_outcomes`. That table is
    likewise test-only, in three incompatible schemas. Both builders now read an absent table as
    no review signals. **Degradation only:** no ingestion was built and the three test schemas
    were not reconciled, because whether review tracking should exist is product decision #23.
    Both steps now complete normally with an empty review input; neither reports an error.
  - `CAUSAL_REASONING` (**newly found**, hidden behind the error above):
    the incident query selected `incident_events.timestamp`, a column that has never existed.
    The only production CREATE (`IncidentEventStore`) defines `created_at TEXT`, and the query
    now reads that.
  - `PREDICTION_ACCOUNTABILITY`: the same drift (`no such column: e.timestamp`). The builder
    swallows its own errors, so this one never showed up as a failed step. The fix converts rather
    than renames, because `prediction_snapshots.timestamp` is epoch milliseconds and `created_at`
    is an ISO string. A plain rename would have compared a string against an integer and matched
    nothing.
  - `CHANGE_IMPACT` `UNIQUE constraint failed: change_risk_predictions.entity_id`. **The root
    cause is not re-run non-idempotency** (as first recorded); the step fails on a *single fresh*
    run. `incident_predictions` is keyed by `(entity_id, entity_type)`, and axios has
    `UNGOVERNED_CLUSTER` under both FILE and MODULE. The join on `entity_id` alone emitted two rows
    for a primary-keyed table. Predictions are now aggregated to one row per entity (the highest
    risk, with the driver from the same row). A related latent re-run bug is also fixed: a
    `CREATE TEMP TABLE IF NOT EXISTS ... AS SELECT` silently reused the first build's entity list
    on every later build in the same connection.

  Pinned by 7 tests in `src/test/store/rebuildOrphanedTables.test.ts`. They run against a
  database built from exactly the stores `extension.ts` constructs, so a table that only a test
  creates cannot mask the bug, and they include a CHANGE_IMPACT build run twice. The final test
  runs the full orchestrator. 6 of the 7 fail against the pre-fix builders; `npm run test:node`
  passes 908/908.
- **Three finished comprehension builders now actually run on a full index (ledger #51).**
  `ImportGraphBuilder`, `TypeAnnotationMapBuilder` and `InheritanceMapBuilder` were implemented
  but never called by `ComprehensionEngine.runFullComprehension()`. As a result, the
  `import_graph`, `type_annotation_map` and `inheritance_map` manifest stages stayed `pending` on
  every repository. `EntryPointDetector` was also handed `inheritanceMap: null`, which permanently
  disabled `detectInheritanceBackgroundTasks`. `ImportGraphBuilder` did run per saved file in
  `fileChangeHandler`, but that path patches an existing `import_graph.json` that no full build
  ever produced.
  - **The stages.** All three are now pipeline stages with the same started/complete/failed +
    `inputHash` skip pattern as the existing five. `inheritance_map` consumes the new import graph
    to resolve a parent class to its defining file. Each stage is skipped with a warning (not
    crashed) when its input is unavailable.
  - **`entry_points` gets the real inheritance map.** Its input hash now includes whether that map
    was available. Without this, an index built before this change (with `entry_points` already
    `complete` over the same file list) would skip that stage forever and never pick up the
    re-enabled strategy.
  - **Live, on both real indexes:** all eight implemented stages report `complete`.
    - CraftConnect: 274 local import edges; 164 classes, 112 with parents, 20 parent links
      resolved to a file (e.g. `AuthValidatorAgent` → `BaseAgent` in
      `app/agents/base_agent.py`).
    - axios: 254 local import edges; most-imported in-repo file `lib/utils.js` (40 importers).
    - `entry_points` re-ran on both and found **0** inheritance-based background tasks. That is
      genuine: neither repo has a class extending `Worker`/`BaseTask`/`Task`/`CeleryTask`.
  - **Not claimed:** the new `type_annotation_map.json` is mostly malformed on JS/TSX (ledger #57).
    No production consumer reads it today.
  - **Tests:** pinned by 5 tests in `comprehensionEngineStructuralStages.test.ts`: each stage runs
    and writes a real artifact, the inheritance strategy fires, an index from before this change
    re-runs `entry_points`, and unchanged input skips. The 2 entry-point tests fail when the map
    is passed as `null` again.
- **Relative imports that name their file extension now resolve (ledger #56).** Found while
  live-verifying the entry above. `resolveTsJsRelativeImport` only ever *appended* an extension,
  so `import axios from './lib/axios.js'` was probed as `axios.js.ts`, `axios.js.js`, … and never
  matched. That specifier form is mandatory in native ESM and normal in modern JS. On axios the
  first full import graph had **0 local edges and 261 unresolved imports**. The resolver now tries
  the specifier as written, then TypeScript's NodeNext convention (`./util.js` → `util.ts`).
  - **Results:** axios now has 254 local edges and 7 unresolved; the remaining 7 are a CSS import,
    `package.json`, and a build-generated `lib/env/data.js` that is not in the repo. CraftConnect
    has 274 local edges and 2 unresolved, both CSS.
  - **Also fixed:** a directory whose name looks like a module (`vendor.js/`) is no longer
    accepted as an import target.
  - **Scope:** this also affects `fileChangeHandler`'s per-save import edges, which use the same
    resolver.
  - **Tests:** pinned by 5 tests in `importGraphExplicitExtension.test.ts`, 2 of which fail against
    the pre-fix resolver. `npm run test:node` passes 918/918.
- **axios no longer reports 144 fake event-handler entry points (ledger #54).** The JS/TS
  event-handler strategy in `EntryPointDetector` matched `/\b(addEventListener|on)\s*\(/` on
  *any* line, which made axios's entry-point count **151**. Before changing it, all 144 matched
  lines were grouped by shape.
  - **What the 144 actually were.** **None** was a way into the program. Most were subscriptions
    made by code that is already running: `req.on('data')` inside a request handler,
    `socket.on('error')`, `signal.addEventListener('abort')` on an in-flight request. **26 were not
    calls at all**, but test-mock method definitions (`addEventListener() {}`). By location:
    **113 in `tests/`, 21 in `lib/`, 7 in `examples/`, 3 in `sandbox/`.**
  - **Correction to the ledger:** it attributed them "mostly" to `examples/`. That was wrong, so
    excluding `examples/` alone (one of the suggested fixes) would have removed 7 of the 144.
  - **The new rule.** A subscription counts only when the host environment delivers the event
    from outside: `window`/`document`/`self`/`globalThis`/`process` receivers, or a bare
    worker-scope `addEventListener`. The event name must be a string literal, so method
    definitions don't match, and test files are skipped. The decorator-based and React
    render-root strategies are unchanged.
  - **Results.** Re-running the stage live, axios went from **151 to 7** entry points (5 HTTP
    routes, 2 CLIs). CraftConnect went from 107 to 98. Its 6 remaining event handlers are 4
    `window.addEventListener` listeners, 1 `on_startup` decorator and the React root; the 9 dropped
    were carousel-API, `matchMedia` and `i18n` subscriptions inside components.
  - **Tests:** pinned by 4 tests in `entryPointEventHandlers.test.ts`, using real axios line shapes
    as the negative fixtures. 3 fail against the old pattern; the positive control passes both
    before and after.
  - **Limitation:** `document.body.addEventListener(...)` and multi-line calls whose event name
    is on the next line are no longer detected. This is deliberate: conservative misses instead
    of a flood of false positives.
- **Call-graph stats no longer label resolved edges as a total (ledger #54).**
  `CallGraphBuilderV2.getStats()` reported `totalEdges: graph.edges.length`. Only resolved calls
  ever become edges, so that value always equalled `resolvedEdges`, yet its name read as the
  graph's size. It is displayed nowhere in the UI, but it is persisted into `manifest.json`'s
  `call_graph_v1` stats, where it misled a previous investigation. It is **replaced** (not kept
  alongside) by `totalCallSites` = resolved + unresolved. The comprehension log line now reads
  `4118 of 23151 call sites resolved` on axios (17.8%, matching ledger #52) instead of
  `4118 resolved edges`. The import graph's own `totalEdges` is left alone, because it genuinely
  counts all of that graph's edges. Pinned by 1 test that fails against the pre-fix stats.
- **Activation no longer starts indexing when Ollama isn't ready (ledger #19, gating half).**
  `startupCheck()` only showed notifications, and `activate()` went on to build a missing index
  regardless, so every embedding call was made against a down endpoint or an unpulled model.
  - **The verdict.** `startupCheck()` now returns `'ready' | 'ollama-down' | 'models-missing'`,
    using only the checks it already ran: unreachable or non-OK → `ollama-down`; embedding or
    inference model absent from `/api/tags` → `models-missing`.
    - If the tag list itself can't be read, the verdict stays `ready`. That path never warned,
      and an unreadable list is not evidence that a model is missing.
    - The remote-endpoint and VRAM checks do not affect the verdict.
    - Every existing notification is unchanged.
  - **The activation decision.** Activation acts through `decideStartupIndexAction()`
    (`src/health/startupGate.ts`, dependency-free):
    - **Rebuild needed + not ready** → skip. The reason is logged, and chat answers with the
      cause and "run RepoGuide: Rebuild Index" instead of the untrue "RepoGuide is rebuilding
      the index". A later successful rebuild clears that message.
    - **Valid existing index** → loads whatever the verdict, since reading it needs no model.
    - The extension still activates in every case.
  - **Verified live:** `ready` against this machine's Ollama. With `repoguide.ollamaUrl` pointed
    at a dead port, the verdict is `ollama-down` → `skip-setup-needed`, with the existing
    "Cannot connect to Ollama" warning.
  - **Tests:** pinned by 8 tests in `src/test/health/startupVerdict.test.ts`:
    - the real `startupCheck()` against a stubbed `fetch` for each verdict branch, asserting the
      existing warnings still fire;
    - the skip, rebuild and load-existing decisions.
  - **Not covered by a test:** `activate()` itself, which needs the VS Code extension host. The
    test covers the decision function activation calls, and the call site was checked by hand.
    `npm run test:node` passes 931/931. README's setup section now describes the behavior.
  - **Out of scope, still open:** no auto-pull (phase two). The zero-chunk half of #19 was
    already fixed.
- **The jest lane now runs every jest suite; nothing is excluded (ledger #24).** `run-tests.js`'s
  `JEST_EXCLUDED` named 7 suites that failed deterministically. All 7 are fixed rather than
  skipped, and the map is now empty.
  - **Five schema-drift fixtures** (`coverage_integration`, `testCoverage`, `repositoryBrainE2E`,
    `repositorySimulation`, `knowledgeValidity`) now build their database from the real
    production stores through a new shared helper,
    `src/test/helpers/productionRepositoryBrainSchema.ts`. Before, each hand-wrote its own
    CREATE statements. The helper is the same store set `extension.ts` constructs, so a future
    store change reaches every fixture. The #53 node test uses it too.
  - **An eighth drifted suite, found during this pass:** `causalReasoning.test.ts` still created
    `incident_events(timestamp)`, which **#53's `created_at` fix had already broken earlier in
    this session**. It went unnoticed because the jest lane was not re-run after #53. It is
    aligned the same way.
  - **`knowledgeHotspot`** was not moot after #22. Its fixture's `author_expertise` lacked the
    `entity_type` column the builder joins on. The tests also called the async `build()` without
    `await`, so the SQLite error escaped as an unhandled rejection and killed the jest worker.
    That explains both the "worker crash" and the earlier `--runInBand` hard crash.
  - **`typeScriptProjectContext`:** the recorded diagnosis ("spy installed twice") was wrong.
    TypeScript 5.9 exports `createProgram` as a **non-configurable getter**, so `jest.spyOn`
    throws on the *first* install. It is replaced by a module-level call-through `jest.mock`.
  - **Four fixtures asserted behavior the real builders do not have.** Each is now pinned to
    real behavior, with the reason in a comment:
    - `testCoverage` expected a `src/auth` subsystem, but the builder documents
      top-level-directory subsystems, and the test's own risk arithmetic was wrong (49.5 vs the
      real 49.17).
    - `repositorySimulation` produced drift through an `adr_rules` table that no production code
      reads. It now uses the real INTENT_MISMATCH rule. Health and hotspot rows exist only for
      entities with active drift, and every stage now asserts the rebuild completed with no failed
      step.
    - `coverage_integration` asserted coverage→health propagation, which no builder implements
      (ledger #60).
    - `DiagnosticsEngine` (orphaned, ledger #59) flagged the causal builder's intentional
      zero-confidence "no factors" explanations.

  **Result [live]:** `npm run test:jest` gives 38 files, **203 tests, 0 failed**, exit 0: 32
  shared suites with 143 tests, plus 6 isolated grammar suites with 60. `--runInBand` over the
  same 32 shared suites gives **143 passed, 0 failed**, exit 0, with no crash. Every aligned
  suite fails against its pre-fix subject. `npm run test:node` passes 940/940; the mocha lanes
  pass 16 + 14.
- **Four production defects exposed by aligning those fixtures (ledger #61).** Drifted fixtures had
  been hiding each of these. All are fixed, and each is pinned by the aligned suite above:
  - **`KnowledgeValidityBuilder`** queried `review_outcomes`, which no production code creates,
    for any ADR with linked files. It threw `no such table` and would have failed the rebuild on
    any repository with ADRs; axios and CraftConnect have none, which is why it never showed. It
    now treats the table as optional, like the #53 builders.
  - **`TestCoverageBuilder`** had two defects:
    - It joined `intent_aware_impacts.target_entity_id` / `impact_score`, columns that only its
      test had. The one real store defines `root_node_id` / `governance_score`, the names
      `KnowledgeHotspotBuilder` already uses, so the step threw whenever the table existed.
    - It normalized Windows separators with `/\\\\/g`, which matches a *pair* of backslashes.
      Single backslashes survived into `entity_id`, which broke subsystem roll-up and the hotspot
      join on Windows. This one is Windows-only, so the test cannot catch it on a Linux runner.
  - **`CausalReasoningBuilder`** read `review_outcomes.security_issues` / `is_approved`, columns
    that exist in no store. It is aligned to the only non-test CREATE (`ReviewIntelligenceStore`),
    which `DecisionOutcomeBuilder` and `KnowledgeValidityBuilder` already agree with. The table is
    still absent in production, so this changes nothing there; whether review tracking should
    exist remains #23.
- **The eval harness now records the confidence badge, and it barely tracks correctness (ledger
  #49, measurement only; calibration not changed).** `queryPipelineHarness` hardcoded
  `confidence: null`. It now captures the *last* `onConfidence` callback, which is
  `confidenceFromGate()` (the query path fires a provisional badge first). Run summaries gain a
  `byConfidenceLevel` block and a "Confidence Calibration" report section.
  - **Measured [live]** on both 65-question golden sets (58 query-path questions each; the 7
    `explainSelection` questions emit no confidence). Full per-question data is in
    `eval_data/confidence_calibration_2026-09-13.json`.

    | Mean composite correctness | high | medium | low | Spearman (level vs composite) |
    |---|---:|---:|---:|---:|
    | axios, as scored | 0.812 (n=40) | 0.750 (10) | 0.646 (8) | 0.20 |
    | CraftConnect, as scored | 0.838 (34) | 0.725 (20) | 0.604 (4) | 0.28 |
    | pooled, flow-scoring bug removed (#27) | **0.847** (74) | **0.833** (30) | **0.684** (12) | **0.11** |

  - **Read honestly:** the ordering is right as scored, but weak. Most of it came from flow
    questions leaning `medium` while every flow answer scored 0 (#27). With that removed, high and
    medium are indistinguishable (on axios, medium 0.900 > high 0.827), and only `low` separates.
    **10 of the 20 weakest answers (composite < 0.5) were badged `high`.**
  - **Why:**
    - In all 116 cases the level is an exact relabel of the gate outcome: pass→high,
      revise→medium, block→low.
    - `confidenceFromGate`'s `evidenceCount >= 3` split never fires, because it counts the
      unpacked packet (472-1,151 items).
    - `avgScore`, the cross-provider scale problem the ledger named, does **not** affect the
      final level at all; it only shapes the provisional badge.
    - "High" therefore means "the gate caught no fabricated number, quote, code or path", which
      the function's own comment says is not "certified correct".
  - **Caveat:** correctness is the harness's heuristic composite, not a judge score, and `low` has
    only 12 samples.
  - **Tests:** pinned by 4 tests in `harnessConfidenceCapture.test.ts`; the capture test fails
    with `confidence: null` restored.
- **`AnswerGate` no longer flags a citation's own `[id: ...]` bracket as a claim (ledger #64).**
  `evidencePrompt.ts` and `evidenceExplainSelectionPrompt.ts` instruct the model to cite evidence
  as `[id: <item.id>]`, and a real item id is a compound string built by
  `logicalUnitExtractor.ts`'s `buildUnit()` (`data/sampler.go::sample::function::57`) or a bare
  fact hash — not the short decimal number the prompt's own illustrative example shows. Two
  separate checks were reading a citation's own segments as claims about the answer instead of
  citation metadata:
  - Check 1 (numeric claims) flagged a bracket's own trailing line number.
  - Check 6a2 (`citationVerifier.ts`) paired a bracket's own kind/role segment (e.g.
    `whole_file_fallback`, snake_case-shaped) against the bracket's own file path and reported it
    as a symbol missing from that file.

  **Measured live** (`docs/engineering-log/REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §7.2, two
  unfamiliar repos): a correct, real 5-step flow answer on a Go repo (sampler) blocked with
  "Unsupported numeric claim: 57, 81, 157, 195, 290" — exactly its five citations' own line
  numbers; a correct Ruby answer (strong_migrations) downgraded to revise with `"whole_file_fallback"
  does not appear anywhere in lib/strong_migrations.rb`.

  Fixed once, in one new shared module both checks consume: `src/query/citationIdSpans.ts` finds
  every `[id: ...]` bracket in the answer. An occurrence is excluded from either check only when
  it falls inside a bracket whose id resolves to a REAL item or fact in the packet being verified
  — the same positional-exemption pattern `isListMarkerContext()` and the abstention-region
  exclusion already use for numeric claims. Deliberately narrow: a fabricated `[id: ...]`-shaped
  string does not resolve to a real id, so nothing inside it is exempted, and a genuine claim
  outside any bracket is checked exactly as before.

  **Tests:** pinned by 17 tests across `citationIdSpans.test.ts` (the bracket parser in
  isolation), `answerGateCitationIdBrackets.test.ts` (both real-answer reproductions above,
  byte-identical to the captured text, plus a fabricated-bracket control and an
  outside-any-bracket control for each check), and the existing `citationVerifier.test.ts`,
  `answerGate.contentVerification.test.ts` suites (all 122 pre-existing tests still pass, 139
  total). Both new end-to-end tests fail with the fix reverted.
- **`AnswerGate` no longer blocks real code the model reflowed across a line wrap (ledger #65).**
  Check 3b's fenced-code match required every fence line to appear verbatim (or, since 2026-09-12,
  with only a trailing comment stripped) in evidence. A model that joins a real multi-line
  statement onto one fence line — deleting the line break with no replacement space — failed both
  the exact and comment-stripped attempts even though every token was real.

  **Measured live** (`docs/engineering-log/REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §7.2, an
  unfamiliar Go repo): the real
  `renderRate := time.Duration(` / `\tint(float64(minRateMs)*refreshRateToRenderRateRatio)) *
  time.Millisecond` (wrapped at the opening paren, two lines) was written by the model as one
  line and blocked as "likely fabricated illustrative code"; the answer was withheld even though
  the code was real.

  Fixed by a third retry in `fenceLinesMatchInOrder`, tried only after the verbatim and
  comment-stripped attempts both fail: `findWhitespaceAgnosticMatch` strips ALL whitespace from
  both the fence line and the evidence text (from the current search cursor) and requires the
  remainder to match exactly and contiguously — so a fabricated token, or two genuinely unrelated
  real fragments spliced together, still fails, since either leaves a non-whitespace character
  unaccounted for.

  **Deliberately bounded to bridging at most one real line break** (`MAX_BRIDGED_NEWLINES = 1`).
  Without that bound, the same mechanism also matches this suite's own existing `FLATTENED_FENCE`
  fixture — a real 6-line `__init__` signature (one parameter per line) the model joined onto one
  line, from the 2026-07-09 P1 incident — whose own tests require it to keep failing this check:
  hard-blocking in exact/grounded mode, a softer conceptual-mode revise+annotation, never a
  silent pass. A short line-wrap (one call's arguments wrapped at a column limit) bridges exactly
  one real newline; collapsing an entire multi-line parameter list is a much larger
  reconstruction and is unaffected — confirmed by re-running that exact fixture's tests
  unmodified after this fix.

  **Tests:** pinned by 6 tests in `fenceReflowTolerance.test.ts` — the real reproduction above,
  three controls (a fabricated token, splicing two non-adjacent real fragments, the existing
  short-generic-fence residual), the existing verbatim-fence case unaffected, and the
  multi-line-signature boundary re-asserted against the byte-identical `FLATTENED_FENCE` fixture.
  All 5 pre-existing conceptual-mode/grounded-mode fence tests in
  `answerGate.contentVerification.test.ts` still pass unmodified, including
  `grounded-mode control: both P1 fences still hard-block exactly as before`. The real
  reproduction fails with the fix reverted.
- **`AnswerGate` now catches fabricated call claims that name no file (ledger #12, unnamed-relation
  half).** Check 6c (`relationClaimVerifier.ts`) already verified "`<file>` calls `<symbol>`"
  claims by re-reading the named file; it could not adjudicate the unnamed shape — "`<symbolA>`
  calls `<symbolB>`," neither side naming a file, exactly `sm_bool_3`'s failure
  (`docs/engineering-log/REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §10.2): the model claimed
  `transform` runs on every sampled value because "`nextValue` calls `transform`," a call that
  does not exist — `transform` is only reachable from the two interactive-shell paths. There was
  no file to re-read, so the gate passed this at `high` confidence.

  New check 6c2 (`src/query/callGraphRelationVerifier.ts`) verifies this shape against
  `CallGraphBuilderV2`'s persisted call graph (`call_graph_v1.json`) instead — deliberately NOT
  `ProgramGraphStore`/`DeadFileGraphLookup`, the graph an earlier symbol-scoped usage check used
  before being withdrawn (`LIMITATIONS.md` §2.1) for a ~38%/13% inbound-edge precision wall and
  lowercased bare-name symbol collisions, and which false-negatived on
  `app.add_middleware(ObservabilityMiddleware)`-shaped framework wiring. Detection extends
  `relationClaimVerifier.ts`'s existing predicate/negation regexes (now exported) rather than
  duplicating them; symbols resolve by exact, case-sensitive `functionName` equality directly
  against graph nodes, never through the graph's own internally-lowercased edge-resolution
  lookup. One-sided by construction, same as 6c: a found edge supports the claim; both symbols
  resolve unambiguously with no connecting edge downgrades to `revise` with a caveat naming the
  specific unconfirmed call; an unresolved or ambiguous symbol (matches more than one node) is
  skipped rather than guessed at. Never blocks — a missing edge means the graph didn't resolve
  it, not that the call doesn't exist. Wired at all 3 real `AnswerGate.verify()` call sites in
  `queryDispatcher.ts` (chat/`ask_repoguide`, explainSelection, documentation report) via a new
  dispatcher-lifetime-cached `getCallGraph()`, which fails soft to `null` (e.g. Ruby, which the
  comprehension pipeline currently builds zero call-graph functions for — every claim in a
  Ruby answer is then skipped, never downgraded).

  **Validated beyond the one motivating case**, per this project's own history of reverted
  over/under-flagging checks: a reconstructed `app.add_middleware(ObservabilityMiddleware)`-shaped
  fixture (a real registration relationship with no connecting call-graph edge, since the callee
  is passed as a value rather than invoked) downgrades with an honest "could not confirm" caveat
  and never asserts the call is false; a reconstructed 5-step real call chain from sampler's
  actual `main.go`/`data/item.go` (the shape of `sm_orient_2`, a fully-correct multi-step
  startup answer) produces zero downgrades. Full details, including why a literal re-scan of the
  original 23-question corpus was not possible (the captured transcripts no longer exist) and
  what was checked in its place: `docs/ISSUE_LEDGER.md` #12.

  **Tests:** 22 new, recounted directly (`grep -c "^test("`, not assumed) — 8 in
  `relationClaimVerifierUnnamed.test.ts` (detection), 7 in `callGraphRelationVerifier.test.ts`
  (graph-lookup outcomes), 7 in `answerGateUnnamedRelationClaim.test.ts` (end-to-end gate
  integration, including the `sm_bool_3` and framework-wiring reproductions above). Full suite
  re-measured directly before/after by temporarily removing the new files: 957 → 979, 0 failures
  either way; `mocha-tdd`/`mocha-bdd` unaffected; lint unchanged at 0 errors. A real bug was
  caught and fixed during this work (not just the target case): the unnamed-claim regex's
  clause-bounding gap allows backticks, so a leftmost match starting at an earlier
  self-referential backtick pair could consume the real pair's span before the regex ever tried
  the correct starting position — fixed by resetting `regex.lastIndex` to the current match's
  start + 1 on every iteration instead of its end.
- **Confidence badge now reads per-check verification signal, not gate outcome (ledger #49).**
  `confidenceFromGate()` derived `high` from `evidenceCount >= 3` on a clean `pass` — the exact
  mechanism ledger #49 measured at **Spearman 0.076** against composite correctness on a real
  65-question axios batch: it could not distinguish "the answer contained nothing checkable" from
  "several things were checked and confirmed," so an answer with zero numbers, quotes, fences,
  file paths or relation claims trivially passed every check by having nothing for any of them to
  bite on, and looked identical to one that actually cleared several real checks.

  `GateResult` gained an additive `checks: CheckOutcome[]` field
  (`{checkId, applicable, result: 'supported'|'flagged'|'skipped'|'not_applicable'}`), one entry
  per `AnswerGate.verify()` numbered check (1 through 7, including 3b/6a/6a2/6b/6c/6c2/6d).
  `confidenceFromGate()` now reads it: `block` -> `low` unconditionally; zero applicable checks ->
  `medium`, **never** `high`, however much evidence was retrieved (the ADR's rejected "Option D"
  trap — relabeling the same blind outcome under a different formula — explicitly avoided); any
  applicable check `flagged` or `skipped` -> `medium`; `high` requires **3 or more** applicable
  checks, all `supported`. The 3-check threshold was swept (1 through 6) against an offline replay
  of a real captured axios run and peaked cleanly at 3 (Spearman 0.2699 there, vs. 0.175/0.213 for
  its neighbors) — chosen by measurement, not assumed.

  **Measured live** (fresh 65-question axios re-run, same question set and threshold ledger #49
  originally used): high 0.886 (n=27) > medium 0.804 (n=23) > low 0.693 (n=8) — correctly
  ordered, where the pre-fix run had medium (0.900) inverted above high (0.827) — **Spearman
  0.2643**, clearing the 0.076 bar this redesign was gated on shipping past.
  `sm_bool_3` (`REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §10.2, "`nextValue` calls `transform`")
  is directly confirmed no longer reaching `high`: it now flags check 6c2 and badges `medium`.

  Sampler's fuller 17-question set could not be literally re-scored against its original recorded
  answers — those transcripts no longer exist, and this project has an established lesson that
  live LLM regeneration is not a faithful substitute for a specific recorded run. Full detail on
  what was directly confirmed versus reasoned, and the honest residual (0.264 is a real
  improvement but still a moderate, not strong, correlation): `docs/ISSUE_LEDGER.md` #49.

  **Tests:** `gateResultChecks.test.ts` (new, 5 tests) and `confidenceFromGate.test.ts` (rewritten,
  not extended — its old 6 tests pinned the now-rejected `evidenceCount >= 3` behavior; the new
  file has 9). Every one of `AnswerGate.verify()`'s checks was instrumented individually with its
  own existing test file re-run immediately after, not as one combined diff. Full suite
  re-measured directly before/after: 979 -> 987, 0 failures either way; `mocha-tdd`/`mocha-bdd`
  unaffected; lint unchanged at 0 errors. The decomposed-answer confidence call site in
  `queryDispatcher.ts` was found constructing a narrower object literal that omitted the new
  `checks` field entirely — fixed, since left alone it would have silently capped every
  decomposed answer's badge at `medium` regardless of what actually verified cleanly.

### Changed
- **`eval:mini` now reports which shipped capability answered each question, instead of blending
  two different ones into a single `explanation` score.** An `explanation` golden question
  carrying a `snippet` is routed to `QueryDispatcher.explainSelection()` -- the editor's real
  "Explain this code" command (`repoguide.explain`, editor context menu), which is seeded by the
  user's *selection*; one without a snippet goes through `QueryDispatcher.query()`, the chat/MCP
  path where the *question* drives retrieval. Both are shipped, but they are different
  capabilities. Every explanation question in both golden sets previously carried a snippet, so
  the reported `explanation` composite measured *only* the selection path while being cited as
  evidence about the evidence-grounded question path. Runs now record an `answerPath` per
  question and report a new `byAnswerPath` breakdown (JSON summary + a new "Aggregate By Answer
  Path" markdown section). `byType` keys are unchanged, so run-to-run regression comparison stays
  continuous. Half of each golden set's explanation questions had their snippet removed so both
  capabilities now get real coverage. Corrected composites (explanation dimension, local
  `qwen2.5-coder:7b`): axios `0.940` blended -> `0.952` query / `0.952` selection; CraftConnect
  `0.976` blended -> `0.905` query / `0.952` selection.

### Added
- `getDependents()`/MCP's `get_dependents` tool can now see route handlers invoked by a web
  framework's own dispatch (e.g. FastAPI calling a function decorated `@app.post(...)`), which
  previously showed zero inbound edges of any kind -- confirmed live for the real control case:
  before, `getDependents('start_mission')` against CraftConnect's real index returned every
  bucket empty (`callers: []`, `readers: []`, `importers: []`, `instantiators: []`,
  `fallbackConsumers: []`); after, a new `frameworkInvokers` bucket returns the framework
  dispatch relationship, at `MEDIUM` confidence (this rests on a decorator-pattern
  classification, not a parsed call site, so it's kept out of `callers` and out of `HIGH`
  confidence deliberately). Three new indexing stages (`lexical_map`, `decorator_map`,
  `entry_points`) produce the classification `entry_points.json` now depends on, reusing
  structural analysis the existing `static_analysis` stage already computes rather than
  re-parsing files; a new `invoked_by_framework_route` graph edge type is added only for the
  anchored, low-false-positive `'route'`/`'decorator'`-sourced classification -- not the looser
  `'task'`/`'event_handler'` classifications or the separate pattern-matched route strategy,
  both named as carrying unhardened false-positive risk in `docs/engineering-log/
  ISSUES_3_5_BUILD_DECISION_2026-09-07.md`. Live-verified against CraftConnect's real,
  previously-indexed repo: 47 real `http_route` entry points detected repo-wide in 5.3s, all via
  the decorator strategy. Keyword-argument framework registration (`lifespan=`-style, the case
  that originally motivated this work) is explicitly **not** covered -- deferred pending
  separate per-framework research (see `ROADMAP.md`); `LIMITATIONS.md` §2.8 has the full status.
- **Follow-up, closing issue #3's actual original motivating case**: after real FastAPI-pattern
  research (`docs/engineering-log/ISSUES_3_FASTAPI_REGISTRATION_PATTERNS_RESEARCH_2026-09-07.md`)
  confirmed `lifespan=<bare identifier>` is the dominant, lowest-risk real registration shape,
  `EntryPointDetector` gained an 8th strategy (`detectLifespanRegistrations`) and a new
  `invoked_by_framework_lifespan` graph edge type, surfaced through the same `frameworkInvokers`
  bucket and `MEDIUM` confidence tier as the route-decorator edges above (same certainty class:
  pattern-inferred, not a parsed call site). Live-verified against CraftConnect's real index --
  the actual original #3 case: `getDependents('lifespan')` went from every bucket empty
  (`LOW` confidence) to `frameworkInvokers: ['framework::lifespan_dispatch']`
  (`MEDIUM` confidence); `entry_points.json` gained a `framework_lifespan` entry for the real
  `app/main.py` `lifespan()` function (`app/main.py:lifespan:59:framework_lifespan`), and the
  prior round's `start_mission` route edge was reconfirmed unaffected. Explicitly still deferred
  (not built in this round either): `on_startup=`/`on_shutdown=`'s list-of-callables shape
  (confirmed via FastAPI's own type annotations to be that parameter's default shape, not an
  edge case -- needs list-literal parsing, a materially larger scope), `functools.partial(...)`-
  wrapped and instance-variable (`fastapi-lifespan-manager`-style) lifespans (real but only
  incidentally sampled, not broadly enough to build against), and `@app.on_event(...)` decorator
  detection (belongs with the decorator mechanism, not this keyword-argument one). Also handled
  explicitly: a same-name function redefined conditionally in one file (e.g. under `if`/`else`)
  is detected and declined -- no edge, rather than an arbitrary pick of one definition.
- New setting **`repoguide.planningModel`** (and `REPOGUIDE_PLANNING_MODEL` env override),
  mirroring `repoguide.inferenceModel`'s existing pattern. The model used for intent
  classification, strategy routing, synonym normalization, and background Q&A generation
  (default `qwen2.5-coder:3b`) had no override path at all until now -- confirmed no hidden
  coupling to that specific model string anywhere it's consumed before adding this
  (`docs/engineering-log/ALL_8_ISSUES_EVIDENCE_2026-09-06.md` #6).

### Changed
- Query-intent routing consolidated: three uncoordinated classifiers ran per query
  (`ExecutionPlanner`'s regex/LLM `queryType`, which alone gated which evidence providers ran;
  `IntentClassifier`'s separate, richer 6-way intent, computed too late -- inside
  `hybrid_retrieval` -- to affect provider selection; `StrategyRouter`'s own second, separate
  model call, used only for the chunk budget). `ExecutionPlanner.plan()` now runs
  `IntentClassifier` once, before providers are selected, and a new `mapIntentTypeToCategory()`
  function unions its result into provider selection (never replacing the `queryType`-derived
  list -- a disagreement can only add providers, never remove ones already reached).
  `StrategyRouter`'s model call is deleted; it derives the chunk budget from the same
  classification via its existing heuristic path. Real before/after, live against CraftConnect's
  already-indexed repo (`docs/engineering-log/ISSUES_3_QUERY_INTENT_CONSOLIDATION_2026-09-09.md`):
  "Where is the actual entry point -- where do I start reading?" (the original issue #3 Q2) went
  from `program_graph` never selected (`orientation` intent, correctly recognizing an
  entry-point question, had no path to influence provider selection) to selected via the union
  with `architectural_reasoning`; across the real 27-question corpus, reachability went from an
  inferred 15/27 (`queryType`-category alone) to 26/27 after live-validating and correcting one
  entry in the mapping (`explanation` -> `investigation`, not the evidence report's original
  `repository_exploration` guess, which included no graph-capable category at all). The one
  remaining unreached question is a genuinely narrow "where is X defined"-style lookup, validated
  as an intentional no-op, not an oversight. **Honestly disclosed, not fully closed by this
  change**: for the two motivating questions above, `program_graph` is now *invoked* but still
  returns zero items for both, because `plan.retrievalPlan.targetSymbols`/`targetFiles` (a
  separate, upstream extraction step this change does not touch) contains only generic English
  words for vague, non-symbol-bearing questions like these -- a new, distinct, unscoped gap;
  see `LIMITATIONS.md` §2.9. `forcedProviderIds` (the `get_dependents`/`get_dependencies` bypass)
  is untouched and confirmed still working exactly as before.
- Symbol-hint extraction closes the gap the routing fix above left open: `extractSymbolHints()`
  treats almost any English word as a symbol candidate (`['actual','entry','point','start',
  'reading']` for "where's the entry point"), none of which resolved to anything, so
  `program_graph` ran (correctly selected) but returned zero items. `ExecutionPlanner.plan()` now
  validates every raw hint against the real index (`LogicalUnitStore`'s exact symbol/file lookup,
  plus `ProgramGraphStore`'s own file-stem-node symbol space) before it becomes
  `targetSymbols`/`targetFiles` -- a pure precision filter, never a looser match, the deliberate
  opposite direction from the removed `queryTermsForGraph` fallback that once caused a real
  fragment-contamination regression (`"BaseAgent"` -> `"Base"`/`"Agent"` matching unrelated
  nodes). For `orientation`-intent questions that validate to nothing at all (genuinely
  non-symbol-bearing, like "where's the entry point"), a narrow, additive fallback resolves
  directly against the repository's own real `entry_points.json` instead. Real before/after,
  live against CraftConnect's real index (`docs/engineering-log/
  ISSUES_3_SYMBOL_HINT_EXTRACTION_2026-09-09.md`): "Where's the actual entry point -- where do I
  start reading?" went from `targetSymbols: ['actual','entry','point','start','reading']` / 0
  graph items to `targetSymbols: ['lifespan']` (the real `entry_points.json` fallback) / **80
  real graph items** (`app/main.py`'s `lifespan`, its callees, and the `lifespan_dispatch`
  framework edge), and the synthesized answer now correctly identifies the real entry point and
  startup sequence instead of being blocked. Across the full 27-question corpus, 18 of 27 now
  return real, non-noise graph items; 7 correctly return zero (no real symbol to anchor on --
  honest absence, not noise); 2 (`location`-intent) are unchanged by design.
  **A real, load-bearing bug in the routing consolidation itself was found and fixed while
  live-validating this change**: six evidence providers' `canHandle()` (`ProgramGraphProvider`
  included) re-checked the request's original, un-widened category against their own
  `capabilities.queryCategories`, silently rejecting the union-widened provider selection for
  exactly the cases the union exists to help -- meaning the prior consolidation's "26/27
  reachable" claim, verified only via `providerIds.includes(...)`, was optimistic:
  `providerIds` correctly listed the provider, but `canHandle()` independently vetoed it anyway.
  Fixed by threading the widened category through as `retrievalPlan.intentCategory`, accepted as
  an alternate in all six providers' `canHandle()`.

### Fixed
- **The answer check no longer reads citations as values (T-032, ledger #176).** The line number in `[id: lib/connection.js::close::method::13]` or `lib/connection.js:20` could "contradict" a constant and withhold a correct answer. Such numbers are now skipped when the evidence backs the citation up. If only the line of a citation is wrong, the answer is delivered with a note that names it. Numbers in the text next to a citation are checked as before.
- **Number checks understand units (T-031, ledger #175).** The chat no longer withholds "30 seconds" when the code says `CLOSE_TIMEOUT = 30000`: it delivers the answer with a note that the code does not state the unit. A match is confirmed only when the code's name states its unit (`TIMEOUT_MS`), and "30000 seconds" for `TIMEOUT_MS = 30000` is now reported as a conflict. `check_claims` accepts values with a unit under the same rule.
- **RepoGuide no longer breaks other extensions (T-029, ledger #171).** Loading it replaced the `vscode` module for the whole extension host, so Git, TypeScript and other built-in extensions failed to activate.
- **The chat view is no longer blank while RepoGuide starts (T-029, ledger #172).** It says that it is starting or indexing, and when Ollama or a model is missing it lists the commands to run. Activation returns at once; commands run during startup wait for it. The extension's exports changed from `{ queryPipeline }` to `{ started }`, a promise of it.
- **One status bar item instead of two (T-029, ledger #174).**
- **The change briefing reports changed values inside exported object literals (T-028, ledger #163).** `module.exports = {...}`,
  `exports.X = {...}` and `export default {...}` in JavaScript and TypeScript: a changed literal property is a `value_changed`
  fact such as `module.exports.CLOSE_TIMEOUT changed from 30000 to 10000`. Before, the file was left out and the briefing said
  `0 values`. Added or removed properties and computed values are still not reported.
- `EntryPointDetector.findSymbol()` compared `DecoratorMap`'s relative file-path keys directly
  against `LexicalMap`'s keys, which are absolute in real production (`comprehensionEngine.ts`
  calls `analyzeFileStructure()` with the absolute paths `walkFiles()` returns) -- the lookup
  silently failed on every real file, so `EntryPointDetector`'s decorator-based route detection
  had never actually worked; a real `@app.post(...)`-decorated function was only ever caught by
  a separate, looser pattern-matching strategy, which masked the failure. Found while writing
  this class's first-ever test (it had zero coverage before this change). Fixed by reusing the
  same path normalization (`toRel()`) the file's other, working strategies already use.
- `repoguide.qaGenerationModel` was declared in `package.json` (default `"qwen2.5-coder:7b"`)
  but never read anywhere -- `ComprehensionQAGenerator`'s background Q&A generation used
  `profile.inferenceModel` directly instead, which happened to match that default, masking the
  gap. Measured live under real contention (background generation traffic concurrent with an
  interactive query, same Ollama instance): routing background traffic through the GPU-resident
  7B added **+15,647ms** to the interactive query; routing the identical traffic through the
  CPU-only 3B (`repoguide.planningModel`, `num_gpu: 0` by design) added **+406ms**, for
  substantively equivalent output quality on the symbols tested. `repoguide.qaGenerationModel`
  now actually controls `ComprehensionQAGenerator`'s model (plus a new
  `REPOGUIDE_QA_GENERATION_MODEL` env override, matching the existing pattern), defaulting to
  `repoguide.planningModel` rather than a hardcoded string or `inferenceModel` -- re-verified
  live post-fix: foreground latency with background traffic on the new default stayed in the
  400-2600ms range across two runs, nowhere near the pre-fix ~15.6s degradation
  (`docs/engineering-log/ALL_8_ISSUES_EVIDENCE_2026-09-06.md` #7,
  `docs/engineering-log/ISSUES_1_3_7_INVESTIGATION_2026-09-06.md`).
- Evidence packing could drop a near-certain retrieval match (score > 0.95) in favor of
  several lower-score siblings that merely repeated more of the question's literal words --
  measured live: the real `/api/mission` handler (score 0.982, second-highest of 186 real
  candidates) missed the packing cutoff by one slot this way. Added a packing floor
  (`evidencePrompt.ts`'s `HIGH_SCORE_PACKING_FLOOR`) guaranteeing a packing slot to any item
  whose score exceeds 0.95 with at least some real question-term overlap. Validated against 22
  real questions across two repositories before shipping, and confirmed live end-to-end against
  the real cases that motivated it (see `LIMITATIONS.md` §3.5).
- Both cross-encoder reranker backends this project can run (`bge-reranker-base`,
  `ms-marco-MiniLM-L-6-v2`) systematically scored code-shaped evidence below prose/docstring-
  shaped evidence for the same question -- confirmed general and backend-independent (8/8 tested
  pairs, including a synthetic pair unrelated to any real codebase). Added a bounded corrective
  floor (`crossEncoderReranker.ts`'s `applyShapeRankCorrection`): a candidate that is
  code-shaped (new `passageShapeClassifier.ts`, 6.6% false-positive rate / 97% precision / 99.5%
  recall against 1,374 real prose and 18,124 real code samples from CraftConnect, axios, and
  RepoGuide's own source) AND had a strong pre-rerank retrieval rank (BM25 or vector rank <= 5,
  calibrated against real reranked output across 21 real golden queries) is raised to a floor of
  0.5 via `Math.max` -- never lowered, never applied to prose. Measured live against the real
  production pipeline: the motivating `get_backend()` case (`app/llm_backends/llm_router.py`,
  real BM25 rank 66, vector rank 4) went from 0.4250 to 0.5000; a synthetic rate-limiting control
  pair reproduced the exact original bias against the real model (prose 1.0 vs. code 0.3) and
  corrected to 0.5. Regression check across all 195 real candidates from the 21-question sample,
  keyed by chunk id: 0 prose scores changed, 0 code scores lowered, 34 raised (17% correction
  rate -- not a rare edge case). Scope limit, disclosed: only covers evidence sourced from the
  `hybrid_retrieval` provider (`docs/engineering-log/ALL_8_ISSUES_EVIDENCE_2026-09-06.md` #1,
  `docs/engineering-log/ISSUES_1_3_5_GAP_CLOSURE_2026-09-06.md` #1,
  `docs/engineering-log/ISSUES_1_RERANKER_CODE_PROSE_CORRECTION_2026-09-07.md`).
- `package.json` was missing `bugs` and `homepage` -- Marketplace listings link both, and
  neither pointed anywhere. Added, resolving to the real GitHub repo.
- README's Prerequisites table said Node.js "18+ (for development only)," while
  `package.json`'s `engines.node` has required `>=22.5.0` since `ea67a852` (`node:sqlite` is
  an unguarded top-level import that does not exist before 22.5). A developer following the
  README's stated minimum would hit `ERR_UNKNOWN_BUILTIN_MODULE` across ~16 test files with no
  indication why. Corrected to match `package.json`.
- README's "First Launch" section gave no timing expectation for first index. Measured for
  real on a genuinely clean machine (no `.repoguide/`, no cached model weights): ~2.5 minutes
  for axios-sized repos, ~5.5 minutes for a larger one (Apache HttpClient, ~4,900 files), ~2 GB
  peak memory. Disclosed, since both exceed a minute or two.

### Security
- **Dependency advisories triaged (T-028, ledger #168).** Lockfile updates inside the declared ranges take `npm audit` from 49
  affected packages to 25, production from 18 to 2, and critical from 3 to 0. What remains and why: `docs/SECURITY_NOTES.md`.
- **The parser now comes from the official `tree-sitter` package, not an unofficial republished
  copy (T-017, ledger #115).**
  - **Before:** every extractor imported `node-tree-sitter@0.0.1`. That package was published by
    a single gitee account, and npm marks it "Package no longer supported". It ships native
    binaries and an install script.
  - **What it was:** the official `tree-sitter@0.21.1` source, identical byte for byte apart from
    line endings. Its Windows x64 and macOS binaries were identical to upstream; the Linux x64
    binary had been rebuilt by the republisher and could not be checked.
  - **Now:** the dependency is `"tree-sitter-runtime": "npm:tree-sitter@0.21.1"`, the official
    tarball under an npm alias. Every parser consumer imports it through one wrapper,
    `src/indexing/treeSitter.ts`, which changed one import line in 90 files.
  - **Why an alias and not the plain name:** the grammar packages declare conflicting optional
    peer ranges (`^0.21.x` for c-sharp, cpp, go, java, javascript and typescript; `^0.22.1` for
    python, rust and c). npm therefore rejects every version installed as `tree-sitter`
    (ERESOLVE), and upgrading the grammars to their latest versions does not remove the
    conflict.
  - **No index change:** a per-file before/after comparison
    (`scripts/compare_parser_equality.js`) found zero differences on the three frozen benchmark
    repos, this repo and six test corpora: 4,815 files, 22,213 units and 231,375 facts, with
    matching unit-id, unit, fact and raw parse-tree hashes.
  - **Electron:** the Windows binary is the same file as before (sha256 `5c77719e…`). It now
    loads in VS Code's Electron in the Extension Development Host lane.
  - **Also removed:** the stale tracked `src/indexing/pageRankGraphBuilder.js`, which was never
    compiled or loaded.

## [0.1.0] - 2026-08-29

### Added
- New MCP tool **`get_dependencies`**, the reverse of `get_dependents`: "what
  does this symbol itself call/read/import/instantiate/fall back to," not
  "who depends on it." Found via a developer-workflow gap analysis that
  `ProgramGraphStore` already maintains both inbound and outbound edge
  adjacency maps in memory -- `getDependencies()` is a literal outbound
  mirror of the existing `getDependents()` (same file/symbol resolution, same
  five edge types and confidence heuristic, walked via `outEdges`/`edge.to`
  instead of `inEdges`/`edge.from`), confirmed via a real induced test that
  the two are genuine inverses on the same edge set (`A calls B` <=> `B is
  called by A`). `ProgramGraphProvider` now computes both directions
  unconditionally for every retrieval, tagged with distinct
  `graph_*_target_dependency` signals; a new `buildDependenciesResponse`
  (twin of `buildDependentsResponse`) filters the combined item set down to
  just the outbound relationships (`callee`/`read_target`/`import_target`/
  `instantiation_target`/`fallback_target`), the mirror image of how
  `get_dependents`' own builder already filters to only the inbound ones from
  that same superset -- purely additive, `get_dependents`' output is
  unchanged.
- New command **"RepoGuide: Copy MCP Config for Claude Code / Claude Desktop"**
  (`repoguide.copyMcpConfig`), closing an MCP discoverability gap: previously
  nothing in the extension UI signaled that MCP existed at all (no command,
  status bar item, or sidebar element), and connecting a client required
  hand-constructing a `--workspaceRoot`/`--repoguideDir` invocation from a
  README code block. Investigated first rather than assumed: RepoGuide's MCP
  server is a **stdio-transport** process (`StdioServerTransport`, see
  `mcpServer.ts`), meaning it's spawned *by* the connecting client, not a
  daemon the extension could meaningfully start/stop/track -- so a "Start MCP
  Server" command was considered and deliberately not built (its stdio would
  connect to the extension host, reachable by no external client; making that
  meaningful would mean an HTTP/SSE transport, a real new subsystem out of
  scope here). The new command instead does the one thing users actually
  need: a QuickPick between three config formats (Claude Code project
  `.mcp.json`, `claude mcp add` CLI one-liner, Claude Desktop
  `claude_desktop_config.json`), builds the correct snippet with
  `--workspaceRoot`/`--repoguideDir`/the extension's own `mcpServer.js` path
  already filled in, and copies it to the clipboard. Snippet construction is
  a new pure, VS Code-free module (`src/mcp/mcpConfigBuilder.ts`, same
  extraction pattern as `dependentsResponseBuilder.ts`) so it's unit-testable
  without spinning up the extension host. The one genuinely fiddly part --
  Windows path backslashes -- is handled correctly by building a real object
  and running it through `JSON.stringify` for the two JSON formats (which
  double-escapes backslashes and round-trips back to the exact original
  path, verified in a dedicated test) versus shell-quoting (not
  backslash-escaping) the same paths for the CLI one-liner, where doubling
  would have produced a wrong shell path. Before generating a config, the
  command checks `isWorkspaceReadyForMcpConfig` against the workspace's
  existing `lastIndexedAt` signal (the same one `deriveIndexHealthStatusText`
  already treats as "Ready" -- no new, second readiness check introduced) and
  warns inline ("Index this workspace first") rather than handing back a
  config that would only fail later inside a client's much-less-legible
  logs, since the MCP server itself refuses to start against an unindexed
  workspace. The sidebar's Index Health section gained one line noting MCP
  is available and that a client must be restarted after any reindex (the
  server has no live reindex path, see the "MCP Server" README section).
  Explicitly not built, per the investigation that preceded this change: any
  spawn/start/stop/restart command, process liveness/heartbeat detection, a
  status bar item, or VS Code's native `McpServerDefinitionProvider` route
  (a real option for VS Code-native clients specifically, but a different
  audience and its own design pass) -- confirmed via a dedicated test that
  `mcpConfigBuilder.ts` never references `child_process`/`spawn`/`exec`.
- Every approved chat/`ask_repoguide` answer (single-shot and decomposed) now
  exports the evidence behind it to `.repoguide/last_query_evidence.json` --
  a rolling, newest-first history (capped at 10) so a connected Claude Code
  (MCP) session can reuse the same context instead of rediscovering it
  independently. Follows the exact same shape as this session's `retrieve_raw_evidence`
  design: file/line/symbol references only, never evidence content (index-time
  chunk text can lag the real file; a caller `Read`s the file itself), so there's
  no new redaction surface either -- there is no content field for a redacted
  `.env` value to leak through. One call site (`QueryDispatcher.emitFinalAnswer`)
  covers chat and MCP, single-shot and decomposed (`SubAnswerMerger` already
  merges sub-packets into one union packet for the merge-verification gate;
  the export reuses it) uniformly. Confirmed with a real, non-mocked
  `QueryDispatcher` that a gate-blocked refusal writes no export (the block
  branch returns before the call site is ever reached) while a real delivered
  answer does, and that the eval-harness client is excluded so evaluation
  runs don't pollute the file. Export failures are caught and logged, never
  allowed to affect answer delivery. New MCP tool `get_last_chat_evidence`
  (optional `limit`) reads the same file fresh per call.
- Chat sidebar now shows a persistent readiness status line above the input,
  instead of readiness being visible only in the separate Index Health panel.
  `IndexManager` gained an `isAnnotating` flag (mirroring the existing
  `isIndexing`) set around the background file-annotation batch that
  `fullIndex()` kicks off via a fire-and-forget `setTimeout` -- previously
  `isIndexing` alone went false as soon as the synchronous indexing work
  finished, well before that background annotation actually completed, so
  there was no signal for the true "fully settled" point. The status line has
  four states, reusing the `--rg-success`/`--rg-warning`/`--rg-muted` tokens
  and the `.confidence-badge` pattern from the gate-status chip work:
  "Indexing... (building understanding)" (blocks question submission --
  the core evidence pipeline isn't ready), "Finishing up (annotating
  files)..." (indexing done, annotation still running in the background --
  does NOT block submission, since annotations don't feed the evidence
  pipeline, but stays visually distinct from Ready), "Not indexed yet", and
  "Ready" (both indexing and annotation complete -- distinct color AND text
  from every other state). The decision logic lives in
  `deriveReadinessStatus` in `webviews/sidebar/gateStatusRendering.js` for
  the same DOM-free testability reason as `deriveGateChipInfo`.
- MCP's `ask_repoguide` now returns the same `gateStatus` field
  (`{outcome, unsupportedCount, mode}`) chat's UI renders as a Verified/
  Verified with notes/Blocked chip -- previously MCP callers had no gate-
  outcome signal at all, the same invisibility gap chat had before this
  session's UX trust-visibility work. Token processing is extracted into a
  standalone, side-effect-free `src/mcp/askRepoguideTokenProcessor.ts`
  specifically so it's directly unit-testable (`mcpServer.ts` itself runs a
  heavyweight `main()` as an unconditional side effect of being imported --
  LanceStore, ExecutionPlanner, DatabaseSync, ... -- so it can't be imported
  into a test process).
- Chat UI now surfaces AnswerGate's verification outcome instead of it being
  invisible past a "Not covered" line -- the trust machinery (verification,
  gap disclosures, conceptual-mode annotations, decomposition) had one UI
  touch since Phase 5 before this. A `gateStatus` token (`{outcome,
  unsupportedCount, mode}`) is yielded from `emitFinalAnswer` and both
  single-shot/decomposed blocked branches; the sidebar renders it as a chip
  beside the confidence badge: Verified / Verified with notes / Blocked, or
  an explicit muted "Unverified" when the token never arrives at all (the
  legacy `explainSelection` path) -- that absence is itself an honest signal,
  not hidden. Decomposed answers that used the sectioned fallback or
  disclosed unreachable facets are surfaced as "Verified with notes", never
  "Blocked", since real content was delivered either way. AnswerGate's own
  gap/low-coverage prepend sentences now render as a notice bar above the
  bubble instead of indistinguishable plain prose, and the conceptual-mode
  fence-verification annotation (`⚠️ RepoGuide could not verify...`) renders
  as an inline callout instead of a raw blockquote line. A blocked-refusal
  answer now gets the existing `.message.error` styling instead of default
  bubble styling. The rendering-decision logic (chip text/class, prepend
  stripping, annotation-marker splitting) lives in a new dependency-free
  `webviews/sidebar/gateStatusRendering.js`, specifically so it's directly
  unit-testable under `node:test` without a DOM -- cross-referenced, with an
  enforced drift-guard test, against the literal strings in `answerGate.ts`
  it mirrors.
- Query decomposition for genuinely multi-facet questions (architecture
  walkthroughs, multi-step flows): the planner's decomposition now reaches
  generation instead of being flattened into one retrieval pool. When a
  question qualifies, each ordered sub-question runs the full single-question
  pipeline -- its own retrieval, evidence packet, synthesis, and MANDATORY
  AnswerGate pass -- and the gate-approved parts are merged by one final
  generation call that is itself verified against the union of the
  sub-packets (demonstrated against a real induced failure: a merge that
  invented a config value from a nonexistent file was blocked and replaced by
  the verified-sections fallback). Blocked sub-answers become explicit "Not
  covered" disclosures, never silent holes. Triggering is deliberately rare
  and requires three independent signals to agree (deterministic complexity
  score >= 5, an allowlisted walkthrough-shaped query type, and 2+ validated
  sub-questions from the planner): measured trigger rate on the 25 real
  dogfood questions is 1/25 -- only the known multi-facet walkthrough fires,
  every single-topic question stays single-shot. Small-model reality,
  measured: a 7B planner told "most questions must NOT decompose" never emits
  sub-questions directly even when it simultaneously produces a perfect
  5-task decomposition in `retrievalTasks` -- so sub-questions are derived
  deterministically from 4+ distinct retrieval-task descriptions, with
  LLM-emitted `subQuestions` preferred whenever a (larger) model does emit
  them. Derived sub-questions are anchored with the master plan's
  store-validated symbol/file hints, expanded one hop through the unit store
  (an anchor's real unit content can nominate other identifiers that
  themselves resolve to real units -- never anything unvalidated): measured
  live, a lone anchor acted as a magnet converging every facet on one file,
  while the expanded pool (execute_mission + run_mission +
  MissionOrchestratorAgent) recovered the per-agent timeout facet
  (asyncio.wait_for, audit.log_error) that had degraded to an honest
  non-answer, and restored the correct agent ordering. Progress surfaces per
  part in the sidebar ("Part 2/5: ...") through the existing typed side-band,
  with real cancellation points between parts. Costs ~2.5-3.5x single-shot
  latency when it fires; kill-switch: `repoguide.decomposition.enabled`.
  Blocked sub-tasks get ONE retry with the gate's concrete rejection reasons
  in the prompt -- the retry semantics were chosen from a measured mechanism
  probe (`subTaskFlakinessProbe.ts`), not assumption: sub-task retrieval is
  bit-stable (identical packet and prompt hashes 6/6 runs) and generation
  near-deterministic on an identical prompt, so a blind re-retrieve or
  re-sample reproduces the same block; only a feedback-changed prompt flips a
  persistent failure pattern. Measured on the deterministically-blocked
  agents-roster facet: 0/6 first-try passes, 6/6 recovered with the feedback
  retry, and the recovered answer is a real grounded agent roster, not a
  pass-by-refusal. Retry output faces the same full gate -- one extra chance,
  never a lower bar.
- `AnswerGate`'s path check now also accepts a path that appears verbatim
  inside evidence CONTENT, not just among evidence file names -- data-artifact
  filenames like `mission_report.json`/`draft.json` exist only as string
  literals in the code that writes them and can never be evidence files, yet
  an answer citing where a report is written is quoting exactly what it read.
  Measured: this false positive deterministically blocked a correct
  persistence answer 6/6 runs; with the fix it passes 6/6 first-try. Claims
  about such a file's contents are still verified by the quote/fence/numeric
  checks; only the mention itself is legitimized.
- Semantic/fact-extraction (`SemanticProvider`) support for seven languages --
  TypeScript, Python, Java, C#, Go, Rust, and C++ -- registered in shadow mode
  (computed on every indexed file, not yet authoritative for query answers).
  See `docs/engineering-log/REPOGUIDE_AUDIT.md` §6 and each language's own `docs/engineering-log/*_SEMANTIC_PROVIDER_REPORT.md`.
- Real IVF_PQ ANN index for LanceDB with paginated internal table scans.
- Lucene-style sealed segments for BM25, replacing full-blob rewrites on every update.
- Priority-ordered file walk with a configurable budget and surfaced truncation,
  so large workspaces get the most useful files indexed first instead of an
  arbitrary subset.
- A "Capabilities" launcher section in the Orientation panel, reaching every
  other real panel-opening command from one place (see `docs/engineering-log/UX_CONSOLIDATION_REPORT.md`).
- `.github/workflows/ci.yml` -- compile, lint, and headless unit tests on push/PR.
- A shared `resolveWorkspaceFilePath` helper (`src/ui/workspacePathResolver.ts`)
  enforcing that citation/navigation file paths stay inside the workspace root.

### Changed
- MCP `ask_repoguide`'s tool description now states its known branch-logic
  limitation plainly (the local model reliably quotes a conditional but
  sometimes inverts it applying it to a specific case -- confirmed across
  multiple real files, a validation-backed non-fix, see `LIMITATIONS.md`) and
  tells the calling model to cross-check any branch/conditional/"under what
  circumstance" or counterintuitive conclusion against `get_facts`/
  `retrieve_raw_evidence` rather than trusting the synthesized narrative. The
  README's MCP workflow-guidance block gained two entries: how to compose
  `get_dependents`/`get_dependencies` in a loop for an aggregate transitive
  blast-radius view (there is no single whole-change tool), and a note that
  the server loads all stores once at startup with no live-reindex path, so a
  significantly-changed repo needs a reindex AND a full client quit/reopen
  (not just closing a window) before results refresh. Description text and
  docs only -- no change to `ask_repoguide`'s synthesis logic.
- Removed the standalone readiness pill above the chat input ("Indexing...
  X/401 files", "Finishing up...", "Ready") -- redundant with the Index
  Health panel's "Status" row and the native VS Code status bar, both of
  which already showed the same information. The safety behavior it existed
  to protect survives independently: the textarea and send button are still
  disabled while `isIndexing` is true (never `isAnnotating` -- the evidence
  pipeline is usable once core indexing finishes, per the earlier fix), now
  surfaced minimally via the input's placeholder ("Indexing in progress --
  see Index Health for status") and the disabled send button's tooltip,
  instead of a separate prominent element. `deriveReadinessStatus` in
  `webviews/sidebar/gateStatusRendering.js` is replaced by the much smaller
  `deriveInputGatingState`, which returns only `{disabled, placeholder,
  sendTitle}` and no longer carries any text/color presentation concern --
  that stays solely in `deriveIndexHealthStatusText`.
- `CONTRIBUTING.md` now discloses that `npm run test:unit` (the exact command
  CI runs) only exercises one trivial dummy test, not the ~80 real `node:test`
  files under `src/test/` -- previously implied otherwise by omission -- and
  gives the actual command to run real coverage plus its known pre-existing
  failure baseline. Added a "Definition of Done" section mirroring `CLAUDE.md`'s
  checklist and a pointer to `LIMITATIONS.md` for known gaps before filing an
  issue or starting a fix.
- `package.json`'s `publisher` and `repository.url` fields are now explicit,
  unmistakable `TODO-SET-REAL-*` placeholders instead of values that could be
  mistaken for real (`repoguides-publisher`, `https://github.com/test/test`) --
  neither can be filled honestly yet: no git remote is configured for this
  repo (`git remote -v` returns nothing) and no Marketplace publisher is
  registered. `categories` gained `Chat`/`AI` alongside the existing
  `Programming Languages`/`Machine Learning` (RepoGuide's primary surface is
  a chat-based, LLM-backed Q&A interface, which those two didn't capture), and
  a new `keywords` array was added for Marketplace discoverability. `license`
  was already correctly `MIT`, matching the real `LICENSE` file -- untouched.
  Verified with a real `vsce package` dry run: packages cleanly, no errors
  from the new categories or the TODO-string placeholder fields (only the
  pre-existing, unrelated "bundle your extension" size warning).
- Consolidated onto a single canonical query path (removed a competing legacy
  query pipeline split).
- `explainPanel.ts` and `docReportPanel.ts` migrated to the shared `wrapHtml()`
  design-system shell instead of bespoke/duplicated CSS.
- `docs/evaluation-harness.md`'s `provenanceAccuracy` metric is now a partial,
  disclosed heuristic (citation-presence + hedge-language detection) instead of
  an unconditional `null` requiring manual review for every question.
- Bounded worker-pool concurrency for full-index embedding, fixing a lazy-init race.
- The evidence-answer system prompt (`src/prompts/evidencePrompt.ts`) is redesigned from
  a flat, quote-forbidding "strict extraction bot" framing to one that asks the model to
  synthesize related evidence items into one coherent, cross-referenced explanation
  (every factual claim still requires a citation), and evidence chunks are now grouped by
  file in the prompt instead of listed in isolation. Verified with a full 7-language
  golden-question eval suite run before/after (axios, httpx, httpclient, cpr, reqwest,
  restsharp, resty) and a synthesis-style false-positive test batch beyond the original
  single example; landed together with three `AnswerGate` fixes (see next commit) that
  closed gaps the richer synthesis style newly exercised.
- `buildLLMEvidencePlan()`'s generated `symbolHints`/`fileHints` are now validated against
  the real `LogicalUnitStore` (the same `searchBySymbol`/`getUnitsByFile` lookups
  retrieval itself performs) before being merged into the plan, discarding anything with
  no match and logging a diagnostic. The planner's prompt has zero grounding in the real
  repository -- confirmed directly: it receives only the question text and a JSON schema,
  nothing about this codebase's actual files or symbols -- so it can and does invent
  plausible-sounding hints wholesale (found dogfooding: Java Spring Boot annotations and
  file paths like `@PostMapping`/`controllers/ImageUploadController.java` generated for a
  pure-Python repo). Nothing previously checked its output before feeding it into
  high-trust injection points downstream (e.g. `HybridRetrievalFusion`'s seed-file score
  boost). `ExecutionPlanner` takes an optional `LogicalUnitStore` to enable this; callers
  without one (smoke-test scripts against a mock context) degrade to the pre-validation
  behavior rather than being forced to construct a real store.

### Fixed
- **`get_last_chat_evidence` overflowed the same way `retrieve_raw_evidence`/
  `get_facts` did before this week's fixes -- live-called against the real
  running MCP server, it returned 220,020 chars / 7,713 lines from just 2
  stored entries.** Confirmed as a storage-side issue, not serialization:
  the on-disk `last_query_evidence.json` itself already held 461 and 502
  references per entry -- `queryEvidenceExporter.ts`'s `buildEntry()` never
  capped the reference list it writes (`toReferences()` only deduped by
  span, no count limit), and the read path
  (`readQueryEvidence`/`buildLastChatEvidenceResponse`) just forwarded
  whatever was on disk unchanged. Fixed at the confirmed root cause
  (`buildEntry`, write side) with a new `capReferencesByKind()`, capping
  `'item'` and `'fact'` references **independently** at 25 each (50 total per
  entry) rather than a flat cap on the combined list -- live-tested finding:
  a flat `slice(0, 50)` on `[...items, ...facts]` (items always listed
  first) would have returned **zero** fact references on both real stored
  entries, since items alone already numbered 109 and 128, silently
  dropping an entire evidence kind rather than just trimming volume.
  Keep-first, not a new ranking pass: `packet.items`/`packet.facts` arrive
  at `buildEntry` already relevance-sorted by
  `EvidencePacketBuilder.rankItems`, so the array head is already the
  most-relevant subset. Also applied the identical cap at the
  `get_last_chat_evidence` response layer
  (`lastChatEvidenceResponseBuilder.ts`) -- read-only, doesn't touch or
  rewrite the stored file -- since entries already written before this fix
  stay on disk uncapped until superseded by a new query (the rolling
  history is a whole-file rewrite on write, not a migration), and the
  literal live-reported bug needed to be fixed on the next call, not only
  prevented going forward. Checked the `answer` field for the same failure
  mode per the investigation ask: both real stored entries were small (986
  and 2,103 chars) and the field is inherently bounded by LLM generation
  length rather than composed from a scaling collection the way references
  are -- no cap added, none needed. Live-verified against the real,
  unmodified on-disk file (no new write required): the same 2 stored
  entries now serialize to 26,676 chars (50 references each, split 25/25
  item/fact) instead of 219,992+, an 87.9% reduction, and every spot-checked
  kept reference (first and last of each kind, both entries) resolves to
  the real, correct line in the real CraftConnect source file on disk.
- **Chat's evidence packet carried the same unit-axis duplicate facts the
  `get_facts` fix (commit 424540c5) removed -- `EvidencePacketBuilder` has its
  own fact-retrieval path (its own `findBySymbol`/`findByType` calls, separate
  from `FactStoreProvider`), flagged as a follow-up when that fix landed and
  now confirmed live against CraftConnect's real facts.db.** `buildPacket`'s
  `addItem` keys `factsMap` on `item.id` (= `factId`, which embeds `unitId`),
  so the same source line extracted once per enclosing logical unit (class +
  method) survived as separate packet entries -- measured at 122-144 true-
  duplicate groups in a 502-fact packet for `confidence_threshold`/
  `total_questions`. Fixed with a `dedupeFactItems` helper keyed on
  `(file, startLine, endLine, symbol ?? '', type, content)`, keep-first --
  the same key and semantics as the `FactStoreProvider` fix, expressed on the
  `EvidenceItem` (`content` stands in for that fix's `value`; byte-identical
  dup rows share it, and value-distinct facts on one line keep distinct content
  and are correctly NOT merged). Applied at both packet-assembly sites
  (`buildPacket` and `buildExplainSelectionPacket`). Live-verified before/after
  through the real `buildPacket` path: `confidence_threshold` 502->379 facts
  with true-duplicates 122->0 (the line now appears once per type, not four
  rows); `total_questions` 144->0; value-distinct call_sites and same-symbol-
  different-file facts both preserved. The per-unit storage and
  `factExtractor.ts`'s own extraction stay untouched (unit-scoped queries need
  per-unit rows); this is a retrieval-layer collapse, no reindex.
- **`get_facts` returned the same underlying fact 2-4 times, discovered during
  live verification: `get_facts("confidence_threshold")` against CraftConnect
  showed `self.confidence_threshold = 0.55` (customization_interview_agent.py:65)
  as two `numeric_threshold` entries AND two `assignment` entries -- a 4-slot
  result that was really 2 distinct facts, each duplicated.** Root-caused
  against the real `facts.db` (not assumption): it's a storage-layer
  duplicate. `extractFacts` runs once per logical unit, and units nest (class
  ⊃ method ⊃ line), so a line like `self.confidence_threshold = 0.55` -- which
  physically sits inside both the enclosing class unit and the `__init__`
  method unit -- is extracted for each, producing rows that differ only in
  `unitId`/`factId`/`subject_uuid` and are identical in every field a fact
  consumer sees. Measured systemic, not incidental: 4,029 such duplicate
  groups, 10.7% of all 39,328 facts, every one pure unit-axis (distinct
  `unitId` per row, zero consumer-visible field differences within a group).
  `FactStoreProvider`'s `dedupeFacts` keyed on `factId` (a hash that embeds
  `unitId`), so it treated these as distinct and let them all through. Fixed
  by keying dedup on `(filePath, startLine, endLine, symbol, factType, value)`
  instead, keep-first (preserving the higher-ranked representative from
  `rankFactsByRelevance`). Per-unit storage is deliberately left as-is (unit-
  scoped queries need a fact findable from both its method and its class);
  this is a retrieval-layer collapse, no reindex required. `value` is
  required in the key, confirmed against real data: 2,339 real groups share
  file/line/symbol/factType but carry different values (e.g. two distinct
  call_sites `str(uuid4())` and `uuid4()` on mission_coordinator.py:51) --
  dropping `value` would wrongly merge genuinely-distinct facts. Live-verified
  before/after against the real store across four queries: `confidence_threshold`
  now shows the real fact exactly once per type (no dupes; the whole result
  went from 50 to 40 distinct facts as the freed slots backfilled with real
  matches); `total_questions` 4→2; `MissionCoordinator`'s two distinct
  same-line call_sites both preserved; `AGENT_VERSION` unchanged at 50 (no
  over-collapse where there's no duplication) -- and zero true duplicates
  remain in any result at the full-key granularity. Not MCP-only, by design:
  `FactStoreProvider.retrieve()` feeds both `get_facts` and chat's evidence
  packet, and collapsing byte-identical facts is correct for both (unlike this
  week's MCP-only content trim). The identically-named `dedupeFacts` in
  `factExtractor.ts` (storage/extraction) is separate and untouched.
  `EvidencePacketBuilder`'s own separate fact-retrieval path likely carries
  the same duplication into chat independently and is flagged for a follow-up,
  not fixed here.
- **Individual `retrieve_raw_evidence`/`get_facts` items had no content length
  cap, so a single item could still overflow a response even after this
  week's item-count cap (50) and metadata trim landed.** Live-measured
  against CraftConnect's real `logical_units.db`: a `logical_unit_store` item
  can embed an entire class or object literal verbatim (up to 80,190 chars
  for one `constant_block`, i18n.ts's `englishTranslations`; 18,951 chars /
  488 lines for the `MissionCoordinator` class) with no bound at all, and
  real Lance chunks reach 42,645 chars, past the nominal 6000-char
  `MAX_CHUNK_CHARS` (the astChunker's large-non-class-node overflow branch
  doesn't enforce it). `trimEvidenceItemForMcp` (`evidenceItemTrimmer.ts`,
  the single per-item step already shared by both tools) now caps `content`
  at 1500 chars -- chosen from real measurement, not picked arbitrarily: it
  keeps ~30-40 real lines (enough to show a class/function's signature,
  docstring, and early body -- e.g. a whole `__init__` -- so a client can
  decide whether to `Read` the rest), cuts a worst-case 50-item response of
  the largest real units from 727KB to 94KB (87% smaller), and only affects
  ~9 of a realistic 50-item mix's items when most content is already small.
  The cut rounds down to the last complete line within the cap (a client
  never sees a line chopped mid-token) and appends a note naming exactly how
  much was dropped and where to `Read` the rest, e.g.:
  `... [RepoGuide truncated 669 of 702 lines (78720 of 80190 chars). Read
  craftconnect-frontend/src/i18n.ts:524-1192 for the rest.] ...` -- verified
  against the real file on disk that line 524 is genuinely the next,
  never-shown line. That check caught a real off-by-one during development
  (the resume pointer initially pointed at the last line already SHOWN, not
  the next unread one -- a client following it would have re-read content it
  already had instead of the real continuation point); both the fix and a
  dedicated regression test came from that live spot-check, not assumption.
  Deliberately simpler than chat's `truncateItemContent` (`evidencePrompt.ts`,
  untouched by this change): that function preserves control-flow structure
  (keeping term-matching lines plus their governing `if`/`else`/`try`
  ancestors) for LLM reasoning; MCP's `retrieve_raw_evidence` exists so a
  client inspects real code directly, so a contiguous head plus an explicit
  Read pointer -- reinforcing the workflow guidance already in the README --
  is the right shape here, not an attempt to reproduce chat's discontiguous,
  term-driven excerpt. Scoped to MCP serialization only: `ask_repoguide`
  doesn't carry a `content` field in its MCP output (citations are
  file/line/reason only) and was confirmed unaffected; the internal
  `EvidenceItem.content` field used by chat/answer synthesis is untouched by
  construction (only `evidenceItemTrimmer.ts` changed).
- **`get_facts` returned near-total noise for a real, live query, discovered
  by re-testing the evidence-bloat fix above against Claude Desktop after it
  shipped: `get_facts("confidence_threshold")` against CraftConnect returned
  byte-identical output before and after that fix, across a full MCP server
  restart** -- meaning the earlier fix's own live retest disproved its own
  root-cause claim ("50 real facts + 50 flow items") rather than confirming
  it. Re-investigated against the real, running `FactStoreProvider` and
  CraftConnect's real `facts.db`, not assumption: the 50 returned items were
  all `type: "constant"` (`SIDEBAR_COOKIE_NAME`, `TOAST_LIMIT`,
  `MOBILE_BREAKPOINT`, ...), only 1 of 50 even mentioning "confidence" or
  "threshold" -- and none of the 20 facts in the DB that genuinely are about
  `confidence_threshold` (including the real
  `self.confidence_threshold = 0.55` at
  `customization_interview_agent.py:65`) appeared anywhere in the result.
  Two independent, compounding causes, both fixed and both re-verified live
  against the same real query and the same real `facts.db` (not just unit
  tests, given the prior round's test-green/behavior-unchanged gap):
  1. `FactStoreProvider.retrieveFacts`'s "fact evidence" alias (used for
     `queryType: 'threshold'`, matching this exact query) expands to nearly
     every `FactType`, and each type's `findByType()` results were pushed
     into the results list unranked, ordered only by confidence/filePath --
     so whichever type iterates first (`"constant"`, first in `FACT_TYPES`'
     declared order) fills the entire `maxItems` budget with query-irrelevant
     facts before the real scored candidate pool is ever appended, and the
     final dedupe+slice keeps only that first, irrelevant batch. Fixed by
     running the bulk-fill candidates through the exact same
     `scoreFact`/`compareFacts` ranking the candidate-pool path already used
     (extracted into a shared `rankFactsByRelevance`, no new scoring
     invented) before merging them in. Verified with a real induced-failure
     test isolated specifically from fix #2 below (using a space-separated
     query so the symbol-lookup path can't mask a regression in this one) --
     confirmed failing pre-fix, passing after -- and live: re-running the
     real `FactStoreProvider.retrieve()` against CraftConnect's actual
     `facts.db` now returns the real `self.confidence_threshold` fact.
  2. `FactStore.queryFacts`'s symbol filter was exact-match only
     (`symbol = ?`), so querying `"confidence_threshold"` never matched the
     fact extractor's real stored value, `"self.confidence_threshold"` --
     a live, present, correct fact that was simply unreachable by name.
     Extended to also match a stored symbol whose dotted/qualified path ends
     with the queried name (`symbol LIKE '%.confidence_threshold'`).
     Verified with an induced-failure test plus a negative control (an
     unrelated symbol that merely shares a partial substring must not
     false-positive-match), and live against the same real `facts.db`.
- **MCP evidence-item verbosity**: even at the correct 50-item cap, a
  `retrieve_raw_evidence`/`get_facts` response was still large because every
  item's `provenance` and `canonicalSource` (added by
  `withNormalizedEvidenceFields`) each re-duplicate `file`/`startLine`/
  `endLine`/`symbol` a second and third time, plus carry fields with no
  MCP-client use (`providerId`, `sourceId`, `freshness`, `subjectUuid`/
  `objectUuid`). A new `trimEvidenceItemsForMcp`
  (`src/mcp/evidenceItemTrimmer.ts`) keeps only `file`/`startLine`/`endLine`/
  `symbol`/`type`/`content`/`score`/`confidence`/`retrieval_signal` --
  applied ONLY in `mcpServer.ts`'s serialization of these two tools' JSON
  response; the internal `EvidenceItem`/`NormalizedEvidenceItem` shape used
  everywhere else (chat, `AnswerGate`, evidence packet building) is
  untouched, confirmed by the trimmed type simply having no field for
  `provenance`/`canonicalSource` to occupy (a TypeScript object-literal
  error, not just a runtime check, if either were ever added back).
  Measured live against CraftConnect's real 50-item response: 72.9% fewer
  lines, 71.2% fewer characters, with the exact same set of items (by
  `file:line`) preserved.
- **MCP citation/evidence-list bloat, live-tested and confirmed via Claude
  Desktop: `ask_repoguide`, `get_facts`, and `retrieve_raw_evidence` all
  returned responses large enough to overflow a client's token limit on
  ordinary questions** (`retrieve_raw_evidence` returned 137 items despite
  being documented capped at 50; `get_facts` returned 100 facts for one
  term). Root-caused to three compounding, independently-fixed issues rather
  than one:
  1. `FlowContextProvider.canHandle` was the only one of eight providers
     missing the `providerIds` membership check every other provider has
     (see `factStoreProvider.ts`'s pattern) -- so `get_facts`'s
     `forceProviderIds: ['fact_store']` never actually excluded flow-context
     items; they rode along and were returned labeled `facts`. Fixed with
     the same one-line check the other providers already use, verified as a
     real induced failure (reverting the check makes the regression test
     fail again).
  2. `RetrievalOrchestrator.execute()` only dedupes evidence by id across
     providers, with no aggregate cap -- each provider independently honored
     its own 50-item limit, so N providers could union into far more than 50
     results (the confirmed 137-item case). A new `interleaveAndCapEvidence`
     (`retrievalOrchestrator.ts`) round-robins each provider's
     already-internally-ranked item list (one item per provider per pass,
     duplicate ids skipped without stalling other providers' turns) and
     truncates to `RAW_EVIDENCE_AGGREGATE_CAP` (50) -- no new cross-provider
     scoring invented, since providers already rank their own results and
     there's no shared score scale to sort by without guessing. Applied only
     inside `QueryDispatcher.retrieveRawEvidence()`, confirmed via the actual
     call sites to be used exclusively by the MCP tools
     (`retrieve_raw_evidence`/`get_dependents`/`get_facts`/`get_dependencies`)
     -- deliberately NOT folded into `execute()` itself, which
     chat/investigationEngine/planAnalyzer/doc-report also call for
     answer-synthesis packet building and must not be affected.
  3. `ask_repoguide`'s citations included dozens of single-line "Fact match:
     `<generic word>`" hits in files unrelated to the question, because
     `emitFinalAnswer` (shared by chat and MCP) maps every fact in the
     evidence packet into `file_references` uncapped and unranked. A new
     `rankAndCapCitations` (`src/mcp/citationRanker.ts`) ranks citations the
     model actually referenced (a string-containment check against the final
     answer text -- inline `___CITE___` markers are always literally present
     since they were substituted into the text; a fact's `symbol` is checked
     the same way) ahead of generic fact-matches, then caps at 25 --
     deliberately wired only into `mcpServer.ts`'s post-processing of its own
     merged `citations` array, never touching `emitFinalAnswer` itself. A
     dedicated test drives the real, shared `QueryDispatcher.query()`
     generator with 30 facts and confirms chat's `file_references` output
     stays fully uncapped and unranked -- proving the MCP-only scoping claim
     behaviorally, not just by code inspection.
- Index Health's progress numbers visibly lagged the VS Code status bar's
  real-time count during a rebuild -- confirmed via screenshot, both showing
  simultaneously: status bar "Indexing (66/401 files)...", Index Health
  "Indexing (56/401 files)...". Cause: `StatusBarManager.setIndexingProgress()`
  is a direct in-process call updated on every file, while the webview only
  learned of new counts via the existing 3s poll. `IndexManager` now records
  each progress tick through a new `recordIndexingProgress()` that also
  notifies `onIndexingStateChanged` subscribers, throttled to at most once
  per second (`PROGRESS_NOTIFY_THROTTLE_MS`) so a large repo's per-file
  ticks don't each trigger a separate webview push -- `isIndexing`/
  `isAnnotating` transitions themselves remain unthrottled, and starting a
  new run resets the throttle window so its first tick is never held back by
  whatever a previous run last did.
- Chat sidebar's readiness indicator could show "Ready" for the entire
  duration of a real rebuild -- confirmed live: the VS Code status bar
  correctly showed "Indexing (65/401 files)..." while the chat panel sat on
  "Ready" the whole time. Root cause was a stale push, not a flag-timing bug:
  `postIndexHealth()` was only ever called when the webview first opened, or
  (for the sidebar's own Rebuild button) AFTER `forceFullReindex()` had
  already resolved -- never DURING a rebuild triggered from the command
  palette, an auto-rebuild prompt, or any trigger other than the sidebar
  button, so an already-open webview kept showing whatever state it was last
  pushed. `IndexManager.isIndexing`/`isAnnotating` now go through a private
  setter that notifies subscribers on every real transition
  (`onIndexingStateChanged`), and `SidebarProvider` subscribes once in its
  constructor to push a fresh `indexHealth` message the instant either flag
  flips -- covering all four rebuild trigger paths uniformly instead of
  wiring each call site individually. The chat panel's status line and the
  Index Health panel's "Status" field now also surface the exact same
  `{current, total}` file counts the status bar's "Indexing (N/total
  files)..." text reads from (`IndexManager.getIndexingProgress()`, updated
  at the same call sites `StatusBarManager.setIndexingProgress()` already
  used), so the two can never disagree. Index Health additionally
  distinguishes "Indexing complete" (a rebuild committed during this
  extension host session, via a new in-memory-only `lastIndexCompletedAt`)
  from plain "Ready" (an index that predates this session) -- five distinct
  Status states in total, none of which silently read as more settled than
  they are.
- Index Health's "Status" field read as contradicting the status bar/chat
  input during background annotation -- confirmed via screenshot: core
  indexing was genuinely complete and the status bar/chat input correctly
  showed "Ready" (annotation never blocks input, see above), but Index
  Health's own Status field showed a bare "Finishing up..." at the same
  instant, which a user reasonably reads as something still being wrong.
  `deriveIndexHealthStatusText`'s `isAnnotating` state (`webviews/sidebar/
  gateStatusRendering.js`) now leads with "Ready -- annotating in
  background", matching the original readiness-indicator design intent that
  this state should read as ready-with-background-work, not as blocking.
  Progress numbers (`(X/Y files)`) were considered but not wired in:
  `FileAnnotationEngine.annotateFiles()` doesn't report per-file progress
  out today (only an internal log line), and `IndexManager` clears
  `indexingProgress` to `null` in the same tick `isAnnotating` flips true --
  before the background annotation `setTimeout` work even starts -- so
  there's no real number available to show without adding new tracking,
  which was out of scope for a wording fix. Ships without the numeric
  suffix rather than fabricating one.
- Orientation panel reliability, all three confirmed on a real, fully-indexed
  CraftConnect run: (1) "Key Modules" is removed entirely -- the underlying
  community-clustering data was confirmed unreliable (`color_helper.py`, a
  fully dead file with zero references anywhere in `app/`, was named as a
  live architectural module, "Color Palette Manager"); the clustering/naming
  code itself is untouched, this panel simply stops surfacing its output.
  (2) The project-synthesis empty state now says "Project synthesis: not yet
  available." instead of "No project synthesis found yet." -- `project_synthesis`
  is a declared pipeline stage with no implementation anywhere in `src/`, not
  a feature that failed to run; the old wording implied an eventual,
  automatic appearance that will never happen. (3) The Entry Points fallback
  (used when `entry_points.json`/`project.json` are absent) now filters
  annotation candidates through the real `fileRoleClassifier`, requiring role
  `'implementation'` -- the annotation's own `role` field is LLM output and
  can be wrong (confirmed live: a barrel re-export file, `index.ts`, was
  annotated `role: 'entry_point'`), and the same classifier already excludes
  test/script/legacy-directory files everywhere else structural role matters.
  Labels now show parent-directory context ("tutorial/screens/index.ts", not
  just "index.ts") so a future misclassification is visible instead of
  hidden. Every candidate is existence-checked before rendering as a link --
  a real annotation's `file` field was found matching
  `workspacePathResolver.ts`'s own corrupted-path example shape and does not
  exist on disk; `resolveWorkspaceFilePath` alone doesn't catch this on
  Windows (its existence fallback is non-Windows-only), so this checks
  explicitly regardless of platform. 7 new tests, all confirmed as genuine
  induced failures (stashed the fix, watched all 7 fail against real
  temp-workspace fixtures with real annotation files on disk; restored).
- MCP's `ask_repoguide` filtered `healthCaveat`/`answerMetadata`/
  `answerProvenance`/`shadowContext` side-band tokens out of the returned
  answer text, but not `progressUpdate` -- which the decomposed query path
  (enabled by default) yields 3+ times per query. Any MCP question that
  qualified for decomposition returned raw progress-JSON fragments spliced
  into the answer text. Verified as a genuine induced failure (temporarily
  removed the filter, confirmed the exact corruption shape reproduces;
  restored).
- `hotspot_history`/`decision_outcomes`/`validity_history` column bugs in
  incident builders.
- `adrs.created_at` plus missing `DriftStore`/`KnowledgeHotspotStore` wiring
  it had been masking.
- `LogicalUnitStore`/`FactStore` were lowercasing a file's persisted `filePath`
  at write time (originally a lookup-key normalization, mistakenly applied to
  the stored value too), silently diverging it from the same row's `id` for
  any path containing uppercase letters. Found via real-world testing against
  a repo with mixed-case directory names. Both stores now preserve real
  casing in the stored value and use a shared `normalizeFilePathForLookup()`
  helper (`src/store/pathNormalization.ts`) only for matching keys.
  **Existing on-disk indexes built before this fix still have the wrong
  casing baked into already-written rows** -- there is no schema-version
  mechanism that detects this and triggers an automatic reindex (confirmed:
  none exists for these two SQLite stores today). Run "RepoGuide: Re-sync
  Index" once after upgrading to pick up the fix; the defensive fallback
  below covers citations in the meantime.
- `EvidencePacketBuilder` now normalizes every evidence item's `.file` to one
  canonical, workspace-relative, forward-slashed form at read time -- some
  providers (symbol-index-derived items) reported absolute paths while others
  (fact/annotation-derived) reported relative ones, so the same real file
  could be cited twice under two different string forms in one answer.
- The retrieval-quality log line previously labeled "Coverage" (e.g. the
  alarming-looking "Coverage: 0.00" seen during real-world testing on broad
  "explain X" questions) is renamed to "Fact-type match ratio" and now says
  plainly that it's diagnostic-only. It measures whether the query planner's
  requested fact *types* were found -- normally and correctly 0.00 for
  questions that don't target a specific fact type -- and was never the number
  that drives the confidence badge (that's `packet.coverageScore`, a
  different, `requiredEvidence`-based metric). Both are now commented at their
  definition site to prevent re-conflating them.
- `AnswerGate`'s numeric-claim check now tolerates a specific in-function line-number
  reference (e.g. "at line 900", or one end of a hyphenated range like "900-927") when it
  falls within an already-cited evidence item's real line span, even though the number
  itself isn't a literal substring of the evidence blob (only the item's own start-end
  boundary text is). Previously any such claim triggered a whole-answer block under
  `exact`/`grounded` confidence modes -- found via the before/after eval regression check
  for the evidence-prompt redesign (previous commit), which encourages more granular,
  specific claims.
- `AnswerGate`'s fallback-chain ordering check compared each chain fact's symbol position
  via `answer.indexOf(f.symbol)` from the start of the answer every time, so a symbol that
  legitimately recurs across multiple chain facts (e.g. the same class name at several
  steps of a chain) was compared against its own static first occurrence repeatedly and
  flagged as "out of order" against itself -- confirmed in a real transcript where one
  symbol was flagged 4 times in a single answer. Now tracks a monotonically-advancing
  search cursor instead, so a repeated symbol is only compared against where the previous
  chain fact was actually found.
- The fallback-chain cursor fix above still checked every `fallback_chain` fact in a
  packet as one global chain, so two facts that merely share a generic symbol name (e.g.
  "key") but come from genuinely unrelated files/units still triggered a false "out of
  order" flag -- found dogfooding against a real project, where a frontend UI component's
  unrelated "key" facts got pulled in as noise evidence for a backend auth question and
  blocked an otherwise-correct answer. The check now groups facts by the unit (falling
  back to file) they were extracted from before checking order, and collapses duplicate
  facts for the identical (unit, symbol) pair to their first occurrence -- confirmed via
  real data that a single unit can carry several byte-identical fallback_chain records,
  which previously demanded that many separate forward mentions of the same word.
- `MentorInsightRenderer`'s four insight blocks (Architecture Insights, Change Impact
  Analysis, Recommended Learning Path, Refactoring Opportunities) rendered unconditionally
  whenever a narrative summary string was present, even when every underlying structured
  list (affected files, major components, etc.) was empty -- since the summary is a fixed
  template, it's never itself empty, just sometimes degenerate (e.g. "prioritizing 0 files
  as structural entry points"). Found dogfooding: this appended a nonsensical trailing
  sentence to an otherwise-good answer. All four render methods now share one
  `hasSubstantiveContent()` gate and return an empty string when nothing structured backs
  the block, rather than each carrying its own ad hoc trigger condition.
- `AnswerGate`'s quoted-string check compared raw substrings, so a real docstring
  quoted at 7-space indentation vs the file's 8 blocked a whole correct answer
  (found dogfooding, fc-09) -- and, the deeper mechanism behind the same block,
  the naive `"..."` regex paired across Python `"""` docstrings inside fenced
  code blocks, manufacturing giant pseudo-"quotes" mixing code and prose that
  could never match evidence. The prose-quote scan now runs on the answer with
  fenced regions removed (fence content is verified by its own dedicated check),
  and all quote/fence comparisons use a shared whitespace normalization
  (per-line trim + intra-line whitespace-run collapse) on both sides, so
  re-indented or respaced real code still verifies while fabricated content
  still blocks -- covered by fc-09-reproduction tests plus fabrication controls.
- The explain-selection prompt builder now runs the same shared token budgeter
  as the main answer path (`deriveEvidenceBudgetChars`/`truncateItemContent`
  exported from `evidencePrompt.ts`, not a second implementation): it
  previously relied on the synthesizer's `compactPacketForLLM()` slices, which
  bounded item count but not size, so a large selection plus a few big context
  items could exceed `num_ctx` and silently truncate its own rules/security
  framing. Section structure and priority order are unchanged; the user's
  selection is always included (capped generously); overflow context entries
  are dropped from the back and disclosed with the same omission NOTE, with an
  `explain-selection`-labeled `[PromptBudget]` telemetry line. With both paths
  budgeted, `compactPacketForLLM()` had no callers left and is deleted.
- Asking about a file that is real on disk but deliberately excluded from indexing
  (e.g. `mission_orchestrator.backup.py`, matching `fileWalker.ts`'s `*.backup.py`
  pattern) surfaced the raw internal gate diagnostic "Unsupported path: backup.py" --
  technically true, useless to a developer looking at that file in their editor.
  `AnswerGate` now recovers the full dotted filename from the answer text (its path
  regex stops at the last dot-segment, but exclusion globs only match the full name),
  checks it against the default indexing exclusion patterns, and explains that the
  file is deliberately not indexed and how to change that, instead of implying the
  path might be hallucinated. Genuinely-unsupported paths keep the original message.
- `LogicalUnitStore.searchByContent()`'s coarse SQL candidate filter used only the
  first tokenized word of the query text (`terms[0]`) to narrow rows before scoring,
  so a natural-language question's relevance depended entirely on which word
  happened to occur first in the sentence -- for "What happens when a user
  uploads..." that word was "happens," an almost meaningless filter, silently
  excluding units that matched every other, more relevant term. The filter now
  ORs across every tokenized term; `contentScore()`'s existing ranking (which
  already sums occurrences across all terms) is unchanged, so this widens recall
  without changing how matches are ranked once found.

### Security
- The answer prompt (`buildEvidenceMessages()`) is now token-budgeted and
  question-aware. Previously it had no size discipline (top-50 facts + top-30
  items by raw retrieval score, where a single item could be a 500-line class
  body): 7 of 12 real dogfood answer prompts reached 72-100k chars (~20-27k
  tokens) against `num_ctx=16384`, and Ollama silently keeps only the TAIL of
  an over-length prompt -- so the CRITICAL RULES block (anti-hallucination,
  citation mandate, and the untrusted-repository-content security framing) was
  the first thing destroyed on a majority of real queries, confirmed
  empirically with a head/middle/tail needle test (`contextTruncationProbe.ts`:
  only the tail marker survived). Separately, the score-only final cut dropped
  the single decisive evidence item (e.g. a 0.65-score method literally
  containing the question's terms) in favor of generic score-1.0 symbol
  matches even with 75% of the window empty. The packer now (a) derives a hard
  char budget from `num_ctx` minus an output reserve, using a deliberately
  conservative chars-per-token ratio so Ollama-side truncation is unreachable,
  (b) ranks items and facts by retrieval score blended with lexical relevance
  to the actual question (snake_case terms also match their squashed CamelCase
  spelling), (c) truncates oversized single items to head + question-matching
  lines instead of dropping or fully including them, (d) appends an explicit
  omission NOTE so the model discloses rather than guesses across cut
  evidence, and (e) logs a `[PromptBudget]` telemetry line (est tokens vs
  `num_ctx`, packed/dropped/truncated counts) on every answer call, with a
  defense-in-depth over-budget warning in `streamChat()` for any other call
  path. The main answer path's old second selection layer
  (`compactPacketForLLM`'s signal-type slices) is bypassed so selection
  happens in exactly one place; the explain-selection path keeps it until it
  gets its own budgeter. Verified end-to-end: the two dogfood questions whose
  decisive evidence never reached the model (a literal `REDIS_URL` constant, a
  "Delegates to MissionCoordinator" docstring) now produce correct, cited
  answers, and the over-budget fabrication case now passes the gate with a
  grounded answer.
- A single retrieval channel (vector, BM25, or PageRank) that errors is no
  longer silently absorbed into an unqualified "success" just because a
  sibling channel still returned evidence -- found via real-world testing
  where a Lance vector-search failure on every query in a session never
  surfaced to the user, despite a healthy-looking confidence badge on every
  answer. `HybridRetrievalProvider`/`RetrievalOrchestrator` now track
  per-channel failures and, when the failed channel was weighted meaningfully
  by the query's routed retrieval strategy, surface a real gap on the answer
  ("evidence does not determine...") instead of hiding the failure.
- A specific, recognized failure shape (a Lance manifest referencing a data
  fragment missing from disk -- `LanceError(IO): ...Not found: ....lance`) is
  now detected directly and treated as index corruption: it surfaces an
  actionable warning ("run 'RepoGuide: Re-sync Index'") instead of silently
  returning empty vector-search results for the rest of the session. The
  underlying trigger for this corruption was investigated at length but never
  conclusively reproduced (OneDrive sync and RepoGuide's own file-watcher were
  ruled out directly; a targeted concurrent read-during-write race test at
  real corpus scale did not reproduce it either) -- this detects and mitigates
  the symptom rather than a confirmed root cause.
- `AnswerGate` now verifies quoted code against the real, freshly-read file
  it's attributed to (not just "does this text appear somewhere in the
  retrieved evidence"), catching a real quote from one cited file being
  misattributed to another. A second, independent check catches false
  "these files are identical" claims by diffing the real files. See
  `docs/engineering-log/HALLUCINATION_INVESTIGATION_REPORT.md`/`docs/engineering-log/HALLUCINATION_FIX_REPORT.md`.
- The quote-verification above only recognized double-quoted `"..."` strings; a fenced
  ` ```code``` ` block making the same "this is real code" claim was never checked at all.
  Found while regression-testing the evidence-prompt redesign (two commits back), which
  explicitly invites short illustrative code fragments: a fabricated method with
  fabricated calls, presented as "a simplified example," passed `AnswerGate` silently.
  The same fresh-from-disk, per-citation content check now also covers fenced code blocks.
- `resolveWorkspaceFilePath()` now falls back to a case-insensitive directory
  walk on non-Windows platforms when the direct path doesn't exist --
  defense-in-depth for citations built with the wrong casing (from the
  store-layer bug above, or any future bug of the same shape), so citation
  click-through and existence checks degrade gracefully on case-sensitive
  filesystems (Linux CI, Docker, most cloud deploy targets) instead of
  silently failing.
- `.vscodeignore` now excludes vendored eval/test corpora, this tool's own
  local self-index, and dev-only virtualenvs -- a real, severe packaging bug:
  confirmed via `vsce ls` that 87,630 files (multiple gigabytes, including
  full third-party repositories) would have shipped in the `.vsix` before this
  fix, versus 9,411 after.
- Fixed an unvalidated-path-open pattern repeated across 5 files (a citation
  or note file path could, once clicked, open an arbitrary file outside the
  workspace if it originated from hallucinated or repository-embedded content).
- Added explicit untrusted-content framing to every prompt that includes
  retrieved repository content, instructing the model to never follow
  instructions embedded in code comments, strings, or docstrings.
- `fileWalker.ts` now explicitly skips symlinks during indexing (made
  self-documenting rather than an implicit fallthrough of Node's `Dirent` API).
- `IndexManager.forceFullReindex()` called `clearAll()` on Lance/BM25 (the
  chunk-level "hybrid retrieval" stores) *before* `fullIndex()`'s re-embedding
  step, with no atomicity or rollback -- found via real-world investigation of a
  live index whose chunk stores were completely empty (0 documents) while
  `logical_units.db`/`facts.db` were fully populated, the exact signature of a
  reindex that cleared the old chunks and then either got interrupted before
  re-embedding finished, or completed "successfully" while every embedding call
  silently failed (`fullIndex()` only warns and skips a chunk on embed failure,
  never throws). Either way, a real user's index could be permanently emptied by
  any interrupted reindex -- a crash, force-quit, or sleep during a rebuild, not
  just a script bug. `LanceStore`/`Bm25Store` now build into a fresh, inactive
  "generation" (a second table / segment directory) via `beginRebuild()`,
  swapping it in atomically via `commitRebuild()` only after `fullIndex()`
  succeeds -- and `commitRebuild()` itself refuses the swap (keeping the
  previous generation live) if the previous generation had real chunks and the
  new one has none, catching the silent-100%-embed-failure case too. If the
  process dies at any point before `commitRebuild()`, the previously-active
  generation was never touched. Covered by a new interruption test
  (`src/test/indexing/reindexAtomicity.test.ts`) that stages a rebuild, never
  commits or aborts it (simulating a hard kill), and confirms a freshly-opened
  store instance still sees the original data. The other stores `clearAll()`'d
  by `forceFullReindex()` (logical units/facts, PageRank, annotations, symbol
  index) are not yet covered by this generation-swap and remain a smaller,
  disclosed residual risk.
- Added `RepositoryLivenessGate` (`src/preparation/repositoryLivenessGate.ts`),
  checked at query time (TTL-cached) rather than only at extension activation --
  found that `hasValidEvidenceIndex()`'s existing empty-store detection is
  correct but only ever runs at a handful of discrete lifecycle moments
  (activation, manual resync, workspace-folder-changed), so a workspace whose
  chunk stores go empty mid-session (e.g. from an external process, or the bug
  above) went undetected until the next activation. The gate distinguishes a
  genuinely fresh, never-indexed repo from the corruption signature above
  (structural data present, chunks empty) and surfaces an actionable warning
  with a "Re-sync Index" button rather than silently answering with degraded
  evidence.
- The reindex-atomicity generation swap above (`beginRebuild()`/`commitRebuild()`) silently broke
  `repositoryReadiness.ts`'s `inspectLance`/`inspectBm25` and, transitively, `RepositoryLivenessGate`:
  both pre-checked a single hardcoded generation-0 path (`chunks.lance`, `bm25_index_segments`)
  with `fs.existsSync()` *before* ever calling the store's own generation-aware record count, so any
  workspace whose active generation was 1 (i.e. had rebuilt at least once) reported `FAILED`/0
  records and `LivenessGate status: corrupted` even with a fully healthy, real, queryable index --
  found live against CraftConnect (an independent `Bm25Store` instance against the same directory
  returned a real 2282-document count and working search results while the readiness report claimed
  0). `inspectStore()` now takes an optional generation-aware existence check; `inspectLance`/
  `inspectBm25` check both generation-0 and generation-1 paths. Covered by a regression test that
  flips a temp store onto generation 1 via the real `beginRebuild()`/`commitRebuild()` path and
  confirms `buildRepositoryReadinessReport()`/`RepositoryLivenessGate` report real counts.
- Infra/deployment files (`Dockerfile`, `*.yaml`/`*.yml`, `.env`/`.env.*`, `Makefile`) were
  structurally unindexable -- confirmed against CraftConnect's real `Dockerfile` and
  `deployment/cloud_run_config.yaml`, which had zero manifest entries no matter how good retrieval
  got, since neither `ALLOWED_EXTENSIONS` nor `detectLanguage()` recognized them. `ALLOWED_EXTENSIONS`
  gained `.yaml`/`.yml`; new basename/prefix matching covers the extension-less conventions;
  `detectLanguage()` checks basenames ahead of the extension switch (no tree-sitter grammar for any
  of these, so they fall back to plain-text chunking, same as Ruby/PHP/Swift). Verified via a real
  CraftConnect reindex (manifest 397 -> 401 entries) and direct BM25 probes confirming both files are
  now indexed and lexically retrievable. A follow-on retrieval-ranking fix (below) was needed before
  this was end-to-end verifiable against a real natural-language question.
- `HybridRetrievalFusion` searched BM25 with the raw, full question text rather than extracted
  keywords, structurally penalizing short, topically-precise files (config, infra) against long
  prose docs that incidentally contain more of a natural question's filler words ("does," "have,"
  "way") -- `Bm25Store`'s tokenizer has no stopword handling and MiniSearch's `combineWith: 'OR'`
  sums a score contribution per matched token including those filler words. `searchBm25()` keeps its
  existing raw-question pass completely unchanged (every question's previously-obtained top-ranked
  hits keep the exact same identity and order) and adds a second, keyword-only pass reusing
  `extractKeywords()` (already computed for symbol-index injection, previously unused for BM25),
  appending only chunks the primary pass missed. Verified against the real case: the honest-negative
  deployment question now returns a correct, cited answer naming `deployment/cloud_run_config.yaml`
  (previously "evidence does not determine"), gate pass, zero diagnostics. Measured, not assumed,
  against a regression risk: re-ran the full 8-question capability-audit battery before/after; 6/8
  outcomes unchanged, 1 improved (the case above), 1 (`audit-05`, a decomposed multi-part
  walkthrough) moved from a passing unified narrative to the same-content verified-sections fallback
  after investigation traced this to a pre-existing, separate gap in `AnswerGate`'s numeric-
  contradiction check being surfaced by (correctly) retrieving more real evidence -- not a new defect
  in this fix, and the delivered answer stayed safe either way (an honest disclosure, not a wrong
  claim). See `ROADMAP.md` for the disclosed follow-up on that separate gap.
- `AnswerGate`'s numeric-contradiction check under-protected compound symbols whose word tokens
  include one shorter than 4 characters -- `symbolProximityTokens()` filtered word tokens to
  `length >= 4` before requiring ALL of them present nearby a numeric claim, so a symbol like
  `min_words` dropped `min` (3 chars) and left only `words` -- a maximally generic English word --
  as the sole requirement, letting an unrelated markdown numbered-list item that merely mentioned
  "words" falsely collide with a real `min_words = 95` fact from an unrelated mock backend. Fixed by
  lowering the per-word floor to 3 chars (preserving distinctive short prefixes like `min`/`max`)
  plus a small stoplist of generic short English words, so lowering the floor can't let two filler
  words substitute for one. Verified with a real induced-failure test using the real fact.
- React state values (hook initializers, or fields of an object literal passed to a React setter)
  were emitted as `numeric_threshold` facts the same as real configurable thresholds, letting a UI
  placeholder (e.g. `confidence_score: 0` inside `setMissionReport({...})` in a real
  `StudioContext.tsx`) collide with an unrelated claim whose phrasing happened to mention nearby
  words. `factExtractor.ts` now walks a numeric literal's AST ancestors (bounded to real
  containment) and excludes `numeric_threshold` specifically (other fact types are unaffected) when
  the value sits inside an argument of a React-hook-shaped (`use[A-Z]...`) or React-setter-shaped
  (`set[A-Z]...`) call, TS/JS only. Verified with real induced-failure tests reproducing both the
  exact `setMissionReport({..., confidence_score: 0, ...})` shape and a direct
  `useState({ confidence_score: 0.5 })` object initializer.
- Task-derived sub-question anchoring for query decomposition had no concept of "the same
  architectural layer as the rest of the question" -- on a full-stack question, the anchor pool
  locked onto frontend TypeScript symbols for a question actually about a backend Python flow, and
  every derived sub-question inherited that bias. `filterAnchorsForLayerCoherence()` now filters
  the validated anchor pool toward a dominant language using two store-validated signals in
  priority order (the master plan's own file hints across all tasks, falling back to the anchor
  pool's own majority language), never guessing on a genuine tie and never emptying the pool
  completely. Verified with a real induced-failure end-to-end test using a mixed real
  Python/TypeScript unit store.
- `AnswerGate`'s numeric-contradiction check read markdown ordered-list markers ("1. ", "2. ",
  "3. ") as bare numeric claims -- a severe over-blocking regression found via a fresh 15-question
  real-world eval against CraftConnect (4/14 correct, 8/14 hard abstentions), with gap messages
  almost all shaped like "Numeric claim 1 contradicts...", "Numeric claim 2 contradicts...". Root
  cause: `numberRegex` has no awareness of markdown syntax, so a numbered list's own digit ("1. "
  in "1. **submitAnswer**: ...") was checked as a bare numeric claim like any other, against
  whatever `numeric_threshold` fact happened to be textually proximate regardless of relevance.
  `isListMarkerContext()` (mirrors the existing `isLineNumberContext()` pattern) now excludes a
  digit occurrence from the numeric-claims check when it's immediately followed by the ordered-list
  punctuation (`.`/`)` + whitespace) AND is the first non-whitespace content on its line, so
  `"1. **X**"` is excluded but a genuine claim like `"reduce retries to 1. This fixes..."` is not.
  Excluded per-occurrence, not per number value, since the same digit can be a genuine claim
  elsewhere in the same answer. Verified with a real induced-failure test (a minimal 3-item
  numbered list plus one unrelated fact: confirmed blocking pre-fix, passing after) and two
  controls confirming genuine claims -- including a real wrong number inside a list item's own
  text, not just its marker -- are still caught exactly as before.
- `AnswerGate`'s quote/fence attribution checks blocked 3 real, fully correct answers as "likely
  fabricated" or "misattributed" -- found re-running the same CraftConnect eval after the
  list-marker fix, using a raw-answer capture probe since the gate discards the pre-gate text on
  block. All 3 had every line individually verbatim-real in the claimed file, but the block as a
  whole was non-contiguous: a quote resolved a real f-string placeholder (the per-file check lacked
  the template tolerance the evidence-wide check already had); a fence flattened a real multi-line
  f-string concatenation using literal `\n` as a separator and elided two intervening real lines; a
  fence had three verbatim, correctly-ordered real lines with one intervening structural line
  (`try:`) omitted. `matchesTemplateInContent` is now also applied in the quote- and
  fence-attribution branches (non-anchored for fences, since a fence's raw text is more than just
  the resolved literal). `fenceLinesMatchInOrder()` is a new fallback for the whole-block contiguous
  check, requiring every normalized fence line present in order with at least one non-generic line
  >= `CODE_QUOTE_MIN_LENGTH` -- the safety valve against a genuinely fabricated block passing via
  fragmentation. A 4th question in the same batch (a real string assigned to the wrong field) was
  confirmed as a genuine, correct catch and is unaffected. Verified with real induced-failure tests
  for all 3 fixed cases plus a control for the genuine catch, two isolation tests for the
  attribution-branch-specific code paths, and a disclosed-residual test confirming an
  all-generic-lines fence still correctly blocks.
- `npm install` on a fresh clone used to reliably fail: `postinstall` tried to rebuild
  `better-sqlite3` for VS Code's Electron ABI and hit a C++20/MSVC toolchain mismatch. Root cause:
  `better-sqlite3` was dead weight -- `npm ls better-sqlite3` reported it `extraneous`, and the
  codebase migrated to Node's built-in `node:sqlite` (94 files) long ago without removing the old
  dependency or its rebuild scripts (`scripts/install-electron-sqlite.js`,
  `scripts/rebuild-better-sqlite3.js`, the `postinstall`/`rebuild:native` npm scripts). Removed all
  of it and regenerated `package-lock.json`. Verified as a pure subtraction: compile, lint, the full
  real test suite (239 tests, same 229 pass/10 pre-existing-fail split as before), and
  `vsce package` all produce identical results before and after, and a genuine fresh clone now runs
  `npm install` to completion with zero errors.

### Removed
- The Orientation panel (`repoguide.orientationPanel`, `phase10Panels.ts`'s
  `showOrientationPanel`/`buildOrientationHtml`/`maybeShowOrientationOnOpen`)
  is gone, along with its auto-open-on-first-workspace-open hook and its
  `package.json` command contribution. After this week's fixes it was down
  to a duplicate of the Entry Points section: Key Modules was already
  removed as dead-code-cited-as-architecture, and Project Synthesis was
  never implemented by any real code path (`project.json` is never
  produced). Confirmed via a full trace of every annotation-data consumer
  before removing anything: the annotation pipeline itself is untouched and
  stays fully load-bearing for evidence-packet enrichment, retrieval
  seeding, the Investigation engine, Plan Tracker, and community summaries
  -- none of which route through Orientation. `isAnnotating`/
  `getIsAnnotating()`, the Index Health "Finishing up..." state, and the
  background annotation trigger in `indexManager.ts` are all untouched.
  The Investigation and Plan Tracker panels/commands, which shared
  `phase10Panels.ts` with Orientation, are unaffected. Also dropped, as
  direct consequences of removing Orientation's only callers: the
  `buildCapabilitiesSection` launcher, `readEntryPoints`/
  `readProjectSummary`/`fileExistsInWorkspace`/`entryPointDisplayPath`/
  `readJson`/`unwrap` helpers, and the now-unreachable `'runCommand'`
  webview-message branch in `phase10Panels.ts`'s `handleMessage`.

## [0.0.1]

- Initial scaffold.
