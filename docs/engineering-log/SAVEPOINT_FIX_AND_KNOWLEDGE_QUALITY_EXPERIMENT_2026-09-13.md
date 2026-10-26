# Savepoint fix, rebuild completion, and the knowledge-quality verdict

**Date:** 2026-09-13. **Type:** fix pass + bounded experiment. Follows
`JUDGMENT_GAP_DEEP_DIVE_2026-09-12.md`, which recommended exactly this order of operations.

**Evidence labels:** **[live]** = run in this pass; **[source]** = read the code; **[prior]** = a
dated existing report, not re-verified.

---

## Headline

Both bugs are fixed and **both repos' rebuilds now reach `COMPLETED` with durable state — the
first time either has ever completed** [live].

The experiment the fixes were meant to unblock **still cannot be run**, and the reason is the
decisive finding of this pass: fixing the two named bugs revealed **four more instances of the
same orphaned-dependency class**. Two of the three brain-writing builders read tables
(`review_outcomes`, `adr_file_links`) that **exist only inside test files** — `review_outcomes`
with **three mutually incompatible schemas across three tests** — and no production code creates
either. The third runs cleanly but finds no incidents, because nothing ingests incidents.

**Verdict on the validation lifecycle: do not build it next.** Not "marginal", not "more research
needed" — the evidence is clear, and it points somewhere else. §4.4 gives the reasoning, including
a measurement that settles it independently: the knowledge these builders produce scores **12.0
and 24.1 confidence** against the project's own `DEFAULT_VALIDATION_MIN_CONFIDENCE = 30`. It would
not pass its own validation gate even if the gate existed.

---

# Part 1 — The savepoint leak

## 1.1 The fix

`src/store/sqliteLoader.ts`, `executeTransaction`'s error path [source]:

```ts
} catch (err) {
    db.exec(`ROLLBACK TO SAVEPOINT ${id}`);
    try {
        db.exec(`RELEASE SAVEPOINT ${id}`);
    } catch {
        // Intentionally ignored -- the caller needs the ORIGINAL error, not a cleanup error.
    }
    throw err;
}
```

`ROLLBACK TO SAVEPOINT` rewinds the savepoint's work but leaves the savepoint — and the enclosing
implicit transaction — **open**. Releasing it pops the nesting level so the connection returns to
exactly the depth it had on entry, whether `fn` succeeded or threw.

The inner `catch` is deliberate: if the release itself fails, surfacing that instead of the
builder's real exception would make this bug class *harder* to diagnose, not easier.

## 1.2 Tests, including the induced-failure check

`src/test/store/executeTransactionSavepointLeak.test.ts` — 5 tests, adapted from the prior
report's reproduction harness as the prompt asked:

| Test | Asserts |
|---|---|
| no open transaction after throw | the regression itself |
| no open transaction after success | the happy path also pops |
| **writes after a failure survive close/reopen** | the real-world symptom |
| the failed work is still rolled back | the fix must not commit bad data |
| nested calls unwind correctly | mirrors `executeStep`'s non-fatal catch |

**Induced-failure verification** [live] — I temporarily reverted the fix, recompiled, and re-ran:

```
✖ executeTransaction leaves NO open transaction after the wrapped function throws
✖ writes made AFTER a failed transactional call survive close/reopen (the real-world symptom)
```

**2 of 5 fail against the pre-fix code** — the two that pin the bug. Fix restored, 5/5 green.

## 1.3 Blast-radius check

The prompt correctly flagged that a primitive used at 31 call sites across 28 modules deserves a
full-suite run, not just adjacent tests. **`npm run test:node`: 901 tests, 901 pass, 0 fail**
[live]. `npm run compile` and `npx eslint src --quiet` clean. **No pre-existing assumption
anywhere else depended on the leak.**

---

# Part 2 — The missing `intent_aware_impacts` table

## 2.1 Option B, and the evidence that decided it

I investigated Option A (wire the engine in) before choosing. It is disproportionate, on five
independent counts [live/source]:

1. **It would deliver nothing.** Both dependent queries start `FROM adr_code_links`, and
   `adr_code_links` has **0 rows on both repos** (as do `adrs` and `intents`). Even a perfectly
   working blast-radius engine contributes zero to these builders here.
2. **One of its own collaborators is unwired.** `IntentAwareBlastRadiusEngine` needs five
   (`ProgramGraphStore`, `ADRCodeLinkStore`, `IntentStore`, `IntentGraphQueryEngine`,
   `IntentAwareBlastRadiusStore`); `IntentGraphQueryEngine` is constructed **0 times** in
   `extension.ts`.
