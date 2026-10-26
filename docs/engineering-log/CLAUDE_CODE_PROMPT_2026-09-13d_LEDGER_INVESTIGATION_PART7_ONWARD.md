# Claude Code prompt: continue the full-ledger investigation — Part 7 onward

## Purpose and where this picks up

`CLAUDE_CODE_PROMPT_2026-09-13b_FULL_LEDGER_INVESTIGATION.md` asked for an 8-part investigation
across 27 open ledger items. `FULL_LEDGER_INVESTIGATION_2026-09-13.md` completed Parts 1 and 2
properly and stopped at a clean boundary, per that prompt's own instruction. Parts 3, 5, 6, 7, and 8
remain (5 of #54's items moved to a separate implementation prompt and are out of scope here).

**Start with Part 7, not Part 3** — this is the prior pass's own recommendation, not just this
prompt's: Part 7's three items are the least characterized on the whole ledger (sourced from a
session task list, not a report), and one of them likely just closes against an existing finding
rather than needing fresh work. Do Parts 3, 5, 6, and 8 afterward, in that order, if time allows.

**Same discipline as the prior pass: if this doesn't fit in one sitting, stop at a clean part
boundary and report honest partial coverage.** Do not thin out later parts to touch all of them.
Investigation and scoping only — no production code changes in this pass (the items in this prompt
are all either genuinely uncharacterized or need real design work, not a quick fix; if something
turns out to be as trivial as #54 was, name it as ready-to-build and stop rather than fixing it
inline).

**Evidence labels**, same convention as the rest of this series: **[live]** = ran/reproduced in
this pass; **[source]** = read the real code; **[prior]** = an existing dated report or ledger row,
not re-verified.

**Update `docs/ISSUE_LEDGER.md` for every item touched, in the same change** — this is the real
deliverable, per Definition of Done item 6, same as every pass in this series.

---

## Part 7 — Barely-characterized items (do this first)

- **#24 (jest full-suite reliability — parallel/serial divergence).** `ROADMAP.md` already
  attributes the full suite's exclusion from CI to "pre-existing, unrelated flaky failures
  (worker-process resource contention, plus several test files calling `process.exit()` directly on
  failure)." Root-cause whether the parallel/serial divergence is the same cause, a subset of it, or
  something distinct: run the full suite both ways, capture which specific tests differ in outcome
  between the two modes, and check whether those specific tests are among the ones already known to
  call `process.exit()` or contend on worker resources. Get a real fix scope (which tests, what
  change) rather than confirming it's flaky and stopping there.
- **#26 (11 explanation-type questions report "Evidence telemetry was not produced").** Find the
  exact code path that emits that message, and run it against the specific questions that produce
  it. The key question this needs to answer: does it indicate a genuine retrieval/telemetry failure
  (nothing was actually retrieved, or the recording mechanism itself is broken), or is telemetry
  simply not being recorded for an answer that's otherwise fine? Those have very different urgency.
  If it's a recording gap rather than a retrieval gap, say so plainly rather than treating both as
  equally severe.
- **#27 (flow correctness scored 0% in axios eval).** Check this against
  `HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md` §2.5 first, which already found `scoreFlow()`
  returns 0 unconditionally when `behavioral_paths.json`/`call_graph_v2.json` are absent from the
  understanding directory — true on 7 of 8 evaluated repos including axios, a null-instrument
  problem, not necessarily a sign of wrong answers. Confirm directly [live] whether axios's 0%
  reproduces via that same missing-artifact path. If it does, this ledger item can likely be closed
  by merging it into that existing, already-diagnosed finding rather than treated as a separate open
  question — say so explicitly if that's what you find, don't leave two ledger rows describing the
  same root cause.

## Part 3 — Gate/verification design gaps

- **#12 (relation claims with no named file, anaphoric subjects, ordering claims).** Investigate
  whether the program graph could adjudicate an ordering claim ("A runs after B") when both symbols
  resolve to real graph nodes. Given #52's finding that the graph resolves only ~14-18% of real
  edges, any verifier built on it needs to fail toward "cannot verify" on a missing edge, not "claim
  is false" — design around that constraint explicitly, don't treat the graph as ground-truth-complete.
- **#13 (AnswerGate has no coverage/evidence-sufficiency check).** Scope a concrete design: what
  would "block or down-rank near-zero coverage" actually check, and would it have caught the known
  real case (a dead-code question passing at `coverageScore: 0`) without over-blocking a
  legitimately thin-but-correct answer? Use real recorded cases to test the proposed design's
  behavior, not hypothetical ones.
- **#14 (fabrication → refusal UX is inconsistent).** Scope a third outcome state — a graceful
  "insufficient evidence" answer, distinct from both a bald refusal and a passing vague hedge — and
  what would need to change in `AnswerGate`'s outcome model to support it.

## Part 5 — Quality/measurement (remaining items; #54 already handled separately)

- **#15 (mini-eval genuinely ~64%).** This isn't a scopeable engineering task. Instead: identify the
  2-3 lowest-scoring dimensions across the existing golden sets and produce concrete, plausible
  hypotheses for each — not fixes, just a real starting point for whoever picks this up.
- **#18 (evidence-packet tightening — never re-run against the real pipeline).** Confirm whether
  this is still worth attempting given everything that's changed in the retrieval/packing layer
  since 2026-07-14 (symbol-hint validation, intent-routing consolidation, the packing floor). If
  the pipeline has moved enough that the original hypothesis doesn't cleanly apply anymore, say so
  rather than reflexively re-running a stale experiment design.

## Part 6 — Decision support (remaining item; #6 already substantially covered as a #52 byproduct)

- **#16 (120 of 531 modules unreachable — keep-or-delete).** Pick the two or three largest clusters
  from the 2026-08-06 measurement (`src/runtime/*` at 18, `src/intent/*` at 14, semantic-eval at 9)
  and determine, per cluster, whether deletion is actually safe (genuinely dead) or whether the
  cluster is partially-wired the way `LIMITATIONS.md` §2.6 already found for `src/intent`/
  `src/evolution`/etc. A blanket "orphaned" label across 120 modules likely hides the same kind of
  real distinction it did there — don't assume uniformity across clusters.

## Part 8 — UI trust-visibility scoping

- **#4 (decomposition/retries/prompt-budget invisible in the UI).** The gate-status chip is a real
  precedent for surfacing pipeline-internal state without a UI redesign. Check whether the existing
  "Part N/M: ..." decomposition progress label already covers part of this, and scope the smallest
  realistic addition for retry visibility specifically — a minimal scope, not a full design pass.

---

## Constraints

- Investigation and scoping only, per the framing above.
- Every claim needs a `[live]`/`[source]`/`[prior]` label.
- Update `docs/ISSUE_LEDGER.md` for every item touched, in this same change.
- If the full scope doesn't fit in one sitting, stop at a clean part boundary and report exactly
  what's done/partial/not-started — same standing instruction as the prior pass in this series.
- Deliverable: a new dated file, `docs/engineering-log/FULL_LEDGER_INVESTIGATION_PART2_<today's
  date>.md`.

## What to report back

- Per part: what was found, with real scoping/estimates where the item warranted them.
- Whether #27 merges into the existing `scoreFlow` null-instrument finding or is genuinely separate.
- A "ready to build with no further investigation" list, same shape as the prior pass produced.
- An honest coverage statement: which parts got real treatment, which were partial, which weren't
  started.
