# Audit-doc refresh: the live/broad-run portion (2026-09-09)

Verification-and-doc-update pass, not remediation. Everything `REPOGUIDE_AUDIT.md`,
`ARCHITECTURE_CONFORMANCE_REPORT.md`, and `LIMITATIONS.md`'s same-day earlier "bounded scope"
headers flagged as needing a live run or a broad re-derivation. This report is the summary; the
full evidence lives in the three documents' own new headers/entries, updated in the same change.

## Headline findings

Two things stood out well beyond "confirm the numbers":

1. **`RepositoryBrain` is not "Not Yet Implemented."** It's a complete, frozen-spec-conformant
   implementation (all 10 methods, the exact 8-state lifecycle enum) that has existed since
   **2026-07-03** — one day after the original July 2 audit — and has been mischaracterized as
   absent in every re-verification pass since, including two that explicitly re-checked this
   exact finding (Aug 29, and this same day's earlier bounded pass). The gap that's real today is
   narrower and more precise than "not implemented": the query-facing table is confirmed empty on
   a real repo, 9 of 12 registered builders are structurally unable to populate it regardless of
   what they compute, and a live rebuild attempt is observed crashing before reaching the 3 that
   can. See `ARCHITECTURE_CONFORMANCE_REPORT.md` Check 5.
2. **`git status --porcelain` is 86 today, not the 210 this document's own header claimed a few
   hours earlier the same day**, with no commits in between to explain the drop. Reported as an
   unreconciled discrepancy rather than a resolved one — the honest position is that the 210
   figure shouldn't be trusted, not that a specific cause was found.

Neither of these was what this prompt was written to find; both surfaced from actually re-deriving
claims instead of trusting prior "re-verified" headers.

## `REPOGUIDE_AUDIT.md` — what was re-verified

| Item | Result |
|---|---|
| Orphan-module recount | **121/533**, not the assumed-unchanged 120/531. Same BFS method; a real bug in the census script itself (missing `.js`-suffix import resolution, which silently orphaned everything `mcpServer.ts` imports) was caught and fixed before trusting the output. Roughly flat despite `src/` growing from 531 to 791 total files. |
| Punch List #2 (git status) | 86 real entries, triaged: 35 modified (this session's own shipped work), 51 untracked (38 engineering-log docs, 10 tests, 1 new source file, 2 RAGAS pilot files). Nothing anomalous. **Recommendation: commit now** — real, tested, shipped work has had zero rollback capability for multiple engineering rounds. |
| Punch List #5 (orphaned modules' fate) | Per-module import-graph check, not an assumption. `src/orchestrator` is wired (since 2026-07-03, missed by every prior pass). `src/intent`/`src/evolution`/`src/drift`/`src/causal` are each partially wired (write-side builders reachable via `RepositoryBrainOrchestrator`, read-side query engines still orphaned). `src/incident` (singular) confirmed still 100% dead; its plural sibling `src/incidents` is now mostly wired — sharpening, not resolving, the duplicate-naming problem. |
| Punch List #6 (legacy/evidence retirement) | Closed — folded into `ARCHITECTURE_CONFORMANCE_REPORT.md` Check 1 per this prompt's instruction to feed both docs from one finding. |
| Punch List #7 (UI consolidation) | **Closed.** `indexHealthPanel.ts`/`explainPanel.ts` both now use the shared `wrapHtml()` shell; `--rg-*` tokens defined once, centrally; the old bespoke `webviews/docreport/report.html` no longer exists. The panel-*count* half of the original finding (8-9 separate panels, no unifying dashboard) is unaffected — a different fix. |
| Punch List #8 (semantic providers shadow-mode) | Confirmed still open, unchanged — direct grep found zero wiring promoting any of the seven language providers to authoritative status. |

## `ARCHITECTURE_CONFORMANCE_REPORT.md` — what was re-verified

| Check | Aug 29 | **Sep 9** |
|---|---|---|
| 1. One canonical answer path | Conforms (partial re-check) | **Conforms, fully** — `InvestigationEngine` and `docReportPanel` (left unaudited at Aug 29) are both confirmed on the canonical `ExecutionPlanner`/`RetrievalOrchestrator`/`AnswerGate` path now; `conversationContext` is wired. |
| 2. ExecutionPlanner ownership | Conforms (spot-check) | Not re-touched — already corrected same-day by the earlier bounded pass. |
| 3. EvidenceProvider contract | Partially Conforms | **Conforms** — `lanceStoreProvider.ts`/`bm25Provider.ts` now exist, implement the contract, and are registered in the live orchestrator alongside the other 6 adapters. |
| 4. No provider-specific branching | Conforms | Still Conforms, re-confirmed. |
| 5. RepositoryBrain API completeness | Partially Conforms | **Materially corrected** — see Headline Findings above and the report's own Check 5 section. |
| 6. MCP as facade | Fixed | Still Fixed, re-confirmed. |
| 7. AnswerGate mandatory | Violates | **Conforms** — the same two paths that closed Check 1 (`InvestigationEngine`, `docReportPanel`) were this check's own remaining named bypasses. |

**Net: 5 of 7 checks now Conforms** (up from 4 explicitly re-confirmed + 2 unaudited spot-checks
at Aug 29), 1 materially corrected without moving off Partially Conforms (Check 5 — the API gap
closed, the data gap got sharper, not smaller), 1 untouched this pass (Check 2, already current).

### The RepositoryBrain live data check, in full

Live-queried CraftConnect's real `repository_brain.sqlite` directly (bypassing the readiness
reporter, which was independently found to be a hardcoded stub — `inspectRepositoryBrain()`
always returns `countRecords: async () => 0`, confirmed against `eval_repos/axios`'s own
`repository_readiness.json` reporting `EMPTY count=0` regardless of what the real data holds):

