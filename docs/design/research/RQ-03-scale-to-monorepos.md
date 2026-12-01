# RQ-03 Scale to monorepos on a laptop

**Task:** T-010 Part B. **Date:** 2026-12-01. **Feeds:** D3 (scale). **Requirements:** C4 (5M+ lines; full quality to 1M; on demand and area first; say what is not indexed), C2, P3, P4, P5; risk R1; principle 6.

**Labels:** [peer], [docs], [pract], [mkt] as in RQ-01.

## Problem

Today the indexer walks the whole workspace, keeps at most `repoguide.maxIndexedFiles` files (default 2,000; recency-first when over budget), embeds every chunk through one Ollama call each, and writes whole-repo JSON graphs (`symbols.json`, `graph/graph.json`, PageRank, `understanding/*.json`) [source, `REQUIREMENTS_GAP_MATRIX.md` A1, AB 3.2-3.3]. A save triggers a whole-repo program-graph rebuild (`extension.ts:639-678`). The commit ingester reads the full history into one 50 MB buffer (#110). None of that has been run above ~40k lines. C4 asks for 5M+ lines with bounded memory, area-first coverage and honest reporting of what is missing.

## Options

**A. Raise the cap and keep the design.** Bigger default, same stages.

**B. Per-file incremental index on disk, everything keyed by file.** Every store (units, facts, symbols, edges, chunks) is a table keyed by file and content hash; a save re-extracts one file and replaces its rows; global structures (PageRank, unresolved-call resolution) are recomputed lazily or in the background. Memory holds only what a query touches.

**C. Area-first, on-demand indexing.** Index first the "working set": the files the user has open or recently edited, their package/module, and what they import (one or two hops); then grow outward in the background in priority order; always show coverage ("indexed 38,000 of 410,000 files: packages a, b, c"). A question about an unindexed area triggers indexing of that area or answers "not indexed yet".

**D. Two-tier: cheap lexical index for everything, structural index for the working set.** A trigram or symbol index (Zoekt-style) covers the whole repo quickly and cheaply, so Q1/Q9 ("where is X", "does the code do X") work everywhere; facts, graph and embeddings are built area-first (C) on top of B's store.

**E. Repo map instead of a full graph (Aider pattern).** Extract definitions and references with tree-sitter tags, rank files with personalised PageRank seeded from the user's files, and give the model a token-budgeted map.

## Published evidence

- **Zoekt** (trigram search; `sourcegraph/zoekt` maintained, Apache-2.0, no GitHub releases): index is about 2-3x corpus size; each shard is one mmap-able file; a shard's offsets cap content at ~1 GB; Sourcegraph cut Zoekt RAM about 5x by compressing the in-memory n-gram map, and merges small shards to save memory. [docs] https://gerrit.googlesource.com/zoekt/+/0314dee638e2b18be32ff3cc81efc2d4d4fc9f2f/doc/design.md; https://about.sourcegraph.com/blog/zoekt-memory-optimizations-for-sourcegraph-cloud. Reading: for 5M lines (~200 MB of text) a trigram index of ~0.5 GB on disk is feasible; RAM depends on how much of the n-gram table is kept resident.
- **GitHub Blackbird**: custom Rust engine, sharded n-gram indexes (not just trigrams, which are not selective enough for short keywords), event-driven incremental ingest, delta indexing that halves the documents crawled. [docs] https://github.blog/engineering/architecture-optimization/the-technology-behind-githubs-new-code-search/. Design lesson: content-addressed, per-document updates.
- **SCIP's per-document layout** was designed partly to make incremental indexing possible, unlike LSIF's global graph. [docs] https://sourcegraph.com/blog/announcing-scip. Kythe users on large repos reported full indexing taking hours to days and no incremental path (2020-2022 mailing-list threads; may be dated). [pract] https://groups.google.com/g/kythe/c/DKenPoymlgU
- **Aider repo map**: tree-sitter tags for definitions and references, PageRank over the file reference graph personalised to the files in the chat, binary search to fit a token budget (default about 1k tokens per secondary accounts). [pract] https://deepwiki.com/Aider-AI/aider/4.1-repository-mapping; Aider is maintained (v0.86.0 "09 Aug", Apache-2.0). The default budget figure is from a secondary write-up, not checked in `aider/repomap.py`.
- **Our own:** the walker already has a priority order and a truncation gap (A1); ws index 32 MB (AB 3.2). Everything else at size is Unknown until T-007.

## Fit with our constraints

| | C2 memory | P3 (1M usable in 30 min; monorepo area in 30 min) | P4 (< 5 s per save) | C4 honesty |
|---|---|---|---|---|
| A raise cap | Whole-repo JSON graphs in memory: likely fails | Per-chunk embedding time scales linearly; likely fails | Whole-graph rebuild per save: fails | Truncation gap only |
| B per-file on disk | Bounded | Neutral alone | Yes | Neutral |
| C area first | Bounded | Yes for the area | Yes with B | Yes: coverage is explicit |
| D lexical everywhere + structural area-first | Trigram index on disk; RAM bounded by shard loading | Lexical pass is fast (no model); structure follows | Yes | Yes: "searchable everywhere, understood here" |
| E repo map | Light | Fast | Fast | Map hides what is missing |

## Effort

B: high (store redesign: graph edges and symbols move from JSON files to tables; save path becomes per-file). C: medium on top of B (working-set computation, background queue, coverage UI). D: medium (a trigram index can be a SQLite FTS5 trigram table or an embedded engine; Zoekt itself is a Go server, which would be a new runtime dependency). E: low, but it is a retrieval aid, not a replacement for facts.

## Risks

- Cross-area questions ("who calls X" where callers live in unindexed packages) are answered incompletely. Mitigation: the lexical tier finds candidate call sites everywhere; the answer says "callers in indexed areas: …; N more name matches in unindexed areas".
- Embedding cost dominates P3 (one Ollama call per chunk). Embeddings may need to be area-first or optional at scale (RQ-04).
- PageRank and unresolved-call resolution are global; they must become incremental or approximate.

## What to measure to decide

**T-007** measures where the current pipeline breaks at 200k, 1M and 3-5M lines. Proposed refinements (see synthesis and the dated note in T-007): use the existing `repoguide.maxIndexedFiles` setting instead of patching a scratch copy; time and size each store separately so the per-file vs whole-repo stores are visible; add the first-run commit ingestion on a long-history repo (#110). After T-007: a small spike measuring a SQLite FTS5 trigram index over the 1M repo (build time, size, query latency) would settle option D's lexical tier.

## Tentative recommendation

**D on top of B, with C's area-first ordering**: per-file, disk-backed stores for everything; a cheap lexical/symbol tier over the whole repository so locate and existence questions work everywhere from the first minutes; facts, graph and embeddings built area-first and grown in the background; coverage always shown. E (a repo map) is useful as a navigation aid inside retrieval (RQ-04), not as the scale design. **Confidence: medium-high** on the direction (it is how every large-scale system cited works), **low** on the effort until T-007 shows which stores break first.
