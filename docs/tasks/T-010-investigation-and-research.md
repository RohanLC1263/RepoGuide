# T-010: Investigate the current code against the requirements, then research the methods to reach the aim

- **Phase:** Redesign phase 2 (evidence) feeding phase 3 (ADRs)
- **Goal metric:** for every requirement in `docs/design/REQUIREMENTS.md`, a verified statement of where the code stands, and for every open design decision, a sourced research brief with options, evidence and a tentative recommendation. This is the research base the ADRs (T-011) and the target architecture (T-012) are written from.
- **Recommended model:** Opus
- **Read-only for the product:** no changes under `src/`, tests, fixtures, eslint or `eval_data/`. No model runs. Web research is allowed and expected.

## The aim (read this first)
RepoGuide must become **the tool that best understands a project's code and gives the user clarity about it**: answers in the simplest human language **without losing the technical terms that matter** (important terms kept and explained in everyday words), **accurate and verifiable**, on repositories of **any size up to monorepo scale (5M+ lines)**, honest about what it **cannot determine**, with the customer's choice of a **local model (default, private) or a cloud model (explicit opt-in)**. Read `docs/design/REQUIREMENTS.md` in full: goal, targets T1 to T9, constraints C1 to C7, performance P1 to P6, question classes Q1 to Q10, use cases U1 to U3 (change digest, typed meeting answers, voice later), principles, and risks R1 to R5.

## Inputs (read, do not re-derive)
`docs/design/REQUIREMENTS.md`, `docs/design/README.md` (the 10 decisions), `docs/ARCHITECTURE_AS_BUILT.md`, `STATUS.md`, `docs/ISSUE_LEDGER.md`, `VISION.md`, and the measurement reports in `docs/engineering-log/` (benchmark results 2026-10-25, graph precision 2026-10-31, stage-2 results 2026-10-31, graph-only results 2026-11-01). The phase 2 measurement task files (T-006 to T-009, T-013, T-014) say what is being measured separately; do not duplicate those measurements here.

