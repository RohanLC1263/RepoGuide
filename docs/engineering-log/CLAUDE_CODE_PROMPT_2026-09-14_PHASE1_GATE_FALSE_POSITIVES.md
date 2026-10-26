# Prompt for Claude Code: fix ledger #64 and #65 (gate false positives found 2026-09-14)

Copy-paste this into Claude Code inside the RepoGuide repo. This is Phase 1 of
`docs/engineering-log/ADR_2026-09-14_REASONING_VERIFICATION_ROOT_CAUSE_AND_DESIGN.md` — read that
ADR first for context on why these come before any new check.

## The two bugs

**#64 — citation-ID fragments treated as numeric/textual claims.** `AnswerGate` is flagging the
line numbers and segments inside the model's own `[id: file::symbol::function::57]`-style
evidence citations as if they were claims the answer made. Two recorded instances:
- `docs/engineering-log/REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §7.2, `sm_flow_1`: blocked with
  "Unsupported numeric claim: 57, 81, 157, 195, 290" — those are the line numbers inside the
  draft's own citation IDs, not claims. The draft was otherwise correct.
- Same report, `rb_num_1`: a citation-ID segment downgraded to `revise` as an unsupported claim
  even though the answer was correct.

**#65 — reflowed real code treated as fabricated.** Check 3b (fenced code block must match
evidence line-by-line) blocked `sm_num_1` because the model joined a real two-line Go statement
onto one line. The code was real; the gate's line-by-line match is too strict to tolerate
reflowing that doesn't change meaning.

## Required reading first

- `docs/engineering-log/REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §7.2 and §10.2 for the full
  recorded transcripts of `sm_flow_1`, `sm_num_1`, `rb_num_1` — reproduce the actual failure before
  changing anything.
- `answerGate.ts`'s check 1 (numeric claims) and check 3b (fenced code block matching) — find the
  exact logic that's over-matching.
- `docs/ISSUE_LEDGER.md` #64 and #65 rows, and the over-blocking history at #14/#32 — this project
  has reverted fixes in this direction twice before. Don't just widen the tolerance blindly; check
  what #32's comment-tolerance fix did and follow the same discipline (validate against both the
  cases that motivated it AND cases that shouldn't be affected).

## Fix #64

The numeric-claims check needs to exclude numbers that only appear inside the answer's own
citation-ID tokens (the `[id: ...]` bracketed references), not just numbers that appear anywhere
in the text. Locate where citation IDs are parsed/stripped elsewhere in the pipeline (there should
be an existing citation-token pattern used by the citation-attribution check) and reuse that
pattern to exclude citation-ID line-number segments from the numeric-claim scan, rather than
inventing a second parser for the same token shape.

## Fix #65

Check 3b's line-by-line match needs to tolerate a real multi-line statement that the model
reflowed onto fewer lines, the same way the 2026-09-12 comment-tolerance fix tolerates trailing
comments. Normalize whitespace/line-breaks on both sides of the comparison (or use a
structure-aware comparison, not literal line-splitting) before flagging a mismatch — but do not
relax it so far that it stops catching genuinely fabricated code. The line between "reflowed real
code" and "fabricated code that happens to share some tokens" is the actual fix; get this wrong in
the lenient direction and you've reopened exactly what #32/#14's history warns about.

## Validation (do not skip — this is a false-positive fix, so measure both directions)

1. Reproduce `sm_flow_1`, `sm_num_1`, and `rb_num_1` and confirm all three now pass or revise
   correctly (not block) after the fix.
2. Re-run whatever recorded true-positive cases exist for these same checks (`adv-hot-3`'s
   fabricated-code detection, the fabricated `check_add_index` block from `rb_loc_1`, and any
   existing test fixtures for checks 1 and 3b) and confirm they **still block**. A fix that stops
   the false positives but also stops catching real fabrication is not done.
3. Run the existing gate test suite (`npm run test:unit` or the relevant `test:*` script) and
   confirm nothing regresses.

## Definition of Done (per `CLAUDE.md`)

1. Tests pass, including new regression tests for both false-positive cases and confirmation that
   the true-positive cases above still block.
2. Traced to the real production entry point — these checks run inside `answerGate.verify()`,
   already wired; confirm the fix is in the path every surface calls, not a parallel copy.
3. No orphaned parallel logic — if you add a shared citation-token parser, use it in both places
   that need it rather than duplicating the pattern.
4. No scratch files left outside `test/`/`scripts/`.
5. Update `README.md`/inline comments only if the check's documented behavior changed.
6. Update `docs/ISSUE_LEDGER.md` #64 and #65 to Fixed, with the measured before/after outcomes on
   `sm_flow_1`, `sm_num_1`, `rb_num_1`, and the confirmed-still-blocking true-positive cases.
