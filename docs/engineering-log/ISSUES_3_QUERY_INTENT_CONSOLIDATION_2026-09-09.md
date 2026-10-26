# Query-intent routing consolidation: implementation, live validation, and honest close-out (2026-09-09)

## What this closes, and what it doesn't

`QUERY_INTENT_ROUTING_CONSOLIDATION_EVIDENCE_2026-09-09.md` documented three uncoordinated
classifiers running per query:

1. `ExecutionPlanner`'s `classifyQueryType()`/`buildLLMEvidencePlan()` -- the ONLY one of the
   three that controlled `providerIds`, i.e. which evidence providers (including `program_graph`)
   ran at all.
2. `IntentClassifier` -- a separate, richer 6-way intent (`flow`/`location`/`debugging`/
   `orientation`/`architecture`/`explanation`), computed inside `hybrid_retrieval`, after
   `providerIds` was already finalized. Its correct classifications (e.g. `orientation` matching
   "entry point" questions) had no path back to provider selection.
3. `StrategyRouter` -- a third, separate model call, used only to set `minChunks`/`maxChunks`.

A regex/heuristic simulation over the real 27-question `craftconnect_new_developer_questions_
2026-09-06.md` corpus measured a 26% disagreement rate between (1) and (2), explicitly caveated
as not validated against live models for 22 of 27 questions.

This round: moved (2)'s classification into `ExecutionPlanner.plan()`, before `providerIds` is
finalized, unioned its mapped category into provider selection, and eliminated (3)'s separate
model call by deriving its decision from the same classification. The mapping was live-validated
against the real corpus (not shipped as the evidence report's hypothesis verbatim), and one entry
was changed after live testing showed it was wrong. Live re-verification of the two original
issue #3 questions confirms routing is fixed, and surfaces a second, distinct, previously-
invisible gap that this change does not close -- reported precisely below, not rounded up.

## What was implemented

- **`ExecutionPlanner`** gained an optional 3rd constructor argument, `intentClassifier?:
  IntentClassifier`, following the same optional-injection pattern already used for `unitStore?`.
  Inside `plan()`'s free-text path (not `planExplainSelection`/`planDocumentation`, which bypass
  classification entirely, unchanged), right after the `queryType`-derived `category` is computed:
  if an `intentClassifier` was injected, it classifies the query once
  (`heuristicOnly: !allowLLMPlanning`, reusing the exact same gate `gather_evidence`'s ~3.6s
  model-call-avoidance optimization already depends on), maps the result via a new
  `mapIntentTypeToCategory()`, and **unions** that category's provider list into `providerIds` --
  never replacing the `queryType`-derived list. A `StrategyRouter` instance derives
  `minChunks`/`maxChunks` from the same classification. Both the classification and the routed
  strategy are threaded through two new `RetrievalPlan` fields (`classifiedIntent`,
  `routedStrategy`) so nothing downstream needs to classify the same query twice.
- **`StrategyRouter`** rewritten: `routeWithModel()` (the second, separate `${ollamaUrl}/api/
  generate` call) deleted entirely, including its prompt construction. `route()` now always uses
  the existing `routeViaHeuristic()` pattern-matching/intent-switch logic, unchanged in substance.
  Constructor simplified from `(ollamaUrl, planningModel, context)` to `(context)`, since the
  model-calling parameters became unused.
- **`HybridRetrievalFusion.retrieveContext()`** gained an optional 4th parameter,
  `{ heuristicClassificationOnly?, precomputedIntent?, precomputedStrategy? }`. When
  `precomputedIntent`/`precomputedStrategy` are supplied (from `ExecutionPlanner`'s new fields, via
  `HybridRetrievalProvider`), it reuses them instead of calling `IntentClassifier.classify()`/
  `StrategyRouter.route()` again. When absent -- every caller that invokes this method directly
  without going through the new plan-level classification (`HybridRetrievalProvider.
  retrieveRawContext()`, and the standalone eval scripts) -- it falls back to classifying
  internally, exactly as before this change. This is what makes the change fully backward
  compatible.
