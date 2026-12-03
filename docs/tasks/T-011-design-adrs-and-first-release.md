# T-011: Design the solution (ADRs and the first-release design)

- **Phase:** Redesign phase 3 (decisions), starting phase 4
- **Goal metric:** a complete, reviewable design: one ADR per open decision (status Proposed, for the owner to approve), and a first-release solution design that delivers the positioning, with every element traced to a requirement and to evidence. Decisions that depend on a measurement not yet run are written as conditional decisions with the measurement and the threshold that settles them.
- **Recommended model:** Opus
- **Read-only for the product:** no changes under `src/`, tests, fixtures, eslint or `eval_data/`. No model runs. Web research only where a brief left a gap that blocks a decision.

## Read first (do not re-derive)
- `docs/design/REQUIREMENTS.md` in full, especially section 0 (positioning: "Know what your AI changed, in plain words, with every claim checked against your code"; promise "RepoGuide keeps you understanding your code, even when AI wrote it"), the targets T1 to T9, constraints C1 to C7, question classes Q1 to Q11, use cases U2 and U4 (first release), U1 and U3 (on hold), section 5b (published accuracy) and the principles.
- `docs/design/research/RESEARCH_SYNTHESIS.md` (three candidate architectures; Architecture 1 recommended), `REQUIREMENTS_GAP_MATRIX.md`, the briefs `RQ-01` to `RQ-13`, and `PROBLEM_RESEARCH.md`.
- `docs/ARCHITECTURE_AS_BUILT.md`, `ARCHITECTURE_FREEZE.md`, `docs/ISSUE_LEDGER.md`, `STATUS.md`.
- The measurement task files T-006 to T-009, T-013, T-014 (what is still to be measured).

## Rules
- Every design statement that rests on the code cites `file:line`; every statement that rests on research cites the brief (and its source). Label claims [verified-live], [source], [ledger], [research], or Unknown.
- Do not decide anything a planned measurement exists to decide. Write it as: "Decision if T-0NN shows X; otherwise Y", with the threshold.
- Prefer evolving existing components over new ones (the redesign is "evolve, not rewrite"). For every new component, say why no existing one can be extended.
- Write for two readers: the owner (a plain-language summary at the top of each document) and the engineer or agent who will build it (precise contracts).
- Explicit paths for git add; never `git add -A`; never push; check for a stale `.git/index.lock`; `git --no-optional-locks` for read-only git.

## Part 1: ADRs (`docs/adr/`)
Create `docs/adr/README.md` (index, status legend: Proposed / Accepted / Superseded, and how the owner approves) and one ADR per decision, using a standard structure: Context (requirement IDs, evidence), Options considered (at least three where meaningful), Decision, Consequences (good and bad), Conditions and measurements (what would change the decision), Migration notes (what changes in the as-built system), Status: Proposed.

