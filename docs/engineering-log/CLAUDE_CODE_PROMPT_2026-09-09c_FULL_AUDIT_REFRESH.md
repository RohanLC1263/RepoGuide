# Claude Code prompt: finish the audit-doc refresh — the live/broad-run portion

This is a verification-and-doc-update pass, not a feature. Read `REPOGUIDE_AUDIT.md`,
`ARCHITECTURE_CONFORMANCE_REPORT.md`, and `LIMITATIONS.md` in full first — each now has a
`RE-VERIFIED 2026-09-09` header (added just before this prompt) covering what was checked via
direct, static code reads. This prompt covers the rest: everything those headers explicitly
flagged as "not re-verified in this pass" because it needs a live run or a broad re-derivation,
not a grep.

## Scope discipline, stated up front

This is re-verification, not remediation. Where you find something broken, **report it precisely
with evidence** (matching this document's existing style — file:line, before/after, real numbers)
rather than silently fixing it in the same pass, unless it's a trivial one-line doc correction. If
something looks like it genuinely needs code changes, name it as a separate, scoped follow-up
item — don't let this pass scope-creep into a remediation sprint.

## 1. `REPOGUIDE_AUDIT.md` — the items its 2026-09-09 header left open

- **Recount orphaned modules** via the same BFS-from-entry-points method the Aug 29 pass used
  (from `src/extension.ts` + `src/mcp/mcpServer.ts`, excluding tests and standalone
  `src/evaluation/` harnesses). Aug 29 found 120 of 531 unreachable, unchanged from the prior
  measurement. Report the real current count, not an assumption it's still 120.
- **Punch List #2** (version control / root clutter): the 2026-09-09 header found `git status
  --porcelain` now returns 210 entries, up from 18 at Aug 29. Triage this for real — list what's
  actually in it (broad categories are fine, don't need all 210 individually), confirm nothing
  load-bearing is uncommitted-and-at-risk, and give an honest recommendation: commit now, or name
  a specific reason not to. Don't just note the number grew; say what it means.
- **Punch List #5** (fate of `src/intent`, `src/evolution`, `src/drift`, `src/causal`→MCP chain,
  `src/orchestrator`, `src/incident` singular): still orphaned, or did anything wire in since Aug
  29? Direct import-graph check per module, not an assumption.
- **Punch List #6** (legacy vs. evidence query pipeline retirement): current state of
  `repoguide.queryArchitecture`, `HybridQueryPipeline`, and whether `explainSelection` still
  silently defers to legacy. `ARCHITECTURE_CONFORMANCE_REPORT.md`'s Check 1 covers the same
  ground in more depth — do this once, feed both documents from the same finding.
- **Punch List #7** (UI/panel consolidation): has `indexHealthPanel.ts`/`explainPanel.ts` moved
  onto the shared `wrapHtml()` shell, or still bespoke CSS? Direct read, not assumed unchanged.
- **Punch List #8** (semantic providers still shadow-mode): confirm whether any of the seven
  language providers have moved from shadow-mode (computed but not authoritative) to actually
  affecting query answers, or all seven are still shadow-mode as of Aug 29.

## 2. `ARCHITECTURE_CONFORMANCE_REPORT.md` — Checks 1, 3, 4, 6, 7 fresh, plus RepositoryBrain data

- **Checks 1, 3, 4, 6, 7**: last independently confirmed 2026-08-29 (Check 2 and 5 were touched by
  the 2026-09-09 header, see above — don't redo those two, just carry their 2026-09-09 status
  forward). Re-run the same verification method each check originally used (the greps/reads are
  documented inline in each section) and report current status, even if unchanged — "still
  confirmed, re-checked 2026-09-09" is a valid, useful outcome, not wasted work.
- **RepositoryBrain live data check** (the one explicit gap the 2026-09-09 header named): run a
  real readiness check against a real indexed repo (CraftConnect or `eval_repos/axios`, whichever
  is already indexed and faster) and report whether `repository_brain` still returns `EMPTY
  count=0`, the same way the Aug 29 pass did. This is the single most load-bearing unresolved
  number in the whole document — Check 5's entire verdict rests on it.

## 3. `LIMITATIONS.md` — the deferred full-body re-verification

This is the big one, and the one the document's own currency note has deferred twice now (Aug 23,
then again in the 2026-09-09 update). It needs to actually happen, not be deferred a third time.

- Re-verify **§1.1** (branch-logic ceiling on "often"-frequency questions), **§2.3**
  (RepositoryBrain query side wired, ingestion sources empty — same data point as #2 above, reuse
  the finding), **§2.4** (verification/decomposition/retries invisible in UI), and **§3.5**
  (retrieval dedup at packing still partial) specifically — these are the four items the Aug 23
  note flagged as "most likely still accurate" and neither the Aug 23 note nor the 2026-09-09
  update has actually re-tested any of them. Confirm or correct each with a real run, not a
  re-statement of the assumption.
- For every other entry across §1, §2 (except §2.8/§2.9, already current), and §3: spot-check
  against `ROADMAP.md`/`CHANGELOG.md` for whether it was touched by any fix landed since
  2026-07-11 (the P0-P2 remediation rounds, the RAGAS work, the Sept 6-9 CraftConnect
  investigation thread) and update or confirm each individually. If the full set is too large for
  one pass, prioritize by the same frequency legend the document already uses — **often** entries
  first, **adversarial-only** last — and say explicitly what was and wasn't covered rather than
  silently doing a partial pass and calling it done.
- Once the body is actually current, **rewrite the currency note** to say so plainly (or, if only
  partially re-verified, say precisely which sections are current and which still carry the
  2026-07-11 date) — don't leave the note in its current "still deferred" state if the deferral is
  actually resolved by this pass.

## Deliverable

One report, `AUDIT_REFRESH_2026-09-09_RESULTS.md` (or fold into `ROADMAP.md` if that fits this
project's convention better — your call, but be consistent with how similar passes have been
logged before). For each of the three documents: what was re-verified, the real before/after where
something changed, and an explicit list of anything still not re-verified and why. Update all
three source documents (`REPOGUIDE_AUDIT.md`, `ARCHITECTURE_CONFORMANCE_REPORT.md`,
`LIMITATIONS.md`) in the same change — this prompt's job is to make them actually current, not to
produce a report that describes what would make them current.
