# Architecture decision records (ADRs)

**What this folder is.** One file per architectural decision for the RepoGuide redesign (phase 3, task T-011). Each ADR says what problem it settles, which options were weighed, what is proposed, what it costs, and which measurement could still change it. The first-release design that puts them together is `docs/design/FIRST_RELEASE_DESIGN.md`; the proposed change to the architecture freeze is `docs/design/FREEZE_AMENDMENT_DRAFT.md`.

**Plain summary for the owner.** Twelve decisions, all **Proposed**: nothing here changes the product until you approve it. Together they say: answer from the index whenever the index can answer; let the model put verified facts into plain words and explain open questions; check every sentence that names code against the index and label the rest "not checked"; start with the "what did the AI change?" briefing and a fact-checking service for other AI assistants; keep the local model as the default and the cloud as an opt-in. Where a measurement that has not run yet (T-006, T-007, T-008, T-009, T-013, T-014) could change a decision, the ADR says "decision if the measurement shows X; otherwise Y" with the number.

## Status legend

| Status | Meaning |
|---|---|
| **Proposed** | Drafted, evidence cited, waiting for the owner. Nothing may be built on it except work its "Migration notes" mark as independent of the decision. |
| **Accepted** | The owner approved it (date and any change recorded in the ADR). Build tasks may rely on it. A conditional clause stays conditional until its measurement reports; the result is then recorded in the ADR. |
| **Superseded** | Replaced by a later ADR, named in the header. Kept for history, never deleted. |

## How the owner approves

1. Read the plain summary at the top of the ADR (and the "Decision" section if you want the detail).
2. Approve, approve with changes, or reject. Say it in Cowork or in a comment ("ADR-004 accepted", "ADR-008 accepted, but recommend no provider").
3. The next task that touches the ADR changes `Status: Proposed` to `Status: Accepted (YYYY-MM-DD, owner)`, records any change under "Decision", adds a line to `docs/design/REQUIREMENTS.md` section 9 if a requirement moves, and updates the index below.
4. When a measurement named under "Conditions and measurements" reports, the task that ran it records the outcome in the ADR ("T-008 reported on ...: FULL share 71%; branch 'Y' applies") without changing the status.
5. Changing an accepted decision needs a new ADR that supersedes it.

## Labels used in every ADR

**[verified-live]** checked by running something; **[source]** read in the code at the cited `file:line` (line numbers are for `909272c0`; `src/` is unchanged since, verified with `git diff --stat 909272c0 HEAD -- src` in T-011); **[ledger]** from `docs/ISSUE_LEDGER.md`; **[research]** from a brief in `docs/design/research/` (the brief names its own source); **Unknown** not measured. Measurement reports: **BENCH** `docs/engineering-log/BENCHMARK_RESULTS_2026-10-25.md`, **GP** `GRAPH_PRECISION_2026-10-31.md`, **S2** `STAGE2_RESULTS_2026-10-31.md`, **GO** `14B_GRAPHONLY_RESULTS_2026-10-31.md` (all in `docs/engineering-log/`), **AB** `docs/ARCHITECTURE_AS_BUILT.md`, **GAP** `docs/design/research/REQUIREMENTS_GAP_MATRIX.md`, **SYN** `docs/design/research/RESEARCH_SYNTHESIS.md`, **PR** `docs/design/research/PROBLEM_RESEARCH.md`.

## Index

| ADR | Decision | Status | Conditional on |
|---|---|---|---|
| [ADR-001](ADR-001-answer-routing.md) | Answer routing: the planner routes to typed deterministic answerers (Architecture 1) | Proposed | T-008 |
| [ADR-002](ADR-002-code-resolution.md) | Code resolution: tree-sitter base, one program graph, optional SCIP layer, Java approach | Proposed | T-006 |
| [ADR-003](ADR-003-scale.md) | Scale: per-file disk stores, area-first indexing, whole-repo search tier, coverage message, bounded history import | Proposed | T-007 |
| [ADR-004](ADR-004-retrieval-and-packing.md) | One retrieval layer; small, facts-first context for open questions | Proposed | packer replay, T-013 |
| [ADR-005](ADR-005-model-role.md) | The model's role: phrasing verified facts, open explanations, claims format | Proposed | T-009, T-013, T-014 |
| [ADR-006](ADR-006-verification-and-trust.md) | Verification and trust: sentence-level claim checking, typed abstention, the label | Proposed | T-009, T-006 |
| [ADR-007](ADR-007-answer-format-and-clarity.md) | Answer format and clarity: layered answers, essential terms, faithfulness check | Proposed | T-014 |
| [ADR-008](ADR-008-model-providers.md) | Model providers: local and cloud behind one interface, opt-in, disclosure, keys | Proposed | T-013, provider terms |
| [ADR-009](ADR-009-change-briefing.md) | Change briefing (U2): commits and working tree, diff to symbols, checked summary, why changed | Proposed | briefing spike |
| [ADR-010](ADR-010-mcp-surface.md) | MCP surface (U4): precise-fact tools and a claim checker for other assistants | Proposed | none |
| [ADR-011](ADR-011-background-work.md) | Background work and compounding: one foreground-first queue; cut unread generators | Proposed | retrieval ablation |
| [ADR-012](ADR-012-evaluation-and-published-accuracy.md) | Evaluation and the published accuracy page | Proposed | none |

The ten decisions D1 to D10 in `docs/design/README.md` map as follows: D1 → ADR-001, D2 → ADR-002, D3 → ADR-003, D4 → ADR-004, D5 → ADR-005, D6 → ADR-006, D7 and D8 → ADR-011, D9 → ADR-008, D10 → ADR-007. ADR-009, ADR-010 and ADR-012 are new with the T-015 positioning (U2, U4, section 5b).

## Template

```
# ADR-NNN Title
Status: Proposed (date). Task. Requirements.
## Summary for the owner        (plain words, 5-10 lines)
## Context                      (requirement IDs, evidence with labels)
## Options considered           (at least three where meaningful)
## Decision                     (precise; contracts for the engineer)
## Consequences                 (good and bad)
## Conditions and measurements  (what would change it, with thresholds)
## Migration notes              (kept / changed / new / removed vs docs/ARCHITECTURE_AS_BUILT.md)
```
