# Prompt for Claude Code: unnamed-call relation-claim check (ledger #12, Phase 2)

Copy-paste this into Claude Code inside the RepoGuide repo. This is Phase 2 of
`docs/engineering-log/ADR_2026-09-14_REASONING_VERIFICATION_ROOT_CAUSE_AND_DESIGN.md` — read that
ADR's Context and Decision sections first. Phase 1 (#64/#65) is shipped and verified; do not start
this until you've confirmed your working tree includes those fixes (`citationIdSpans.ts` should
already exist).

## What this closes

`sm_bool_3` (`docs/engineering-log/REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §10.2): the model
claimed `transform` runs on every sampled value because "`nextValue` calls `transform`." That call
does not exist — `transform` is only reachable from the two interactive-shell paths. The gate
passed this with `high` confidence because every existing check verifies **existence** (does a
quoted symbol/file/number appear somewhere), never **whether an asserted relationship between two
named symbols is real**. Ledger #12 already scoped this exact gap and split it in two: file-scoped
relation claims ("`<file>` calls `<symbol>`") are closed by check 6c
(`relationClaimVerifier.ts`). This prompt builds the other half: **unnamed** relation claims
("`X` calls `Y`", no file given), verified against the call graph rather than by re-reading a
named file, because there's no file to re-read.

## Required reading first

- `docs/engineering-log/ADR_2026-09-14_REASONING_VERIFICATION_ROOT_CAUSE_AND_DESIGN.md` — Context
  and Decision (Phase 2).
- `docs/ISSUE_LEDGER.md` #12 — the existing scoping: **one-sided by construction**. Found edge →
  support. Missing edge → downgrade to `revise` with a caveat naming the specific unconfirmed
  call. **Never block on a missing edge alone** — a missing edge isn't proof the call doesn't
  exist, only that this graph didn't resolve it.
- `src/query/relationClaimVerifier.ts` in full, especially the header comment on Class A vs Class B
  fabrication and the two-pass claim-detection design (`detectRelationClaims`) — this is the
  pattern to extend, not replace. Reuse its claim-detection regex/heuristics for recognizing "X
  calls/uses Y" phrasing; don't write a second parser for the same shape.
- **The precedent this check must not repeat**, in `LIMITATIONS.md` §2.1: an earlier
  **symbol-scoped** usage check that queried the graph directly (not 6c's current file-re-read
  design) was **withdrawn** because it inherited two problems: (1) the ~38%/13% precision wall
  `deadFileDetector` hit on inbound-edge lookups, and (2) `ProgramGraphStore`'s lowercased
  bare-name collisions. It also produced a false negative on `app.add_middleware
  (ObservabilityMiddleware)` — a real, framework-wired use with no direct call edge in the graph.
  This new check queries a **different, better-measured graph** (see below), and is one-sided
  where the withdrawn check wasn't — but validate against exactly this shape of case (a real
  relationship that a framework/dispatch mechanism hides from a literal call graph) before
  shipping, not just against `sm_bool_3`.
- `docs/engineering-log/REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §4 — the corrected call-graph
  numbers (68.6%-97.2% resolution against in-repo-named calls, not 14-18%) and §4's own caveat:
  precision is high on what's found, recall is incomplete and can't be proven complete. This is
  why the design must stay one-sided.

## Which graph to query

Use `CallGraphBuilderV2`'s persisted output (`src/comprehension/callGraph/callGraphArtifact.ts`
gives the canonical path — `call_graph_v1.json` at the `.repoguide` root, despite the "V2" class
name; ledger #27 was exactly this path/name mismatch, don't repeat it), **not**
`ProgramGraphStore`/`DeadFileGraphLookup` — that's the graph the withdrawn symbol-scoped check
used and it's where the bare-name-collision problem lives. `CallGraphBuilderV2` is the artifact
the capability report actually re-measured and corrected.

## Design

1. **Claim detection.** Extend or reuse `relationClaimVerifier.ts`'s claim-detection pass to also
   capture the unnamed shape: "`<symbol A>` calls/invokes/triggers `<symbol B>`" with no file
   named for either side. Keep the two-symbol pair as the unit being verified.
2. **Graph lookup.** Resolve both symbols against `CallGraphBuilderV2`'s function nodes (by name;
   handle the same-name-collision case the capability report flagged — if a symbol name matches
   multiple nodes, this is genuinely ambiguous, and per `relationClaimVerifier.ts`'s existing
   precedent for ambiguous subjects, skip rather than guess). Check whether a `calls`/
   `calls_method` edge connects them.
3. **Outcome:**
   - Edge found → claim supported, no action.
   - Both symbols resolve unambiguously but no edge connects them → downgrade to `revise`, caveat
     names the specific claimed call as unconfirmed against the call graph. Never block.
   - Either symbol doesn't resolve, or resolves ambiguously → skip (not enough to check either
     way), matching 6c's existing discipline for ambiguous subjects.
4. **Tier:** same `revise` + caveat tier as 6c/6a2, not a new outcome type.

## Validation (do not ship on one case)

1. Reproduce `sm_bool_3` and confirm it now downgrades (names `nextValue → transform` as
   unconfirmed) rather than passing at `high`.
2. Scan the full sampler and strong_migrations question sets
   (`REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §10.2) for every other answer containing an
   unnamed call/use claim, and confirm this check produces **zero new downgrades on the
   already-correct answers** in that set. List which answers you checked and why each did or
   didn't trigger.
3. Specifically construct or find a framework-wiring-style case in the existing eval corpus (a
   registration call, a decorator-registered handler, dependency injection — the same shape as
   `app.add_middleware(ObservabilityMiddleware)`) where a real relationship exists without a
   direct `calls` edge, and confirm this check **downgrades with an honest caveat rather than
   silently asserting the call doesn't exist** — downgrading is acceptable (it's what one-sided
   means), silently treating it as equivalent to "false" is not.
4. Run the existing `relationClaimVerifier`/`answerGate` test suites and confirm no regressions.

## Definition of Done (per `CLAUDE.md`)

1. Tests pass, including new tests for: edge-found (support), edge-missing-unambiguous (downgrade
   with correct caveat text), ambiguous-symbol (skip), and the framework-wiring-shaped case from
   validation step 3.
2. Wired into `AnswerGate.verify()` on the same path every surface calls (chat, explainSelection,
   documentation report, MCP `ask_repoguide`) — confirm by tracing, not assumption.
3. No orphaned parallel claim-detection logic — extend `relationClaimVerifier.ts`'s existing
   detection rather than duplicating it.
4. No scratch files outside `test/`/`scripts/`.
5. Update `README.md` only if it currently describes relation-claim verification narrower than
   this makes it.
6. Update `docs/ISSUE_LEDGER.md` #12: move the unnamed-relation half from "scoped, ~2-3 days" to
   its actual measured status, with the `sm_bool_3` before/after, the corpus-scan false-positive
   count from validation step 2, and the framework-wiring case result from step 3. Do not claim a
   test count without recounting `test(` occurrences directly in the new/changed files, the way
   the #64 ledger correction on 2026-09-16 had to fix after the number was misattributed there.
