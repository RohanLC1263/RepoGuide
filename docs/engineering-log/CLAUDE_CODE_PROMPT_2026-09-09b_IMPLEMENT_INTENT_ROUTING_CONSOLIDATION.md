# Claude Code prompt: consolidate query-intent classification so `program_graph` routing actually works

Read `QUERY_INTENT_ROUTING_CONSOLIDATION_EVIDENCE_2026-09-09.md` (all of it) first, and
`ISSUES_3_LIFESPAN_CHAT_VERIFICATION_2026-09-09.md` for the original symptom this fixes. This
ships code. Apply `CLAUDE.md`'s Definition of Done in full.

## The problem, restated precisely

Three independent intent/query classifiers run per query (`ExecutionPlanner`'s
`classifyQueryType`/`buildLLMEvidencePlan`, `IntentClassifier`, `StrategyRouter`). Only the first
controls which evidence providers run at all — including `program_graph`. The other two compute a
real, often-more-accurate classification (`IntentClassifier`'s `orientation` intent correctly
matches "entry point" questions) that is architecturally walled off from the provider-selection
decision, because it runs *inside* the `hybrid_retrieval` provider, after `providerIds` is already
finalized. The evidence report measured this as a 26% real disagreement rate on a 27-question real
corpus, with a consistent structural pattern (`flow`-intent questions never reach `program_graph`).

## Scope discipline, stated up front

Build exactly this:

1. Move `IntentClassifier` classification to run inside `ExecutionPlanner.plan()`, before
   `selectProviderIds()` is called, so its result can influence provider selection.
2. Map `IntentType` (`flow`/`location`/`debugging`/`orientation`/`architecture`/`explanation`) onto
   `QueryCategory`. Use the evidence report's starting hypothesis
   (`flow`→`architectural_reasoning`, `orientation`→`architectural_reasoning`,
   `architecture`→`architectural_reasoning`, `debugging`→`debugging`, `location`→`symbol_lookup`,
   `explanation`→`repository_exploration`) but validate it — see "Validation" below — and change it
   if live testing shows it's wrong. Don't ship the hypothesis unvalidated.
3. Update `ProgramGraphProvider.capabilities.queryCategories` in the same change if the mapping
   adds new categories that should reach it (evidence report Gap 2 — this is a second, separate
   place that must agree or the provider self-declines regardless of `selectProviderIds()`).
4. Retire `StrategyRouter`'s separate model call (`routeWithModel`). Derive its `minChunks`/
   `maxChunks` decision from the same unified classification result instead of a second LLM call.
   If there's a real reason `StrategyRouter`'s finer-grained `StrategyName` taxonomy needs to
   survive as a distinct concept from the coarser category, keep it, but feed it from the *same*
   classification call, not a second one — the point is eliminating the redundant model call, not
   eliminating the concept if it earns its keep.
5. **Do not touch `forcedProviderIds`.** It's a working, orthogonal mechanism
   (`programGraphProvider.ts:74-84`) that `get_dependents`/`get_dependencies` depend on. Confirm
   after your change that force-selected graph queries still bypass the category gate exactly as
   before.
6. **Do not build a fourth classifier.** The whole point is consolidating three into one path, not
   adding a new one. If `classifyQueryType()`'s regex chain or `buildLLMEvidencePlan()` need to stay
   for other fields they compute (`queryType`, `requiredEvidence`, knowledge-type selection), that's
   fine — only the *provider-selection* decision needs to move onto the unified classification, not
   every field `EvidencePlan` currently carries.

Explicitly out of scope: redesigning `classifyQueryType()`'s regex chain itself, changing
`scoreQueryComplexity()`'s complexity gate, or touching the two known near-miss bugs from
`ISSUES_3_LIFESPAN_CHAT_VERIFICATION_2026-09-09.md` directly (the onboarding-regex near-miss, the
missing `behavior_explanation` switch case) — if the consolidation naturally subsumes and fixes
those two cases, verify and report that it does; don't patch them separately as a shortcut instead
of doing the consolidation.