3. **It is on-demand, not a batch builder.** Its entry point is `analyzeNode(rootNodeId)` — there
   is no driver that would decide which nodes to analyse during a rebuild. One would have to be
   written.
4. **It is incomplete.** `computeGovernanceSnapshotVersion()` carries a literal
   `// Mock versions for now` cache-invalidation placeholder.
5. Wiring an orphaned subsystem to satisfy a query that returns nothing anyway is precisely the
   pattern `CLAUDE.md` warns against.

**Option B**: both builders treat the table as an optional input. `KnowledgeHotspotBuilder` skips
the blast-radius `UPDATE` (leaving the column at its default 0, which the existing COALESCE pass
already normalises); `TestCoverageBuilder` drops just that `LEFT JOIN` and reads `blast_score` as
0. Both use a new shared `tableExists()` helper in `sqliteLoader.ts`. **The values produced are
identical to what the table would yield today**, since the driving table is empty.

## 2.2 The test the existing suite structurally could not provide

`src/test/store/missingIntentAwareImpactsTable.test.ts` — 3 tests against a database built
**without** the table.

This gap was real and worth naming: `knowledgeHotspot.test.ts` and `testCoverage.test.ts` each
**create `intent_aware_impacts` themselves**, with *different schemas from each other*
(`root_node_id, governance_score` vs `target_entity_id, impact_score`) [source]. Each test
provisions exactly what its own builder needs, which is exactly why neither could ever catch the
table's absence in production.

All 3 pass [live].

---

# Part 3 — The rebuild now completes

Driven against a **copy** of each repo's real `repository_brain.sqlite` with the same 13 builders
`extension.ts` constructs [live]:

**axios**
```
[rebuild] runFullRebuild() returned after 2421ms
  "status": "COMPLETED",
  "last_full_rebuild_end": "2026-09-13T06:27:42.911Z",
  "failed_at_step": "TEST_COVERAGE, DECISION_OUTCOMES, CAUSAL_REASONING, CHANGE_IMPACT",
  "diagnostics": "4 step(s) failed non-fatally: TEST_COVERAGE, DECISION_OUTCOMES, CAUSAL_REASONING, CHANGE_IMPACT"
[rebuild] AFTER close/reopen: {"status":"COMPLETED", ...same...}
```

**CraftConnect**
```
  "status": "COMPLETED",
  "diagnostics": "3 step(s) failed non-fatally: TEST_COVERAGE, DECISION_OUTCOMES, CAUSAL_REASONING"
[rebuild] AFTER close/reopen: {"status":"COMPLETED", ...same...}
```

**This is a real first.** Both repos previously persisted `RUNNING` / `KnowledgeHotspots` /
`diagnostics: null` — axios's from 2026-07-21, CraftConnect's from 2026-09-09 [prior]. They now
complete, record honest per-step diagnostics, and **the state survives close/reopen**, which is
the specific thing the savepoint leak destroyed. `KnowledgeHotspots` no longer appears in either
failure list, confirming Part 2's fix.

## 3.1 What the completed rebuild exposed: four more of the same bug class

The rebuild reaching the end is what made these visible for the first time [live]:

| Step | Error | Root cause |
|---|---|---|
| `TEST_COVERAGE` | `no such table: adr_file_links` | created **only** in `testCoverage.test.ts` |
| `DECISION_OUTCOMES` | `no such table: review_outcomes` | created **only** in 3 test files |
| `CAUSAL_REASONING` | `no such table: review_outcomes` | same |
| `CHANGE_IMPACT` (axios) | `UNIQUE constraint failed: change_risk_predictions.entity_id` | re-run without clearing prior rows |
| `PREDICTION_ACCOUNTABILITY` | `no such column: e.timestamp` | schema drift; caught internally |

`review_outcomes` is the sharpest instance. Three test files create it with **three mutually
incompatible schemas** [source]:

- `causalReasoning.test.ts`: `(entity_type, entity_id, created_at, is_approved, defects_found, security_issues)`
- `coverage_integration.test.ts`: `(id, entity_type, entity_id, is_approved, defects_found, security_issues, created_at)`
- `decisionOutcome.test.ts`: `(review_id, entity_type, entity_id, reviewer_email, reviewer_name, reviewer_accepted, defects_found, post_merge_incidents, review_duration_hours, created_at)`

There is no canonical production schema because the table was never designed — only mocked,
differently, per test. `src/review/` exists but `ReviewIntelligence*` is constructed **0 times**
in `extension.ts`, and nothing anywhere ingests code-review outcomes.

