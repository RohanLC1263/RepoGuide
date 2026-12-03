# ADR-004 One retrieval layer and small, facts-first context packing for open questions

**Status:** Proposed (2026-12-03). **Task:** T-011. **Requirements:** T7, Q5-Q7, P2, C2, C4; principles 5 and 6; ledger #84, #85, #86, #105. **Decision D4.**

## Summary for the owner

For questions the index cannot answer outright ("how does the export work?"), RepoGuide finds relevant code and gives it to the model. Today it searches twice (two separate layers that overlap), collects about 76 pieces of evidence, and then squeezes about 24 of them into a prompt of about 46,000 characters, which a small model reads poorly. This ADR keeps **one** search layer and gives the model **much less, better ordered** material: the computed facts first, then a handful of code pieces with the most important one first, well under the model's limit. Research on long prompts shows models miss what sits in the middle. How small the budget should be for the local model, and whether the cloud model can take more, is set by two measurements (a packer replay and T-013).

## Context

- **Two layers** [source, AB 4.1, 6.2]: nine providers through `RetrievalOrchestrator` in a sequential loop (`retrievalOrchestrator.ts:53-105`), then `EvidencePacketBuilder` retrieves again from six stores (`evidencePacketBuilder.ts:152, 292, 318, 346, 410, 487, 523`) and merges at Step 7 (`:610`). This breaks freeze rule 5 ("EvidencePacketBuilder consumes only EvidenceItem[] …", AB 6.1). `BM25Provider` is never selected and `LanceStoreProvider` only for the doc report (#105).
- **Packing** [source, ledger]: budget ≈ 45,875 characters (`evidencePrompt.ts:25-27, 203-206`); facts first up to 30% and 50 facts (`:31, 35`); items up to 60, each truncated to 4,000 chars (`:29-33`). Walk-through: 24 of 76 items and 24 of 464 facts packed, ~14,900 tokens (AB 4.2). No per-fact cap (#85); lexical relevance computed over full content before truncation (#86); decisive items packed away on urllib3 (#84).
- **Error sources** (BENCH): of 29 wrong drafts, 7 retrieval/packing (4 never retrieved, 3 packed away) and 22 misreads with the code present. A near-full 16k context once exceeded the 240 s timeout (#66).
- **Research** [research, RQ-04]: "Lost in the Middle" (TACL 2024: accuracy drops for mid-context evidence; 20 → 50 documents adds ~1-1.5%); hybrid lexical+dense fusion mixed for code, cross-encoder on top best (arXiv 2607.05443), BM25 strong for completion (arXiv 2510.20609); hierarchical localisation (Agentless; HCGS preprint, retrieval only). Embedder choice: Unknown until measured; jina code embeddings are non-commercial; CodeRankEmbed MIT.

## Options considered

| | Option | Verdict |
|---|---|---|
| A | Keep the providers, delete the builder's own retrieval | Restores freeze rule 5, but the providers' generic retrieval is the weaker half; the builder's targeted steps (exact symbol, unit BM25, fact expansion, graph expansion, call-edge facts) are what found the evidence that mattered |
| B | Keep the builder's targeted retrieval, delete most providers | One layer and the stronger half, but leaves retrieval inside the builder (rule 5 stays broken) |
| **B'** | **Move the builder's targeted steps behind the provider interface as the only channels; the orchestrator runs them; the builder only merges, scores and reports gaps** | One layer, the stronger half, and freeze rule 5 holds again |
| C | Hierarchical localisation (module → file → unit) | Right for scale (ADR-003); adds stages; later |
| D | Small, structured context (facts first, few units, hard budget) | Composes with any of the above; best fit for a 7B (RQ-04) |

## Decision

**B' + D now, C as ADR-003 lands.**

1. **Channels.** The retrieval layer is `RetrievalOrchestrator` running these channels, each implementing `EvidenceProvider`: `symbol_exact` (from builder Steps 2-3), `unit_bm25` (Step 4), `fact_expansion` (Step 6), `graph_expansion` (6.5/6.6, reading the one program graph), `hybrid` (`HybridRetrievalFusion`: vector + chunk BM25 + PageRank, RRF k = 60, as one channel), `history` (commit messages and repo docs, for Q7/Q11 only, ADR-009). Channels run concurrently where they share no state. Removed providers: `symbol_index`, `fact_store`, `logical_unit_store` (duplicated by the targeted channels), `bm25_store` (never selected, #105), `lance_store` (doc report moves to `hybrid`), `flow_context` (ADR-002), `repository_brain` (ADR-011), `program_graph` one-ended items (#91, superseded by `graph_expansion` + call-edge facts).
2. **Builder.** `EvidencePacketBuilder` consumes only `EvidenceItem[]`, gaps and diagnostics: merge, dedupe, rerank (cross-encoder on code items, kept), coverage and gaps.
3. **Answerers do not use the retrieval layer.** They read stores directly through read APIs (ADR-001); retrieval is for the open route and for the "Details" context of a phrased answer.
4. **Packing (D).**
```ts
interface PackingProfile {
  id: 'local_7b' | 'cloud';
  maxPromptTokens: number;        // proposed local_7b: 6,000 (incl. rules); cloud: set by T-013
  factsFirst: true;               // computed answer and decisive facts first
  maxUnits: number;               // proposed local_7b: 6
  maxUnitChars: number;           // proposed 2,500, truncation keeps lines matching the subject and constants (#77)
  maxFactChars: number;           // per-fact cap, proposed 400 (#85)
  relevanceOn: 'shown_text';      // lexical relevance on the text that will be shown, length-normalised (#86)
  order: 'decisive_first_and_last';  // the top item first, the second-best last (Lost in the Middle)
}
```
5. **Open-question narrowing (C), later:** module/file narrowing from deterministic file summaries (ADR-011's roll-up) once per-file stores exist.

## Consequences

**Good.** Principle 5 and freeze rule 5 restored; one place to fix retrieval; prompts about 3x smaller (P2 faster, less KV memory under C2); the decisive item cannot be lost in the middle.
**Bad.** A smaller budget can drop code an open answer needs (risk on Q6, to be measured); moving builder steps behind the provider interface touches the most-tested part of the query path; removing a provider can lose questions only it answered.

## Conditions and measurements

- **Packer-only replay (proposed micro-task, no model; uses `scripts/replay_prompt_from_run.js`):** for each stored packet, the rank of the decisive item and whether it is packed, current packer vs the `local_7b` profile. Adopt the profile if the decisive item is packed in **at least as many** stored questions as today and the rank of the decisive item improves on average; if the smaller budget loses the decisive item on **more than 2** of the stored Q6 questions, raise `maxPromptTokens` in steps of 2,000 and repeat.
- **T-013:** if the cloud models answer **at least 70%** of the 22 "misread with code present" cases correctly on today's large prompts, the `cloud` profile keeps today's budget; otherwise it uses the `local_7b` profile with a larger unit count.
- **Retrieval consolidation:** the stored-run replay must show **0** decisive items lost when the duplicate providers are removed (each loss explained or fixed first, principle 7).
- **Embedder (proposed measurement, not planned):** recall@10 of the needed unit on the 82 questions, `nomic-embed-text` vs one MIT code embedder; switch only if recall@10 rises by **at least 10 points** (a switch forces a full re-embed, P3).

## Migration notes

- **Changed:** `query/retrievalOrchestrator.ts` (channels, concurrency), `query/evidencePacketBuilder.ts` (steps move out; merge/score/gaps stay), `prompts/evidencePrompt.ts` (profiles, caps, ordering), `query/executionPlanner.ts` `selectProviderIds` (`:742-761`) maps categories to channels.
- **New:** channel modules wrapping the moved builder steps (moved code, not new logic).
- **Removed:** the providers listed in Decision 1, after the replay above.
- **Kept:** `HybridRetrievalFusion`, the cross-encoder reranker, the call-edge facts item (it becomes a `graph_expansion` output and the `relations` answerer's input).
