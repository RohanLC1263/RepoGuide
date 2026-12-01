# RQ-02 Code resolution precision: tree-sitter, SCIP, language servers

**Task:** T-010 Part B. **Date:** 2026-12-01. **Feeds:** D2 (code resolution). **Requirements:** T1, T2, Q2, Q8, C4, C5 (Java tier 1), risk R3; principle 5 (one call graph).

**Labels:** [peer] peer-reviewed / benchmark with code; [docs] official docs or maintained project; [pract] practitioner write-up; [mkt] unverified. Maintenance data was read from each project's GitHub page and releases page on 2026-12-01; where a page showed a day and month without a year, that is said.

## Problem

Both call graphs are name-based over tree-sitter output. After the stage-1 fix, program-graph precision on samples is 95-100% and recall 14 of 15 ground-truth edges (GP), but the fix turned 13% of true edges into "unresolved", nested functions have no nodes, option/field callbacks leave no trace (#99), and the program graph resolved about 1 in 6 real edges on axios before that work (#52). Java gets only regex units (`logicalUnitExtractor.ts:39-48`) and no value facts (#63). T1 needs relations that are both precise and complete enough, for TS/JS, Python and now Java (C5), on monorepos (C4), on a laptop (C2).

## Options

**A. Tree-sitter only, improved.** Keep name-based resolution; add receiver/type heuristics, nested-function units, import-aware resolution; add Java tree-sitter units and facts. Optionally use tree-sitter `tags.scm` queries for definitions/references.

**B. SCIP as an optional precision layer.** When the toolchain is present (Node for scip-typescript, Python env for scip-python, JDK + Maven/Gradle for scip-java), run the SCIP indexer; turn its occurrences into caller→callee edges (a reference to a callable inside another callable's body range); merge with or override tree-sitter edges, marking each edge's basis (`scip` vs `name`). Without the toolchain, fall back to A and say so.

**C. SCIP as primary.** Require the compiler-grade index for tier-1 languages.

**D. Language-server call hierarchy on demand.** Ask a running language server (`callHierarchy/incomingCalls`, `outgoingCalls`) for the symbols a question names, at question time, through a client like multilspy or Serena's solidlsp.

**E. Stack graphs / Glean.** Use incremental name-binding (stack-graphs) or a fact database with a query language (Glean).

## How each works and what the evidence says

- **SCIP** is a protobuf index format with per-document occurrences and symbol strings; designed to replace LSIF partly because LSIF needed the whole graph in memory and was hard to update incrementally. Sourcegraph reports SCIP roughly 8x smaller and 3x faster to process than LSIF (the number is from an informal comment). [docs] https://sourcegraph.com/blog/announcing-scip
- **Maintenance and licences** (GitHub, read 2026-12-01):
  - `scip-code/scip` (schema, CLI): not archived, v0.10.0 "03 Sep" (year not shown), Apache-2.0. The project moved from the `sourcegraph` org to `scip-code`. [docs]
  - `sourcegraph/scip-typescript`: not archived, v0.6.2 "10 Nov", Apache-2.0. [docs]
  - `sourcegraph/scip-python` (a pyright fork): not archived, no GitHub releases listed, licence file present but SPDX id not shown on the page (to check before use). [docs]
  - `scip-java` now served as `scip-code/scip-java`: not archived, v0.14.2 "12 Nov", Apache-2.0; Maven Central shows 0.12.3 dated 2026-04-02, so releases are frequent. [docs]
  - A scip-typescript issue reports that indexing time on monorepos is driven by the number of packages, not lines, and suggests per-package runs. [docs] https://github.com/sourcegraph/scip-typescript/issues/175
- **Language servers:** `microsoft/multilspy` (MIT, not archived, v0.1.1 "13 Oct"; Python; from the NeurIPS 2023 monitor-guided decoding work) wraps jedi-language-server, Eclipse JDTLS, rust-analyzer and others. [docs] `oraios/serena` (v2.1.0 "19 Oct") is **GPL-3.0-or-later** for the application, with its `src/solidlsp` LSP layer under MIT. [docs] GPL code cannot be bundled into RepoGuide; running it as a separate process, or using only the MIT part, needs a licence review.
- **stack-graphs:** archived by GitHub on 2025-09-09, read-only, "no longer supported or updated"; the last release is tree-sitter-stack-graphs v0.10.0 (Dec 2024 by elimination). Licence Apache-2.0 OR MIT. **Not a candidate** except as a fork we would own. [docs] https://github.com/github/stack-graphs
- **Glean** (Meta): not archived, no GitHub releases, BSD licence (exact variant to check), Haskell-based server; Java and Python are indexed through SCIP/LSIF inputs in the open-source release. [docs] https://engineering.fb.com/2024/12/19/developer-tools/glean-open-source-code-indexing/ Heavy to run on a laptop; it solves a problem (cross-repo facts at company scale) we do not have.
- **Tree-sitter tags:** GitHub's search-based navigation uses tree-sitter `tags.scm` queries and matches by name; GitHub contrasts this "fuzzy" navigation with its precise navigation. [docs] https://tree-sitter.github.io/tree-sitter/4-code-navigation.html; https://github.com/github/code-navigation
- **Our measurements:** program graph and `call_graph_v1` precision before/after (GP); no SCIP measurement yet. [verified-live, ledger]

## Fit with our constraints

| | C2 laptop | C4 monorepo | C5 TS/JS, Python, Java | Toolchain burden on the user | Incremental (P4) |
|---|---|---|---|---|---|
| A tree-sitter | Light | Per-file, good | Java units need building | None | Per-file |
| B SCIP optional | Indexer memory Unknown (T-006) | Per-package runs; can be scheduled per area | Strong where it runs; Java needs a working build | Node / Python env / JDK + build | Re-run per package; per-file not supported by the indexers |
| C SCIP primary | Same as B | Same | Fails when the build fails | Mandatory | Same |
| D LSP on demand | A language server per language resident (memory Unknown) | Server start-up on big projects is slow | Good (JDTLS, pyright, tsserver) | Same as B | Native |
| E stack-graphs / Glean | — | — | — | — | — |

## Effort

A: medium (Java units and facts are the biggest part; nested functions next). B: medium: a SCIP-to-edges converter, a merge rule, tool detection and a background job; no build integration beyond invoking the indexer. C: B plus failure handling that blocks users. D: medium-high (process management per language, timeouts). E: not recommended.

## Risks

- B/C: a user's build must succeed for scip-java; scip-python needs the project's environment to resolve imports. T-006 records what each indexer needed — that is the user's burden.
- B: two sources of edges means a merge policy (prefer SCIP where present, mark basis) — fine under principle 5 only if there is still **one** graph store with edge provenance, not a third graph.
- A: name-based resolution plateaus; #52's 1-in-6 resolution shows the ceiling on large JS repos.

## What to measure to decide

T-006 measures exactly this: SCIP precision/recall vs both graphs on the stage-1 samples, indexing cost, toolchain needs, and the first Java numbers. Two refinements proposed (see synthesis): record peak RSS for each indexer against C2, and record how long a re-index takes after a one-file change (P4).

## Tentative recommendation

**B: tree-sitter as the always-on base (A's improvements, Java units first), SCIP as an optional precision layer per language when its toolchain is present, merged into the single program graph with a per-edge basis.** Drop `call_graph_v1` as a separate graph. Do not adopt stack-graphs (archived) or Glean (operational weight). Treat Serena as a licence-review item; multilspy (MIT) is the LSP option if D is ever needed for on-demand checks. **Confidence: medium**, pending T-006; if SCIP precision is not clearly above the post-fix 95-100%, A alone is enough for TS/JS/Python and SCIP's value narrows to Java.