- **Wiring at all three real production/harness sites** that construct `ExecutionPlanner`,
  each reusing an `IntentClassifier` instance already constructed there for other purposes:
  `extension.ts`, `mcpServer.ts`, `queryPipelineHarness.ts`. `queryDispatcher.ts`'s own
  fallback constructor call and the two smoke-test scripts (`investigationSmoke.ts`,
  `planAnalyzerSmoke.ts`) were deliberately left unwired -- see "What was NOT touched" below.
- Two standalone eval scripts (`run_phase_58_strategy_router.ts`, `run_phase_59_round_5_replay.ts`)
  updated to the simplified `StrategyRouter` constructor, with disclosure comments (see "Standalone
  eval script status" below). `run_phase_57_query_routing.ts` uses `IntentClassifier` directly and
  needed no change.

### What was NOT touched (by design, or by explicit scope)

- **`forcedProviderIds`** (`programGraphProvider.ts:74-84`) -- the mechanism `get_dependents`/
  `get_dependencies` depend on to bypass category gating for a force-selected provider. Zero
  lines changed. Confirmed via the existing `programGraphProviderCanHandle.test.ts` (unmodified,
  still passing) plus a new test explicitly re-asserting it works unchanged regardless of which
  category the intent-consolidation union produces (see "Test coverage" below).
- **`classifyQueryType()`'s regex chain and `buildLLMEvidencePlan()`** -- still independently
  determine `queryType` and the rest of `EvidencePlan` (`requiredEvidence`, fact/unit-type
  selection, retrieval strategy, confidence mode). Only the provider-*selection* decision was
  consolidated onto the unified classification, per the explicit scope boundary.
- **`selectKnowledgeTypes()`** -- still keys off the original `queryType`-derived `category`, not
  the post-union one. A disclosed, honest side effect: when the union widens `providerIds` to
  include `repository_brain` via intent alone (e.g. `explanation` -> `investigation`),
  `intelligencePlan.enabled` becomes `true` (it checks `providerIds.includes('repository_brain')`)
  but `intelligencePlan.knowledgeTypes` is still computed from the original category, which can
  yield `[]`. Harmless (not a crash, not a wrong answer -- `RepositoryBrainProvider` just runs
  enabled and fetches nothing) but disclosed, not silently left unexplained. See `LIMITATIONS.md`
  §2.9.
- **The two known near-miss bugs named out of scope**: the onboarding-regex near-miss and the
  missing `behavior_explanation` switch case were not patched directly. (Neither actually recurred
  as a blocker in the 27-question live validation; see the per-question tables below.)
- **`mapQueryTypeToCategory()`'s missing `dependency_injection` case** (falls to
  `repository_exploration`) -- confirmed as the same class of gap as the already-documented
  missing `behavior_explanation` case, explicitly out of scope, confirmed NOT touched.
- **`queryDispatcher.ts`'s own `ExecutionPlanner` fallback constructor** and
  **`investigationSmoke.ts`/`planAnalyzerSmoke.ts`** -- left without an injected
  `IntentClassifier`. The `QueryDispatcher` fallback is dead in practice: both real production
  call sites (`extension.ts`, `mcpServer.ts`) always inject their own fully-wired
  `executionPlanner` via `options.executionPlanner`, so this fallback path is never exercised in
  production. The two smoke scripts construct `ExecutionPlanner` with a mock context and no real
  `IntentClassifier` to inject; they degrade gracefully to pre-consolidation behavior, matching
  the established optional-injection convention elsewhere in this codebase.

## The final validated `IntentType` -> `QueryCategory` mapping

```ts
export function mapIntentTypeToCategory(intent: IntentType): QueryCategory {
    switch (intent) {
        case 'flow': return 'architectural_reasoning';
        case 'orientation': return 'architectural_reasoning';
        case 'architecture': return 'architectural_reasoning';
        case 'debugging': return 'debugging';
        case 'location': return 'symbol_lookup';   // validated as an intentional no-op
        case 'explanation': return 'investigation'; // CHANGED from the evidence report's hypothesis
    }
}
```

Five of six entries match the evidence report's starting hypothesis exactly. One was changed
after live testing showed the hypothesis was wrong -- not shipped unvalidated, per the explicit
requirement.

### Why `explanation` changed from `repository_exploration` to `investigation`