- `repository_knowledge` (the table `RepositoryBrain.query()` actually reads): **0 rows.**
- Of 54 real tables: `author_expertise` (22 rows), `author_expertise_evidence` (19 rows),
  `commits` (12), `commit_files` (2735), `file_change_stats` (16) hold real data. Every other
  domain table — causal, decision-outcome, incident, drift, evolution, hotspot, coverage, ADR,
  intent, validity — is 0 rows.
- Only 3 of 12 registered builders (`decisionOutcomes`, `causalReasoning`,
  `incidentIntelligence`) are constructed with a `RepositoryBrain` reference — the only way a
  builder can call `.observe()` and promote a finding into the queryable table. The other 9,
  `authorExpertise` included, are structurally unable to reach it regardless of output quality.
- `orchestrator_state`: the most recent real full-rebuild attempt (`2026-09-09T09:43:27Z`) shows
  `status: "RUNNING"`, `last_full_rebuild_end: null`, `failed_at_step: "KnowledgeHotspots"` —
  crashed before reaching any of the 3 builders capable of populating the queryable table, with
  no error detail recorded (`diagnostics: null`).

This directly answers the prompt's question ("does `repository_brain` still return `EMPTY
count=0`?") with more precision than the question assumed: yes, live-confirmed, but not because
the readiness checker still says so — it always says so, by construction — and not for the single
reason previously on file ("ingestion sources are empty"). Real per-domain ingestion partially
works; none of it can currently reach a query regardless.

## `LIMITATIONS.md` — what was re-verified

The four items explicitly flagged as never-actually-retested (§1.1, §2.3, §2.4, §3.5) were each
given a real check:

- **§1.1 (branch-logic ceiling)**: live-reproduced today against axios's real
  `buildFullPath.js`, through the real query path, same model
  (`qwen2.5-coder:7b`, confirmed still the configured default). Same inversion class as the
  original 2026-07-09 finding, on the exact same file and condition. Still open, still accurate.
  A secondary observation: a companion `settle.js` question was gate-blocked this time rather
  than silently wrong — a real improvement in the safety net (traceable to §3.4's numeric
  cross-check, closed 2026-08-04, after §1.1 was written), not a narrowing of the ceiling itself.
- **§2.3 (RepositoryBrain empty)**: confirmed and substantially refined with the same real data
  as the conformance report's Check 5 above — three compounding, precisely-named gaps instead of
  one line.
- **§2.4 (UI invisibility)**: confirmed unchanged via a dispositive direct search (zero
  decomposition/retry/budget references anywhere in `src/ui/`/`webviews/`).
- **§3.5 (packing dedup)**: confirmed current — this section already carried its own real
  2026-09-06 live-verified fix; re-checked that `HIGH_SCORE_PACKING_FLOOR` is still present in
  source, not reverted.

Every other §1-§3 entry was spot-checked against `ROADMAP.md`/`CHANGELOG.md` for work landed
since 2026-07-11. Two were found stale and corrected in place:

- **§2.6's orphaned-module bullet** — corrected to match the real per-module wiring status found
  in `REPOGUIDE_AUDIT.md`'s Punch List #5 re-check (three of six named modules are now partially
  wired, not uniformly orphaned).
- **§3.6 / §5's "everything-is-STALE" entry** — the cwd-vs-workspaceRoot bug named as
  "root-caused, not yet fixed" was actually fixed 2026-08-23 (`ea67a852`, as a side effect of the
  Linux-CI path-handling commit, not a dedicated fix for this entry) and never marked here.
  Confirmed via direct code read: `checkStale()` now resolves against the injected
  `workspaceRoot`, not `process.cwd()`. The false-positive-rate half of §3.6 is closed; the
  model's misinterpretation of a genuinely-correct STALE flag (the other half) is unaffected and
  stays open.

Not re-verified, named rather than silently skipped: §1.2 (plausible-structure padding) and §1.3
(self-contradiction check, already an explicit, dated deferral) — spot-checked against
`ROADMAP.md`/`CHANGELOG.md` only, no matching work found, not live-re-tested this pass; §5's
"Architecture Insights appendix noise" and "node-tree-sitter Electron ABI" entries — still exactly
as unevaluated as when written.

The currency note was rewritten to state plainly that the document is now current as a whole, not
partially deferred — this is the third and, this time, actual resolution of a deferral first made
2026-08-23.

## What's genuinely new here, worth carrying forward as its own tracked item

Two findings surfaced by this pass are real, precisely-scoped gaps that were not previously known
in this form, named here rather than fixed (per this prompt's scope discipline):

1. **The `repository_brain` readiness check is a hardcoded stub** (`repositoryReadiness.ts`'s
   `inspectRepositoryBrain()`), incapable of ever reporting anything but `EMPTY count=0`. This
   means every prior "EMPTY count=0" finding in this project's history — however many times it
   was re-confirmed — was re-confirming a constant, not re-measuring real state. It happened to
   still be true when checked directly this time, but that's not guaranteed to stay true, and the
   tooling won't notice if it stops being true.
2. **9 of 12 `RepositoryBrainOrchestrator` builders are structurally unable to populate the one
   table queries read from**, regardless of build-time success or data quality — a design gap in
   how builders are wired to `RepositoryBrain`, not an ingestion-source problem. `author_expertise`
   demonstrates this concretely: it computed 22 real rows and none of them are reachable by any
   query today.

Both are named precisely in the updated `LIMITATIONS.md` §2.3 and `ARCHITECTURE_CONFORMANCE_REPORT.md`
Check 5, not chased into a fix in this pass, consistent with this prompt's scope discipline.

## Documents updated in this change

- `docs/engineering-log/REPOGUIDE_AUDIT.md` — new "RE-VERIFIED 2026-09-09, broad pass" header.
- `docs/engineering-log/ARCHITECTURE_CONFORMANCE_REPORT.md` — new "RE-VERIFIED 2026-09-09, broad
  pass" header with the full Check 5 correction.
- `LIMITATIONS.md` — currency note rewritten; §1.1, §2.3, §2.4, §3.5, §2.6, §3.6/§5 updated in
  place with real re-verification results.
- This report.

## Scope discipline held

No code was changed in this pass. Every finding above is reported with file:line-level evidence
in the three source documents, not fixed inline. Two things that could be read as "quick fixes"
(the readiness-checker stub, the builder-wiring gap) are deliberately left as named, scoped
follow-up candidates rather than patched here, per this prompt's explicit instruction not to let
a verification pass scope-creep into remediation.
