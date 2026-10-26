# Issue #3 lifespan fix: does it actually change the real chat/MCP answer?

**Date:** 2026-09-09
**Scope:** Verification only, against already-shipped code. No graph/detector changes in this
pass. `ISSUES_3_LIFESPAN_EDGES_2026-09-07.md` live-verified the fix at the graph API layer —
`getDependents('lifespan')` returning the new `frameworkInvokers` edge via a direct, explicit
graph query. This closes the one thing that report didn't check: whether a real natural-language
chat/MCP question — the actual shape this issue was root-caused from — picks up the new signal
at all.

## Verdict, upfront

**The shipped graph fix is real, correctly built, and demonstrably changes at least one real
chat answer — but not the two original motivating questions (Q2, Q6), for a concrete, named
reason: neither question's classified query category routes to `program_graph` at all.** This is
a query-routing scope gap, not a defect in the graph work itself. Confirmed by tracing the real
routing code and by actually running all four questions through the real, live pipeline —
not assumed from either direction.

## 1. Is `programGraphProvider.ts` a live input to real chat answers?

Yes, but conditionally — traced through the real code, not assumed:

`QueryDispatcher` → `ExecutionPlanner.plan()` → `mapQueryTypeToCategory(evidencePlan.queryType)`
→ `selectProviderIds(category)` (`executionPlanner.ts`). `program_graph` is included in the
provider list **only** for these categories: `dependency_analysis`, `architectural_reasoning`,
`debugging`, `investigation`, `engineering_decision_support`, `multi_step_reasoning`,
`explain_selection` — or when a caller **force-selects** it (`forcedProviderIds`), which is how
the MCP `get_dependents`/`get_dependencies` tools guarantee an answer regardless of category.
`symbol_lookup`, `factual_lookup`, `documentation`, and **`repository_exploration`** (the
default/fallback category, and explicitly where "how does X work"-style questions land, per that
function's own comment) all have provider lists **without** `program_graph`.

`evidencePlan.queryType` itself comes from one of two real paths, chosen by
`scoreQueryComplexity()` (`complexityScorer.ts`): a deterministic regex classifier
(`classifyQueryType()` in `evidencePlanner.ts`) for questions scoring `'simple'`, or an LLM-based
planner (`buildLLMEvidencePlan()`) for questions scoring `'complex'` (score ≥ 2 — query length
> 7 words, a conjunction, a reasoning-request prefix like "how does"/"why"/"explain", etc.).

## 2. What actually happens for Q2, Q6, and a pointed derivative question

Ran all three, for real, against CraftConnect's real, already-indexed repo — reading the
resolved plan directly (not inferred) and cross-checking against the real
`RetrievalOrchestrator` provider-invocation log line from a full synthesis run.

| question | queryType | category | planner | `program_graph` selected? |
|---|---|---|---|---|
| Q2: "Where's the actual entry point — where do I start reading?" | `symbol_location` | `symbol_lookup` | regex (simple) | **No** |
| Q6: "What environment variables does this actually need to boot, and what happens if I'm missing one?" | `behavior_explanation` | `repository_exploration` | LLM (complex) | **No** |
| Derivative: "What does lifespan() do at startup, and does it validate the Gemini API key?" | `behavior_explanation` | `repository_exploration` | LLM (complex) | **No** |

None of the three route to `program_graph`. This was independently confirmed for Q6's real full
synthesis run via the actual orchestrator log line:
`[RetrievalOrchestrator] Providers invoked: symbol_index, fact_store, logical_unit_store,
hybrid_retrieval, flow_context` — `program_graph` genuinely does not run, not merely absent from
the packet by chance.

**Q2's real raw evidence packet contained zero items referencing `app/main.py`'s `lifespan()` at
all**, via any channel — not because the graph signal is missing, but because nothing surfaced it
lexically either for this exact phrasing.

**Q6's real raw evidence packet also contained zero `lifespan()`-referencing items.** The
original vocabulary-gap finding (`lifespan()` scoring 460th of 1072 candidates — essentially
invisible to retrieval) is **still true for this exact real question today**, confirmed live,
independent of the graph fix.

**The derivative question's packet DID contain 14 items referencing `lifespan()`** — but every
one of them came from `symbol_exact` (symbol index), `fact_store_direct`, or `logical_unit_store`
signals, triggered because the question **literally contains the token `lifespan()`**, enabling
an exact-symbol lookup. **Zero items carried a `graph_*` signal.** This is exactly the caveat the
task asked to watch for: the derivative question's evidence packet already contains correct
`lifespan()` content, but for a reason entirely unrelated to the shipped fix — the question's own
wording, not the new graph edge. Crediting the graph fix for this would be wrong.

## 3. A question phrased to actually route to `program_graph`

To confirm the fix does something real when reachable, ran one more, deliberately phrased to hit
`dependency_analysis`: **"What calls lifespan()?"**

| | |
|---|---|
| queryType | `impact_analysis` (matches `\b(what calls\|...)\b`) |
| category | `dependency_analysis` |
| `program_graph` selected | **Yes** |

Real raw evidence packet for this question included:

```
graph_symbol_node               app/main.py            lifespan
graph_framework_lifespan_dependency   <framework>       lifespan_dispatch
graph_callee_dependency         app/utils/system_checks.py    validate_data_dir
graph_callee_dependency         app/core/gemini_config.py     validate_gemini_config
graph_callee_dependency         craft_classifier_agent/agent.py   CraftClassifierAgent
... (6 more graph_callee_dependency items, one per agent lifespan() instantiates)
```

The `graph_framework_lifespan_dependency` item is real, present, and — checked directly —
**unique**: no other evidence source in this packet states that `lifespan()` is invoked by the
framework; every other `lifespan`-referencing item is just an occurrence of its own definition,
not a statement of who calls it.

**The real, synthesized answer, verbatim**:

> The `lifespan()` function is called by the FastAPI framework when the application starts up.
> Specifically, it is used as the `lifespan` parameter when creating the `FastAPI` instance:
> ```python
> app = FastAPI(title="CraftConnect API", lifespan=lifespan)
> ```
> This means that the `lifespan()` function will be invoked by FastAPI at the appropriate times
> during the application's lifecycle, such as when the application starts up and shuts down.

This is correct, specific, and evidence-grounded — and it is the shipped fix working exactly as
designed, in a real chat answer, not just in a direct `getDependents()` query. This is the
positive case the fix was built for.

## 4. The two original questions' real answers, captured honestly

**Q6, real synthesized answer** (59.7s, `qwen2.5-coder:7b`): leads with `SUPABASE_URL`/
`SUPABASE_KEY` as hard boot requirements (correct — `app/core/supabase.py` does raise if
missing), then lists `CRAFTCONNECT_DATA_DIR`, `ALLOWED_ORIGINS`, `ALLOW_DEGRADED_STARTUP`,
`BEDROCK_REGION`, `GENAI_TEXT_MODEL`/`GENAI_VISION_MODEL` with their real defaults. **It does not
mention `GEMINI_API_KEY` as a boot requirement at all** — the specific overgeneralization
documented in `REPOGUIDE_CRAFTCONNECT_ANSWER_VERIFICATION_2026-09-06.md` did not reproduce in
this run. **This is not evidence the fix helped**: the real evidence packet for this exact run
never touched `lifespan()` or Gemini config at all (confirmed above — zero `lifespan()` items,
`program_graph` not invoked), so there was nothing present, right or wrong, for the model to
generalize from on that specific point. The honest reading is that this run's retrieval simply
surfaced different evidence than the original session's did — a retrieval-variance effect this
engagement has already documented elsewhere (`ROADMAP.md`'s session-variance investigation), not
a fix. `lifespan()`'s real nuance (DATA_DIR validation is a hard failure; Gemini config
validation is only a warning) is **still absent from this answer**, neither stated correctly nor
incorrectly — it simply never reaches the model.

**Q2, real synthesized answer** (30.2s): a clean, honest abstention —

> ⚠️ RepoGuide could not find this in the evidence it retrieved, but the index does contain
> related code that was not retrieved for this question... The actual entry point for this
> codebase is not explicitly stated in the provided evidence. The evidence does not determine
> where to start reading.

Notably, the deduplication trace for this run shows `app/main.py::lifespan::function::58` *was*
retrieved as a candidate this time (score 0.7→0.65) — unlike the standalone raw-evidence check —
but did not survive packing (13 of 102 units packed, 89 dropped) and so never reached the
synthesis prompt. This is a materially different, and arguably better, failure mode than the
original session's (`app/main.py:290-290 time.time()`, a fabricated-looking citation that
triggered a Blocked verdict) — but again, `program_graph` was never invoked for this category
either way, so this improvement (if it is one — a single run each side isn't enough to call it
a trend) is not attributable to the shipped fix.

