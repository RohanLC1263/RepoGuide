# S5 results (T-026)

Report: `docs/tasks/T-026-check-claims.report.md`. Pre-registration: `../claims_S5_prereg.md`.

- `run1_preregistered.json`: the first checker run over the whole set. These are the pre-registered numbers.
- `run3_after_fixes.json`: the run after the defects found in run 1 were fixed and conflicts were switched off for `changed`. Same set, so not independent evidence.
- `baseline.json`: the answers of the second Claude Code run (`sonnet`, no RepoGuide), one object per batch.

The echoed claim is left out and evidence is cut to 3 items per claim. Score with
`node scripts/claims_s5/score.js <run>.json baseline.json [--missed]`; produce a run with
`node scripts/claims_s5/run.js <folder of indexed clones> <out.json>`.
