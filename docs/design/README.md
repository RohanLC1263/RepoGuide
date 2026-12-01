# Architecture redesign (evolve, not rewrite)

Started 2026-11-01; aim revised 2026-11-29. The goal: make RepoGuide the tool that best understands a project's code and explains it in plain language anyone can follow, accurate and verifiable, on repositories of any size, with the customer's choice of a local or a cloud model. Architecturally: move from "the model writes every answer" to "compute what can be computed, let the model explain in plain words, verify every claim".

**Docs to realign when the target design is approved (T-012):** `VISION.md`, `README.md` and the project line in `CLAUDE.md` still describe RepoGuide as local-only.

## Phases and gates
| Phase | Output | Who | Gate |
|---|---|---|---|
| 1. Requirements | `REQUIREMENTS.md` (goal with numbers, constraints, question taxonomy, non-goals) | Cowork drafts, owner decides | Owner approves |
| 2. Evidence | Coverage study (T-008), SCIP/LSP precision (T-006), large-repo test (T-007), claims-first spike (T-009), research briefs in `research/` (T-010) | Claude Code measures, Cowork researches | All four reports in |
| 3. Decisions | One ADR per open question in `docs/adr/` (T-011) | Cowork drafts from Phase 2 evidence | Owner approves each ADR |
| 4. Target design | `TARGET_ARCHITECTURE.md`, amended `ARCHITECTURE_FREEZE.md`, migration plan as ordered tasks (T-012), optional independent review | Cowork | Owner approves |

No product behaviour changes until Phase 4 is approved. T-002 (cleanup, no behaviour change) runs in parallel.

## Decisions to make (ADRs)
1. Answer routing: planner strategy plus typed deterministic answerers
2. Code resolution: tree-sitter only, or SCIP/LSP added
3. Scale: file cap, incremental indexing, navigation for large repos
4. One retrieval layer and the packing approach
5. The model's role: phrasing, open questions, structured claims
6. Trust signals: confidence from what was verified
7. Compounding understanding: keep, rebuild or cut the brain and Q&A cache
8. Background work: keep annotations and summaries off the answer path
9. Model providers: local and cloud behind one interface, opt-in and disclosure (from T-013)
10. Answer format and plain-language explanation, with faithfulness checks (from T-014)

Phase 2 evidence now also includes T-013 (cloud model replay) and T-014 (plain-language spike).