## Overall verdict

Answering the task's own question directly: **does the shipped graph fix demonstrably change the
real answer a developer would see, or does it only change what `getDependents()` reports when
queried directly?**

**Both, depending on how the question is phrased — and this is worth stating precisely rather
than picking one side:**

- For Q2 and Q6 **exactly as a real developer phrased them**, and for a natural paraphrase
  ("what does lifespan() do"), the fix has **zero effect** on the real chat answer. Not because
  it's broken, but because none of these phrasings classify into a query category that
  `selectProviderIds()` routes to `program_graph` — confirmed via the real resolved plan and the
  real provider-invocation log, not assumed.
- For a question phrased the way the fix's own design targets ("what calls X", "what depends on
  X") — a natural, real way a developer might also ask this — the fix **does** change the real
  answer, correctly and specifically, in a way no other evidence source in the pipeline could
  have produced.
- The MCP `get_dependents`/`get_dependencies` tools, called directly, **always** get the benefit
  regardless of category (force-selection bypasses the gate) — this is the path
  `ISSUES_3_LIFESPAN_EDGES_2026-09-07.md`'s live verification actually exercised.

**Named gap, not previously surfaced**: the fix's real-world reach for ordinary chat questions is
narrower than "issue #3 is closed" would imply — it currently only benefits questions that
happen to phrase as dependency/impact analysis, or callers who invoke the MCP graph tools
directly. A question asked the way a new developer naturally would ("where do I start", "what do
I need to boot") does not reach it. Closing that gap fully would need either broadening which
categories route to `program_graph`, or improving category classification so onboarding/
env-var-style questions are recognized as needing dependency context too — neither attempted in
this pass, which is verification-only by design.

## What this pass did not do

No code changes. No re-scoping of category routing. No attempt to broaden `selectProviderIds()`
or reclassify `repository_exploration`/`symbol_lookup` — that would be a real, separate
implementation decision (which categories should include `program_graph`, and what the
false-positive cost of broadening it is) deserving its own scoped pass, not a byproduct of a
verification report.
