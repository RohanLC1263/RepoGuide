# Claude Code prompt: implement the items the Part 7/Part 3 investigation cleared as ready-to-build

## Purpose

`FULL_LEDGER_INVESTIGATION_PART2_2026-09-13.md` root-caused #24, #26, and #27 and marked the first
two "ready to build, no further investigation needed." This is a real implementation pass, same
discipline as `CLAUDE_CODE_PROMPT_2026-09-13c_IMPLEMENT_READY_LEDGER_ITEMS.md`: apply `CLAUDE.md`'s
Definition of Done in full, per item, its own test, its own `CHANGELOG.md` entry, no bundling. Also
closes out #49's confidence-calibration measurement, left dangling from that prior implementation
pass.

**Update `docs/ISSUE_LEDGER.md` for every item this pass touches, in the same change.**

---

## 1. Fix the jest full-suite reliability items (#24)

`run-tests.js`'s `JEST_EXCLUDED` currently names 7 files. Root cause is known for all 7 — fix what's
fixable, re-verify what might already be moot:

- **5 schema-drift fixtures** (`coverage_integration`, `testCoverage`, `repositoryBrainE2E`,
  `repositorySimulation`, `knowledgeValidity`): these encode the *old* drift — e.g. one creates
  `incident_events` with a `timestamp` column that `#53`'s fix already removed from the real
  builders (production's only CREATE, `IncidentEventStore`, defines `created_at`). Align each
  fixture's schema to the real production CREATE statements (check `src/store/` for the actual
  CREATE TABLE strings — don't guess from the builder queries alone), not the other way around.
- **1 mock defect** (`typeScriptProjectContext`): `ts.createProgram` spy installed twice. Fix the
  test setup so it's installed once.
- **1 worker crash** (`knowledgeHotspot`): re-check first — its subject changed under #22
  (`KnowledgeHotspotBuilder` no longer throws on the missing `intent_aware_impacts` table). It may
  already pass; don't apply a fix that isn't needed.
- After each fix, remove that file from `JEST_EXCLUDED` and confirm `npm run test:jest` stays green
  with it included, both in parallel and `--runInBand` where relevant.
- Live-verify the end state: run the full suite both ways one more time and report the actual
  pass/fail counts, same as the investigation pass did.

## 2. Emit telemetry from `explainSelection` (#26)

- `QueryDispatcher.query()` calls `telemetrySink` at 3 sites; `explainSelection` calls it zero
  times, which is why `validateEvidenceContracts()` reports "Evidence telemetry was not produced"
  for every explanation-type question that goes through the selection path — a recording gap, not
  a retrieval failure (14/14 of the flagged questions retrieved real cited files in the
  investigation pass).
- Build a telemetry snapshot inside `explainSelection` (same shape used at the existing 3 call
  sites) and emit it via `telemetrySink` before returning.
- Test: `contractValidation.passed` is true for an `explainSelection` call with real evidence.
- Re-run the axios eval and report the corrected count — the investigation predicted it should drop
  from 14 to ~7 after the 2026-09-12 routing split; confirm or correct that number.

## 3. Fix the `scoreFlow` null-instrument's artifact mismatch (#27)

- `CallGraphBuilderV2` writes `call_graph_v1.json` into `.repoguide/` root; `scoreFlow` reads
  `call_graph_v2.json` from `understanding/`. That mismatch alone makes `avgFlow` score 0 on every
  repo except yarn (which happens to have both files from unrelated causes) — independent of
  whether `behavioral_paths` exists.
- Align the two: either have the builder also write to the path/name the scorer reads, or point the
  scorer at the real output. Pick whichever is more correct for the codebase's conventions — check
  how other `understanding/*.json` artifacts are named and located first.
- **Live-verify honestly:** after the fix, does `avgFlow` become non-zero on axios and CraftConnect
  (neither of which has `behavioral_paths.json`)? If `scoreFlow`'s formula requires *both* artifacts
  to produce a non-zero score, say so plainly — that would mean this fix alone doesn't resolve the
  null-instrument problem, and `behavioral_paths` (a declared-but-never-implemented comprehension
  stage) remains the harder, unbuilt half. **Do not build `behavioral_paths` in this pass** — that's
  real design work, out of scope here; just report what the artifact-mismatch fix does and doesn't
  change.
- Test: a real test asserting `scoreFlow` reads the artifact the builder actually produces.

## 4. Finish and report the #49 confidence-calibration measurement

The prior implementation pass wired `queryPipelineHarness.ts` to capture real
`confidenceFromGate()` output instead of hardcoding `confidence: null`, and started a background
run (`ax_orient_1`) against axios, but no result was ever reported — no `eval_data/*confidence*`
file and no `CHANGELOG.md` entry exist yet.

- Check whether `ax_orient_1` (or any later run) completed. If not, re-run it to completion against
  both axios and CraftConnect's existing golden question sets.
- Report the correlation between confidence bucket (`low`/`medium`/`high`) and each question's
  existing correctness scoring — a grouped mean-correctness-per-bucket comparison is sufficient.
- **Report the result honestly whichever way it goes**, per the original prompt's instruction — if
  confidence doesn't track correctness, or is inverted, say so, and name what in
  `confidenceFromGate()`'s current logic (e.g. the `avgScore` half) most likely explains it. Don't
  attempt to fix calibration itself here, only measure and report it.
- Deliverable: results in `eval_data/`, plus the `CHANGELOG.md` entry and ledger update this item
  has been missing.

---

## Constraints

- Real production/test code changes, in scope for items 1-3; item 4 is measurement-only, per its
  original scope.
- Each item needs its own test(s) and its own `CHANGELOG.md` entry.
- Item 3's `behavioral_paths` half stays explicitly out of scope — name it as remaining work, don't
  build it.
- Update `docs/ISSUE_LEDGER.md` for every item touched, moving #24/#26 to Fixed and #27/#49 to
  whatever their real post-fix state is (don't mark #27 Fixed if `behavioral_paths` is still needed
  for a non-zero score on repos lacking it — that would misstate the ledger).
- Every claim needs a `[live]`/`[source]`/`[prior]` label, same convention as the rest of this
  series.
- Deliverable: a new dated file, `docs/engineering-log/TIER2_IMPLEMENTATION_<today's date>.md`.

## What to report back

- Per item: confirmation of the fix (or honest partial/negative result for item 3), test output,
  and the `CHANGELOG.md` entry.
- Item 1: final jest pass/fail counts, parallel and `--runInBand`, and which of the 7 excluded files
  got removed from `JEST_EXCLUDED`.
- Item 2: the corrected axios telemetry-gap count.
- Item 3: whether `avgFlow` actually goes non-zero on axios/CraftConnect after the artifact-path
  fix, stated plainly either way.
- Item 4: the actual confidence-vs-correctness correlation found.
- Anywhere real source diverged from this prompt's assumptions.

I'll independently re-verify this report's most load-bearing claims against real source before
treating it as settled, same as every other report in this engagement.
