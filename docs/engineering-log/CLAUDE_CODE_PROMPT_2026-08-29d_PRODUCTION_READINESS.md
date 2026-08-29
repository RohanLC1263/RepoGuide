# Claude Code prompt: production readiness review — is RepoGuide publishable?

Rohan asked directly: "is RepoGuide at a publishable stage, review it with production
standard in mind." Read `docs/engineering-log/PRODUCTION_READINESS_REVIEW_2026-08-29.md` in
full first — it's the rubric (8 areas, each with what "done" means), and two of the eight
were already checked from outside the live environment with real findings that need fixing,
not just confirming:

- **§1 (doc currency)**: `REPOGUIDE_AUDIT.md` and `ARCHITECTURE_CONFORMANCE_REPORT.md` are
  ~7 weeks stale (mtimes early July), predating the whole P0-P2 remediation round, CI/Node-22
  fix, dependency-security migration, and RAGAS work. CLAUDE.md names these as the
  authoritative "what actually exists" docs — they need a real refresh, not a note.
- **§4 (packaging)**: `.vscodeignore` has no rule for `eval_data/` (new this session, a few
  MB of golden question sets / RAGAS exports / results and growing) — a real `vsce package`
  right now would very likely bundle it into the shipped `.vsix`. Add the exclusion, verify
  with a real `vsce ls`.

Work through all 8 sections. For each, do the actual check (run the command, read the actual
current source, try the actual failure scenario) — don't describe what should be true, report
what you found. This engagement's whole discipline has been "investigate → evidence → fix →
verify," applied at task level; apply the same discipline here at product level.

## Deliverable

1. Refresh `REPOGUIDE_AUDIT.md` and `ARCHITECTURE_CONFORMANCE_REPORT.md` against the current
   commit (whatever `HEAD` is when you run this) — real re-verification of their claims
   against current source, not a rubber-stamp date bump.
2. Fix the `eval_data/` packaging gap, verify with real `vsce ls` output.
3. For each of the other 6 rubric sections, report concrete findings: real `npm audit`
   output, real CI run URL/status on current HEAD, real grep results for telemetry calls,
   real behavior when you trigger 2-3 realistic failure scenarios (bad workspace path,
   Ollama not running, corrupted/missing index), the actual current `package.json` version
   and your honest read on whether a release plan exists.
4. **A clear, explicit go/no-go verdict** — not hedged into "it depends." If the verdict is
   "yes, publishable," say so and list what's still deferred/disclosed-but-not-blocking (cite
   `LIMITATIONS.md`/`ROADMAP.md` entries). If it's "not yet," give a short, prioritized list
   of exactly what has to change first, ranked by whether it's a safety/honesty issue (must
   fix) versus a quality/completeness issue (Rohan's call whether to ship and disclose).
5. Definition of Done checklist from `CLAUDE.md`, applied to this review itself (tests still
   passing after your fixes, no orphaned scratch files, docs updated in the same change).

Report back the verdict plus the evidence behind each of the 8 sections, and full paths to
anything you refreshed or fixed. I'll independently re-verify the packaging fix, the doc
refresh's key claims, and the CI status before relaying a final answer to Rohan.
