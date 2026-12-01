# RQ-04 One retrieval layer and context packing

**Task:** T-010 Part B. **Date:** 2026-12-01. **Feeds:** D4 (retrieval and packing). **Requirements:** T7, Q3, Q6, P2, C2, C4; principle 5 (one implementation per capability).

**Labels:** [peer], [docs], [pract], [mkt] as in RQ-01.

## Problem

Retrieval runs twice per question: nine providers through `RetrievalOrchestrator` (sequentially), then `EvidencePacketBuilder` retrieves again from six stores and merges (AB 4.1, 6.2) [source]. In the walk-through, 24 of 76 items and 24 of 464 facts were packed into a ~46k-character prompt; the packer's order, not retrieval, decides what the model sees (#84-#86). On the benchmark, 7 of 29 errors were retrieval or packing (4 never retrieved, 3 packed away) and 22 had the code in the prompt but were misread (BENCH). A 7B with a 16k context and a ~15k-token prompt is at the edge of what it can use (#66 timeout). D4 asks for one retrieval layer and a packing approach that works for a small model.

## Options

**A. Keep the providers, delete the builder's own retrieval.** The orchestrator becomes the only retriever; the builder only merges, scores and reports gaps (matching the frozen contract, AB 6.1).

**B. Keep the builder's targeted retrieval, delete most providers.** Symbol, unit BM25, fact and graph expansion stay in one place; hybrid (vector + chunk BM25 + PageRank) becomes one more channel inside it.

**C. Hierarchical localisation instead of flat retrieval.** Narrow in stages (module/file → unit → lines), as Agentless does, using the repo structure, symbol names and file summaries at each stage, and pack only the final units plus the facts about them.

**D. Small, structured context for the model.** Whatever the retriever, pack far less: the deterministic answerer's facts (RQ-01) first, then at most a handful of units, the decisive one first and last-position aware; a hard budget well under the window (for example 4-6k tokens for a 7B).

Fusion and reranking choices apply to all of them: reciprocal rank fusion (RRF, k = 60, used today in `hybridRetrievalFusion.ts:457-475`), a cross-encoder reranker (`Xenova/bge-reranker-base` today), and the embedder (`nomic-embed-text` today).

## Published evidence

- **Lost in the Middle** (Liu et al., TACL 2024): accuracy is highest when the relevant text is at the start or end of the context and drops in the middle; adding more retrieved documents gives little after a point (20 → 50 documents: ~1-1.5% gain). [peer] https://aclanthology.org/2024.tacl-1.9/. Reading: packing 24 items into 15k tokens and hoping the 7B finds the decisive one is the wrong shape.
- **Hybrid lexical + dense fusion for code:** results are mixed. On a 2026 scientific code-search benchmark, RRF fusion beat BM25 by a lot but was slightly below the dense-only model; a cross-encoder on top was best (arXiv 2607.05443). [peer, preprint] A 2025 study of retrieval for code completion found BM25 with word-level splitting beat more complex dense models in accuracy and speed (arXiv 2510.20609). [peer, preprint] Older fusion work (Dancer, TSE) found fusion beats single techniques. [peer] Reading: fusion is a safe default; the gain over BM25 alone depends on the task and must be measured on our questions.
- **Code embedders** (CoIR benchmark, arXiv 2407.02883 [peer]): `jina-code-embeddings-0.5b` reports CoIR 73.9 but is **CC-BY-NC-4.0** (non-commercial; unusable without a licence) [docs]; Nomic's `CodeRankEmbed` is 137M, MIT, 8k context, no CoIR number on its card [docs] https://huggingface.co/nomic-ai/CodeRankEmbed; Salesforce CodeXEmbed comes in 400M to 7B [peer] (licence to check). We have not measured whether `nomic-embed-text` (a general text model) is the weak link.
- **Hierarchical localisation:** Agentless's file → function → line narrowing [peer] (RQ-01). Code-Craft/HCGS reports up to 82% relative gain in top-1 retrieval precision using bottom-up summaries over a code graph on five codebases (arXiv 2504.08975). [peer, preprint; retrieval only, not answer accuracy]
- **Our own:** #84-#86 (packer drops high-scored facts and units; per-fact size uncapped; lexical relevance over full content) [ledger]; reranker code-vs-prose bias (#44) [ledger].

## Fit with our constraints

| | P2 latency | C2 | C4 | Small-model use |
|---|---|---|---|---|
| A providers only | Sequential provider loop (`retrievalOrchestrator.ts:53`) | OK | Depends on stores | Same packing problem |
| B builder only | Fewer passes | OK | Same | Same packing problem |
| C hierarchical | More steps, each cheap | OK | Good: narrows before reading | Good |
| D small context | Much faster synthesis (prompt ~3x smaller) | Less KV cache | Neutral | Best fit for a 7B |

## Effort

A or B: medium (consolidation plus moving the merge tests). C: medium-high. D: low-medium on its own (budget, ordering, per-fact cap), and it composes with A/B/C.

## Risks

- Removing a retrieval path can lose questions it alone answered; the stage-2 packer-only replays (0 of 30 non-call-graph prompts changed) show such replays are a cheap guard.
- Shrinking context may drop needed code for open questions (Q6). Measure on Q6 separately.
- Changing the embedder forces a full re-embed of every index (P3 cost).

## What to measure to decide

- **T-008** gives, per question, whether the needed facts are in the index at all; combined with the stored packets it gives "retrieved but not packed" per class.
- **Packer-only replay** (no model): for each stored packet, at what rank is the decisive item under the current packer vs a small-budget, facts-first packer? Proposed as a follow-up micro-task; uses existing scripts (`scripts/replay_prompt_from_run.js`).
- **T-013** shows whether a strong model recovers the 22 "misread with code present" cases; if it does, packing matters less for cloud mode than for local mode.
- Embedder: recall@k of the needed unit on the 82 questions for `nomic-embed-text` vs one MIT code embedder (CodeRankEmbed). Not in any phase-2 task.

## Tentative recommendation

**B + D, moving toward C:** one retrieval layer owned by the packet builder (its targeted symbol/fact/graph retrieval is what the deterministic answerers also need), with hybrid lexical+vector fusion and the reranker as one channel inside it; delete the duplicate provider retrieval. Pack small: facts and the answerer's result first, then a few units with the decisive one at the start, a hard budget well below the window, a per-fact size cap. Add hierarchical narrowing (C) as the scale work (RQ-03) lands. **Confidence: medium** on B+D; the embedder choice is **unknown** until measured.
