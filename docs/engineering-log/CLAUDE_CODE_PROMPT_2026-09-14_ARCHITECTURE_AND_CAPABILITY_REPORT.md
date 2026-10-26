# Prompt for Claude Code: RepoGuide current-state architecture report + empirical unfamiliar-repo capability test

Copy-paste this into Claude Code inside the RepoGuide repo.

---

Produce a report on RepoGuide's **actual current-state architecture** and its **actual current capability to understand an unfamiliar codebase**. This is not a design doc and not a pitch — treat it with the same discipline as `docs/ISSUE_LEDGER.md` and the Definition of Done in `CLAUDE.md`: every claim about what RepoGuide does must be traced to code that actually runs, not to `VISION.md`, `README.md`, or a comment describing intent.

## Required reading before writing anything

- `ARCHITECTURE_FREEZE.md` — what's frozen by contract
- `docs/engineering-log/REPOGUIDE_AUDIT.md` and `docs/engineering-log/ARCHITECTURE_CONFORMANCE_REPORT.md` — current alignment against the freeze
- `docs/ISSUE_LEDGER.md` in full — do not re-derive something already established there; cite the relevant row instead of re-investigating from scratch
- `CLAUDE.md`'s Definition of Done, specifically item 2 (production entry point) and item 3 (no orphaned parallel implementations)

## Evidence discipline

Label every claim, using the same convention already in use across `docs/engineering-log/*_ARCHITECTURE_ANALYSIS_2026-09-14.md`:

- `[verified-live]` — you ran it yourself against this repo, just now, and observed the output
- `[source]` — read directly from RepoGuide's own code, with file path and line number
- `[ledger]` — already established in `docs/ISSUE_LEDGER.md`, cited by row number
- `Unknown / not measured` — plausible but nobody has actually checked; say this instead of guessing

Do not describe an unwired or partially-built subsystem as if it's live. The repo has a documented history of this exact failure mode — `src/intent/`, `src/evolution/`, `src/drift/`, the `src/causal/` chain, and now `DiagnosticsEngine` (ledger #59) are all fully implemented, fully tested, and constructed by nothing except their own test files. For every major component you describe, explicitly state whether `src/extension.ts` (or `src/mcp/mcpServer.ts`) actually reaches it, and trace the import chain to prove it — don't take a docstring's word for it.

## Part 1 — Architecture as it actually ships today

Cover, at the depth of the four competitor reports already in `docs/engineering-log/` (Claude Code, Cursor, Codex, Qoder — read them first for the comparable structure and section headings):

1. **Product shape.** VS Code extension + MCP server surface — what's exposed to a user vs. to an agent (`mcp__repoguide__*` tools), and how they relate.
2. **Comprehension pipeline.** `UNDERSTANDING_STAGES` — which stages exist, which actually run end-to-end on `activate()`/index build, which are gated behind flags or feature decisions, and which write empty or placeholder output (ledger #47 is a known instance — `module_understanding.json`/`modules.json`/`files.json` exist on disk with empty payloads, and `conceptMapUpdater.ts` is a zero-byte file; confirm current status, don't assume it's unchanged).
3. **RepositoryBrain.** How many builders are wired vs. unwired (ledger #50 says 10 of 13 need real per-domain modelling), what each wired builder's actual data source is, and which of ledger #3's "no production data source" findings still hold.
4. **Structural understanding — the call graph.** `CallGraphBuilderV2`'s current edge-resolution rate (ledger #52 measured 17.8%/14.3% on axios/CraftConnect as of 2026-09-13 — re-measure, don't just cite the old number, and report whether it moved). State plainly what this means for anything downstream that treats the graph as ground truth.
5. **Semantic providers.** Confirm current status of the 7 shadow-mode providers (ledger #6) — still discarded by `ExtractionCoordinator`, still no persistent `IShadowGraphStore`, still throwing on `SemanticOnly` mode, or changed.
6. **Retrieval / evidence construction.** `EvidencePacketBuilder` — what goes into an evidence packet, what freshness/staleness guarantees exist on the answer path vs. the raw MCP tools (ledger #7: raw tools bypass the freshness check).
7. **Verification — `AnswerGate`.** The current count and content of its deterministic checks, what it can adjudicate (fabricated literals, named-entity file/USE claims) and what it structurally cannot (ledger #12: ordering claims, unnamed/anaphoric relation claims, and — tied to #52 — that any relation verification is one-sided by construction because 82-86% of real edges are missing, not just unresolved).
8. **Confidence signal.** Current state of the confidence badge (ledger #49) — whether it still just relabels gate outcome (pass→high/revise→medium/block→low) rather than tracking actual correctness, and the current Spearman correlation if it's been re-measured since 2026-09-13.
9. **Model strategy.** Local model, what's delegated to it vs. verified deterministically, and the documented ceiling (ledger #1 — branch/boolean-logic inversion; ledger #2 — plausible-structure padding with zero citations on broad questions).
10. **Learning/state over time.** `FeedbackCaptureService` — captured vs. consumed (ledger #48: only `cited_nonexistent_file` is currently safe to act on; everything else either goes nowhere or is deliberately not consumed, with reasoning).

## Part 2 — Empirical test: how well does this actually work on a codebase it has never seen?

This is the part that matters most and cannot be answered from memory or from the eval corpus. **Do not reuse axios or CraftConnect** — both are already in RepoGuide's own development/eval history and don't answer the "unfamiliar" question.

1. Pick a small-to-medium, genuinely unfamiliar open-source repository (different primary language than axios/CraftConnect if practical — e.g. something Ruby/PHP/Swift-heavy would also directly test ledger #5's no-tree-sitter-grammar fallback, or a monorepo would test ledger #55's unresolved multi-package entry-point gap).
2. Run RepoGuide's actual index/comprehension pipeline against it and report, with real numbers, not projections:
   - Did the index build complete? Any errors, and where?
   - What fraction of `UNDERSTANDING_STAGES` produced non-empty, non-placeholder output?
   - Actual call-graph edge-resolution rate on this repo (compare to the 17.8%/14.3% baseline)
   - Actual `AnswerGate` pass/revise/block distribution across a representative set of questions you ask it (orientation, "what does X do," dependency/impact, a boolean-logic-shaped question to probe ledger #1)
   - Whether the confidence badge's ordering (high > medium > low) holds up against your own read of answer quality, the way ledger #49's measurement did
   - Where it fails outright, and whether the failure is a known ledger item or something new
3. If you find a new issue, add it to `docs/ISSUE_LEDGER.md` in the same change, per `CLAUDE.md` Definition of Done item 6 — don't just describe it in the report and leave the ledger stale.

## Part 3 — Honest capability statement

Close with a direct, unhedged answer to: **as of today, how good is RepoGuide at understanding a codebase it has never indexed before?** Not "how good could it be" — what actually happens right now, grounded in Part 2's numbers. State explicitly which claims in `README.md`/`VISION.md` are currently accurate, which are aspirational, and which are contradicted by what you just measured. If something is genuinely unmeasured rather than known-bad, say `Unknown / not measured` rather than rounding it up or down.

## Output

Write to `docs/engineering-log/REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md`, structured comparably to the four `*_ARCHITECTURE_ANALYSIS_2026-09-14.md` reports so it can be read alongside them as the fifth data point. No debug scripts, JSON dumps, or scratch files left outside `test/`, `scripts/`, or an explicit temp location you clean up — Definition of Done item 4. If you touch `docs/ISSUE_LEDGER.md`, that's the only other file this task should change.
