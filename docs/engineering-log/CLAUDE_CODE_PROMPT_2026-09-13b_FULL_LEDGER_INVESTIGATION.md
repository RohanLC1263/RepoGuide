# Claude Code prompt: investigate every open item on the issue ledger — real scoping, not implementation

## Purpose and framing (read this before starting)

`docs/ISSUE_LEDGER.md` now lists 27 open items, spanning everything from a well-documented model
ceiling to a security-relevant inconsistency nobody has looked at yet. They are not all at the same
stage of readiness: some are already root-caused and estimated down to the day (ready to build,
this prompt should just confirm nothing drifted); some are found-and-classified but never scoped
into a real approach or estimate (this prompt's real job); and a few are barely more than a title
(this prompt's most valuable work). Treating all 27 identically would produce a shallow one-line
check on each — worse than useless, since a shallow "still seems fine" on an item nobody actually
re-ran is how stale claims accumulate in this project's own history (see `LIMITATIONS.md`'s stacked
correction notes, and the pasted-recap incident that motivated rebuilding this ledger in the first
place).

**This is explicitly a large ask. Say so if it doesn't fit in one sitting.** Work through the parts
in order. If time runs out, stop after finishing a part cleanly and report exactly which parts are
done, which are partial, and which weren't started — do not compress remaining parts into a shallow
pass just to touch every item. That is the same standing instruction this project has followed
every prior round: an honest partial result beats a forced complete one.

**No production code changes in this pass**, with one narrow exception noted in Part 5 for item
#54 (trivial enough that scoping and fixing are the same amount of work — everywhere else, scope
and report, don't implement). Apply `CLAUDE.md`'s Definition of Done to this document itself where
relevant (items 3-6): no orphaned claims, and **update `docs/ISSUE_LEDGER.md` in the same change**
for every item this pass touches — that update *is* this prompt's real deliverable, more than the
report file.

**Evidence labels**, same convention as the rest of this project's investigation series:
**[live]** = ran/reproduced it in this pass; **[source]** = read the real code; **[prior]** = an
existing dated report or ledger entry, not re-verified.

For every item below, the concrete output is: **(a)** confirm the ledger row is still accurate
against real code/behavior today, correcting it if not, and **(b)** for anything not yet at
"ready to build" status, produce a real approach and a real estimate — not a restatement of the
problem.

---

## Part 1 — Fast re-verification: items already fully scoped, just confirm nothing drifted

These already have root causes, estimates, and (for two of them) full prior investigation reports.
The job here is a live check, not fresh investigation — most of this part should be quick.

- **#1, #2** (branch-logic reasoning ceiling; plausible-structure padding) — replay one real case
  each against the current code and current default model, confirm the failure mode is unchanged.
  Do not re-run the full historical battery; one live reproduction each is enough to confirm "still
  true," per this ledger's own confirm-don't-re-litigate convention.
- **#19** (first-run readiness gating / zero-chunk false-success bug) — this was scoped 2026-07-12
  against `src/health/startupCheck.ts` and `extension.ts`'s activation path. Confirm those files
  still match the described shape (activation control flow has had other work land since July) and
  that the ~1-day phase-one estimate still holds. If the surrounding code has changed enough that
  the original plan needs adjusting, say so and adjust it — don't silently carry a stale plan
  forward.
- **#51** (wire 3 finished-but-unwired comprehension builders) — confirm `TypeAnnotationMapBuilder`,
  `InheritanceMapBuilder`, and `ImportGraphBuilder` are still complete, still untested-in-production,
  and still uninstantiated in `runFullComprehension`. This is the closest thing on the ledger to a
  free action item — if it's still accurate, say so plainly and flag it as ready for an
  implementation prompt with no further investigation needed.
- **#53** (four orphaned-table bugs found when the 2026-09-13 rebuild finally completed) — confirm
  the four failures (`adr_file_links`, `review_outcomes` ×2, the `CHANGE_IMPACT` non-idempotency,
  the `PREDICTION_ACCOUNTABILITY` schema drift) still reproduce identically. These are also
  candidates for a follow-up implementation prompt if confirmed unchanged.
- **#10, #11** (shared-constant-cluster numeric collision; fence elision placeholders) — both were
  deliberately deferred with clear reasoning already on record. Confirm each still reproduces as
  described; do not attempt to fix either here.

## Part 2 — The comprehension/judgment-gap cluster: real scoping, not just "it's a design gap"

`JUDGMENT_GAP_DEEP_DIVE_2026-09-12.md` classified these as design gaps but did not scope
implementation approaches in detail (that wasn't its job — this prompt's is).

- **#47** (`module_understanding`/`concept_map`/`project_synthesis` have zero builder code) — this
  is the single highest-judgment-impact item on the whole ledger per the source report's own
  ranking. Investigate concretely: what would a minimal, honest first version of each actually
  contain? Is deterministic aggregation over existing per-file/per-module artifacts (`file-
  structures.json`, `lexical_map.json`) a viable v1, or does it genuinely require LLM synthesis?
  What would staleness invalidation need to look like so a synthesized model doesn't silently go
  wrong when code changes underneath it? Produce a real scoped proposal (even if the honest
  conclusion is "still a multi-week design problem, not attemptable this pass") — don't just
  restate that no builder exists.
- **#48** (feedback capture is write-only; consumption is a discarded no-op stub) — investigate
  what the smallest safe version of "a correction influences a future related answer" could look
  like, without redesigning the whole retrieval/synthesis stack. Consider: could a correction be
  scoped to suppressing/down-weighting one specific evidence item for one specific
  symbol/file, rather than attempting any generalization? Report the real risk of over- or
  under-generalizing whatever minimal design you find, honestly — this is exactly the kind of
  problem this project has previously walked away from when the risk didn't pencil out (see ledger
  #30), so a genuine "this isn't safe to build yet, here's why" is a valid, useful answer.
- **#49** (confidence score ignores answer content, never calibrated) — the bounded, ~2-day
  measurement step (capture `confidence` in the harness, correlate against `factualCorrectness` on
  the existing golden sets) is already scoped and could go straight to an implementation prompt if
  you confirm it's still accurate. The harder half — what would a confidence signal that actually
  uses the answer/gate outcome look like — needs real scoping here: what inputs would it need that
  the current formula lacks, and is there a cheap first cut (e.g., factoring in the gate's
  pass/revise/block outcome, which costs nothing new to compute) before attempting anything more
  ambitious?
- **#52** (call graph resolves ~1 in 6 real edges; disambiguation logic already exists elsewhere) —
  read `relationshipResolver.ts`'s TS-compiler-based `handleCall()` (the semantic/canonical-fact
  pipeline's existing disambiguation) and `edgeResolver.ts`'s four current strategies side by side.
  Produce a real estimate for porting type-based disambiguation into the call-graph pipeline
  specifically — not a restatement that the fix is "known." Flag any reason it might be harder than
  it looks (e.g., does `relationshipResolver.ts` already have access to the type information at the
  point `edgeResolver.ts` needs it, or would this require plumbing type data through a pipeline that
  doesn't currently carry it?).
- **#55** (symbol-hint orientation fallback only fires on Python/ASGI-shaped repos) — investigate
  what a JS/TS-appropriate equivalent trigger would look like (there is presumably some
  JS/TS-idiomatic signal analogous to `framework_lifespan`/`cli` with `__main__` — e.g. a
  `package.json` `"main"`/`"bin"` entry, or the most-imported file). Propose one, and note whether
  it's safe to add without the same over-fitting risk the current Python-only version was built
  against (it was validated only against CraftConnect — don't repeat that mistake by validating a
  new fallback against only one more repo).
- **#50** (10 of 13 builders need per-domain modelling) — do **not** scope implementation for this;
  it's explicitly gated behind ledger item #23 (a product decision, not yet made). If anything in
  this investigation pass bears on that decision (e.g., a builder that's clearly still worth having
  regardless of the ADR/review/incident-tracking question), name it, but don't produce a build plan.

## Part 3 — Gate/verification design gaps: scope an approach for each

- **#12** (relation claims with no named file, anaphoric subjects, ordering claims) — the file-
  reading oracle approach that closed the file-named case (§2.1) structurally can't handle these.
  What would? Investigate whether the program graph (already queried elsewhere) could adjudicate an
  ordering claim like "A runs after B" if both symbols resolve to real nodes, and what the false-
  positive risk would be given the graph's own ~14-18% edge-resolution rate (ledger #52) — a claim
  verifier built on top of a graph that's already known to under-resolve edges needs to fail toward
  "can't verify" on missing edges, not "claim is false."
- **#13** (AnswerGate has no coverage/evidence-sufficiency check) — scope a real design: what
  would "block or down-rank when coverage is near zero" concretely check, and against the two known
  real cases (a dead-code question passing at `coverageScore: 0`), would the proposed design have
  caught them without over-blocking legitimately-thin-but-correct answers?
- **#14** (fabrication → refusal UX is inconsistent) — scope what a graceful "insufficient evidence"
  answer state would look like as a third outcome distinct from both a bald refusal and a passing
  vague hedge, and what would need to change in `AnswerGate`'s outcome model to support it.

## Part 4 — Retrieval/graph structural backlog: re-scope against current reality

These were scoped weeks ago (some in July). Confirm the numbers/decisions still hold before
treating any of them as ready.

- **#20** (richer graph edges initiative — `include_router`/`add_middleware`/DI/registry
  reachability) — this was scoped 2026-07-24 as "a multi-round initiative, not a piecemeal fix."
  Given the framework-registration work that *has* shipped since then (route decorators, bare
  `lifespan=` — ledger #36), does the remaining scope look any different today? Re-scope with
  current numbers rather than assuming the July estimate still holds untouched.
- **#8** (3 framework-registration shapes still missing: `on_startup=`/`on_shutdown=` list form,
  `functools.partial`/instance-variable lifespans, `@app.on_event(...)`) — confirm these are still
  unbuilt and get a real per-shape estimate, since the two shapes that *were* built turned out to
  need real research passes first (per `ISSUES_3_FASTAPI_REGISTRATION_PATTERNS_RESEARCH_2026-09-07.md`)
  rather than being quick — these three may need the same.
- **#9** (`dependency_injection` query-category has no explicit mapping) — small, but confirm it's
  still a one-line gap and not something that's grown teeth since 2026-09-09.
- **#7** (MCP raw-evidence tools carry no staleness flag) — confirm still true, get a real estimate
  for threading `EvidencePacketBuilder`'s `checkStale` logic through to the three MCP tools that
  bypass it.
- **#5** (Ruby/PHP/Swift: no tree-sitter grammar) — this is structural, not a quick fix. Get a real
  scope: is this three separate efforts, or is there a shared harness from adding the existing seven
  languages that would make additional languages meaningfully cheaper than the first seven were?

## Part 5 — Quality/measurement items

- **#15** (mini-eval genuinely ~64%) — this is open-ended answer-quality work by design, not a
  scopeable engineering task. Instead: identify the 2-3 lowest-scoring dimensions across the
  existing golden sets and name concrete, plausible hypotheses for each (not fixes) — giving whoever
  picks this up next a starting point instead of an undifferentiated "improve the score" task.
- **#18** (evidence-packet tightening — re-run against the real pipeline never happened) — confirm
  whether this is still worth attempting given everything else that's changed in the pipeline since
  2026-07-14 (symbol-hint validation, intent-routing consolidation, the packing floor). If the
  packing/retrieval layer has moved enough that the original hypothesis no longer applies cleanly,
  say so rather than reflexively re-running a stale experiment design.
- **#54** (misleading self-reported numbers: axios's "151 entry points," `totalEdges` mislabeling)
  — **this is the one exception to "no production code changes."** Both fixes are small and
  well-understood (narrow the event-handler detection pattern to exclude `examples/`-directory
  subscription noise; rename or add a note to `totalEdges` clarifying it counts resolved edges
  only). If confirmed unchanged, fix both directly, with tests, per the normal Definition of Done
  — don't leave two one-line-scoped items sitting in the ledger for a whole separate implementation
  prompt.

## Part 6 — Decisions needing more information, not a decision

- **#6** (seven semantic providers stuck in shadow mode) — gather what's actually needed to promote
  even one language to authoritative status, and what the real risk of doing so is (regressions on
  what currently works via the existing tree-sitter/lexical path). This informs the decision; it
  does not make it.
- **#16** (120 of 531 modules unreachable — keep-or-delete) — the 2026-08-06 measurement grouped
  these into clusters. Pick the two or three largest clusters and determine concretely, per cluster,
  whether deletion is safe (genuinely dead) or whether any cluster is a partially-wired case like
  the ones `LIMITATIONS.md` §2.6 already found (`src/intent`, `src/evolution`, etc.) — a blanket
  "orphaned" label across 120 modules likely hides real distinctions the way it did there.

## Part 7 — Barely-characterized items: this is where the real new investigation work is

These are currently just a title in the ledger, sourced from a session task list rather than a
report. They deserve the same live-verification rigor as everything else in this project's history
— find the actual root cause, don't just confirm a one-line description.

- **#24** (jest full-suite reliability — parallel/serial divergence) — root-cause it. `ROADMAP.md`
  already notes the full suite has "pre-existing, unrelated flaky failures (worker-process resource
  contention, plus several test files calling `process.exit()` directly on failure)" that keep it
  out of CI. Is the parallel/serial divergence the same cause, a subset of it, or something new?
  Get a real fix scope, not just a confirmation that it's flaky.
