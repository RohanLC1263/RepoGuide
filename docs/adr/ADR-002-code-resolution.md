# ADR-002 Code resolution: tree-sitter base, one program graph, optional SCIP layer, Java approach

**Status:** Proposed (2026-12-03). **Task:** T-011. **Requirements:** T1, T2, T6, Q2, Q5, Q8, C2, C4, C5, P4; risk R3; principle 5 (one call graph). **Decision D2.**

## Summary for the owner

RepoGuide works out "who calls whom" by reading the code's structure with tree-sitter and matching names. Since October that is right 95 to 100 times in 100 on our samples. But there are two call graphs built by two different pieces of code, and a fix in one does not reach the other. This ADR keeps tree-sitter as the base that always works without any setup, keeps **one** graph (the program graph) and retires the second (`call_graph_v1`). Compiler-grade indexes (SCIP) are added as an optional precision layer only if T-006 shows they are clearly better and fit the laptop; they would need the project's own toolchain, so they can never be required. Java is not claimed at full quality until it is measured (T-006); the first release supports TypeScript/JavaScript and Python at full quality.

## Context

- **Two graphs** [source, AB 6.2]: `ProgramGraphBuilder` → `graph/graph.json` feeds providers, packet graph expansion, call-edge facts (`evidencePacketBuilder.ts:723`), gate 6b and the MCP tools; `CallGraphBuilderV2` → `understanding/call_graph_v1.json` feeds gate 6c2 (`queryDispatcher.ts:526-544`) and `FlowContextProvider` (`flowContextProvider.ts:72-78`). The precision fix reached both by separate work (#93, #94).
- **Precision and recall** (GP) [verified-live, ledger #93]: program graph sampled precision diskcache 24% → 100%, ws 48% → 98%, held-out tinydb 53% → 95%; recall on 15 ground-truth edges 14 → 14 (program graph), 12 → 13 (`call_graph_v1`). Cost: 13% of sampled true edges became "unresolved". Residual false targets from heuristic bases (`unique_name`, `variable_type`, `unique_method_name`; #96).
- **Known gaps** [ledger]: nested functions have no units or nodes (#93b: 48/31/27 in diskcache/ws/tinydb); option and field callbacks leave no trace (#99); own-signature misparse still emitted as facts (#95); doctest lines as instantiations (#101, mitigated); historical 1-in-6 edge resolution on axios before the fix (#52).
- **Java** [source]: Java (with Go, Rust, C/C++, C#, Ruby, PHP, Swift) gets regex units only (`logicalUnitExtractor.ts:39-48, 106-112`); value facts exist only for Python/TS/JS (`factExtractor.ts:44-46, 86-100`); Go measured at 265 regex units and 0 tree-sitter units (#63). Java quality: Unknown (risk R3).
- **Research** [research, RQ-02]: SCIP is per-document and built for incremental updates (Sourcegraph); scip-typescript, scip-python, scip-java maintained, Apache-2.0 where shown (scip-python licence id to check); scip-java needs a working Maven/Gradle build; monorepo indexing time scales with packages (scip-typescript issue 175). stack-graphs archived 2025-09-09; Glean heavy; Serena GPL-3.0 (only `solidlsp` MIT); multilspy MIT.

## Options considered

| | Option | For | Against |
|---|---|---|---|
| A | Tree-sitter only, improved (nested units, receiver/type heuristics, Java units) | No toolchain burden; per-file, incremental; works on any checkout | Name-based ceiling on large JS (#52); Java is new work |
| B | Tree-sitter base + **optional** SCIP layer per language when the toolchain is present, merged into one graph with per-edge basis | Precision where it runs, no hard dependency; edge provenance visible | Two edge sources need a merge rule; indexer cost Unknown (T-006); per-package re-index, not per-file |
| C | SCIP primary for tier-1 languages | Highest precision | Fails when the user's build fails; mandatory toolchain; blocks users |
| D | Language-server call hierarchy on demand (multilspy or direct client) | Precise, native incremental | A resident server per language (memory Unknown); slow start on big repos |
| E | stack-graphs or Glean | — | Archived, or too heavy for a laptop (RQ-02) |

## Decision

1. **One program graph.** `ProgramGraphStore` is the only call/import/instantiation graph. `call_graph_v1` is retired as a graph: gate check 6c2 is re-pointed at the program graph (or replaced by the sentence checker's call-claim check, ADR-006), and `FlowContextProvider`'s behavioural paths are replaced by the `flow` answerer (ADR-001) over the program graph. The comprehension job stops writing `call_graph_v1.json`.
2. **Tree-sitter is the always-on base** for every tier-1 language. Improvements, in order: nested-function units and nodes (#93b); option/field callbacks recorded as unresolved call sites with reason `callback_registration` even when no definition shares the name (#99), so answers can say "cannot be determined statically"; a zero-callee guard (#103); the own-signature fix moved into the fact extractor (#95).
3. **Every edge carries provenance**: `basis` (already present) plus `precision: 'precise' | 'heuristic'`. Heuristic bases (`unique_name`, `variable_type`, `unique_method_name`, per #96) are shown as "likely" and never count as checked (ADR-006).
4. **SCIP, conditional (T-006):** an optional layer per language, run in the background when its toolchain is detected, converted to caller → callee edges by the rule pre-registered in T-006, merged into the program graph with `basis: 'scip'`; where SCIP and tree-sitter disagree on a call site, the SCIP edge wins and the tree-sitter edge is dropped for that site. Never required; when absent, the answer says nothing different except that fewer edges are `precise`.
5. **Java, conditional (T-006):** Java stays tier 2 (search and units only, no "checked" relations) in the first release. Tier 1 follows the T-006 branch below.
6. **Not adopted:** stack-graphs, Glean, Serena (licence). multilspy (MIT) stays the option if on-demand checks are ever needed (option D), not in the first release.

**Edge contract** (program graph, after this ADR):
```ts
interface ProgramGraphEdge {
  from: NodeId; to: NodeId;
  kind: 'calls' | 'calls_method' | 'instantiates' | 'imports' | 'reads' | 'assigns' | 'implements' | 'di';
  file: string; line: number;                 // repo-relative call site
  basis: string;                              // 'receiver_type' | 'import_resolved' | 'unique_name' | ... | 'scip'
  precision: 'precise' | 'heuristic';
}
interface UnresolvedCallSite { file: string; line: number; callee_text: string;
  reason: 'no_definition' | 'ambiguous' | 'dynamic_dispatch' | 'callback_registration' | 'external'; }
```

## Consequences

**Good.** Principle 5 restored; one place to fix precision; provenance makes T6 honest (only precise edges count as checked); no setup needed for TS/JS/Python; SCIP can raise precision later without a redesign.
**Bad.** Retiring `call_graph_v1` must not lose the flow questions it serves today (behavioural paths); nested-function units change unit counts and stable UUIDs for those files (entity registry); Java users get search but not checked relations in the first release.

## Conditions and measurements

- **T-006, SCIP for TS/JS/Python:** add the optional SCIP layer for a language only if, on the same adjudicated samples, SCIP precision is **at least 5 points above** the post-fix program graph **and** the Wilson lower bound of SCIP's precision is above the program graph's point estimate, **or** SCIP recovers **at least 2 more** of the 15 ground-truth edges; **and** the indexer's peak RSS is **at most 2 GB** on the test repos (C2: 2-4 GB free). Otherwise tree-sitter only for that language.
- **T-006, Java:** if our tree-sitter Java extraction (after adding Java units) reaches sampled program-graph precision **at least 90%** on the 40-edge Java sample → Java becomes tier 1 on tree-sitter. Else, if scip-java builds on the test repo, fits 2 GB and reaches **at least 95%** → Java tier 1 needs SCIP ("full quality when your build works"; owner question on toolchains). Else Java stays tier 2 and C5 goes back to the owner.
- **P4:** if T-006 shows a SCIP re-index after a one-file change takes more than 60 s, SCIP runs only in the background on a schedule, never on save.
- **Retiring `call_graph_v1`:** replay gate 6c2 and the flow retrieval on all stored runs (`scripts/replay_gate_on_stored_runs.js`, stored packets) with the program graph as source; retire when no stored answer loses a correct verdict, or each loss is explained (principle 7).

## Migration notes

- **Changed:** `graph/programGraphBuilder.ts`, `graph/programGraphCallResolver.ts` (provenance, callback unresolved sites), `indexing/logicalUnitExtractor.ts` (nested units; Java units later), `indexing/factExtractor.ts` (#95); gate 6c2 (`queryDispatcher.ts:526-544`).
- **Removed:** `comprehension/callGraph/*` as a graph producer and `understanding/call_graph_v1.json`; `FlowContextProvider` (replaced by the `flow` answerer).
- **New (conditional):** `src/graph/scip/` (detector, runner, converter). Why new: no existing component reads SCIP; the converter feeds the existing program graph store rather than a new store.
- **Kept:** `callTargetRules.ts`, `programGraphCallResolver.ts` receiver-aware resolution, `ProgramGraphStore` (moves to per-file tables in ADR-003).