## Validation — do not skip this

The evidence report's IntentType→QueryCategory mapping was derived from a **regex/heuristic
simulation only**, explicitly caveated as not run against live models for 22 of 27 real corpus
questions. Before finalizing the mapping:

1. Run all 27 questions from `craftconnect_new_developer_questions_2026-09-06.md` (in the
   CraftConnect workspace folder) through the real, live `IntentClassifier.classify()` (full model
   path, not `heuristicOnly`) and the real `ExecutionPlanner.plan()`, against CraftConnect's real
   already-indexed repo.
2. For each, record: `IntentType` returned, which `QueryCategory` the proposed mapping would
   produce, whether `program_graph` becomes reachable, and — for questions where it wasn't
   reachable before — spot-check whether the newly-included graph evidence actually improves the
   real synthesized answer or just adds noise/latency for a question that didn't need it (e.g.
   Q1, "what does this app do end to end" is `flow`-shaped but may not need graph edges the same
   way Q11, "walk me through /api/mission" clearly does).
3. If the mapping produces bad results for a specific `IntentType`, adjust it and say so explicitly
   — don't force the evidence report's hypothesis to be right if live testing says otherwise.

## Live re-verification — the actual deliverable

Re-run the three questions from `ISSUES_3_LIFESPAN_CHAT_VERIFICATION_2026-09-09.md` (Q2, Q6, and
the derivative "what does `lifespan()` do at startup, and does it validate the Gemini API key?")
against CraftConnect's real index, after the change. Report:

- Does `program_graph` now get selected for Q2 and Q6 (it didn't before)?
- What's the real evidence packet and real synthesized answer now, compared to the before-state
  already documented in that report?
- Does `getDependents`/`get_dependents`-style force-selected access still work unchanged (confirm
  `forcedProviderIds` wasn't broken)?
- Real before/after latency for `ask_repoguide` on a representative sample — confirm or correct
  the evidence report's inference that this is latency-neutral, don't just assert it.

## Test coverage

- Unit tests for the new `IntentType`→`QueryCategory` mapping function, covering all 6 intent
  types and the interaction with `forcedProviderIds`.
- A test confirming `ProgramGraphProvider.canHandle()` now accepts the newly-reachable categories
  (if the mapping added any) and still correctly declines categories that shouldn't reach it.
- A regression test using the 27-question corpus (or a representative subset) asserting the
  known-good cases (the "what calls lifespan()" dependency_analysis case from the prior report)
  still route to `program_graph` unchanged.
- Full suite must remain green — report the before/after count, matching this engagement's
  standard.
- If `StrategyRouter`'s separate model call is removed, confirm no test depended on it being called
  independently (check `run_phase_57_query_routing.ts`, `run_phase_58_strategy_router.ts`,
  `run_phase_59_round_5_replay.ts` — these look like standalone eval scripts, not jest tests; note
  their status honestly if they now exercise removed/changed code paths, rather than silently
  leaving them broken).

## Docs to update in the same change

- `LIMITATIONS.md`: add a new entry under "2. Architectural gaps" (§2.9) documenting that this was
  found and fixed — three independent classifiers existed, only one gated `program_graph`,
  consolidated into one. State plainly what's now unified and what (if anything) is still separate.
- `CHANGELOG.md`: real before/after example under `[Unreleased]` → `Added` or `Fixed`, matching this
  engagement's standard of specific, dated, real numbers — not "improved query routing."
- `ROADMAP.md`: log the consolidation with the real disagreement-rate numbers this closes and the
  live validation results from the step above.

## Deliverable

One report: what was implemented, the final validated `IntentType`→`QueryCategory` mapping (and
whether/how it differs from the evidence report's hypothesis, with reasoning), the live before/after
for Q2/Q6/derivative, confirmation `forcedProviderIds` is unaffected, real latency numbers, full
test-suite status, and the doc updates made. If validation surfaces that the consolidation doesn't
fully close Q2/Q6 for some other reason not yet identified, report that honestly and name the new
gap precisely — don't round up to "issue closed."