- **#26** (11 explanation-type questions report "Evidence telemetry was not produced") — find out
  what specifically emits that message, on which real questions, and whether it indicates a genuine
  telemetry gap (nothing recorded, but the answer might still be fine) or an actual retrieval
  failure underneath it. This distinction matters a great deal for how urgent it is.
- **#27** (flow correctness scored 0% in axios eval) — cross-check against `HOW_REPOGUIDE_
  UNDERSTANDS_CODE_2026-09-12.md` §2.5 first: that report already found `scoreFlow()` returns 0
  unconditionally when `behavioral_paths.json`/`call_graph_v2.json` are absent, which is true on
  seven of eight evaluated repos including axios — a null instrument, not necessarily wrong answers.
  Confirm whether this is the same root cause already on record (in which case this ledger item can
  likely be merged into/closed against that existing finding) or a genuinely separate issue.

**Not in scope for this prompt: #25** (CraftConnect's `studio_read`/`studio_write` ownership-check
divergence). That's a different repository, not RepoGuide, and this prompt (like `CLAUDE.md`) is
scoped to this repo. Leave it on the ledger as-is; it needs its own investigation pass run against
the CraftConnect codebase, not bundled here.

## Part 8 — UI trust-visibility scoping

- **#4** (decomposition/retries/prompt-budget invisible in the UI) — the gate-status chip already
  shipped as a precedent for how to surface pipeline-internal state without redesigning the UI.
  Scope a similarly minimal addition for decomposition/retry visibility specifically (e.g., does the
  existing "Part 2/5: ..." progress label already partially cover decomposition, and what's the
  smallest addition that would make a retry visible the same way?). A real, minimal scope — not a
  full design.

---

## Constraints

- Investigation and scoping, not implementation, except for the single named exception in Part 5
  (#54).
- Every claim needs a `[live]`/`[source]`/`[prior]` label, same as the rest of this series.
- **Update `docs/ISSUE_LEDGER.md` for every item touched, in this same change** — correct anything
  that turned out to be stale, add real estimates/approaches where this pass produced them, and move
  anything that's now genuinely "ready to build with no more investigation needed" into a clearly
  marked state so the next prompt can pick it up without re-deriving this pass's work.
- If the full scope doesn't fit in one sitting, stop after a clean part boundary and say exactly
  which parts are done/partial/not-started. Do not thin out later parts to fake completeness.
- Deliverable: `docs/engineering-log/FULL_LEDGER_INVESTIGATION_2026-09-13.md`, plus the ledger
  updates described above.

## What to report back

- Per part: what was confirmed unchanged, what was found stale and corrected, and what real new
  scoping/estimate was produced.
- A short "ready to build with no further investigation" list — the items (like #51, #53, possibly
  #19 and #54) that came out of this pass fully build-ready, so the next prompt can go straight to
  implementation without re-litigating anything.
- Anywhere this pass found something that changes ledger item #23's product decision or should be
  surfaced to inform it.
- An honest account of coverage: which of the 8 parts got real, non-shallow treatment, and which
  (if any) had to be deferred.
