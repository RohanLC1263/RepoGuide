# Phase 3 scoping: what the §1.3 boolean-evaluator needs before any evaluator code gets written

Companion to `ADR_2026-09-14_REASONING_VERIFICATION_ROOT_CAUSE_AND_DESIGN.md`'s Phase 3. Per the
ADR, Phase 3 is gated on three prerequisites that don't exist yet. This scopes each one against
real source, proposes concrete candidates for the one that's genuinely new work (a held-out
validation set), and ends with an honest read on whether to build this next or sequence something
else first.

## Prerequisite 1: the §1.3 harness

Already answered in the ADR: a targeted search of session scratch directories found nothing
matching `LIMITATIONS.md` §1.3's "outside this repo, in a scratch directory" reference. **Treat it
as gone.** Nothing further to scope here — carry forward the *design* (neutralize-then-evaluate,
the five-pattern outcome labeler, the negation-inliner, the premise-completeness gate), not an
expectation of recovering code.

## Prerequisite 2: the parsed-condition extractor

`factExtractor.ts:233` currently stores a `guard_clause` fact as `nodeText(condition, ...)` — raw
text, no structure. But the codebase already walks the exact tree-sitter node types this needs, in
a narrower form, for `fallback_chain` (`factExtractor.ts:171-188`): `binary_expression` for JS/TS
(`&&`/`||`/`??`, plus comparison operators the same node type carries), `boolean_operator` for
Python (`and`/`or`). That existing code only captures a flat left/right pair for coalescing
operators — Phase 3 needs the **full** condition subtree (nested subexpressions, short-circuit
order preserved), not a flattened pair, plus `unary_expression`/`not_operator` for negation, which
nothing currently walks for structure.

Three sub-components, matching what §1.3's refined design already identified as necessary:

1. **Full boolean-AST walk.** Recurse `binary_expression`/`boolean_operator`/`unary_expression`
   (Python: `not_operator`) into a small internal AST (operator, left, right | operand), rooted at
   the same `if_statement` condition node `factExtractor.ts:226-233` already locates. TS/JS and
   Python need separate walks (different grammars) but can share the output AST shape.
2. **Negation-through-assignment inlining (§1.3 finding #2).** When a condition references an
   identifier, check whether an `assignment` fact (axios alone has 3,722 of these — the data
   exists) defines it as a negation or comparison, and inline that definition before evaluation.
   Without this, `let q1 = !g1(p2)` traced correctly only when written inline, never through the
   assignment — the exact failure §1.3 measured.
3. **Premise-completeness gate (§1.3 finding #3).** Before evaluation, every leaf identifier in the
   parsed AST must resolve to either a value the answer's own evidence citations assert, or an
   `assignment`/`numeric_threshold`/`constant` fact already extracted. Anything else →
   `undetermined`, not a guessed branch. This is a deterministic check, not a model call — §1.3's
   verifier picked a branch instead of abstaining exactly because this gate didn't exist yet.

Scope this to TS/JS/Python first — Go's guard_clause facts exist (81 on sampler) but Go has no
`numeric_threshold`/value facts to ground leaf comparisons against (capability report §4.3,
ledger #63), so it can't clear its own premise-completeness gate today regardless of parser
quality. Extending Go is downstream of #63, not this work.

## Prerequisite 3: a held-out validation set (the genuinely new problem)

Neither out-of-sample repo from the capability report can be reused: sampler (Go) has condition
facts but no value facts to evaluate leaf comparisons against; strong_migrations (Ruby) has zero
facts of any kind. The ADR requires **≥10 boolean/conditional questions across ≥2 unfamiliar
TS/JS/Python repositories**, with both a catch rate and a false-flag rate reported — not a repeat
of the one-new-case standard that already got rev. 1 of this ADR corrected once.

**Candidate repos** (proposed, not mandated — Claude Code should confirm size/shape when it
actually clones them, the same live-verification discipline every other repo choice in this
engagement has used):

- **TS/JS: a CLI-argument-parsing or retry/backoff library** — these have real, meaningful
  conditional branching on flag combinations or failure-classification logic, not just CRUD
  boilerplate, which is what makes a boolean question worth asking. Avoid anything
  axios/CraftConnect-adjacent in domain to keep this genuinely out-of-sample in shape, not just in
  name.
- **Python: a retry/validation library with real branch logic** — same reasoning; something whose
  core behavior is "under condition X, do A; otherwise B" gives a natural supply of gradeable
  boolean questions, the way sampler's rendering-rate and config-rewrite logic did.

The size/shape bar that mattered for sampler and strong_migrations: small enough to index and
grade by hand in a session, with **real** branching logic dense enough to write 5+ non-contrived
boolean questions per repo without stretching. Confirm both before committing — a repo that turns
out to be mostly declarative config or pass-through wrappers won't clear the "5+ per repo" bar
sm_bool_1/3/4 came from.

**Question design and grading methodology** — reuse the capability report's own method exactly:
write ground truth from reading the pinned commit's real source before running anything, grade the
evaluator's output by hand against that source (not against the model's own confidence), and
report the false-flag rate on already-correct answers with the same discipline Phase 2's
framework-wiring check used, not just the catch rate on planted failures.

## Honest feasibility read

Rough estimate, componentized rather than a single number:

- Held-out set construction (pick repos, clone, write + grade ≥10 questions across 2 repos): ~0.5-1
  day. This is careful reading-and-writing work, not code.
- Condition-AST walk + negation-inlining + premise-completeness gate, TS/JS/Python: ~2-3 days,
  matching §1.3's own estimate for "the expensive part."
- Evaluator + gate wiring + validation against the fresh set: ~1 day, assuming the above land
  clean — this is the one step Phase 2 came in under its own estimate on (1 day actual vs. 2-3
  scoped), so there's real reason to expect some of that discount to repeat here, but not to assume
  it.

**Total: roughly 4-5 days**, longer than either Phase 1 or Phase 2, and it closes exactly one
error class — conditional-logic inversion — that Phase 2 does not touch. It's real and worth
finishing, but it's the single most expensive remaining piece in the ADR, and unlike Phase 1/2 it
doesn't yet have a working pattern to extend (6c/6c2's "extend, don't invent" discipline doesn't
apply here the same way — this is closer to net-new).

**Worth a checkpoint before committing the next several days to it.** Phase 1 and Phase 2 already
ship two of the ADR's real, demoable, verified checks. The confidence-badge redesign — last in the
ADR's sequence, but only dependent on Phase 1+2's now-real per-check signals, not on Phase 3 — is
buildable now, is far cheaper, and is the piece that makes what's already shipped *visible*: right
now a judge watching a demo sees `sm_bool_3`-style catches in the diagnostics, but the badge itself
still can't tell them which answers to trust, which is the ADR's own headline problem (Spearman
0.076). Two reasonable paths from here, and this is a real fork, not a rhetorical one:

1. **Proceed with Phase 3 now**, accepting the ~4-5 day cost, for a complete three-check verification
   layer before touching the badge.
2. **Build the confidence-badge redesign next instead**, using Phase 1+2's independent check
   outcomes (much cheaper, and it's the piece a demo actually shows off), and revisit Phase 3 after
   — with the badge redesign itself serving as a live measurement of whether two checks already
   move Spearman meaningfully off 0.076, which is useful evidence either way.

Recommend (2): it's cheaper, it's demoable sooner, and its own measurement will show how much
headroom is actually left for Phase 3 to close before committing 4-5 days to it.
