# Query-category routing vs. intent classification: three uncoordinated classifiers, evidence for a permanent fix

**Date:** 2026-09-09
**Scope:** Investigation only, no code changes. Follow-up to
`ISSUES_3_LIFESPAN_CHAT_VERIFICATION_2026-09-09.md`, which found that `program_graph` evidence
never reaches ordinary chat questions (Q2, Q6) because their classified query category doesn't
route to it. This report traces *why* that routing is wrong and gathers the evidence needed to
design a permanent fix, rather than patching the two known cases.

## The core finding: three independent classifiers, one gate, no coordination

RepoGuide classifies developer intent **three separate times** per query, in three places that do
not share a taxonomy or communicate with each other:

1. **`ExecutionPlanner`** (`executionPlanner.ts`) — `classifyQueryType()` (a 19-branch regex
   chain, `evidencePlanner.ts`) for queries `scoreQueryComplexity()` rates `'simple'`, or
   `buildLLMEvidencePlan()` (an LLM call) for queries it rates `'complex'` (score ≥ 2, itself a
   hardcoded keyword-list heuristic, `complexityScorer.ts`). The result maps through
   `mapQueryTypeToCategory()` to one of 11 `QueryCategory` values, which `selectProviderIds()`
   uses to decide **which evidence providers run at all** — this is the only one of the three that
   controls whether `program_graph` is consulted.
2. **`IntentClassifier`** (`intentClassifier.ts`) — its own LLM call (`classifyWithModel`,
   temperature-pinned via `PLANNING_MODEL_OPTIONS`) with a 6-type regex heuristic fallback
   (`flow`/`location`/`debugging`/`orientation`/`architecture`/`explanation`). Wired into real
   production entry points (`extension.ts:422`, `mcpServer.ts:303`), invoked from
   `hybridRetrievalFusion.ts:201` — but its result only sets three local fusion-weight numbers
   (`bm25Weight`/`vectorWeight`/`pagerankWeight`) for the `hybrid_retrieval` provider's own
   internal ranking. It has no path back to provider selection.
3. **`StrategyRouter`** (`strategyRouter.ts`) — a *second*, separate LLM call
   (`routeWithModel`), classifying into a `StrategyName` enum whose values overlap in name but not
   in code with `QueryCategory` (`symbol_lookup`, `behavior_explanation`, `architecture_analysis`,
   etc.). Runs immediately after `IntentClassifier` inside the same `retrieveContext()` call,
   sequentially, and only sets `minChunks`/`maxChunks` for `hybrid_retrieval`.

`IntentClassifier`'s `orientation` intent already has the regex `/\bentry\s+point\b/i` — it would
correctly recognize Q2 ("the actual entry point") as an orientation-style question. That correct
classification is computed, in production, on every `ask_repoguide` call — and is structurally
unable to affect whether `program_graph` runs, because `ExecutionPlanner.plan()` finalizes
`providerIds` before `hybrid_retrieval` (and therefore `IntentClassifier`) is ever invoked.
Confirmed directly: `executionPlanner.ts` has zero references to `IntentClassifier` or
`ClassifiedIntent`. Confirmed the enforcement mechanism: `hybridRetrievalProvider.ts:77` self-gates
on `request.retrievalPlan.providerIds.includes(this.id)` before running any of its own internals.

**This is not a classifier-accuracy problem. It's an architectural-ordering problem**, and it
happens to be exactly the pattern `CLAUDE.md`'s Definition of Done calls out as a liability: the
same capability (understand what the developer is asking) implemented multiple times, un-reconciled,
so a correct answer in one implementation silently fails to propagate to the one that matters.

## Gap 1 — how often do the two systems actually disagree?

Simulated both systems' hand-written pattern layers (not live model calls — see caveat) against
all 27 questions in `craftconnect_new_developer_questions_2026-09-06.md`:

- **7 of 27 (26%) disagree** on whether the question should reach `program_graph`.
- The disagreement is **structural, not noise**: every question `IntentClassifier`'s heuristic
  tags `flow` ("walk me through...", "what happens when...", "how does X work end-to-end") is
  classified by `ExecutionPlanner` as `unknown` or `behavior_explanation` — both land in
  graph-less `repository_exploration`. Flow-shaped questions are precisely the ones
  `program_graph` exists to answer, and precisely the ones a new developer asks most.
- **A second, independent brittleness**, found incidentally: `ExecutionPlanner`'s bare `\bwhere\b`
  catch-all misclassifies 5 of 27 questions as narrow `symbol_lookup` lookups when they're really
  broad explanation questions ("Where's the RAG knowledge base — what's actually in it...").
  `IntentClassifier`'s more specific `location` patterns (`\bwhere\s+is\b`, `\bwhich\s+file\b`,
  etc.) correctly decline to match any of these five.

