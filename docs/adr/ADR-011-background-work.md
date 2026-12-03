# ADR-011 Background work and compounding: one foreground-first model queue; what is cut and what would bring it back

**Status:** Proposed (2026-12-03). **Task:** T-011. **Requirements:** P2, P5, P6, C2, C7; VISION principle 3 (compounding value); principle 7; ledger #3, #16, #23, #47, #50, #79, #80, #81, #111. **Decisions D7 and D8.**

## Summary for the owner

After indexing, RepoGuide quietly runs the local model on several background jobs: notes about each file, summaries of groups of files, and a cache of practice questions and answers. Two of those three are never read by any answer, and all of them compete with your question for the same model: during one measured question, 6 of 7 model calls were background notes. This ADR does two things. First, it stops the background work nobody reads (the question cache, ten unread "brain" builders, the group summaries, and the unchecked text appended to answers) and archives that code so it can be restored. Second, every remaining model call goes through **one queue that always serves your question first**; background work runs only when nothing is being asked, in small pieces, and never on a cloud model unless you switch that on separately. What compounds over time is the index itself (facts, the call graph, history), which is exact and kept fresh; model-written layers come back only when a measurement shows they improve answers.

## Context

- **Contention** [source, verified-live in T-001]: file annotations on the 7B (`indexManager.ts:726-740`), community summaries on the 7B (`:659-665`), Q&A pre-generation on the 3B (`:743-749`), all on timers; no in-flight guard anywhere in `src/` (GAP A1 grep). During `s2_ws_2`, 6 of 7 `/api/chat` calls were annotations (AB 4.2). The repo's own setting text records +15.6 s added to an interactive query by background Q&A on the 7B vs +0.4 s on the CPU 3B (`package.json:79`). The model reset runs inside `streamChat` for every caller (`inferencer.ts:55`).
- **Unread output** [source, ledger]: Q&A cache never read (#79); community summaries reach packets, never packed (#80); `repository_knowledge` 0 rows (#3); 10 of 13 brain builders write tables nothing reads (AB 2.4, #50); notes parameter unused in fusion (#81); mentor insights appended unchecked (#111); file annotations packed at most 2 per prompt (`evidencePrompt.ts:33`).
- **Research** [research, RQ-07, RQ-08]: hierarchical summaries improve retrieval precision in preprints (HCGS, arXiv 2504.08975), no published end-to-end answer-accuracy evidence for code; model-written summaries lose faithfulness with abstraction (FaReBio); Ollama's own parallelism multiplies KV memory and defaults vary by version (docs), so the product must control its own call order.

## Options considered

| | Option | Verdict |
|---|---|---|
| A | Foreground-first queue for all model calls | Meets P6 by construction; medium effort |
| B | Separate hardware (background on CPU models only) | Helps, but CPU RAM is the scarce resource (2-4 GB free) |
| C | Do less: cut unread generators, make the rest lazy | Removes cost with no measured loss |
| D | Rely on Ollama's parallel scheduling | Risky at 8 GB VRAM; can change outputs (C7); rejected |
| E | Keep everything, rebuild the brain properly | No data source (#3), no reader, no measured benefit; rejected for now |

## Decision

**C, then A.**

### 1. Cut now (stop, archive, keep restorable)

| What | Why | Brought back only if |
|---|---|---|
| Q&A cache generation (`QAGenerator`, `ComprehensionQAGenerator`, `qa_cache.db`) | No reader (#79) | A verified-answer memory (RQ-07 option C) is designed with a reader and a measured hit rate; it would store only answers whose label was "Checked against your code", keyed by question class, subject and content hashes |
| 10 unread brain builders and their `*QueryEngine`s; `RepositoryBrainProvider` from the default channels | No reader, no data source (#3, #23, #50) | A question class in REQUIREMENTS needs a table and a measurement shows answers improve |
| Community clustering summaries (`community_summaries.json`) | Never packed (#80); stale | The retrieval ablation below shows a gain |
| Mentor insights append (`src/mentor/`) | Unchecked text after the gate (#111) | Never as appended text; impact content comes from the `impact` answerer (ADR-001) |
| Notes parameter in fusion | Unused (#81) | Notes become a `history`-style channel cited as "your note", if users ask |

The commit and ADR ingestion stays (it feeds Q7/Q11, ADR-009, with the bounded import of ADR-003).

### 2. File annotations: lazy and queued

Stop eager annotation after indexing. An annotation is generated only when retrieval first wants it for a packed item and none exists for that content hash, as a background job; until it exists the answer goes ahead without it. Kept or cut by the ablation below.

### 3. One model queue

```ts
interface ModelJob { id: string; priority: 'foreground' | 'background'; task: ModelRequest['task'] | 'annotate';
  providerKind: 'local' | 'cloud'; maxTokens: number; signal: AbortSignal; }
interface ModelQueue {
  submit(job: ModelJob): Promise<ModelResponse>;
  foregroundActive(): boolean;          // true from question received to answer delivered
}
```
- Every model call (`streamChat`, `/api/generate`, cloud) goes through the queue; nothing calls a provider directly.
- Foreground jobs run immediately; background jobs start only when `foregroundActive()` is false and stop between items when it turns true; a running background generation is aborted if a foreground job waits more than 1 s (proposed).
- Background jobs are small (one file per call) with `num_predict` capped (proposed 256) so the worst wait is bounded.
- Background jobs never use a cloud provider unless `repoguide.cloud.allowBackground` (off by default) is on.
- The model reset before synthesis applies to foreground synthesis only, not to every `streamChat` caller.

### 4. What "compounding" means from now on

The index compounds: facts, the program graph and history, updated per file (ADR-003). Model-written layers (summaries, annotations, cached answers) are optional accelerators that must earn their place by measurement, and are never evidence for a "checked" claim.

## Consequences

**Good.** P6 by construction; less model time and memory after indexing; C7 improves (synthesis no longer shares the model with unrelated calls); code with no reader leaves the build (sizes in AB 6.3).
**Bad.** Looks like retreating from "compounding value" (VISION principle 3), so the framing above must be in the docs; lazy annotations may make the first answer about an area slightly thinner; restoring a cut generator later costs a re-run.

## Conditions and measurements

- **Retrieval ablation (proposed, after T-008, no model synthesis):** on the 82 questions, does adding deterministic file/module roll-ups, then annotations, then summaries, as a narrowing stage raise the rank of the needed unit? Keep annotations (and bring back summaries) only if the needed unit's median rank improves by **at least 3 positions** or it enters the packed set on **at least 5 more** questions; otherwise cut annotations too.
- **P6 measurement (proposed small script):** P2 latency for the stored stage-2 questions with background work idle vs active, before and after the queue; accept the queue when the active-background latency is **within 10%** of idle.
- **T-007:** records background model-seconds at size, if the stages run; used to size the background caps.
- This ADR needs the owner's answer to SYN question 4 (may we stop the unread generators now?) before the cut is built.

## Migration notes

- **Removed (archived to `archive/` with their tests, T-002 style):** `cache/qaGenerator.ts`, `comprehension/comprehensionQAGenerator.ts` wiring (`extension.ts:1418-1440`), the 10 unread builders and their query engines, `comprehension/communityClustering.ts` scheduling (`indexManager.ts:659-665`), `src/mentor/` and its append (`queryDispatcher.ts:906-911`), the notes parameter (`hybridRetrievalFusion.ts:187`).
- **Changed:** `indexManager.ts:726-749` timers removed; `fileAnnotationEngine.ts` becomes a lazy background job; `ollama/inferencer.ts` and `intentClassifier.ts` call through the queue.
- **New:** `src/model/modelQueue.ts`. Why new: no scheduler exists; every caller calls Ollama directly.
- **Freeze:** "RepositoryBrain is a first-class intelligence provider" moves from permanently frozen to "may evolve" (see the freeze amendment draft); ledger #23's decision is taken by this ADR when accepted.
