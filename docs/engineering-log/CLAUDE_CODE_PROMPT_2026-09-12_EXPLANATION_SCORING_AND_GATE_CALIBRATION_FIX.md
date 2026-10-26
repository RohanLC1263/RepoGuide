# Claude Code prompt: fix the explanation-scoring bypass and the gate's incumbent-model calibration

## Purpose

`MODEL_CEILING_ABLATION_2026-09-12.md` surfaced two real, distinct problems, both fixable. Do
both in this pass, in this order — the first is a measurement-correctness issue that should be
settled before anything downstream cites the corrected numbers; the second is a real product gap
that determines whether a better generator model can ever actually help a user. Read that report
in full first, along with `HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md` §5.1 (the claim being
corrected) and `LIMITATIONS.md` §3.3 (the existing, already-fraught history of this exact
fence-verification area — read it before touching that code, since this area has previously
see-sawed between over-blocking and under-blocking and a naive fix risks reopening a closed
issue).

Apply `CLAUDE.md`'s Definition of Done in full for this pass — this is a real fix, not an
investigation, so tests, changelog entries, and doc updates are required, not optional.

## Part 1 — Fix (or correctly relabel) the explanation-question measurement gap

### 1.1 First, determine what's actually true about `explainSelection`, don't assume

Before changing anything, establish: is `explainSelection` (the snippet-direct path) a real,
separate, shipped product feature — e.g., the code path used when a user right-clicks or
highlights code in the editor and asks "explain this selection" — as distinct from asking an
open-ended explanation question in chat without a selection? Or is it purely an artifact of how
the eval harness routes `explanation`-type questions, with no real chat-flow parallel?

Read `queryDispatcher.ts` and the chat/webview code that calls `explainSelection` in production
to answer this precisely. This determines which of the two fixes below is correct — get this
right before picking one.

### 1.2 Fix the eval harness to match reality

- **If `explainSelection` is a real, distinct, shipped capability** (selection-based explanation):
  the eval harness isn't wrong to test it for snippet-bearing explanation questions — but the
  resulting score has been miscommunicated as "how well RepoGuide explains code via its
  evidence-grounded understanding pipeline," which it does not measure, since it bypasses
  retrieval and synthesis entirely. In this case: (a) keep testing `explainSelection` for
  snippet-bearing questions, but (b) add real coverage of the evidence-pipeline explanation
  capability by converting some existing explanation questions to have **no** snippet (routing
  them through `this.queryDispatcher.query()` like every other question type), and (c) report the
  two as separate, clearly-labeled scores rather than one blended `explanation` composite.
- **If snippet-bearing routing to `explainSelection` was never meant to represent "how a user
  normally asks an explanation question"** and exists mainly as harness convenience: change the
  harness to route explanation questions through the normal evidence/query path
  (`this.queryDispatcher.query(question.question)`), the same as every other question type, and
  only use `explainSelection` for a real, separately-labeled "selection explanation" test if one
  is worth adding.

Whichever path is correct, the fix must ensure the `explanation` dimension score means one clear,
correctly-labeled thing, not an unlabeled blend of two different capabilities.

### 1.3 Re-run and report corrected numbers

Re-score `explanation` for both axios and CraftConnect's golden sets under the corrected routing.
Report the corrected composites next to the old (0.940 / 0.976) ones, explicitly, so the
correction is visible rather than silently overwriting history. Update
`HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md` §5.1's citation of these numbers to point to the
corrected measurement (or add a dated correction note if you'd rather not edit report prose
after the fact — either is fine, but the stale numbers must not be left uncorrected anywhere they
were cited as evidence).

### 1.4 Check whether this bug affects other question types too

`queryPipelineHarness.ts:264`'s condition is specific to `explanation` + `snippet`, but confirm no
other question type has a similar bypass hiding in the same file before considering this closed.

## Part 2 — Gate calibration: accept correct answers that aren't phrased like the incumbent model

### 2.1 Root-cause the exact fence-verification failure

The ablation's bl_1/bl_3 cases were blocked because NVIDIA's fenced code included an inline
explanatory comment (e.g., `// false for an absolute URL`) that the local model doesn't typically
add, and the verbatim/ordered-line fence check (`fenceLinesMatchInOrder`, per `LIMITATIONS.md`
§3.3) didn't tolerate it. Reproduce this exact failure first — replay the two blocked cases
through the real gate and confirm the specific check and reason code that fired, rather than
assuming the ablation report's diagnosis without re-confirming it against the live gate output.

### 2.2 Design a fix that doesn't reopen §3.3's closed issues

`LIMITATIONS.md` §3.3 already closed three real false-positive classes in this exact area
(resolved f-string placeholders, non-contiguous fence reproduction, a genuine catch that stays
blocked) and explicitly accepted one residual trade-off (a fence of only short generic lines
staying blocked). Any fix here needs to be evaluated against **all** of those existing cases, not
just the two new ones, using the existing regression tests for that area plus new tests for the
annotated-comment case. A plausible direction: tolerate trailing same-line comments that don't
alter the code's substantive tokens, verified by stripping comments before the ordered-line
match rather than requiring byte-identical lines — but design this from the real test suite's
existing cases, don't assume this is sufficient without checking it against them.

### 2.3 Verify against both the new and the old cases

- The two ablation cases (bl_1, bl_3) should now deliver instead of block, verified by replaying
  them through the real gate.
- Every existing test in the fence-verification area (§3.3's regressions, and the original
  fabricated-code catch that must **stay** blocked) must still pass. If a genuine fabrication
  case starts passing incorrectly because of this change, the fix is wrong and needs to be
  narrower — do not ship a fix that trades a false block for a false pass.

### 2.4 Scope check

This fix should be narrowly targeted at comment-tolerance in fence verification. Do not widen
gate tolerance generally as a side effect — if the investigation suggests other model-styling
differences (e.g., different whitespace conventions, different quoting style) also trip other
checks, name them as separate, out-of-scope findings for a future pass rather than fixing
everything at once.

## Constraints

- Real production code changes are in scope for this prompt (unlike the prior three
  investigation-only passes) — but every change needs its own test, its own `CHANGELOG.md`
  entry, and must not silently bundle unrelated changes.
- Do not touch the generator-model ablation harness (`scripts/eval_generator_ablation.js`) as
  part of this fix — it stays evaluation-only, separate from this pass's production fixes.
- Same evidence-labeling convention as the prior three documents: [live] / [source] / [prior].
- Update `LIMITATIONS.md` where this pass closes or changes something it currently describes
  (§3.3's residual, and anywhere §5.1-adjacent explanation-scoring claims live) — this is one of
  the few prompts in this series scoped to actually make that edit rather than deferring it, since
  it's now a real fix pass, not an investigation.

## What to report back

- Which of Part 1's two fix paths was correct, and why, with the production-code evidence that
  decided it.
- Corrected `explanation` composites for both repos, old vs. new, explicitly.
- The exact root-caused fence-verification failure reason from Part 2.1.
- Confirmation (with test output) that both new cases now pass and no existing regression test in
  this area broke.
- Full diff summary of every file touched, and the corresponding `CHANGELOG.md`/`LIMITATIONS.md`
  updates.
- Anywhere real source or test behavior diverged from this prompt's assumptions.

I'll independently spot-check the routing decision (Part 1.1) and re-run at least one of the two
previously-blocked cases against the fixed gate before treating this as settled.