I fixed neither. They are the same class as Part 2 and each needs its own scoped decision; bundling
five more changes into this pass would violate the prompt's own one-fix-one-test-one-entry
constraint. They are recorded here and in `LIMITATIONS.md` §2.3.

---

# Part 4 — The bounded experiment

## 4.1 On the flag: not added, and why that is the better call

The prompt asked for a flag-gated `requireValidated: false` query path. **I did not add one**, and
I think that is right: `RepositoryBrain.query()` **already accepts `requireValidated` as a request
field** [source, `repositoryBrain.ts:226`]. The experiment only needs a caller that passes `false`,
which an experimental script does. Adding a production flag with no production consumer would be
orphaned code — the exact pattern `CLAUDE.md` #2 prohibits and that this whole investigation series
keeps finding. The prompt's intent (experiment enabled, product unchanged, unreachable from
chat/MCP) is fully met with strictly less risk.

## 4.2 Stage A — the filter is *not* what is hiding the knowledge

Querying both real repos across all 8 knowledge types [live]:

```
axios         rawTableRows=0  requireValidated=true  -> 0 items
axios         rawTableRows=0  requireValidated=false -> 0 items
CraftConnect  rawTableRows=0  requireValidated=true  -> 0 items
CraftConnect  rawTableRows=0  requireValidated=false -> 0 items
```

This **settles a real open question** from the prior report, which flagged `requireValidated: true`
as a blocker that would hide everything even after wiring. That is true in principle, but it is
**not the current cause**: there is no knowledge to hide. The blocker is entirely upstream.

## 4.3 Stage B — what the knowledge actually looks like

Since no real knowledge exists, a ground-truth accuracy check is impossible — and I will not
manufacture one. What *is* answerable is the **shape and calibration** of what these builders
produce. On a copy of axios's database I seeded `review_outcomes` using the schema
`decisionOutcomeBuilder` actually queries, ran the builder, and read the output [live].

**Inputs are synthetic. Nothing below is an accuracy claim.** Three reviews of one ADR: one clean,
one rejected with 3 defects and a post-merge incident, one accepted with 1 defect.

It produced **2 rows** — so the `observe()` path does work end to end, landing as
`lifecycle: candidate`, `validation: unvalidated` exactly as predicted [prior]:

**Row 1:**
```json
{"text":"UNGOVERNED_CLUSTER UNGOVERNED_CLUSTER outcome: FAILED (score 0/100, health STABLE, validity STABLE)"}
subject_id: UNGOVERNED_CLUSTER:UNGOVERNED_CLUSTER      confidence_score: 12.04
```

**Row 2:**
```json
{"text":"ADR ADR-001 outcome: STABLE (score 80/100, health STABLE, validity STABLE)"}
subject_id: ADR-001                                     confidence_score: 24.08
```

Three observations, all from the output itself:

1. **Row 1 is degenerate.** Its entity type and id are both the literal placeholder string
   `UNGOVERNED_CLUSTER`, its subject kind is `repository`, and the claim is internally
   inconsistent — `FAILED` at `0/100` while simultaneously `health STABLE, validity STABLE`. It
   is not about anything a developer could act on.
2. **Row 2's scoring does not track its own evidence.** Two of three reviews had defects and one
   caused a post-merge incident (`review_failure_count: 2`), yet the verdict is `STABLE` at
   `80/100`.
3. **Neither would pass the project's own gate.** `DEFAULT_VALIDATION_MIN_CONFIDENCE = 30` and
   `DEFAULT_PROMOTION_MIN_CONFIDENCE = 60` [source]. These rows score **12.04** and **24.08**.
   Even with the full validation lifecycle built, **both would be filtered out forever.**

## 4.4 Verdict: not good enough to justify building the validation lifecycle next

Stated plainly, as asked, without hedging.

The recommendation in `JUDGMENT_GAP_DEEP_DIVE_2026-09-12.md` §3 was to run this experiment
*before* investing weeks in the validation lifecycle. The experiment ran, and the answer is
**no — and the reason is more fundamental than "the knowledge is low quality."**

Three independent reasons, any one of which is sufficient:

1. **Two of the three builders have no production data source.** They read a table that exists
   only in tests, in three incompatible shapes, and RepoGuide ingests no code-review outcomes at
   all. Building a validation lifecycle for knowledge that cannot be produced is building the
   wrong layer.
2. **The third builder has a data source that is empty by nature.** `incidentIntelligence` works,
   but `incident_events` is 0 on both repos and nothing calls `insertEvent` in production. These
   are libraries, not operated services — they may never have incidents to ingest.
