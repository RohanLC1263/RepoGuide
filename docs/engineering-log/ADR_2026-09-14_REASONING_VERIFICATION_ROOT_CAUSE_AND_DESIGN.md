# ADR: Close the reasoning-verification gap behind RepoGuide's "unreliable explainer" finding

**Status:** Accepted — Phase 1 shipped and independently verified 2026-09-16; Phase 2 (ledger #12) not yet started
**Date:** 2026-09-14
**Deciders:** Rohan
**Inputs:** `REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md`; `LIMITATIONS.md` §1.1-§1.3, §2.1; `docs/ISSUE_LEDGER.md` #1, #2, #3, #12, #28, #29, #47-#50; the four competitor architecture reports (Claude Code, Cursor, Codex, Qoder)

**Revision note.** Rev. 1 proposed the §1.3 boolean-consistency verifier as the first build and
used `sm_bool_3` as its demo case. A review against source and the capability report's own data
found that mismatched: `sm_bool_3`'s error is a fabricated call edge (`nextValue → transform`
doesn't exist), not a misevaluated condition — it's ledger #12's failure shape, not §1.1/§1.3's.
The review also found the Decision's premise-extraction step assumed `guard_clause` facts already
carry parsed boolean structure; they don't — `factExtractor.ts:233` stores only
`nodeText(condition, ...)`, raw text. And the two out-of-sample repos (sampler, strong_migrations)
can't validate a boolean evaluator at all: Go has condition facts but no value facts, Ruby has
none. This revision reorders the plan around those findings. The §1.3 background, the ledger #29
rejection, and the scoping-out of RepositoryBrain and language parity are unchanged — they held up.

## Context

The capability report measured RepoGuide against two codebases it had never indexed and found a
specific, consistent pattern: it is a reliable *finder* (5/5 on "where is X" / "how does this
start") and an unreliable *explainer* (0/2 on dependency impact, 1/4 on conditional logic, one
answer confidently wrong with an invented call path). About 1 answer in 8 was wrong and
indistinguishable from a correct one — same gate outcome (`pass`), same badge (`high`).

That gap is the actual distance between "answers questions about code" and "understands a
codebase the way the engineer who built it does." An engineer doesn't just recall that a
condition exists — they trace whether *this* execution reaches *that* branch, and whether *this*
function actually calls *that* one, and they know when they're guessing versus when they've
checked. Every `AnswerGate` check (§7.1 of the capability report) verifies **existence** — does
this quote, file, path, or number appear in the evidence — never **validity** — does the cited
evidence actually entail the stated conclusion. A fabricated call path fails existence checks and
gets blocked. A *real* condition, quoted correctly, reasoned about *incorrectly*, or a call that
was never made but is asserted anyway, passes every existence check there is.

That last shape — an asserted call that doesn't exist — is what actually broke `sm_bool_3`
(capability report §10.2): the answer claimed `transform` runs on every sampled value because
"`nextValue` calls `transform`". That call is not in the code; `transform` is only reachable from
the two interactive-shell paths. This is a **relation claim**, the unnamed-call half of ledger
#12, not a boolean-condition inversion. It matters for sequencing, because it changes which
already-scoped, already-partially-validated design is the right one to finish first.

Two separate pieces of prior art are relevant, and they target two different failure shapes:

### §1.3 — boolean/branch-consistency self-check (targets condition misevaluation)

`LIMITATIONS.md` §1.3 ran this investigation on 2026-07-11. A same-model-tier re-ask, given the
answer's own quoted condition and asked whether it supports the stated conclusion, **failed the
step-1 gate: 0/3 real contradictions caught** — it reproduced the identical inversions the
generator made. The cause was isolated: the same three cases, re-encoded with opaque symbols
(`P`/`Q`/`R`) instead of real identifiers, were traced correctly, 3/3, with clean step-by-step
boolean reasoning. **The model can evaluate the boolean. Real-world identifiers trigger a
plausibility prior that overrides correct evaluation.** A refined design — neutralize the
code/rule side, ask which abstract branch fires, classify the conclusion from a closed candidate
set — reached 3/3 caught, 0/5 false-flagged **on paper**, across all 8 cases. It also surfaced two
further failure modes: negation crossing an assignment traced wrong unless mechanically inlined,
and non-abstention on unpinned premises (the verifier picked a branch instead of reporting
`UNDETERMINED` when a probe left a variable unspecified — abstention cannot be delegated to a
model call; premise completeness has to be checked deterministically first). It was **deferred**
because the refined design needed six new mechanical sub-components, **each validated against
exactly the one case that motivated it** — the single-case-overfit shape this repo has a written
postmortem about (`LANGUAGE_HACK_CLEANUP_REPORT.md`). Estimated 3-5 days for a properly
generalized, independently-revalidated version.

**What's still missing to finish this, confirmed in this revision:** the parsed boolean structure
§1.3's design needs doesn't exist yet as data. `guard_clause` facts store only raw condition text
(`factExtractor.ts:233`); parsing and neutralizing that text into evaluable structure is new work,
and it's most of the "six components" §1.3 already flagged as the expensive part. And neither
out-of-sample repo from yesterday's run can validate it: sampler (Go) has condition facts but no
`numeric_threshold`/value facts (capability report §4.3); strong_migrations (Ruby) has zero facts
of any kind. A held-out TS/JS/Python repo with its own boolean-question set is needed before this
is buildable, let alone before it clears its own validation bar.

### Ledger #12 — unnamed relation-claim verification (targets fabricated calls — fits `sm_bool_3`)

The gate already closed *named*, file-scoped USE claims (`relationClaimVerifier.ts`, check 6c):
given a claim of the form "`<file>` calls/uses `<symbol>`", it re-reads that file's real source,
strips comments and definition-position occurrences, and flags what remains — no model call. On
the one adversarial case it was measured against (`adv-hot-3`), both passes together caught 10 of
10 fabricated claims with zero violations on two accurate answers (`relationClaimVerifier.ts:
129-130`). That number is real but thin — one recorded run, ten claims inside it — not a broad
precision study, which matters for how much weight to put on it below.

What #12 leaves open is the **unnamed** half: "X calls Y" with no file named, which is exactly
`sm_bool_3`'s shape (`nextValue` → `transform`, asserted, never named to a specific file). Ledger
#12 already scopes this: verifiable via `calls`/`calls_method` graph edges, but the graph's
recall is incomplete, so the check must be **one-sided** — support a claim when the edge is
found, downgrade to unverified on a missing edge, never block on absence alone (a missing edge
isn't proof of absence). Estimated 2-3 days, and it directly benefits from yesterday's correction
to the graph's real quality: 68.6%-97.2% resolution against in-repo-named calls (not 14-18%),
including 97.2% on sampler specifically — strong ground truth for exactly the repo `sm_bool_3`
came from.

Ledger #29 already tried and **declined** the obvious alternative to either of these — a
different-lineage second model as cross-check. 4/4 on the cases that motivated it, reversed to
0/14 on a broader validation, manufactured false alarms, and the two models can't co-reside in the
project's VRAM budget. Active NO-GO, not revisited here.

## Decision

Build in three phases, each gated on the previous one's validation, not on paper on one case:

**Phase 1 — hygiene.** Fix ledger #64 and #65 (citation-ID-as-claim, reflowed-code false
positives) before shipping anything new. A gate that's already crying wolf undercuts trust in the
next check it correctly fires.

**Phase 2 — unnamed relation-claim verification (ledger #12).** This is the check that actually
fits `sm_bool_3` and the majority of what the capability report measured as "dependency/impact"
failures. Extend the `relationClaimVerifier.ts` pattern from named, file-scoped claims to unnamed
ones resolved via the call graph: parse the claimed relation ("X calls Y", no file given), look it
up against `calls`/`calls_method` edges, and:
- **edge found** → support the claim;
- **edge not found** → downgrade to `revise` with a caveat naming the specific unconfirmed call,
  never block (one-sided by construction, per #12's own scoping — recall is incomplete and
  incompleteness can't be proven);
- structurally identical to how 6c already treats named claims, so it inherits that check's
  no-model-call, re-derive-from-structure shape rather than introducing a new pattern.

Validate against a held-out set before shipping, not the one motivating case: re-run this against
`sm_bool_3` (must downgrade or catch it) plus at least the other unnamed-relation-shaped answers
in the sampler/strong_migrations set, and confirm it produces zero new false positives against the
already-correct answers in that same set.

**Phase 3 — boolean/branch-consistency evaluator (§1.3, finished).** Only after Phase 2 ships.
Requires, in order:
1. Recover §1.3's preserved harness and raw traces. `LIMITATIONS.md` names no path, only "outside
   this repo, in a scratch directory." A search across session scratch directories under the local
   Claude temp folder found nothing matching. Treat the harness as **gone and needing rebuild**
   unless the path resurfaces — don't block Phase 3 on finding it.
2. Build the parsed-condition extraction §1.3's design needs and this revision confirmed doesn't
   exist: operators, operands, short-circuit order out of the raw `guard_clause` text, scoped
   first to TS/JS/Python where `numeric_threshold`/value facts exist to evaluate against.
3. Acquire or construct a **held-out validation set the current repos can't provide**: at least 10
   boolean/conditional questions across at least 2 TS/JS/Python repositories RepoGuide has not
   been tuned against, with both a catch rate and a false-flag rate reported — not a single new
   case. Clearing one more case is the exact insufficient bar §1.3 already named as the reason it
   was deferred the first time.
4. Where premises reference runtime values that can't be known statically (`options[:unique]`,
   `h.layout.WerePositionsChanged()`), the check must abstain (`undetermined` → `revise` +
   caveat), not guess. Expect `undetermined` to be the common case, not the exception, and watch
   for the over-blocking direction ledger #14 already backed out twice.

**Confidence badge redesign — last, and gated on evidence, not assumed.** Once Phases 1-3 exist as
independent, applicable-or-not deterministic signals, rebuild the badge as a weighted composite of
*checks that actually applied* to a given answer — not "fraction of all checks passed," which is
mostly vacuous passes on inapplicable checks and reproduces the same trap as leaving the badge
alone (Option D, rejected below). Ship this only if it beats the current Spearman 0.076 against
manually graded correctness on a real re-measurement, the same way ledger #49 was originally
measured — the improvement is the ship bar, not an assumed side effect of Phases 1-2 existing.

## Options Considered

### Option A: Phased plan above (recommended — this ADR's Decision)

| Dimension | Assessment |
|---|---|
| Complexity | Phase 2: medium, ~2-3 days, reuses 6c's shape. Phase 3: medium-high, ~3-5 days per §1.3's own estimate, plus new held-out data collection this revision confirmed is not optional. |
| Cost | No added inference cost in the common path for either phase (no second model call). |
| Generalizability | Phase 2 validated against `sm_bool_3` plus the rest of the unnamed-relation cases in the existing set before shipping. Phase 3 explicitly barred from shipping on a one-new-case bar. |
| Fits "no human in the verification loop" | Yes — both phases fully mechanical. |
| Demo fit | Phase 2 alone covers `sm_bool_3` — the strongest single failure case already in hand — without waiting on Phase 3's harder data-collection problem. |

**Pros:** Sequenced by what's actually buildable and validatable now, not by which prior art is
more conceptually interesting; Phase 2 has real, better-than-previously-known ground truth (the
corrected call graph) and a working pattern to extend; Phase 3 is not abandoned, just correctly
gated behind data it currently lacks.

**Cons:** Phase 2 alone does not close conditional-logic inversion (`sm_bool_1` never got an
answer — 240s timeout, a different problem; `sm_bool_4`'s hedge is a closer single-condition case
than `sm_bool_3` ever was) — that gap persists until Phase 3 actually ships, which now has a
longer, less certain runway than rev. 1 assumed.

### Option B: Cross-model (different-lineage) verification

**Already declined — ledger #29.** 4/4 on the motivating cases, 0/14 on a broader validation set,
manufactured false alarms, VRAM budget can't hold both models resident. Not revisited.

### Option C: Full symbolic execution / formal verification over the code

**Out of scope for the hackathon.** The "general-purpose SWE-bench competitor" / "massive
framework" shape the project has explicitly ruled out; not buildable to a demoable state in 36
days. Worth flagging as the honest long-run ceiling for the separate research-paper thread.

### Option D: Leave the gate as-is; recompute confidence from a lighter heuristic

**Reject.** Relabeling the same blind gate outcome under a different formula doesn't change what
the gate can see — structurally the same move that produced the Spearman-0.076 badge in the first
place. This revision's confidence section makes explicit that even a real per-check composite has
to beat that number on a fresh measurement, not just look more principled on paper.

## Trade-off Analysis

The rev. 1 mistake was treating §1.3 and #12 as the same problem because both concern "reasoning
about relationships in code." They're not: §1.3 is about whether a *stated* condition supports a
*stated* conclusion; #12 is about whether a *stated* relationship (a call) exists at all. `sm_bool_3`
tests the second. Sequencing Phase 2 first isn't just "easier" — it's the one with a validated
extension pattern (6c), better-than-assumed ground truth (the corrected graph), and a demo case
already in hand that actually matches the failure. Phase 3 is real and worth finishing, but its
prerequisites (parsed condition structure, a held-out multi-repo boolean-question set) are new
work this revision surfaced, not remaining polish — it may not fit the hackathon window at all,
and that's a fact to plan around rather than assume away.

RepositoryBrain (ledger #3/#47/#50) and language parity (ledger #63/#57/#5/#62) remain
deliberately out of scope, unchanged from rev. 1 — plumbing and linear engineering investment,
not hackathon differentiators, and #23's product question blocks RepositoryBrain work regardless.

## Consequences

- **What becomes easier:** `sm_bool_3` gets a check that actually targets its failure mode, using
  infrastructure that already exists and evidence quality that's better than the ledger stated
  yesterday; the confidence badge redesign has an honest bar (beat 0.076 on remeasurement) instead
  of an assumed win.
- **What becomes harder:** Phase 3 now has a real, possibly hackathon-breaking data-collection
  dependency (a held-out multi-repo boolean-question set) that rev. 1 didn't surface; the harness
  §1.3 built may need to be rebuilt from scratch rather than resumed.
- **What we'll need to revisit:** whether Phase 3 fits inside the remaining hackathon window at
  all once its real prerequisites are costed; whether Phase 2's one-sided design produces enough
  `revise` downgrades to be worth demoing on its own, or needs Phase 3 alongside it to look
  complete.

## Action Items

1. [x] Fix ledger #64 and #65. **Shipped and independently verified 2026-09-16**: reproduced
   `sm_flow_1`/`sm_num_1`/`rb_num_1` failing pre-fix and passing post-fix; confirmed true-positive
   cases (`adv-hot-3`, `rb_loc_1`, `FLATTENED_FENCE` grounded-mode control) still block; ran the
   124 relevant tests directly (0 failures). One bookkeeping error caught and corrected in the
   completion report: the claimed "17 new tests" belonged to #64 alone but is actually the combined
   #64+#65 total (11 + 6); ledger #64's row corrected accordingly. No behavioral issues found.
2. [ ] Build the unnamed-call relation-claim check (ledger #12), extending
   `relationClaimVerifier.ts`'s pattern to `calls`/`calls_method` graph edges, one-sided
   (support-or-downgrade, never block on a missing edge).
3. [ ] Validate Phase 2 against `sm_bool_3` plus the rest of the unnamed-relation cases in the
   sampler/strong_migrations set; confirm zero new false positives on the already-correct answers.
4. [ ] Update `docs/ISSUE_LEDGER.md` #12 to Partial/Fixed with the measured numbers; note the
   #29-adjacent lesson that this shipped where the cross-model alternative didn't.
5. [ ] Only then: attempt harness recovery for §1.3 (treat as likely gone); if rebuilding, budget
   it as new work, not resumption.
6. [ ] Build the condition-structure parser (§1.3 Phase 3, step 2), scoped to TS/JS/Python first.
7. [ ] Acquire the held-out validation set (≥10 boolean questions, ≥2 unfamiliar TS/JS/Python
   repos) before writing the evaluator itself, not after.
8. [ ] Redesign the confidence badge last, weighted by applicable checks only; ship only if it
   beats Spearman 0.076 on a fresh graded remeasurement.
9. [ ] Write the demo script around `sm_bool_3` and Phase 2 — it is real, reproducible, and
   already graded, and it no longer waits on Phase 3.
