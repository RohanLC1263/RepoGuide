# Claude Code prompt: close the versioning blocker + reproduce what I couldn't verify

This follows `CLAUDE_CODE_PROMPT_2026-08-29d_PRODUCTION_READINESS.md`'s review (commit
`621b840b`, independently re-verified: `.env`/`eval_data/` packaging leak genuinely fixed,
README/ECONNREFUSED/ARCHITECTURE_CONFORMANCE_REPORT.md fixes all checked out, CI green on
that exact HEAD, `npm audit --omit=dev` clean, `tsc`/`eslint` clean). Two things left:

## 1. Close §7 — the version/release blocker

`package.json` is still `0.0.1`, `CHANGELOG.md`'s `[0.0.1]` section reads only
"- Initial scaffold." while `[Unreleased]` holds 1,000+ lines of real work. Publishing today
would ship that as the release notes for months of engineering. Close it:

- Bump `package.json`'s `version` to `0.1.0` (a first real Marketplace release, not a
  scaffold — `0.1.0` rather than `1.0.0` given `LIMITATIONS.md`'s disclosed, still-open
  product-quality ceilings; this is a reasonable default, adjust if you have a stronger
  argument for a different number, but don't leave it at `0.0.1`).
- Rename `CHANGELOG.md`'s `## [Unreleased]` heading to `## [0.1.0] - <today's date>`,
  following the file's own stated discipline (already documented at the top of the file).
  Add a fresh, empty `## [Unreleased]` section above it.
- Skim the renamed section for anything that reads as an internal work-log entry rather than
  a real user-facing changelog line (this file's own "Discipline going forward" section says
  entries should be "real, dated, specific — not 'various fixes'" — the existing entries
  mostly already meet this bar since they've been written that way all along; just confirm,
  don't rewrite wholesale).

## 2. Reproduce the two things I could not verify from my sandbox

My verification environment is missing a native `@lancedb/vectordb-linux-x64-gnu` binary
(blocks any test file that transitively imports the LanceDB store) and doesn't have `vsce`
installed (pulling it hits the same sandbox network restriction that blocked `sharp` earlier
in this engagement). Both are real gaps in MY verification, not assumed problems with the
code — run them for real and report actual output:

- **Full test suite**: `npm run test:unit` (or whatever the current full local suite command
  is) on current HEAD, after the version bump above. Report the real pass/fail/skip counts,
  not "should still pass."
- **Real packaging dry run**: `npx @vscode/vsce ls` (or `vsce package --no-dependencies` if
  `ls` alone doesn't give a full file listing) against the current tree with a real `.env`
  present (to genuinely test the exclusion, not just check the pattern exists). Confirm zero
  `.env`/`.env.*` and zero `eval_data/**` entries in the output, and report the real total
  packaged file count / size for the record.

## Definition of Done

Apply `CLAUDE.md`'s checklist to this change too — small as it is, the version bump touches a
file (`CHANGELOG.md`) with an explicit stated discipline, so confirm the rename actually
follows it rather than just moving the heading text.

Report back: the new version number, confirmation the changelog rename is correct, and the
real test-suite and `vsce` output from steps above.
