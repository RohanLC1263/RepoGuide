# Prompt for Claude Code: check 1 nearest-binding attribution (type C fix)

Copy-paste this into Claude Code inside the RepoGuide repo. Implements ONLY the type C fix from
`CHECK1_OVERBLOCKING_INVESTIGATION_2026-10-22.md` (ledger #72). Do NOT implement the type P or type U
exemptions: a blanket "question numbers are exempt" rule let 4 of 5 synthetic fabrications through, and
the real-world rate of those cases is unmeasured. This fix must be a precision improvement only, not an
exemption, so it cannot make the gate more permissive toward fabricated numbers.

## The defect

Type C: a number that belongs to one symbol is compared against a different symbol's code fact because
the second symbol is merely named within `CLAIM_SYMBOL_WINDOW_CHARS` (150 chars,
`src/query/answerGate.ts` line ~157) of the number. 6 of the 13 flagged numbers in the investigation
were this: e.g. `max_delay=10` / `exp_base=2` flagged against `attempt_number` because `attempt_number`
appeared nearby. This is a new instance of ledger #39 (proximity collisions; 5 of 6 known instances,
`LIMITATIONS.md` §3.2). Read the proximity-pairing code around lines ~340, ~570 (`symbolProximityTokens`),
~1465 and ~1554 before designing anything.

## Step 1: reproduce, from the investigation's own data

Use the 6 type C numbers recorded in the investigation doc (full drafts and diagnostics are there).
Build them as fixtures with the verbatim draft text. Confirm each reproduces the false flag on the
current gate before changing anything (the investigation replayed the compiled gate on stored drafts;
do the same).

## Step 2: design nearest-binding attribution

When a number could pair with more than one nearby symbol, attribute it to the symbol it is actually
syntactically tied to, not to every symbol inside the window. Cues to evaluate: an assignment or
keyword-argument form directly attached to the number (`max_delay=10`, `exp_base: 2`), the symbol
closest on the same clause, a comma or sentence boundary between the number and the other symbol. Rules:
- A number tied to symbol A must never be compared against symbol B's fact.
- If attribution is ambiguous (no unique nearest symbol), keep today's behavior for that number
  (compare as before). Do NOT silently drop an ambiguous number from the check; that would be an
  exemption and would open a fabrication hole.
- Reuse the existing pairing helpers where possible; no parallel pairing path.

## Step 3: tests, true positives first

- A regression test per type C false positive (6 of them), each failing on the old code.
- At least 5 TRUE-POSITIVE tests that must still block, written before the fix: a correct symbol-number
  pairing that contradicts the code (e.g. the answer states the real symbol with a wrong value next to
  it), including a case where two symbols are adjacent and the wrong one is the real contradiction.
- One test for the ambiguous case asserting today's behavior is preserved.
- Show the true-positive tests pass both before and after the fix.

## Step 4: validate

1. Replay the full set of stored gated runs available on disk (the investigation used 828 answers
   across 43 runs) and diff check-1 outcomes old vs new. Every changed outcome must be listed with the
   reason. Report: newly passing, newly blocking (should be zero; if not zero, explain each), unchanged.
2. Re-run the 13 Phase 3 questions once (clones at the pinned commits in
   `PHASE3_HELD_OUT_SET_2026-09-16.md`) and report which previously withheld answers now pass check 1.
   Expect some to still be withheld (types P and U are out of scope). tn_bool_3's draft is wrong; if it
   now passes check 1 and nothing else catches it, say so plainly in the report, do not hide it.
3. State that this set has shaped the gate repeatedly and these numbers are not a clean measurement.

## Definition of Done (per `CLAUDE.md`)

1. Type C false positives fixed; true-positive tests prove nothing that used to block now passes
   unless it was a type C false positive.
2. Full `npm run compile && npm run lint && npm run test:unit` green; recount test figures with
   `grep -c "^test("`.
3. `docs/ISSUE_LEDGER.md`: #72 updated (type C fixed; P and U still open and why), #39 updated with
   the instance. `LIMITATIONS.md` §3.2 and `CHANGELOG.md` updated.
4. New write-up in `docs/engineering-log/` with the replay diff and the not-clean caveat.
5. No scratch files outside `test/`/`scripts/`; delete clones. Do not commit.
