# Claude Code prompt: implement the five items the ledger investigation cleared as build-ready

## Purpose

`FULL_LEDGER_INVESTIGATION_2026-09-13.md` cleared four ledger items to "ready to build, no further
investigation needed," and a fifth (#54) was already authorized for a direct fix in that pass but
not reached. All five are independently verified — three of the five root causes were spot-checked
against real source in this repo before this prompt was written, and the fourth/fifth are cheap and
low-risk. This is a real implementation pass, not investigation: apply `CLAUDE.md`'s Definition of
Done in full, per item — its own test, its own `CHANGELOG.md` entry, no bundling.

**Update `docs/ISSUE_LEDGER.md` for every item this pass closes, in the same change** — move it
from `Open` to `Fixed` with a one-line pointer to the `CHANGELOG.md` entry, per Definition of Done
item 6.

Do these five in any order — they're independent of each other except where noted (#51 unblocks a
field of two other, not-in-scope-here ledger items; mention it in the ledger update, don't act on
it).

---

## 1. Wire the three finished-but-unwired comprehension builders (#51)

`TypeAnnotationMapBuilder`, `InheritanceMapBuilder` (both in
`typeDecoratorInheritanceBuilders.ts`), and `ImportGraphBuilder` (`importGraphBuilder.ts`) are
complete and already have their own tests, but none is instantiated inside
`ComprehensionEngine.runFullComprehension()` — confirmed via a direct grep finding zero non-test
instantiations of the first two and zero references to the third inside
`runFullComprehension` specifically (it's only used for single-file incremental updates today).

- Wire all three into `runFullComprehension`, following the same ~25-line pattern the existing five
  stages (`static_analysis`, `call_graph_v1`, `lexical_map`, `decorator_map`, `entry_points`)
  already use — read each carefully first so the new stages match the existing error-handling and
  manifest-update conventions rather than inventing a new shape.
- `type_annotation_map` and `inheritance_map` are two of the ten `UNDERSTANDING_STAGES` declared in
  `understandingManifest.ts` and currently stuck at `pending` — confirm both flip to `complete` on a
  real rebuild once wired. `import_graph` is a third declared stage; confirm the *full-build* path
  now populates it too (it should already exist for single-file updates — don't break that path).
- This also re-enables `EntryPointDetector`'s `detectInheritanceBackgroundTasks()` strategy, which
  is currently dead because `inheritanceMap` is passed as `null`
  (`comprehensionEngine.ts:241-247`). Confirm it starts producing real entries after wiring, on at
  least one real repo.
- Test: each new stage needs a real test asserting it runs and writes its artifact during a full
  comprehension pass — not just that the builder class works in isolation (that coverage already
  exists).
- Live-verify on both `eval_repos/axios` and CraftConnect after wiring: manifest shows all three
  stages `complete`, and spot-check one real symbol's type/inheritance data looks correct.

## 2. Fix the four orphaned-table bugs the 2026-09-13 rebuild completion exposed (#53)

Four failures, four different root causes — fix each on its own merits, don't force a shared
abstraction where the causes differ.

- **`TEST_COVERAGE` fails on `no such table: adr_file_links`.** Same class as the already-fixed
  `intent_aware_impacts` gap (`#22`/`CHANGELOG.md`): the table is created only inside
  `testCoverage.test.ts`, never in production. Apply the same Option-B treatment already used for
  `intent_aware_impacts` — treat it as an optional input, degrade to "no data" rather than throwing.
  Add a test against a database genuinely lacking the table, mirroring
  `missingIntentAwareImpactsTable.test.ts`'s shape.
- **`DECISION_OUTCOMES` and `CAUSAL_REASONING` fail on `no such table: review_outcomes`.** Same
  treatment: both builders should degrade gracefully when `review_outcomes` is absent, exactly like
  the two bugs above. **Do not build real `review_outcomes` ingestion or resolve the three
  mutually-incompatible test schemas here** — that question (whether ADR/review/incident tracking
  should exist as a real feature at all) is ledger item #23, an explicit unmade product decision.
  This fix only stops the rebuild from throwing on a missing table; it does not attempt to make the
  underlying knowledge type real.
- **`CHANGE_IMPACT` fails on axios with `UNIQUE constraint failed:
  change_risk_predictions.entity_id`** when the rebuild runs against a database that already has
  rows from a prior run — the rebuild is not idempotent for this table specifically. Root-cause
  the insert (is it a plain `INSERT` that should be an upsert, or should the table be cleared for
  the affected entities before re-inserting?) and fix it so a second full rebuild against the same
  database succeeds without manual cleanup. Add a regression test that runs the builder twice
  against the same database and asserts the second run doesn't throw.
- **`PREDICTION_ACCOUNTABILITY` fails with `no such column: e.timestamp`** — schema drift between
  the query and the real table shape (currently caught non-fatally, so it doesn't block the
  rebuild, but the underlying defect is real). Find the actual column name the table has today and
  either fix the query to match it or add the missing column via a migration, whichever is
  correct — read the table's real creation SQL first rather than guessing.
- After all four: run a full rebuild against both `eval_repos/axios` and CraftConnect and confirm
  `orchestrator_state` reaches `COMPLETED` with **zero** non-fatal step failures (down from the
  4 on axios / 3 on CraftConnect recorded on 2026-09-13) — or, for whichever of the two
  `review_outcomes`-dependent steps still can't produce real knowledge, confirm they complete
  cleanly with an honest "no data" result rather than throwing.

## 3. Build the confidence-calibration measurement (#49, measurement half only)

**The "cheap first cut" already exists in production** (`confidenceFromGate()`,
`queryDispatcher.ts:217-240`, wired at two call sites, its own test file) — do not re-implement it.
What's missing is measurement: nothing has ever compared the confidence signal against whether the
answer was actually correct.

- `queryPipelineHarness.ts:340` currently hardcodes `confidence: null`. Wire the harness to capture
  the real `confidenceFromGate()` result per question (the same `onConfidence` callback pattern
  already used in the production chat path at `queryDispatcher.ts:539`) instead of hardcoding null.
- Run this against the existing golden question sets for both axios and CraftConnect (the harness
  already has recorded runs for both — reuse the existing question sets, don't build a new one).
- Report the correlation between captured confidence level (`low`/`medium`/`high`) and each
  question's existing `factualCorrectness`/overall correctness scoring — a simple grouped
  comparison (mean correctness per confidence bucket) is sufficient; don't over-engineer a
  statistical test on ~19-65 questions per repo.
- **Report the result honestly whichever way it goes.** If confidence turns out to track
  correctness reasonably (buckets ordered as expected), that's a real, useful finding. If it
  doesn't correlate, or is inverted, that's equally real and should be stated plainly, along with
  what within `confidenceFromGate()`'s current logic (e.g., the `avgScore` half of the underlying
  `computeEvidenceConfidence`, which averages scores across providers with no shared scale) is the
  most likely contributor — but don't attempt to fix the calibration itself in this pass, only
  measure and report it.
- Deliverable: results captured in the harness output (JSON, same convention as existing eval
  runs) plus a short section in `CHANGELOG.md`/this pass's report stating the correlation found.

## 4. Give `startupCheck` a real blocking verdict (#19, remaining half)

The zero-chunk false-success bug is already fixed (`commitRebuild`'s `expectedNonEmpty` guard,
confirmed wired at all real production call sites). What's left is the gating half:
`startupCheck()` currently only calls `showInformationMessage`/`showWarningMessage` and never
returns a signal; `extension.ts:186` awaits it and proceeds unconditionally regardless of outcome.

- Give `startupCheck()` a real return value: `'ready' | 'ollama-down' | 'models-missing'` (or
  equivalent — match whatever verdict shape the function can actually determine from what it
  already checks; don't invent new checks beyond what it currently does).
- Have `extension.ts`'s activation path branch on that verdict: proceed normally on `ready`;
  on `ollama-down`/`models-missing`, skip the auto-index attempt and surface the existing
  warning message the way it already does today, rather than proceeding into an indexing attempt
  that's likely to fail anyway.
- This is a small, scoped change — don't expand it into the phase-two auto-pull-with-progress work
  named in the original 2026-07-12 entry; that stays out of scope here.
- Test: a real test exercising `startupCheck()`'s three verdict branches, and one confirming
  activation actually skips indexing on a non-`ready` verdict rather than just calling the function
  and ignoring the result.

## 5. Fix the two misleading self-reported numbers (#54)

- **axios's "151 entry points" is ~20x overstated.** 144 of them are `detectEventHandlers()`
  matching `/\b(addEventListener|on)\s*\(/` on every line of every JS/TS file, which catches
  ordinary event *subscriptions* (`req.on('error')`, `stream.on('data')`) inside already-running
  code, not real entry points — mostly from axios's own `examples/` directory. Narrow the pattern
  so it doesn't fire on library-internal event subscriptions: at minimum, this likely means
  requiring the call to be a top-level server/app registration shape rather than any `.on(`
  call-expression anywhere in a file, and/or excluding files under an `examples/`-style directory
  from entry-point detection entirely (confirm which fix is more correct by checking what a real
  entry point's call shape looks like versus what the 144 false positives look like — don't guess).
  Re-run entry-point detection on axios afterward and report the corrected count; it should drop
  substantially, and any real event-handler-shaped entry points that remain should be genuine ones.
- **`totalEdges` in call-graph stats counts only resolved edges**, while `unresolvedEdges` is
  reported alongside it — a reader taking `totalEdges` at face value would think the graph is far
  more complete than the ~14-18% resolution rate it actually reflects. Rename the field (e.g. to
  `resolvedEdges`) or add `totalCallSites`/similar alongside it so the two together are unambiguous
  — whichever reads more clearly in the actual UI/output surfaces that consume this stat; check
  where it's displayed before picking.
- Both are cheap; each still needs its own test confirming the corrected behavior and its own
  `CHANGELOG.md` entry.

---

## Constraints

- Real production code changes, in scope for all five items.
- Each item needs its own test(s) and its own `CHANGELOG.md` entry — no bundling multiple items'
  changes into one entry.
- Item 2's `review_outcomes`-dependent fixes are graceful-degradation only, explicitly not
  ingestion-building — don't let that item's scope creep into #23's unmade product decision.
- Update `docs/ISSUE_LEDGER.md` for every item closed here, moving it to the Fixed table with a
  pointer to its `CHANGELOG.md` entry, per Definition of Done item 6.

## What to report back

- Per item: confirmation of the fix, test output, and the `CHANGELOG.md` entry.
- Item 1: manifest state (all three stages `complete`) on both real repos, plus one concrete
  example of new type/inheritance/import data now available.
- Item 2: the rebuild's final `orchestrator_state` on both repos after all four fixes.
- Item 3: the actual confidence-vs-correctness correlation found, reported honestly either
  direction.
- Item 5: the corrected axios entry-point count.
- Anywhere real source diverged from this prompt's assumptions.