3. **The output would fail its own gate.** 12.04 and 24.08 against a validation bar of 30. Building
   the gate would not surface this knowledge; it would formally reject it.

**What I would do instead**, in order:

- **First, decide whether these three builders should exist at all.** They model governance
  artifacts — ADRs, code-review outcomes, incidents — that this project does not collect and that
  most repositories do not have in machine-readable form. That is a product question, and it is
  logically prior to any validation design.
- **If the answer is yes**, the missing prerequisite is *ingestion*, not validation: a real
  `review_outcomes` schema and a source to populate it. Weeks of lifecycle design in front of an
  absent data source is the same mistake in a new place.
- **Cheap and worth doing regardless**: fix the four newly-exposed bugs from §3.1. They are the
  same bounded class as Part 2 and each is small.

**One thing this experiment does NOT license concluding**: that the *concept* of accumulated
repository judgment is unworkable. It shows that *these three builders*, on *these two library
repos*, produce nothing worth validating. A codebase with real ADRs, real review data, and a real
incident feed might tell a different story — and none of the nine evaluation repos can test that.

---

# Part 5 — Files touched

| File | Change |
|---|---|
| `src/store/sqliteLoader.ts` | Release savepoint on the error path; new exported `tableExists()` |
| `src/hotspots/knowledgeHotspotBuilder.ts` | Blast-radius UPDATE skipped when `intent_aware_impacts` is absent |
| `src/coverage/testCoverageBuilder.ts` | Drops the `intent_aware_impacts` join when absent; `blast_score` reads 0 |
| `src/test/store/executeTransactionSavepointLeak.test.ts` | **new** — 5 savepoint regression tests |
| `src/test/store/missingIntentAwareImpactsTable.test.ts` | **new** — 3 tests against a DB lacking the table |
| `CHANGELOG.md` | Two `### Fixed` entries (savepoint leak; optional-table degradation) |
| `LIMITATIONS.md` | §2.3 update: the "crash" was a savepoint leak, now fixed; rebuild completes; four new bugs named |

**Verification:** `npm run compile` clean · `npx eslint src --quiet` clean ·
`npm run test:node` **901/901 pass, 0 fail**.

---

# Part 6 — Where reality diverged from this prompt's assumptions

1. **"Once the rebuild reaches steps 8, 9, 14, run the experiment."** It reaches them now, and
   two of the three fail there on a *different* missing table. The experiment's premise — that
   there would be knowledge to assess — did not hold (§3.1).
2. **The prompt expected a quality verdict on real knowledge.** There is none to assess. I gave a
   shape-and-calibration assessment on synthetic inputs instead, clearly labelled, plus the
   confidence-threshold measurement that settles the decision independently of accuracy (§4.3).
3. **The flag was unnecessary.** `requireValidated` is already a request field; adding a
   production flag would have been orphaned code (§4.1).
4. **The prompt framed two bugs as the blockers.** They were the *first* two. Fixing them revealed
   four more of the same class, which is the more important finding: the orphaned-dependency
   pattern here is systemic, not a pair of one-offs.
5. **`CHANGE_IMPACT`'s failure is not an orphan bug** — it is a `UNIQUE constraint` violation from
   re-running against a database that already has rows, i.e. the rebuild is not idempotent. A
   different defect class, newly visible only because the run now gets that far.

---

# Definition of Done

1. **Tests pass.** `npm run compile` clean; `npx eslint src --quiet` clean; `npm run test:node`
   **901/901**. The savepoint tests were additionally verified to **fail** against pre-fix code. ✅
2. **Called from a real production entry point.** `executeTransaction` is used at 31 call sites
   across 28 production modules; `tableExists` is called by both builders, which run in
   `RepositoryBrainOrchestrator.runFullRebuild()`, scheduled from `extension.ts:586`. Nothing
   added here is test-only. ✅
3. **No orphaned imports.** No parallel implementation added; no production flag added precisely
   to avoid creating one (§4.1). ✅
4. **Scratch artifacts cleaned up.** The rebuild driver and knowledge probe live in the session
   scratchpad, not the repo. The two prior-pass repro scripts remain under `scripts/` where the
   previous pass placed them; their savepoint assertion is now **also** in the real suite, as the
   prompt asked. No new repo-root files. ✅
5. **Docs updated in the same change.** `CHANGELOG.md` (two entries) and `LIMITATIONS.md` §2.3 —
   this pass was scoped to make that edit rather than defer it, and it did. ✅
