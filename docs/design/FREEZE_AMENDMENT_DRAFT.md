# Draft amendment to ARCHITECTURE_FREEZE.md

**Status:** DRAFT (2026-12-03, task T-011). `ARCHITECTURE_FREEZE.md` is **not** edited until the owner approves this draft and the ADRs it rests on (ADR-001 to ADR-012, `docs/adr/`). Phase 4 (T-012) applies it.

## Summary for the owner

The freeze from mid-2026 fixed how a question flows through RepoGuide: plan, retrieve, build a packet, have the model write, check. Most of it still holds and stays frozen: one answer path, the planner never retrieves or answers, every answer is checked, MCP is a front door to the same engine. What changes: the planner may now route a question to a **computed answer** (no model writing the facts); the checker works **sentence by sentence** and removes wrong sentences instead of hiding whole answers; there is **one** retrieval layer and **one** call graph; the model can run **locally or in the cloud** behind one interface and one queue; the "RepositoryBrain" stops being a permanent fixture because nothing feeds or reads it. A new frozen rule is added: **nothing is added to an answer after it is checked.**

## What stays frozen (unchanged)

- One canonical answer path; VS Code and MCP enter through the same orchestration (`QueryDispatcher`).
- `ExecutionPlanner` does not retrieve and does not answer; its output is one plan schema for all clients.
- Every provider/channel uses the common `EvidenceProvider` contract.
- `EvidencePacket` is the only synthesis input (a computed answer travels inside it as an item; see change 1).
- `AnswerGate` (the claim checker) is mandatory on every answer surface.
- MCP is a facade over the canonical engine.
- `HybridRetrievalFusion` is retrieval-only.
- Cross-contract rules 1-8 (Part 4), with rule 7 reworded (change 3).

## Changes

| # | Freeze section | Current text (summary) | Proposed | ADR |
|---|---|---|---|---|
| 1 | Part 1 Ownership; Canonical Pipeline | Planner produces a plan whose only answer route is synthesis | Planner additionally owns **answer-route selection**: question class (Q1-Q11), index-backed slots, and an `AnswerRoute` (`answerer` / `open` / `change`). Typed answerers are a new component owned outside the planner: they read stores, make no model call, and return `AnswererResult`, which enters the packet as a `computed_answer` item | 001 |
| 2 | Part 1 Query Categories | 11 frozen categories select providers | Categories stay (they select retrieval channels for the open route); the question class (Q1-Q11, from `docs/design/REQUIREMENTS.md`) is added as a separate field; neither replaces the other | 001 |
| 3 | Part 4 rule 7; Part 5 "AnswerGate is mandatory" | AnswerGate validates the answer against the EvidencePacket | AnswerGate validates **every sentence** against the packet **and the index** (facts, program graph, symbols, real files), produces a `CheckReport` with sentence verdicts, removes contradicted sentences, and returns typed abstentions. The confidence badge is replaced by the claim-coverage label | 006 |
| 4 | Part 4 (new rule 9) | — | **No text is added to an answer after checking.** Anything shown with an answer is either checked, or labelled "not checked", or quoted from a named human source (commit message, document) and labelled as such | 006, 009 |
| 5 | Part 2 Provider model; Retrieval policies | Nine providers through the orchestrator; (as built) the packet builder also retrieves | One retrieval layer: the orchestrator runs channels (the builder's targeted steps plus hybrid fusion); the builder only merges, reranks and reports gaps (restores rule 5). The provider set is listed in ADR-004 | 004 |
| 6 | Part 2 Retrieval state machine | `executing_parallel` state | Kept as intent; channels that share no state run concurrently | 004 |
| 7 | (new) Graph | Not covered | **One program graph** with per-edge provenance (`basis`, `precision`); no second call graph; optional compiler-grade (SCIP) edges merge into it | 002 |
| 8 | Part 5 "RepositoryBrain is a first-class intelligence provider"; "RepositoryBrain contributes evidence …" | Permanently frozen | Moved to **Decisions that may evolve**. `RepositoryBrainProvider` is removed from the default channels until it has a data source and a measured reader; history (commits, ADRs) reaches answers through the `history` channel and the change briefing, labelled as human-written | 011, 009 |
| 9 | Part 3 RepositoryBrain contract | Schema, lifecycle, API frozen | Marked **dormant**: kept as a reference contract, not implemented further; the 10 unread builders are archived | 011 |
| 10 | (new) Model access | Not covered (Ollama implied) | All model calls go through one `ModelQueue` (foreground first) to a `ModelProvider` (`local` Ollama default; `cloud` OpenAI-compatible, opt-in per workspace, machine-scoped endpoint, key in SecretStorage). Verification, index, embeddings and reranking are always local | 008, 011 |
| 11 | (new) Index scale | Not covered | Stores are per file and disk-backed (target), indexing is area-first with a whole-repo search tier, and every answer carries a `CoverageNote`. "Not in the code" may be stated only when the search tier covered the scope | 003, 006 |
| 12 | (new) MCP contract | Facade only | MCP tool outputs carry `schema_version`, `snapshot`, `coverage`; tools share the answerers and the checker with chat; only `ask_repoguide` may call a model, and never a cloud provider | 010 |
| 13 | Part 5 Decisions that may evolve | List | Add: the answerer set and class rules; claim type checkers; packing profiles; provider list; the concept lexicon | all |
| 14 | Part 1 Planner states; LLM planning retry | Frozen states and retry rule, not implemented (AB 6.1) | Remove the state list from the frozen text (never built; the plan is one object); keep the rule "LLM planning may retry once, else deterministic fallback" only for the open route | 001 |

## Not changed by this amendment

The evidence item schema (beyond the new `computed_answer` item type), RRF fusion and reranking internals, the `.env` redaction, staged index rebuilds, the loopback default for Ollama.

## Approval

The owner approves this draft after (or together with) the ADRs. T-012 then edits `ARCHITECTURE_FREEZE.md`, adds a dated amendment header, and updates `docs/engineering-log/ARCHITECTURE_CONFORMANCE_REPORT.md` references if they cite changed sections.