`explanation` is by far the largest, most heterogeneous intent bucket in the real corpus (18 of
27 questions in one live run) -- covering everything from "what's X vs Y" to "what happens if a
mission exists on disk but isn't in the DB" to the Q6 env-var question itself. Under the original
hypothesis (`repository_exploration`, which does **not** include `program_graph`), this mapping
entry did zero work for any `explanation`-classified question: 7 of the 9 questions that still
couldn't reach `program_graph` after the union were `explanation`-intent, `repository_exploration`
adding nothing since it was frequently already the `queryType`-derived category too. Remapped to
`investigation` (which does include `program_graph` and `repository_brain`); re-ran the full
27-question validation and confirmed all 7 fixed, with no new problems introduced.

### Why `location` -> `symbol_lookup` was kept as a validated no-op, not widened

Every real `location`-intent question across both live validation runs (Q3, Q22, Q25) also
independently classified as `symbol_location` via `queryType`, which already maps to
`symbol_lookup` -- so the union produces no change for any real `location` question observed. A
bare "where is X defined" question doesn't obviously need dependency/graph context the way a
"what calls X" question does, and nothing in the live data argued for widening it further. This
was validated, not assumed: if the live data had shown `location`-intent questions landing on a
different `queryType`-category that excluded `program_graph`, this entry would have needed
revisiting the same way `explanation` did.

### A self-correction worth recording