## Rules
- If `docs/tasks/README.md` is still untracked (T-002 has not run), first do T-002's Step 0 exactly as written there (commit the pending task-system and design files), and say so in the report.
- Every claim about the code: `file:line` and a label ([verified-live], [source], [ledger], Unknown). Every claim from research: a link, and an evidence-strength label: **peer-reviewed / benchmark with code**, **official docs or maintained project**, **practitioner write-up**, **marketing or SEO, unverified**. Do not rely on the last two for a recommendation without saying so.
- Check that every tool or project you recommend is maintained (last release date, archived or not) and check its licence. (Example already known: GitHub's stack-graphs was archived in September 2025.)
- Summarise sources in your own words; no long quotations.
- Never send RepoGuide's code or any private code to any service. Web searches only.
- Explicit paths for git add; never `git add -A`; never push; stale `.git/index.lock` check; `git --no-optional-locks` for read-only git.

## Part A: investigation (where the code stands against each requirement)
1. **Re-verify** the main T-001 findings at current HEAD (they describe commit 909272c0): answer path and providers, the double retrieval, the two call graphs, the 2,000-file cap (`src/indexing/fileWalker.ts:42`), model calls and the background contention, the planner having no non-model route, privacy surfaces (#88, #108). Note anything that changed.
2. **Requirements gap matrix** in `docs/design/research/REQUIREMENTS_GAP_MATRIX.md`: one row per requirement (T1 to T9, C1 to C7, P1 to P6, Q1 to Q10, U1 to U3). Columns: what exists today (with `file:line`), last measured value (cite the report), the gap, what blocks it (ledger rows, code), and which design decision it depends on. Mark rows with no measurement as Unknown.
3. **Explanation and clarity today:** how answers are worded now (prompt rules in `src/prompts/evidencePrompt.ts`, answer rendering, mentor insights appended), with 5 real examples from the retained runs showing where an answer is unclear, drops a needed term, or uses unexplained jargon. No new model runs; use the stored drafts.
4. **Change tracking today (U2):** what `src/brief/dailyBriefService.ts` and the git/intent ingestion actually do and whether any of it can produce a "what changed, in plain words" digest.

## Part B: research (one brief per decision)
Write one brief per topic in `docs/design/research/` named `RQ-NN-<slug>.md`. Each brief: the problem in one paragraph (tied to requirement IDs), at least three options, how each works, published evidence with links and strength labels, fit with our constraints (C2 laptop, C3 local 7B or cloud, C4 monorepo scale, C5 TS/JS, Python, Java), effort, risks, what we would need to measure to decide (point to the phase-2 task if one already measures it), and a tentative recommendation with your confidence.

| RQ | Topic | Starting points (verify; do not assume) |
|---|---|---|
| RQ-01 | Answer routing: planner strategies and typed deterministic answerers | our graph-only results; Agentless (staged localisation); LocAgent; RepoGraph; CodexGraph (and why 7B-written graph queries are risky: text-to-Cypher studies) |
| RQ-02 | Code resolution precision | SCIP indexers (scip-code/scip; scip-typescript, scip-python, scip-java); language-server call hierarchy (multilspy, Serena); stack-graphs (archived); Meta Glean; tree-sitter tags |
| RQ-03 | Scale to monorepos on a laptop | incremental and per-file indexing; on-demand, area-first indexing; disk-backed stores; trigram and symbol search engines (for example Zoekt); repo maps with PageRank (Aider); how large code-search systems shard and update |
| RQ-04 | One retrieval layer and context packing | hybrid lexical plus vector retrieval and fusion; local rerankers and code embedders; hierarchical localisation; context packing for small context windows |
| RQ-05 | The model's role and structured claims | schema-constrained output (Ollama structured outputs, grammar-constrained decoding); claims-first generation and verification; monitor-guided decoding; Chain-of-Verification and its evidence at small model sizes |
| RQ-06 | Trust signals that separate right from wrong | verification-based confidence; calibration methods; abstention ("cannot determine") design; what our badge measurements (#78) imply |
| RQ-07 | Compounding understanding over time | what to keep from RepositoryBrain, the Q&A cache and notes; hierarchical summaries (function to file to module); keeping them fresh; whether they help answers (cite evidence, not intuition) |
| RQ-08 | Background work and model contention | scheduling enrichment off the answer path; caching; batching; what other local tools do |
| RQ-09 | Model providers: local and cloud | an OpenAI-compatible provider interface; NVIDIA API catalog free endpoints (terms, rate limits, model churn; find NVIDIA's own terms page if possible); other free or low-cost providers; disclosure and opt-in patterns; what is sent and how to show it; key handling |
| RQ-10 | Explaining code with clarity, keeping the important terms | research on code summarisation and explanation for developers and non-experts; readability and plain-language measures and their limits for technical text; techniques for defining terms inline; layered answers (plain opening, details, code locations); faithfulness of simplified text (checking a summary against facts); how to evaluate with human readers |
| RQ-11 | Change digest for AI-generated code (U2) | commit and diff summarisation research; mapping diffs to symbols and behaviour; how to verify a change summary |
| RQ-12 | Voice questions, later (U3) | local speech-to-text options (whisper-class models; size, latency, memory on the C2 laptop); push-to-talk patterns; consent and recording law at a high level (point to the need for legal review, do not give legal advice) |
| RQ-13 | Evaluation for the paper | external repository question-answering benchmarks that could complement ours; how comparable systems report accuracy |

## Part C: synthesis
`docs/design/research/RESEARCH_SYNTHESIS.md`:
1. Two or three **candidate target architectures**, each described as components and data flow, with how it meets each requirement (refer to the gap matrix), what it keeps, changes and removes from the as-built system, effort, and main risks. Include the "compute what can be computed, model explains with clarity, verify every claim" direction and at least one genuinely different alternative.
2. **Which phase-2 measurements decide between them**, and whether any planned measurement (T-006 to T-009, T-013, T-014) should change. You may edit a task file that has not been run yet to improve its design; add a dated note at the top of that file saying what changed and why.
3. **Open questions for the owner**, in plain language, at most ten.
4. A one-page **plain-language summary** at the top, written the way RepoGuide should answer: simple words, important terms kept and explained.

## Output and Definition of Done
- Files: `docs/design/research/REQUIREMENTS_GAP_MATRIX.md`, `RQ-01` to `RQ-13` briefs, `RESEARCH_SYNTHESIS.md`. No absolute local paths or usernames in committed files.
- Report `docs/tasks/T-010-investigation-and-research.report.md` per CLAUDE.md "Task workflow" (what was done, deviations, Definition of Done item by item, commits, what is left uncommitted).
- `docs/BUILD_LOG.md` line; ledger rows only for genuinely new findings in the code.
- Confirm `git diff --stat` is empty for `src/`, tests, fixtures, eslint, `eval_data/`.
- One commit with explicit paths: `docs: T-010 requirements gap matrix, research briefs and synthesis` (plus the Step 0 commit if it was needed). Then `git status --short`.
