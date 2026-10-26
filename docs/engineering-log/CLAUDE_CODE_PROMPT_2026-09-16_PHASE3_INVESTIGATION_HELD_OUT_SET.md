# Prompt for Claude Code: Phase 3 investigation — construct the held-out set, re-confirm the parser scope

Copy-paste this into Claude Code inside the RepoGuide repo. This is **not** the Phase 3 implementation
prompt. `PHASE3_SCOPING_2026-09-16_BOOLEAN_EVALUATOR_PREREQS.md` scoped three prerequisites for the
§1.3 boolean/branch-consistency evaluator; two are well-evidenced, one is explicitly unresolved. This
task closes that gap so the implementation prompt can be written with real evidence behind it instead
of a proposal. Do not write any evaluator code in this pass — this is investigation and artifact
construction only.

## Why this comes before implementation, not alongside it

The ADR (`ADR_2026-09-14_REASONING_VERIFICATION_ROOT_CAUSE_AND_DESIGN.md`) was rewritten once already
because rev 1 proposed validating a new check against cases that couldn't actually exercise it. The
scoping doc explicitly set a higher bar for Phase 3 specifically because of that: "≥10 boolean/
conditional questions across ≥2 unfamiliar TS/JS/Python repositories... not a repeat of the
one-new-case standard that already got rev. 1 of this ADR corrected once." That set doesn't exist yet.
Building the evaluator before it exists means either validating against nothing real, or validating
against cases picked after the fact to make the evaluator look good — both are the exact failure mode
already caught once in this engagement. Do the evidence-gathering first.

## Part 1: re-confirm the parser-scope prerequisite is still accurate

The scoping doc cites three specific claims against `factExtractor.ts` as it existed on 2026-09-16.
Phase 2 and the confidence-badge redesign both touched the codebase after that. Before treating these
as still true, re-verify directly against current source:

1. `factExtractor.ts:233` — confirm a `guard_clause` fact is still stored as `nodeText(condition, ...)`
   (raw text, no parsed structure). Quote the current line and its line number; state whether it moved.
2. `factExtractor.ts:171-188` — confirm the `fallback_chain` extraction still walks `binary_expression`
   (JS/TS) / `boolean_operator` (Python) but only captures a flat left/right pair, not a full recursive
   subtree. Quote the current implementation.
3. `factExtractor.ts:226-233` (or wherever the `if_statement` condition node is now located, if it
   moved) — confirm this is still the anchor point a full boolean-AST walk would attach to.
4. Ledger #63 (`docs/ISSUE_LEDGER.md`) — confirm Go still has no `numeric_threshold`/value facts,
   which is why the scoping doc excludes Go from Phase 3's scope. If this changed, say so — it would
   widen Phase 3's possible scope, not just narrow it.

Report each of the four as **confirmed unchanged**, **confirmed but moved** (give the new location),
or **no longer true** (explain what changed and what it means for the scoping doc's design). Do not
assume any of the four — read the current file.

## Part 2: construct the held-out validation set (the real work of this task)

The scoping doc proposed repo categories, not actual repos: "a CLI-argument-parsing or retry/backoff
library" for TS/JS, "a retry/validation library with real branch logic" for Python. Neither has been
picked, cloned, or checked. Do that now, with the same live-verification discipline every other repo
choice in this engagement has used (the capability report's own sampler/strong_migrations selections,
Phase 2's axios re-measurement) — pick candidates, clone them, and confirm their actual shape before
committing, rather than trusting a README description.

For each of the two repos (one TS/JS, one Python):

1. **Pick 2-3 real candidates** matching the scoping doc's criteria — small enough to index and
   hand-grade in a session, with branching logic dense enough to plausibly support 5+ non-contrived
   boolean questions (condition-dependent behavior, not CRUD or pass-through wrappers). Avoid anything
   axios/CraftConnect-adjacent in domain, per the scoping doc's explicit instruction to keep this
   genuinely out-of-sample in shape, not just in name.
2. **Clone each candidate and read enough of it by hand** to confirm or reject it against that bar
   before writing any questions. Report file count, rough LOC, and 2-3 concrete examples of real
   conditional branches you found (function name, file:line, what the branch decides) as evidence the
   repo actually clears the bar — not just an assertion that it does.
3. **Settle on one repo per language.** If none of your candidates clear the bar on first read, say so
   explicitly and try different candidates — do not lower the bar to make a marginal repo work, since
   a repo that's "mostly declarative config" was the scoping doc's named failure case to avoid.
4. **Write ≥10 boolean/conditional questions total** (5+ per repo, matching the sampler-derived bar),
   each with ground truth established by reading the pinned commit's real source **before** indexing
   the repo in RepoGuide or asking it anything — write the expected answer and cite the exact
   file:line evidence for it first, the same order of operations the capability report used for
   sampler/strong_migrations. Include a short rationale per question: why this is a genuine
   boolean/branch-consistency question (i.e., answering it correctly requires tracing a condition,
   not just locating a fact).
5. **Include at least 2 negation-through-assignment cases** per repo if the source supports it (a
   condition that references a variable defined elsewhere as a negation or comparison, mirroring the
   `let q1 = !g1(p2)` pattern §1.3 found) — this is the specific failure mode prerequisite 2's
   inlining sub-component exists to fix, so the validation set should be able to exercise it, not just
   generic conditionals.

## Part 3: report format

For each repo: name, commit hash pinned, why it was chosen (and what was rejected first, if
anything), the concrete branch-logic evidence from step 2. For each question: the question text,
the expected answer, the file:line evidence establishing it, and whether it's a plain conditional or
a negation-through-assignment case. Flag honestly if you could not reach 5 solid questions for a
repo — that is itself a real finding (it may mean Phase 3's repo-selection bar needs revisiting), not
a failure to hide.

## Definition of Done (per `CLAUDE.md`)

1. Part 1's four re-confirmations are answered against current source, not assumed from the scoping
   doc's 2026-09-16 snapshot.
2. Two repos are picked, cloned, and justified with concrete branch-logic evidence — not just named.
3. ≥10 graded questions exist with source-cited ground truth established before any RepoGuide run
   touched either repo.
4. No implementation code for the evaluator itself in this pass — this task produces evidence and a
   validation set, not the boolean-AST walk, the inlining logic, or the premise-completeness gate.
5. Output lands as a new dated doc in `docs/engineering-log/` (e.g.
   `PHASE3_HELD_OUT_SET_2026-09-16.md` or similar) with the repos, commit hashes, and full question
   set — not left as scratch files, per the repo-hygiene rule.
6. `docs/ISSUE_LEDGER.md` is not touched by this task unless Part 1 finds something changed (e.g. Go's
   #63 status) — in which case update that row honestly.

Once this comes back, the actual Phase 3 implementation prompt gets written against real repos and
real graded questions instead of a proposal — that's the next step after this one, not this one.
