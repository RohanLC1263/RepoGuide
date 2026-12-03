# T-016 report: independent product review of the RepoGuide design

**Date:** 2026-12-03. **Run in:** Claude Code (fresh session). **HEAD at start:** `b891f141` (plus uncommitted Cowork docs, committed as step 1).

## What was done

1. Committed the pending Cowork docs as `599055ae` ("docs: owner decisions and ADR addenda after T-011"): `STATUS.md`, `docs/adr/ADR-006-verification-and-trust.md`, `docs/adr/ADR-009-change-briefing.md`, `docs/adr/ADR-010-mcp-surface.md`, `docs/adr/README.md`, `docs/design/REQUIREMENTS.md`, `docs/tasks/README.md`, `docs/tasks/T-014-plain-language-spike.md`, `docs/tasks/T-016-product-design-review.md` (9 files; diffs read before committing).
2. Read REQUIREMENTS (all sections), the ADR index with the 2026-12-03 owner decisions, ADR-001 to ADR-012 with addenda, FIRST_RELEASE_DESIGN, FREEZE_AMENDMENT_DRAFT, PROBLEM_RESEARCH (summary, landscape, gap matrix, positioning, risks), STATUS, BUILD_LOG and the relevant ledger rows. RQ briefs and the synthesis were used through the ADRs' citations; ARCHITECTURE_AS_BUILT was used through the ADRs' AB citations and not re-read in full.
3. Checked the code where a design claim depends on it: re-index triggers (`extension.ts:875`, `watchers/gitWatcher.ts:30-35`), the embedding precondition for committing an index (`indexManager.ts:395, 461-467, 537`), model defaults (`package.json:66-84`, `extension.ts:1316`), runtime dependencies (`package.json:376-396`, `package-lock.json:7850-7858`), and the startup checks (`health/startupCheck.ts:84-98`).
4. Web and registry checks: npm registry for `node-tree-sitter`, `tree-sitter`, `@modelcontextprotocol/sdk`, `vectordb` [verified-live]; Qwen2.5-Coder-3B licence; MiniCheck variants' licences; Claude Code LSP tool and Serena; VS Code Marketplace security and packaging; Agent Trace status (links and strength in the review).
5. Wrote `docs/design/PRODUCT_DESIGN_REVIEW.md` with the six sections the task asks for.
6. Added ledger rows #115 to #120 for issues found.

## Results (with denominators)

- **Findings:** 26 in total: 5 Blocker, 14 Major, 4 Minor, 3 Note. Every lens (10 of 10) is covered in section 3 of the review.
- **Blockers:** "checked" verifies references, not predicates, and the headline gate T4 is vacuous (F-01); deterministic features still need Ollama and ~7 GB of models because the index is not committed without embeddings (F-02) [source]; the briefing would read a stale index for files written outside VS Code (F-03) [source]; the plan is ≈ 135-210 focused days (F-04, reviewer estimate); the parser is an npm-pulled unofficial fork (F-05) [verified-live].
- **Contradictions between documents:** 10 listed (review §3.5), including the CLI index builder (in scope by owner decision 10, "explicitly out" in the design, no build step) and "second person" vs AI second grader.
- **Effort estimate:** current plan 118-188 days for the 25 steps plus 15-25 days of measurements; proposed Release 0 about 55-80 days (review §3.4, §5). Reasoning only; no step has been timed.
- **Required changes listed for the owner:** 18 (review §4). **Owner questions:** 10 (review §6).

## Deviations from the task

- ARCHITECTURE_AS_BUILT, RESEARCH_SYNTHESIS, REQUIREMENTS_GAP_MATRIX and the 13 RQ briefs were not read in full; their content was taken from the ADRs' labelled citations. Where a finding depends on code, the code was read directly.
- Licences of `nomic-embed-text` and the bundled reranker/embedder models were not re-checked on the web; the review marks them "reasoning only".
- The Qwen3B licence wording comes from the official model card label and third-party mirrors of the licence text; the official LICENSE file was not retrieved.

## Definition of Done (CLAUDE.md)

1. **Tests pass:** not applicable; no code changed. `npm run compile`/`lint` not run (docs only).
2. **Production entry point:** not applicable (no code).
3. **No orphaned imports:** not applicable (no code).
4. **Scratch artifacts cleaned:** yes; scratch files were kept in the session scratchpad outside the repo. Two pre-existing untracked files (`scripts/repro_knowledge_hotspots_hang.js`, `scripts/repro_orchestrator_state_rollback.js`) were not created by this task and are left untouched.
5. **Docs updated:** the review is new; no ADR, requirement or design document was edited, as the task requires.
6. **Ledger:** rows #115 to #120 added (parser fork, external writes not re-indexed, index needs embeddings, Qwen 3B licence, `.repoguide/` not ignored, "checked" definition).

Read-only check: `git diff --stat` for `src/`, tests, fixtures, eslint config and `eval_data/` is empty (see below).

## Commits

- `599055ae` docs: owner decisions and ADR addenda after T-011
- T-016 commit: docs: T-016 product design review (this report, the review, the ledger rows and the build log line)

## Left uncommitted

- `scripts/repro_knowledge_hotspots_hang.js`, `scripts/repro_orchestrator_state_rollback.js` (pre-existing, not part of this task).