| ADR | Decision |
|---|---|
| ADR-001 | Answer routing: planner strategy and typed deterministic answerers (Architecture 1), how the router classifies Q1 to Q11, what happens on misrouting |
| ADR-002 | Code resolution: tree-sitter base graph, one program graph (retire `call_graph_v1`), optional SCIP layer (conditional on T-006), Java approach |
| ADR-003 | Scale: per-file disk stores, area-first and on-demand indexing, whole-repo search tier, the coverage message, git-history import (#110) (details conditional on T-007) |
| ADR-004 | One retrieval layer and small, facts-first context packing for open questions |
| ADR-005 | The model's role: phrasing verified facts, open explanations, claims (prose, claims-first or prose-then-convert, conditional on T-009) |
| ADR-006 | Verification and trust: sentence-level claim checking, what "checked against your code" means exactly, typed abstention ("not in the code", "not indexed yet", "cannot be determined statically"), the label shown to users, removal of unverified appended text (#111) |
| ADR-007 | Answer format and clarity: layered answers (plain opening, details, code locations), keeping and explaining 1 to 3 essential terms, the faithfulness check (T8, T9; method details conditional on T-014) |
| ADR-008 | Model providers: local (Ollama) and cloud (OpenAI-compatible) behind one interface, opt-in, disclosure of what is sent, key handling, what RepoGuide recommends (conditional on T-013 and the provider terms) |
| ADR-009 | Change briefing (U2): commits and the working tree, diff to symbols to behaviour, change facts, "why changed" (Q11) from history, verification, the daily brief's fate (#112) |
| ADR-010 | MCP surface (U4): the tool set (precise facts plus a claim checker for other assistants), contracts, versioning, and how it shares the answerers and checker with the chat |
| ADR-011 | Background work and compounding: one foreground-first model queue; what is cut (Q&A cache, unread brain builders, community summaries) and what would bring any back |
| ADR-012 | Evaluation and published accuracy (5b): the benchmark sets (frozen, stage-2, clueless-log-derived), second adjudicator, the public accuracy page and what may be claimed |

## Part 2: first-release solution design (`docs/design/FIRST_RELEASE_DESIGN.md`)
1. **Plain-language summary** for the owner: what a developer can do with the first release, shown as 3 to 4 short walkthroughs (for example: "after Claude Code edits your repo, you open the briefing and see ..."; "Cursor asks RepoGuide who calls X and gets ..."; "you ask how the export works and get ..."), with example screens in text.
2. **Scope:** which question classes, use cases (U2, U4, the deterministic answers U1 will later reuse), languages and repo sizes the first release supports, and what is explicitly out. Propose the first-release limits (proposed starting point: TS/JS and Python, repos up to about 200k lines, local model default plus cloud opt-in) and justify them against the risks R1 to R5.
3. **Architecture:** components and data flow (diagram in Mermaid plus an ASCII version), for each component whether it is kept, changed, new or removed relative to `ARCHITECTURE_AS_BUILT.md`, with the contracts between them (inputs, outputs, error and abstention cases).
4. **User experience:** where each feature lives in VS Code (briefing view, hover, command palette, chat, answer layout with checked/not-checked markers and code locations) and in MCP; what the cloud opt-in and disclosure look like.
5. **Acceptance criteria** per feature, tied to T1 to T9 and P1 to P6, with the question sets that will measure them.
6. **What the pending measurements could change** in this design, one line each (T-006, T-007, T-008, T-009, T-013, T-014).
7. **Build plan:** an ordered list of implementation tasks (each small enough for one Claude Code task: goal metric, scope, dependencies, the measurement that proves it), starting with the pieces no measurement can change. Include the cleanup (T-002) at the right point. Do not create the task files; list them.

## Part 3: freeze and docs
- Draft the amendment to `ARCHITECTURE_FREEZE.md` as `docs/design/FREEZE_AMENDMENT_DRAFT.md` (what changes, what stays frozen). Do not edit the freeze itself until the owner approves.
- List, do not make, the edits needed in `VISION.md`, `README.md` and `CLAUDE.md` (project line) to match the positioning and the local-or-cloud choice.

## Output and Definition of Done
- `docs/adr/README.md`, `docs/adr/ADR-001` to `ADR-012`, `docs/design/FIRST_RELEASE_DESIGN.md`, `docs/design/FREEZE_AMENDMENT_DRAFT.md`. No absolute local paths or usernames.
- Report `docs/tasks/T-011-design-adrs-and-first-release.report.md` per CLAUDE.md "Task workflow", including a list of every decision left conditional and the measurement that settles it, and the questions for the owner (at most ten, plain language).
- `docs/BUILD_LOG.md` line. Also commit any uncommitted docs already in the working tree under `docs/` and `STATUS.md` (updates made in Cowork), listing them in the report.
- Confirm `git diff --stat` is empty for `src/`, tests, fixtures, eslint, `eval_data/`.
- One commit with explicit paths: `docs: T-011 ADRs and first-release design (proposed)`. Then `git status --short`.
