# Claude Code prompt: fix the two rebuild-blocking bugs, then run the bounded experiment that decides whether the validation lifecycle is worth building

## Purpose

`JUDGMENT_GAP_DEEP_DIVE_2026-09-12.md` found two small, well-understood bugs blocking the
RepositoryBrain rebuild, and recommended a specific order of operations: fix both (they're cheap
and low-risk), then use the now-completable rebuild to run one bounded experiment that answers
the real open question — **is the knowledge the three wired builders produce actually any good?**
— before anyone invests weeks in designing the full validation/promotion lifecycle. Read that
report's §1 and §2.3/§3 in full before starting. This prompt does exactly that, in that order,
and no further.

Apply `CLAUDE.md`'s Definition of Done — this is a real fix pass with production code changes.

## Part 1 — Fix the savepoint leak

`src/store/sqliteLoader.ts`'s `executeTransaction` rolls back to its savepoint on error but never
releases it, which leaves the transaction open and causes every subsequent write on that
connection to be silently discarded at process exit — root-caused and reproduced live in the
prior report.

- Fix: release the savepoint after rolling back on the error path
  (`ROLLBACK TO SAVEPOINT id; RELEASE SAVEPOINT id;`), so the connection returns to a clean state
  whether the wrapped function succeeds or throws.
- Add a regression test asserting no transaction remains open after a failed transactional call
  (the prior report's reproduction harness, `scripts/repro_orchestrator_state_rollback.js`, is a
  good starting point for this test's shape — adapt its assertion into the real test suite rather
  than leaving it as a standalone script).
- This helper is used at 31 call sites across 28 production modules (per the prior report) — this
  fix's blast radius is real. Run the full test suite after this change specifically, not just
  the RepositoryBrain-adjacent tests, since a data-integrity primitive this widely used could
  surface unrelated pre-existing assumptions elsewhere.

## Part 2 — Fix or route around the missing `intent_aware_impacts` table

`KnowledgeHotspotBuilder` (and `TestCoverageBuilder`) query a table that only
`IntentAwareBlastRadiusStore` creates, and that store's owning engine
(`IntentAwareBlastRadiusEngine`) is never constructed anywhere in production — a live, wired step
depending on a fully orphaned subsystem.

Investigate which of these is actually correct before picking one, rather than defaulting to
whichever sounds simpler:

- **Option A**: wire `IntentAwareBlastRadiusEngine`/`Store` into the real startup path so the
  table gets created and populated for real, if its output is something `KnowledgeHotspotBuilder`
  genuinely needs and the engine is otherwise complete and safe to turn on.
- **Option B**: make `KnowledgeHotspotBuilder` and `TestCoverageBuilder` degrade gracefully — treat
  a missing table as "no data for this input" rather than throwing — if wiring the whole engine in
  is out of proportion to what these two builders actually need from it.

Whichever you pick, add a test that exercises the failure path against a database that genuinely
lacks the table (the gap the existing tests, which each create the table themselves with
different schemas, structurally cannot cover — per the prior report).

## Part 3 — Confirm the rebuild actually completes now

Run a real full rebuild against both `eval_repos/axios` and CraftConnect after Parts 1-2, and
confirm `orchestrator_state` reaches `status: COMPLETED` with real `diagnostics` (even if some
steps still fail non-fatally — that's fine and expected; the point is that the process now
reaches the end and the state persists correctly, which Part 1's fix should guarantee). This is
the first time either repo's rebuild will have completed if this works — treat it as a real,
noteworthy result either way, not a formality.

## Part 4 — The bounded experiment: is the knowledge any good?

This is the actual point of the prompt. Once the rebuild reaches
`decisionOutcomes`/`causalReasoning`/`incidentIntelligence` (steps 8, 9, 14), do **not** proceed
straight to designing the validation lifecycle. Instead:

- Add a **flag-gated, non-default** query path that sets `requireValidated: false` for a
  RepositoryBrain query (per `JUDGMENT_GAP_DEEP_DIVE_2026-09-12.md`'s recommendation) — off by
  default, real production behavior unchanged.
- With that flag on, query whatever `decisionOutcomes`/`causalReasoning`/`incidentIntelligence`
  actually produced on both real repos, and **hand-check a real sample of it against ground
  truth** — read the actual git history, actual commits, actual code — the same methodology
  already used throughout this investigation series (live-verify against real source, don't trust
  a summary of itself). For each claim in the sample: is it accurate? Is it useful? Is it the kind
  of thing that would actually help someone understand the project, or is it noise/trivia?
- Report a real, honest assessment: **good enough to be worth the weeks of validation-lifecycle
  design work, marginal, or not good enough to justify it yet.** This is the actual decision this
  experiment exists to inform — say so plainly, don't hedge into "more research needed" if the
  sample gives a clear signal either way.
- Keep the `requireValidated: false` path strictly experimental — it must not become reachable
  from the real chat or MCP query paths in this pass. If you think it's worth exposing for real,
  say so as a recommendation for a future, separate change — don't do it here.

## Constraints

- Parts 1-2 are real, scoped production fixes — each needs its own test and its own
  `CHANGELOG.md` entry.
- Part 4's flag must default off and stay unreachable from real chat/MCP paths.
- Update `LIMITATIONS.md` §2.3 to reflect that the two specific bugs it implicitly described (the
  "crash" and the ingestion framing) are now fixed, per the corrections already named in
  `JUDGMENT_GAP_DEEP_DIVE_2026-09-12.md` Part 4 — this is one of the few passes in this series
  scoped to make that edit rather than defer it.
- Same evidence-labeling convention as the whole series: [live] / [source] / [prior].
- Deliverable: `docs/engineering-log/SAVEPOINT_FIX_AND_KNOWLEDGE_QUALITY_EXPERIMENT_2026-09-13.md`.

## What to report back

- Confirmation both bugs are fixed, with test output.
- Confirmation the rebuild reaches `COMPLETED` on both repos now (or an honest account of what
  still stops it, if something else does).
- The knowledge-quality assessment from Part 4 — real examples, real ground-truth checks, and a
  clear verdict on whether the validation lifecycle is worth building next.
- Full diff summary and the `LIMITATIONS.md`/`CHANGELOG.md` updates.
- Anywhere real behavior diverged from this prompt's assumptions.

I'll independently spot-check the savepoint fix and at least one hand-verified knowledge claim
before treating this as settled.