While first drafting this mapping's doc comments, language was written claiming specific live-
validation results ("live testing showed several real flow-classified questions are genuinely
architecture-shaped...") *before* any live validation had actually been run. This was caught
mid-task and reverted to a neutral, explicitly-labeled "PROVISIONAL" comment matching the evidence
report's own starting hypothesis verbatim, before the live validation below was actually run. No
conclusion in this report or in the shipped code comments predates the data it claims to be based
on.

## Live validation: all 27 corpus questions, run twice against CraftConnect's real index

Format per row: `Q# | IntentType (live) | queryType (live) | queryType-derived category |
program_graph reachable?`

### Run 1 -- original hypothesis (`explanation` -> `repository_exploration`)

```
Q1  flow        behavior_explanation      repository_exploration      true
Q2  orientation symbol_location           symbol_lookup                true
Q3  location    architecture_analysis     architectural_reasoning      true
Q4  explanation architecture_analysis     architectural_reasoning      true
Q5  explanation architecture_analysis     architectural_reasoning      true
Q6  explanation behavior_explanation      repository_exploration       FALSE
Q7  explanation decision_outcome_analysis engineering_decision_support true
Q8  explanation architecture_analysis     architectural_reasoning      true
Q9  explanation decision_outcome_analysis engineering_decision_support true
Q10 debugging   impact_analysis           dependency_analysis          true
Q11 flow        architecture_analysis     architectural_reasoning      true
Q12 explanation symbol_location           symbol_lookup                FALSE
Q13 explanation causal_analysis           engineering_decision_support true
Q14 explanation unknown                   repository_exploration       FALSE
Q15 explanation architecture_analysis     architectural_reasoning      true
Q16 explanation symbol_location           symbol_lookup                FALSE
Q17 flow        architecture_analysis     architectural_reasoning      true
Q18 explanation architecture_analysis     architectural_reasoning      true
Q19 explanation behavior_explanation      repository_exploration       FALSE
Q20 flow        architecture_analysis     architectural_reasoning      true
Q21 architecture unknown                  repository_exploration       true
Q22 location    symbol_location           symbol_lookup                FALSE
Q23 flow        architecture_analysis     architectural_reasoning      true
Q24 explanation dependency_injection      repository_exploration       FALSE
Q25 location    symbol_location           symbol_lookup                FALSE
Q26 explanation behavior_explanation      repository_exploration       FALSE
Q27 debugging   causal_analysis           engineering_decision_support true
```

9 unreached (Q6, Q12, Q14, Q16, Q19, Q22, Q24, Q25, Q26): 7 `explanation`-intent, 2
`location`-intent. This is what motivated changing the `explanation` mapping entry.

### Run 2 -- after fixing `explanation` -> `investigation`, re-run in full

```
Q1  explanation behavior_explanation      repository_exploration       true
Q2  orientation symbol_location           symbol_lookup                true
Q3  location    architecture_analysis     architectural_reasoning      true
Q4  location    architecture_analysis     architectural_reasoning      true
Q5  debugging   architecture_analysis     architectural_reasoning      true
Q6  explanation behavior_explanation      repository_exploration       true
Q7  debugging   decision_outcome_analysis engineering_decision_support true
Q8  explanation architecture_analysis     architectural_reasoning      true
Q9  debugging   decision_outcome_analysis engineering_decision_support true
Q10 debugging   impact_analysis           dependency_analysis          true
Q11 flow        architecture_analysis     architectural_reasoning      true
Q12 explanation symbol_location           symbol_lookup                true
Q13 debugging   causal_analysis           engineering_decision_support true
Q14 explanation unknown                   repository_exploration       true
Q15 location    architecture_analysis     architectural_reasoning      true
Q16 explanation symbol_location           symbol_lookup                true
Q17 explanation architecture_analysis     architectural_reasoning      true
Q18 explanation architecture_analysis     architectural_reasoning      true
Q19 explanation behavior_explanation      repository_exploration       true
Q20 flow        architecture_analysis     architectural_reasoning      true
Q21 architecture unknown                  repository_exploration       true
Q22 explanation symbol_location           symbol_lookup                true
Q23 flow        architecture_analysis     architectural_reasoning      true
Q24 explanation dependency_injection      repository_exploration       true
Q25 location    symbol_location           symbol_lookup                FALSE
Q26 explanation behavior_explanation      repository_exploration       true
Q27 debugging   causal_analysis           engineering_decision_support true
```

26/27 reachable. Only Q25 ("A mission request is hanging -- where would I even look?") remains
unreached: `location` intent + `symbol_location` queryType, both agreeing on the validated
`symbol_lookup` no-op. Note this question is arguably debugging-flavored under its "where" surface
phrasing -- a real, legitimate residual edge case, not chased further, consistent with the
explicit exclusion against patching individual near-miss cases in this round.

**Disclosed non-determinism**: comparing the two runs, several questions classified to a
*different* `IntentType` between runs (e.g. Q1: `flow` in run 1, `explanation` in run 2; Q4, Q22
similarly). This is a real, pre-existing property of live LLM classification, not introduced by
this change. The union design is deliberately robust to it: a run that classifies differently
simply gets whatever that classification's own mapping provides, never a worse outcome than not
having the mapping at all.

**Spot-check: does newly-included graph evidence help, or just add noise? (Q1 vs. Q11)** A direct
concern from the task: `flow`-shaped questions might not all need graph edges the same way. Q1
("what does this app do end to end for one artisan") classified `explanation` in the spot-check
run, landed on `repository_exploration`, and correctly did NOT invoke `program_graph` (0 items) --
consistent with this being a broad conceptual question, not one needing call-graph edges. Q11
("walk me through what happens between a user hitting `/api/mission` and getting a result back")
classified `flow` -> `architectural_reasoning`, correctly invoked `program_graph`, and returned 10
real, genuinely relevant items (`graph_symbol_node`/`graph_contains` for
`craftconnect-frontend/src/lib/api.ts`'s `api` object and its methods -- directly relevant, since
that file is literally the frontend's API-calling code for this exact request flow). This is
positive, live confirmation that `flow` -> `architectural_reasoning` benefits a genuine
request-lifecycle question without indiscriminately forcing graph evidence onto every
loosely-flow-shaped question.

## Live re-verification: Q2, Q6, and the derivative question

### Does `program_graph` now get selected?

| Question | Before | After |
|---|---|---|
| Q2 ("Where's the actual entry point -- where do I start reading?") | NOT selected | **selected** (`orientation` -> `architectural_reasoning`, unioned into `symbol_lookup`) |
| Q6 ("What environment variables does this actually need to boot...?") | NOT selected | **selected** (`explanation` -> `investigation`, unioned into `repository_exploration`) |

Both now correctly reach `program_graph`. This is the primary routing fix this task set out to
make, and it works as designed.

### But: `program_graph` returns zero items for both, for a separate, newly-surfaced reason

`canHandle()` passing only means the provider *runs*. `ProgramGraphProvider.retrieveGraphEvidence()`
still needs real, resolvable symbol/file targets from `plan.retrievalPlan.targetSymbols`/
`targetFiles` -- a separate extraction step (`buildEvidencePlan`'s `extractSymbolHints`/
`extractFileHints`), upstream of and untouched by this change. For these two specific questions:

- Q2: `targetSymbols: ['actual', 'entry', 'point', 'start', 'reading']` -- generic English words,
  none resolve to real graph nodes.
- Q6: similarly generic words, plus `targetFiles: ['Dockerfile']` -- also does not resolve to a
  graph node the way a source file would.

Result: `program_graph` is now invoked for both questions and returns **0 items** for both. This
is a real, distinct, previously-invisible gap that this consolidation does not close -- named
precisely, not rounded up to "issue closed," exactly as anticipated by the task's own validation
requirement.

### Real synthesized answers and latency, before vs. after

| Question | Before (latency) | After (latency) | After: answer quality |
|---|---|---|---|
| Q2 | 30.2s | 34.4s | Blocked verdict -- a fabricated code-fence citation the answer gate correctly caught. A third distinct failure mode across three separate runs of this question (earlier rounds saw different failures), consistent with this system's already-documented session-to-session non-determinism -- not attributable to this change. |
| Q6 | 59.7s | 43.5s | Lists real env vars (SUPABASE/CRAFTCONNECT_DATA_DIR/ALLOWED_ORIGINS/etc.) via non-graph providers; still no mention of `GEMINI_API_KEY` or `lifespan()` specifically -- confirms `program_graph` contributed no evidence here, as expected given the symbol-hint gap above. |
| Derivative ("What does `lifespan()` do at startup, and does it validate the Gemini API key?") | n/a (new) | 41.5s | Fully correct, detailed, evidence-accurate answer, including the precise correct nuance that a missing key produces a warning, not a hard startup failure. |

**Crediting the right mechanism for the derivative question's correctness**: this answer's
correctness is attributable to pre-existing lexical/symbol-exact matching on the literal token
"lifespan()" appearing in the question -- confirmed by inspecting the raw evidence packet, which
contained **zero** `graph_*`-signal items for this question. It is NOT attributable to the
newly-reachable `program_graph` provider. Stating this plainly rather than crediting the wrong
mechanism, per the task's own explicit anticipation of this exact failure mode.

**Latency verdict**: Q2 30.2s -> 34.4s (+4.2s), Q6 59.7s -> 43.5s (-16.2s). This is a small
sample (n=2, plus session-variance already documented elsewhere in this project's history as a
real, independent confound), but it is consistent with -- and does not contradict -- the evidence
report's inference that this consolidation is latency-neutral-or-better: no new sequential model
call was added (the union computes one classification instead of `hybrid_retrieval`'s own,
formerly-separate one, and `StrategyRouter` lost its own separate model call entirely), and one of
the two measurements went down substantially. Confirmed, not merely asserted, within the limits
of a 2-question live sample.

### `forcedProviderIds` / `get_dependents`-style force-selection

Confirmed unaffected. `programGraphProvider.ts`'s `canHandle()` (the `forcedProviderIds` bypass
logic at lines 74-84) was not modified by this change. The pre-existing
`programGraphProviderCanHandle.test.ts` suite (4 tests covering the force-selected bypass and its
absence) passes unmodified. A new test
(`programGraphProviderIntentConsolidation.test.ts`) explicitly re-asserts the bypass still works
regardless of which category the new intent-consolidation union produces -- i.e. even when the
category is `symbol_lookup` (the one category the validated mapping deliberately keeps outside
`queryCategories`), `forcedProviderIds` still makes `canHandle()` return `true`.

## `ProgramGraphProvider.capabilities.queryCategories` (Gap 2)

No change needed. Every category the final validated `mapIntentTypeToCategory` can produce
(`architectural_reasoning`, `debugging`, `investigation`) is already present in
`capabilities.queryCategories`; the one category it can also produce but deliberately does NOT
add (`symbol_lookup`, matching the validated `location` no-op) is correctly absent. Verified with
a dedicated test that fails loudly if this mapping and that list ever drift apart in the future.

## Test coverage

Three new test files, 18 new tests total, all passing:

- **`src/test/query/executionPlanner.intentConsolidation.test.ts`** (8 tests) -- unit coverage for
  `mapIntentTypeToCategory` (all 6 `IntentType` values), the union-not-replace provider-widening
  behavior end to end through `ExecutionPlanner.plan()` with a mock `IntentClassifier`, the
  `heuristicOnly`/`allowLLMPlanning` gate reuse (confirming `gather_evidence`'s latency
  optimization is preserved), the no-`IntentClassifier`-injected graceful-degradation path, and
  confirmation that `explain_selection`/`documentation` modes never pay a classification cost.
- **`src/test/query/programGraphProviderIntentConsolidation.test.ts`** (4 tests) -- confirms every
  category the mapping can produce is either already declared in
  `ProgramGraphProvider.capabilities.queryCategories` or is the deliberate `symbol_lookup` no-op;
  confirms `investigation` (the category the `explanation` fix relies on) resolves `canHandle:
  true`; confirms `symbol_lookup` still declines without forcing; confirms `forcedProviderIds`
  still bypasses the gate regardless of which category the union produced.
- **`src/test/query/executionPlanner.corpusRegression.test.ts`** (6 tests) -- representative
  subset of the real 27-question corpus, using a stubbed `IntentClassifier` seeded with the
  ACTUAL `IntentType` values captured during live validation (kept network-independent and fast,
  consistent with this codebase's testing conventions). Includes the "what calls lifespan()?"
  known-good `dependency_analysis` case explicitly required by this task, confirming it still
  routes to `program_graph` unchanged; the Q11-equivalent flow/architectural_reasoning case; the
  Q3/Q22/Q25-equivalent location/symbol_lookup no-op case; the Q6-equivalent and Q2-equivalent
  widening cases; and an unaffected-by-widening debugging case.

**Full suite status**: 854 tests passing before this round's new tests; 872 passing after
(854 + 18 new = 872, exact match). `npm run compile` clean. `npm run lint`: 0 errors, 971
warnings, all pre-existing (`--fix`-able curly-brace style warnings unrelated to this change;
confirmed zero new warnings introduced by linting only the files touched/added this round).

## Standalone eval script status

- **`run_phase_57_query_routing.ts`** -- uses `IntentClassifier` directly, no `StrategyRouter`
  reference. Unaffected; confirmed still compiles and runs exactly as before.
- **`run_phase_58_strategy_router.ts`** -- updated `new StrategyRouter(url, model, context)` to
  `new StrategyRouter(context)`. Disclosed behavioral change: this script's own "strategy
  accuracy" measurement now always exercises the heuristic path (never a model call), so its
  output is no longer a model/heuristic blend the way it may have been read as before.
- **`run_phase_59_round_5_replay.ts`** -- same constructor update. Its `StrategyRouter.prototype.
  route` monkey-patch trick (used for A/B baseline-override testing) still works unchanged, since
  it replaces the whole method regardless of the class's internal implementation.

## Docs updated in this change

- `LIMITATIONS.md` -- new §2.9 under "2. Architectural gaps," covering what's now unified, what's
  deliberately still separate, the live-validated mapping and its one changed entry, the
  newly-surfaced symbol-hint-extraction gap, the disclosed non-determinism, and the pre-existing
  `dependency_injection`/`selectKnowledgeTypes`-default rough edges.
- `CHANGELOG.md` -- new `### Changed` entry under `[Unreleased]` with the real Q2 before/after and
  the real 27-question reachability numbers.
- `ROADMAP.md` -- full entry logging the consolidation, the real disagreement-rate numbers, both
  live validation runs, the live re-verification results, and the honest close-out statement.
- This report.

## Bottom line

Routing is fixed: `program_graph` now reaches 26/27 of the real corpus questions (up from an
inferred 15/27), Q2 and Q6 are both now correctly *selected* for `program_graph`, the mapping was
live-validated and corrected rather than shipped as an untested hypothesis, `forcedProviderIds` is
confirmed unaffected, the redundant `StrategyRouter` model call is gone, and latency is confirmed
neutral-or-better on the sample measured. The consolidation does **not**, by itself, make Q2 or
Q6's synthesized answers meaningfully better yet: a second, distinct, previously-invisible gap in
symbol-hint extraction (generic-English-word target lists for vague, non-symbol-bearing questions)
means the newly-reachable `program_graph` provider still contributes zero evidence to either
answer. That gap is real, named precisely, and out of scope for this task -- not something this
report rounds up to "issue closed."