**Caveat, stated plainly, not glossed over:** 22 of the 27 questions score `'complex'` and in the
real system take the LLM path on both sides (`buildLLMEvidencePlan()` for category,
`classifyWithModel()` for intent) rather than the regex/heuristic fallback simulated here. Live
model calls for all 27 questions on both systems were not run — that is a slower, heavier check
this pass did not do. What was measured is real: it's exactly the code path that fires on model
timeout for both systems, and it's a fair proxy for whether the two systems' own authored
intuitions about developer intent agree, independent of whether a live model is reachable. It
likely *understates* the real disagreement rate rather than overstating it, since a semantic model
call should generalize `"where do I start reading"` to onboarding intent even better than either
hand-written pattern list does.

## Gap 2 — `program_graph`'s eligibility gate is two-part, not one

`programGraphProvider.ts:67-86` (`canHandle()`):

```
if (!request.retrievalPlan.providerIds.includes(this.id)) { canHandle: false }
if (!this.graphStore.isLoaded()) { canHandle: false }
const forced = request.retrievalPlan.forcedProviderIds?.includes(this.id) ?? false;
if (!forced && !this.capabilities.queryCategories.includes(request.category)) { canHandle: false }
```

`capabilities.queryCategories` is a second, independently-maintained list
(`dependency_analysis`, `architectural_reasoning`, `debugging`, `investigation`,
`engineering_decision_support`, `multi_step_reasoning`) that must agree with whatever
`selectProviderIds()` decides. **Adding `program_graph` to `selectProviderIds()`'s output for a
new category is not sufficient by itself** — the provider will still self-decline unless
`capabilities.queryCategories` is updated to match. Any fix touches both.

## Gap 3 — `forcedProviderIds` is a full bypass, must survive unchanged

Confirmed at `programGraphProvider.ts:74-84` (comment inline in the source): when
`forcedProviderIds` includes `program_graph`, the category check is skipped entirely. This is how
`get_dependents`/`get_dependencies` guarantee graph access regardless of classification. It's a
different mechanism from category-based routing and must not be folded into whatever replaces the
category gate — it already works correctly and is orthogonal to this problem.

## Gap 4 — confirmed which real call sites pay the model-classification cost

`queryDispatcher.ts:1278-1285`, verbatim comment from the code:

> "gather_evidence fast path: use the heuristic intent classifier in hybrid retrieval rather than
> the ~3.6s CPU-bound local-model classify call... ask_repoguide's own path is unaffected (it
> never sets this flag)."

So `gather_evidence` forces `heuristicClassificationOnly = true` and never pays for
`IntentClassifier`'s model call. **`ask_repoguide` — the path that produced the Q2/Q6 answers —
always pays the full ~3.6s model-classification cost and gets zero routing benefit from it.**

## Gap 5 — latency: this is a relocation, not clearly a new cost

The same comment states IntentClassifier's model call is "the single largest latency component"
of `gather_evidence`. `StrategyRouter.route()` then makes a **second**, separate model call
immediately afterward, in the same `retrieveContext()` function, with no indication of
parallelization (`_tcStart`/`_trStart` timing variables are set and read sequentially inline).

**Conclusion, flagged as inference from code structure, not a measured benchmark:** `ask_repoguide`
already pays for two sequential LLM classification calls per query today, for a combined cost that
currently buys zero effect on provider selection. A consolidated design — one classification
result feeding both provider selection and fusion-weight tuning, replacing `StrategyRouter`'s
separate call — is plausibly latency-neutral or faster than today, not a new cost added on top.
This needs a real before/after timing measurement during implementation, not just this inference,
before being stated as fact.

## What this evidence supports, and what it doesn't

**Supports:** promoting `IntentClassifier`'s classification to run inside
`ExecutionPlanner.plan()`, before `selectProviderIds()`, and mapping its taxonomy onto
`QueryCategory` rather than building a fourth classifier. Retiring `StrategyRouter`'s separate
model call in favor of deriving chunk-budget from the same unified classification.

**Does not support:** a specific IntentType→QueryCategory mapping being final without a live-model
validation pass (the mapping used in the gap-1 simulation — `flow`→`architectural_reasoning`,
`orientation`→`architectural_reasoning`, `architecture`→`architectural_reasoning`,
`debugging`→`debugging`, `location`→`symbol_lookup`, `explanation`→`repository_exploration` — is a
reasonable starting hypothesis, not a validated final design). Does not support a specific latency
number. Does not support changing `forcedProviderIds` behavior at all.

## What this pass did not do

No code changes. No live model calls run for the full 27-question set on either system (regex/
heuristic simulation only, caveated above). No benchmark of actual before/after latency. No attempt
to design the exact `IntentType`→`QueryCategory` mapping as final — that's implementation work,
scoped to the companion prompt (`CLAUDE_CODE_PROMPT_2026-09-09b_IMPLEMENT_INTENT_ROUTING_CONSOLIDATION.md`).
