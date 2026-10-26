# Claude Code prompt: implement #2, #6, #8 — the three evidence-cleared fixes

Read `docs/engineering-log/ALL_8_ISSUES_EVIDENCE_2026-09-06.md` first for the exact evidence and
design behind each of these three. Unlike prior passes, this one **does** ship code — these
three cleared the evidence bar; the other five did not and stay untouched. Apply CLAUDE.md's
Definition of Done to each: tests pass, wired into the real entry point, no orphaned scratch
files, docs updated in the same change.

## 1. `#2` — packing floor rule (prefer this over the global reweight)

Implement the **floor rule**, not the global `lexicalRelevance` weight reduction — the report
found the floor rule rescues every known failure with ~16x less collateral disruption, and that
margin widened as the validation sample grew, which is the stronger signal. Design per the
report: an item whose raw `score` exceeds `0.95` gets a guaranteed packing slot, ahead of the
normal `blendedScore` sort, rather than competing with `lexicalRelevance`-boosted lower-score
items for the cut. Implement in `evidencePrompt.ts` wherever `blendedScore`-based sorting
currently drives the packing cut.

After implementing, **re-run the actual verification, not just the offline re-sort**: the
specific real questions this whole investigation traced (`llm_router.py` fallback chain, the
`/api/mission` endpoint question, the mission-ownership question — even though that last one
turned out to already work) plus a handful of the 22-question broadened sample, live, end to end.
Confirm the packed set actually contains what the offline prediction said it would, and that
nothing in the existing `test:*` suites regresses. Update `LIMITATIONS.md` §3.5's status —
this closes its documented "open remainder" (duplicate-suppression/dedup-at-packing); say so
plainly in the entry rather than leaving the old wording standing.

## 2. `#6` — `planningModel` override

Exact change already specified in the evidence report: add `repoguide.planningModel` to
`package.json`'s `contributes.configuration` (mirror `repoguide.inferenceModel`'s entry,
default `qwen2.5-coder:3b`), and in `performanceConfig.ts`'s `getProfile()` add the same
two-line config-read + `REPOGUIDE_PLANNING_MODEL` env-override pattern already used for
`inferenceModel`/`embeddingModel`. Add or extend a unit test covering the override path the same
way `inferenceModel`'s override is presumably already tested — confirm that test exists and
extend it, don't assume coverage without checking.

## 3. `#8` — JSON schema enforcement for `fileAnnotationEngine.ts`

Before wiring this into production, close the one gap the evidence report explicitly flagged as
untested: **re-run the prototype's latency/reliability comparison under real contention** —
concurrent background comprehension/annotation traffic plus an interactive query sharing one
Ollama instance, the same condition the original CraftConnect test session actually hit (visible
in its `ps poll failed`/`timed out waiting for unload` log lines). If the 46% latency win holds
up under contention, proceed; if it degrades or reverses, report that honestly rather than
shipping on the idle-condition number alone.

Also run a **content-accuracy check**, not just a structural-validity check, before shipping:
schema enforcement guarantees shape, not correct values (the report's own disclosed caveat).
Compare a real sample of annotations produced with vs. without schema enforcement for
substantive correctness (role classification accuracy, `key_symbols` correctness) against
manual/ground-truth judgment on a handful of files — confirm the faster path isn't trading
accuracy for speed.

If both checks hold up: wire `format` (a real JSON Schema, not just `"json"`) into the actual
Ollama call in `fileAnnotationEngine.ts`, **keep the existing parse/validate step as a
defense-in-depth check** on field values per the report's own recommendation — don't remove it
just because the shape is now guaranteed. If either check doesn't hold up, don't ship it — report
the real numbers and recommend against, which is a legitimate outcome here.

## Deliverable

Report back per fix: what was implemented, the real before/after verification (not the offline
prediction restated as fact), full test-suite status, and the `LIMITATIONS.md`/`CHANGELOG.md`
updates made. If `#8` doesn't clear its two gating checks, say so and leave it unshipped rather
than forcing a "3 for 3" result.
