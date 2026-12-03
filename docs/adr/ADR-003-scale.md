# ADR-003 Scale: per-file disk stores, area-first indexing, whole-repo search tier, coverage message, history import

**Status:** Proposed (2026-12-03). **Task:** T-011. **Requirements:** C2, C4, P3, P4, P5, Q1, Q9, Q10; risk R1; principle 6; ledger #109, #110. **Decision D3.** Details conditional on T-007.

## Summary for the owner

RepoGuide reads a whole project up front and keeps some of its maps as single big files that must be loaded whole into memory. That has never been tried above about 40,000 lines; the goal is 5 million. This ADR sets the direction every large-scale code search system uses: store everything **file by file on disk**, update one file when it is saved, and read only what a question needs. On a large project RepoGuide first understands **the area you work in** (the files you have open or recently changed, their package and what they import), offers a fast name search over **the whole** project from the first minutes, grows the rest in the background, and always says what it has not analysed yet. The git-history import is made incremental so a long history cannot break it. T-007 measures where today's design breaks; it decides the order of the work and whether any of it must land before the first release, which is proposed to support projects up to about 200,000 lines.

## Context

- **Today** [source, GAP A1, AB 3.2-3.3]: a cap `repoguide.maxIndexedFiles` (default 2,000, `package.json:186-189`, read at `indexManager.ts:439, 774`); when over budget the walker keeps entry-point-named files, then the most recently modified, then the shallowest (`fileWalker.ts:197-232`); truncation is logged (`indexManager.ts:443, 777`), recorded in `meta.json` (`:688-698`) and surfaced as a packet gap (`evidencePacketBuilder.ts:133-145`) (ledger #109). Whole-repo JSON stores: `symbols.json`, `graph/graph.json`, PageRank files, `understanding/*.json`. Disk-backed already: `logical_units.db`, `facts.db` (SQLite), LanceDB chunks. One Ollama embedding call per chunk (`indexManager.ts:520-555`). A save triggers a **whole program-graph rebuild** (`extension.ts:639-678, 831-896`).
- **History import** [source, ledger #110]: `LocalGitCommitProvider.listCommits` runs `git log HEAD --name-status --numstat` through a shell into one 50 MB buffer (`localGitCommitProvider.ts:21-32`); later runs are incremental from the last synced sha.
- **Measured size:** untested above ~40k lines (STATUS); ws index 32 MB (AB 3.2). Peak RSS, P3 and P4: Unknown.
- **Research** [research, RQ-03]: Zoekt (trigram shards, mmap, index about 2-3x corpus), GitHub Blackbird (per-document delta indexing), SCIP's per-document layout; Aider's repo map is a navigation aid, not a scale design. Recommended D on top of B with C's area-first order.

## Options considered

| | Option | Verdict |
|---|---|---|
| A | Raise the cap, keep the design | Whole-repo JSON in memory and whole-graph rebuild per save fail C2 and P4 by construction (RQ-03); rejected as the design, kept as the first-release stopgap if T-007 allows |
| B | Per-file incremental stores on disk, keyed by file and content hash | Bounded memory; P4 per file; the base for everything else |
| C | Area-first, on-demand indexing with explicit coverage | Meets C4's "area you work in first" and honesty; needs B |
| D | Two tiers: cheap lexical/symbol index for the whole repo, structural index area-first | Q1/Q9 work everywhere early; "searchable everywhere, understood here" |
| E | Repo map instead of a full graph | Useful inside retrieval (ADR-004), hides what is missing; not a scale design |

## Decision

**B + C + D.**

1. **Per-file stores (B).** Every store becomes rows keyed by `(file, contentHash)`: symbols, program-graph nodes and edges (with unresolved call sites), PageRank inputs, comprehension artifacts that are kept. Units and facts are already SQLite. A save re-extracts one file and replaces its rows in one transaction. Global work (resolving call sites whose target is in another file, PageRank) is recomputed **lazily** for the names touched, or in the background queue (ADR-011), never on the save path. Memory holds only what a query touches.
2. **Area-first indexing (C).** The working set = open editors + files changed in the working tree and the last N commits (N proposed 50) + their package/module root + one import hop (two if the budget allows). It is indexed first; the rest grows outward in priority order in the background. This replaces the recency-first selection at `fileWalker.ts:197-232`. Embeddings follow the same order and may be skipped beyond a size threshold (ADR-004).
3. **Whole-repo search tier (D).** A lexical/symbol index over every walkable file, built first and fast (no model): definitions by name and a trigram text index. Candidate engine: SQLite FTS5 with the trigram tokenizer (no new runtime); Zoekt rejected for now (a Go server, a new dependency). Q1 and Q9 (ADR-001) use it everywhere; Q2/Q8 use it to count **possible** call sites outside the analysed area.
4. **Coverage is always explicit.** Every answer and briefing carries a `CoverageNote`; the UI states it in user words when the answer's scope is not fully analysed (proposed text below; the exact policy is an owner question).
5. **Bounded, incremental history import (#110).** Replace the one-shot `exec` with a streamed `execFile('git', ['log', …])` (no shell) parsed incrementally, in pages (proposed 1,000 commits per page); the first run imports the most recent 90 days or 5,000 commits, whichever is smaller, then backfills older history in the background queue. The briefing (ADR-009) does not depend on this store: it diffs ranges directly.

**Coverage contract and wording**
```ts
interface CoverageNote {
  searchTier: 'complete' | 'partial';          // lexical index over all walkable files?
  analysed: { files: number; totalFiles: number; areas: string[] };   // structural tier
  scopeCovered: boolean;                        // does this answer's scope lie fully inside analysed areas?
  possibleMatchesOutside?: number;              // lexical hits outside the analysed areas
}
```
Proposed user text when `scopeCovered` is false: "Callers found in the parts RepoGuide has analysed: … . There are 14 more places with the same name in parts not analysed yet (packages `billing`, `legacy`). [Analyse them now]". Not "the code has no other callers" (principle 4).

## Consequences

**Good.** Bounded memory on the hardware floor; P4 per file; locate/existence work on a monorepo within minutes; honesty about coverage becomes structural, not a note added at packing time.
**Bad.** The largest single piece of work in the redesign (R1); global structures become approximate between background passes; cross-area relation answers are incomplete by design and must say so; a store migration forces one full re-index on upgrade.

## Conditions and measurements

- **T-007, timing.** If T-007 shows the current pipeline, with the cap raised, makes a ~200k-line repo **usable within 30 minutes** with peak RSS **within 2 GB** above baseline and a single-file save-to-ready **under 5 s**, the first release ships with today's stores and a raised default cap, and B/C/D are scheduled after it. If any of the three fails at 200k, the store(s) that T-007 names as the cause are converted to per-file tables **before** the first release, in the order T-007's failure list gives.
- **T-007, order of conversion** (whatever the timing): stores are converted in order of measured cost (load time × size) from T-007's per-store table.
- **Lexical tier spike (proposed, not in a planned task):** SQLite FTS5 trigram over a 1M-line repo: adopt if build **under 10 minutes**, size **under 3x** the source text, query **under 300 ms** at p95; otherwise evaluate a symbol-only tier first.
- **History import:** T-007 records first-run ingestion on the longest-history repo; if the current call already fails there, #110's fix is a first-release task (it is listed in the build plan either way).
- **Owner question:** partial answer with the coverage note (proposed) vs refusing until the area is analysed (SYN question 7).

## Migration notes

- **Changed:** `indexing/indexManager.ts` (per-file stages, working-set order), `indexing/fileWalker.ts` (area-first selection replaces recency), `store/programGraphStore.ts` and `indexing/symbolIndex` (tables instead of JSON), the save path `extension.ts:639-678, 831-896` (no whole-graph rebuild), `intent/commit/providers/localGitCommitProvider.ts` (streamed, paged).
- **New:** a lexical/symbol tier store (`store/lexicalTierStore.ts`, FTS5) and a working-set computer. Why new: no existing store covers every file cheaply; chunk BM25 covers indexed files only and is built with the embeddings.
- **Kept:** `repoguide.maxIndexedFiles` (meaning changes to "structural tier budget"), the `.env` redaction, staged rebuilds that refuse to commit an empty index, SQLite unit/fact stores.
- **Removed:** whole-repo JSON stores after their table replacements are measured equal on the stored runs.
