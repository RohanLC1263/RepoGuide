# T-032: The answer gate must not read citation ids as values (ledger #176)

Time box: half a day. Finish by 2027-01-01 or stop and report. Must be done before T-030, so the offline chat baseline is not distorted by gate bugs.

## Problem

In T-031 the exact T-029 question was still withheld in 2 of 2 live runs. The gate read the `13` in the citation id `[id: lib/connection.js::close::method::13]` as a value that "contradicts" `CLOSE_TIMEOUT`. Any answer that cites an id ending in a number, a line number, a version or a file name with digits can be withheld or wrongly flagged for the same reason.

## Rules

- Read CLAUDE.md, the ledger (#176, #177, #178, #125) and `docs/design/UNIT_AWARE_GATE.md` first. Do not push. Explicit-path commits only.
- The safety property must not weaken: stripping text before number extraction must never let a wrong value become supported. Only text that is a citation or evidence marker may be ignored. A number in the answer prose must still be checked.
- Pre-register before changing logic: cases, bars and ground truth, committed first. Reuse the frozen sets and the T-031 case table. Do not edit frozen files.
- Label claims [verified-live], [source], [ledger] or Unknown.

## Steps

1. Reproduce #176 with a minimal test using the real citation id formats the system emits. List every id and marker format (`[id: ...]`, evidence references, file paths with `:line`, version strings). Find where number extraction happens in the gate and in `check_claims`, and whether `check_claims` has the same problem.
2. Design (short note in `docs/design/UNIT_AWARE_GATE.md` or a new section): the narrowest rule that removes citation markers before extraction, how it avoids removing real numbers in prose, and what happens with malformed markers (fail closed: keep the text, so the number is still checked).
3. Build a case table of 30 or more cases: answers with ids ending in digits, line numbers, versions, paths with digits, prose numbers next to a citation (`"30 seconds [id: x::5]"`), a wrong prose number next to a valid citation (must still be withheld), nested or broken brackets, an id inside a quoted code span.
4. Implement in the shared place. No second implementation.
5. Re-run: T-031 case table, `claims_S5` (must stay 0 false confirmed of 205), value set (27/27, 8/8, 0 false), the 126 stored drafts replay, `npm run compile && npm run lint && npm run test:unit`, and the live T-029 question 3 times on the demo repository through the MCP server and local model.

## Bars (pre-register)

1. 0 new false confirmed or supported on the frozen sets and the T-031 case table.
2. In the new table, 0 of the "wrong prose number next to a citation" cases are supported.
3. At least 95% of the new "citation digits must be ignored" cases give the correct verdict.
4. The T-029 question is delivered (not withheld) in at least 2 of 3 live runs, and any note about units still appears. Report the actual drafts.

If bar 1 or 2 fails, revert the logic change, keep the tests as expected-fail and report.

## Report

`docs/tasks/T-032-gate-ignores-citation-ids.report.md` with results and denominators, failed bars, the Definition of Done checklist, commits with short SHAs, and what is uncommitted. Update the ledger (#176 and any new rows), `docs/BUILD_LOG.md` and `docs/tasks/README.md`. Do not push.
