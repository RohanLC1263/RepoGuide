# Full ledger investigation — Parts 1-2 (partial pass)

**Date:** 2026-09-13. **Type:** investigation and scoping. **No production code changed.**

**Evidence labels:** **[live]** = ran/reproduced in this pass · **[source]** = read the real code ·
**[prior]** = existing dated report/ledger row, not re-verified.

---

## Coverage — read this first

This prompt asked for 27 items across 8 parts. **I completed Parts 1 and 2 properly and stopped
there**, per the prompt's own instruction to stop at a clean boundary rather than thin out later
parts.

| Part | Status |
|---|---|
| **1** — fast re-verification (7 items) | **Complete.** All 7 checked; 2 found stale |
| **2** — comprehension/judgment cluster (6 items) | **Complete.** Real scoping produced; 1 found materially stale |
| 3 — gate/verification design gaps (#12, #13, #14) | **Not started** |
| 4 — retrieval/graph backlog (5 items) | **Partial** — #9 done (as a Part 1 byproduct); #20/#8/#7/#5 not started |
| 5 — quality/measurement (#15, #18, #54) | **Not started.** #54's authorized code fix **not done** |
| 6 — decisions needing info (#6, #16) | **Partial** — substantial #6 material produced as a Part 2 byproduct; #16 not started |
| 7 — barely-characterized (#24, #26, #27) | **Not started** — the prompt's own "most valuable work", untouched |
| 8 — UI trust visibility (#4) | **Not started** |

**Interruption note:** the first attempt at #1's live replay was a full `eval:mini` run and was
interrupted by the user. I substituted a cheaper equivalent — replaying the **byte-identical
captured evidence packets** from 2026-09-12's ablation directly against Ollama (18s vs. minutes).
Same evidence, same model, same conclusion, ~20x cheaper.

**Biggest single finding:** three separate ledger rows (#49, #19, #52/#6) were **stale in ways
that would have wasted real build time** — including one where the prompt asked me to scope
something that **already exists and is wired**.

---

# Part 1 — Fast re-verification

## Confirmed unchanged

**#1 branch-logic ceiling — CONFIRMED [live].** Replayed the captured `buildFullPath` evidence
packet against `qwen2.5-coder:7b` (18s). Identical inversion:

> "the function returns `requestedURL` unchanged … since `allowAbsoluteUrls` is false, the
> condition `(isRelativeUrl || allowAbsoluteUrls === false)` evaluates to true, and the function
> returns `requestedURL` without any modifications."

It states the condition is **true**, quotes code that returns `combineURLs(...)` when true, and
concludes the opposite. Unchanged.

**#2 plausible-structure padding — CONFIRMED [live].** Replayed the "What does the axios package
do, at a high level?" packet (12s). Produced a five-item feature list (Promise-based API,
Interceptors, HTTP Adapters, Error Handling, Cancellation) with **zero `[id: N]` citations**,
despite the prompt's CRITICAL RULES mandating one per specific claim. Generated from prior
knowledge of axios, not from the packet. Textbook §1.2.

**#51 three unwired builders — CONFIRMED [source].** `new TypeAnnotationMapBuilder(` and
`new InheritanceMapBuilder(` each appear **0 times** in non-test `src/`; `ImportGraphBuilder`
appears **0 times** inside `runFullComprehension`. **Ready to build, no further investigation.**

**#53 four rebuild failures — CONFIRMED, reproduce identically [live].** Re-ran the rebuild:
`TEST_COVERAGE` → `no such table: adr_file_links`; `DECISION_OUTCOMES` and `CAUSAL_REASONING` →
`no such table: review_outcomes`; `CHANGE_IMPACT` → `UNIQUE constraint failed:
change_risk_predictions.entity_id`; `PREDICTION_ACCOUNTABILITY` → `no such column: e.timestamp`.
Final state `COMPLETED`, `repository_knowledge` still 0. **Ready to build.**

**#11 fence elision placeholders — CONFIRMED [live].** A fence containing `reject(...)` against
real `settle.js` content still yields `outcome=block`.

## Found stale

**#10 shared-constant numeric collision — COULD NOT REPRODUCE [live].** Four variants tried
against a packet containing `TIMEOUT_RAG = 30` / `TIMEOUT_CLASSIFICATION = 60` with both symbols
named in proximity, using ≥3 sources so thin-grounding didn't confound the outcome:

```
correct 60 claim, RAG mentioned adjacent   -> pass
correct 60 claim, bare words adjacent      -> pass
correct 30 claim, both mentioned           -> pass
CONTROL genuinely wrong number             -> block   ("Numeric: 99 (contradicts TIMEOUT_CLASSIFICATION=60)")
```

The check behaves correctly on all four — precise contradiction detection, no false positives.
**I am not marking this Fixed**: I may simply have the wrong trigger shape, and the original was a
real CraftConnect case I did not have to hand. Ledger downgraded to *unreproduced this pass, 4
variants tried*, with a note on what would settle it.

**#19 first-run readiness — HALF OF IT IS ALREADY FIXED [source].** The ledger describes one item;
it is really two, and they have diverged:

- **The zero-chunk false-success correctness bug is FIXED.** `commitRebuild` now refuses to commit
  when `(previousChunkCount > 0 || expectedNonEmpty) && newChunkCount === 0`, aborting instead
  (`lanceStore.ts:413-421`). `expectedNonEmpty` is passed by **all three** production callers
  (`extension.ts:655-656`, `indexManager.ts:389-391`) — the gap STRICT_AUDIT P0-2 flagged (flag
  added, never passed) has since been closed. The first-run case is covered.
- **The readiness-gating half is untouched.** `startupCheck()` only calls
  `showInformationMessage`/`showWarningMessage`; it never returns a blocking signal, and
  `extension.ts:186` does `await startupCheck(...)` then proceeds unconditionally regardless of
  outcome.

**Re-estimate:** the ~1-day phase-one figure covered both halves. Remaining work is the gating
half only — **~0.5 day**: give `startupCheck` a return value and have activation branch on it.
Ledger status changed `Deferred` → `Partial`.

---

# Part 2 — Comprehension / judgment-gap cluster

## #47 — module_understanding / concept_map / project_synthesis

**The ledger says "no design exists yet for content, production method, or staleness
invalidation." Two of those three are substantially answerable today, because the expensive part
is already done and cached.**

**[live]** Per-file LLM annotations already exist for every analysed file:

```
axios:        360 annotations   confidence: 345 high / 15 low   0 key_symbols on 15 files
craftconnect: 337 annotations   confidence: 328 high /  9 low   0 key_symbols on  5 files
```

Each carries `what` (one-sentence purpose), `role`, `key_symbols`, `depends_on`, `signals`,
`confidence`, and a content `hash` [source, sample verified].

So **`module_understanding` is largely a roll-up of already-computed LLM output, not fresh
synthesis.** Mapping its 6 fields [source, `comprehension/types.ts:368-384`]:

| Field | v1 source | Needs LLM? |
|---|---|---|
| `modulePath`/`moduleRelativePath`/`filePaths` | group `file-structures.json` by directory | No |
| `publicInterface` | union of annotations' `key_symbols`, each described by its file's `what` | No (already LLM-written) |
| `internalDependencies` | import graph — **gated on #51** | No |
| `externalDependencies` | unresolved imports + manifest | No |
| `responsibilities` | distinct `role` values + top `what` sentences | No (aggregation) |
| `modulePurpose` | the one genuinely synthetic field | Yes — or omit in v1 |

**`concept_map`** (`Record<string, string[]>`, concept → files) has a zero-LLM v1: invert the
annotations' `key_symbols` index, frequency-filtered.

**`project_synthesis`** splits cleanly: `entry_points` (exists), `tech_stack` (manifests),
`modules` (roll-up), `concept_map` (above) are deterministic; `purpose`, `architecture_type`,
`data_flow` are narrative. **Recommendation: build the deterministic fields and leave the
narrative fields explicitly absent rather than generated** — #2 is a *live-confirmed* failure mode
this same pass, and a 7B-synthesized `data_flow` is exactly the shape §1.2 says it invents.

**Staleness invalidation is not a new design problem.** Annotations are already content-hash
keyed, and `understandingManifest` already does per-stage `inputHash` invalidation for the 5
implemented stages [source]. Module understanding hashes the set of its files' annotation hashes
and reuses the same mechanism.

**Estimate:** `concept_map` v1 **~1 day**; `module_understanding` v1 **2-3 days** (gated on #51 for
one field, or ship without it); `project_synthesis` deterministic half **1-2 days**. **~4-6 days
total** for honest v1s — materially cheaper than the "multi-week design problem" framing.

**Risk to state plainly:** a roll-up inherits the annotations' error rate, and **that rate has
never been measured**. axios classifies **91 of 360 files (25%) as `role: 'other'`** [live] — a
weak signal to build `responsibilities` on. Any v1 should surface annotation confidence rather
than laundering it into a clean-looking module summary.

## #48 — feedback consumption

The prompt asks whether a correction could be scoped to down-weighting one evidence item for one
symbol/file. **My answer: only for one of the four captured event types, and the other three are
actively unsafe.**

The four types are `explicit_negative`, `corrective_followup`, `navigation_divergence`,
`cited_nonexistent_file` [source, `feedbackCaptureService.ts:6-10`].

- **`cited_nonexistent_file` is safe to act on.** It is a *deterministic, self-verifying* fact —
  the cited file either exists or it doesn't. Acting on it needs no inference about intent, and it
  can be re-checked at consumption time rather than trusted from the log.
- **`explicit_negative` is the dangerous one.** A human saying "this is wrong" carries **no
  information about which part was wrong**. And this project has live-confirmed (#1, this pass)
  that the dominant failure mode is the model inverting logic *on correct, complete evidence*.
  Down-weighting the evidence in response would therefore punish **correct retrieval for a
  generation failure** — and because §1.1's ceiling is systematic rather than random, that
  misattribution would be systematically wrong, degrading retrieval precisely on the questions
  where it was already working.

**Recommended minimal scope:** consume `cited_nonexistent_file` only — a citation-existence
pre-check at answer time, re-verified rather than trusted. That is genuinely bounded (**~1-2
days**) and cannot corrupt retrieval.

**Recommended explicitly NOT to build yet:** evidence down-weighting from human negatives. This is
the same shape as ledger #30 (declined) — a plausible mechanism whose failure mode is silent
degradation of something currently working. It should not be attempted until there is a way to
attribute a wrong answer to retrieval vs. synthesis, which #49's calibration work is a
prerequisite for.

## #49 — confidence score — **MATERIALLY STALE, correcting my own prior report**

**The "cheap first cut" this prompt asks me to scope already exists and is wired in production.**

`confidenceFromGate(packet, gateResult, explanation)` [source, `queryDispatcher.ts:218-240`]
already does exactly what was asked:

```
block                                  -> low
revise, or any unsupported claim       -> medium
clean pass                             -> high if evidenceCount >= 3, else medium
```

It is called at **two production sites** (`queryDispatcher.ts:539` chat, `:1043`
explainSelection) and has a dedicated test file (`src/test/query/confidenceFromGate.test.ts`).

`JUDGMENT_GAP_DEEP_DIVE_2026-09-12.md` §2.5 — my own prior report — read
`computeEvidenceConfidence` in isolation, saw it ignore the `explanation` parameter, and concluded
the confidence signal ignores the answer. **That is wrong as a description of the user-visible
signal**: `computeEvidenceConfidence` is the *base*, and `confidenceFromGate` overrides its
`level` using the gate outcome. Correcting it here rather than leaving it to mislead.

**What genuinely remains open for #49:**
1. **It has still never been calibrated.** `queryPipelineHarness.ts:340` still hardcodes
   `confidence: null` [live], so no run has ever compared confidence against correctness. The
   ~2-day measurement step stands and is **ready to build**.
2. `avgScore` still averages scores across providers that the orchestrator's own comment says
   share no common scale — that criticism survives, and it affects the `high` vs `medium` split
   within the clean-pass branch.

**Re-scoped estimate:** ~2 days (measurement only). The "harder half" the prompt asked me to scope
is largely already built; what it needs is *validation*, not design.

## #52 — call-graph edge resolution — **harder than "port the known fix", and coupled to #6**

Read side by side [source]:

- `edgeResolver.ts` operates on `FileStructure[]` — tree-sitter output, **no type information**.
  Its four strategies are all name-based and all bail on ambiguity.
- `relationshipResolver.ts`'s `handleCall` uses `typeChecker.getResolvedSignature(node)` from a
  `ts.Program` (`providers/typescript/resolution/relationshipResolver.ts:92-121`).

**Three reasons this is harder than it looks:**

1. **It is not one resolver — there are seven**, one per language
   (`providers/{cpp,csharp,go,java,python,rust,typescript}/resolution/relationshipResolver.ts`).
   The TS one's disambiguation is `ts.TypeChecker`-specific. There is no shared cross-language type
   oracle to port.
2. **The type information does not exist at the point `edgeResolver` runs.** It needs a
   `ProgramHandle { program, sourceFile, typeChecker }` [source, `internalModels.ts:42-47`].
   Getting one inside the call-graph pipeline means constructing a full `ts.Program` over the
   repo — expensive, and it only helps TS/JS.
3. **The obvious shortcut is unavailable.** I checked whether the semantic providers' already
   type-resolved `CALLS` observations could simply be consumed. They cannot: `ExtractionCoordinator`
   fetches the semantic result and **literally discards it** [source, `extractionCoordinator.ts:22-34`]:

   ```ts
   // Shadow Mode: Execute semantic provider for testing/metrics, but ignore results for now
   const semanticResult = await this.dispatcher.extract(filePath, content, workspaceRoot);
   if (semanticResult) {
       // We could log duration here: ...
   }
   ```

   The only `IShadowGraphStore` implementation is `InMemoryShadowGraphStore` (plus a test double)
   [live, grep] — so the observations die with the process.

**Therefore #52 and #6 share a prerequisite: persisting semantic-provider output.** That coupling
is not recorded anywhere in the ledger and is, I think, the most useful thing this pass found.

**Estimate:** TS/JS only, via persisting + consuming semantic `CALLS` observations —
**5-8 days** (persistence layer, join into `edgeResolver` as a pre-strategy, revalidation of the
17.8%/14.3% numbers). Constructing a `ts.Program` inside the call-graph pipeline instead is
cheaper to prototype but worse: duplicate compilation cost on every index. **Other six languages:
not estimable** until their resolvers' disambiguation quality is measured, which needs the same
persistence work first.

## #55 — JS/TS orientation fallback

**[live]** `package.json` `main`/`bin`/`exports` is parsed **nowhere** in `entryPointDetector.ts`,
and there is no corresponding `EntryPointType` [source — the union is `http_route | cli |
background_task | event_handler | service_method | test | framework_lifespan`].

**Proposed trigger: a new `package_main` entry-point type** sourced from `package.json`'s
`main`/`exports`/`bin`. It is the canonical *declarative* statement of "where this package
starts" — the true JS/TS analogue of `framework_lifespan`, and being declarative metadata it
carries far less over-fitting risk than the pattern-matching that produced #54's 144 bogus event
handlers.

**But I checked it across the corpus before recommending it, and it does not generalize as-is
[live]:**

```
axios:   main = ./dist/node/axios.cjs   exports = yes
yarn:    main = (none)   bin = (none)   exports = no
medusa:  main = (none)   bin = (none)   exports = no
```

yarn and medusa are **monorepos** — their real entry points live in `packages/*/package.json`. A
root-only trigger fires on 1 of 3 JS/TS repos. **That would repeat the exact mistake #55 exists to
record** (validating a fallback against one repo).

**Recommendation:** (a) walk workspace packages, not just the root manifest; (b) add a secondary
fallback for monorepos with no root entry — the most-imported in-repo file, which needs the import
graph and so is **gated on #51 again**; (c) validate against **all three** JS/TS repos before
shipping. **Estimate: 1-1.5 days** including the workspace walk and 3-repo validation.

## #50 — not scoped (correctly gated behind #23)

No build plan produced, per instruction. **One thing bearing on #23's decision**, surfaced as
asked: nothing in this pass makes any of the 10 unwired builders look worth having independent of
the ADR/review/incident question. If anything the case weakened — `authorExpertise` and
`logicalCoupling` are the two with genuinely populated source tables (3,034 and 1,701 rows on
axios [prior]), but both derive from **git history**, which the query path can already reach
directly without going through the knowledge lifecycle at all.

---

# Cross-cutting: what this pass changes for #23 and #6

- **#23 (product decision):** unchanged in direction — nothing found here argues for building the
  validation lifecycle. Added detail above on why the two best-populated unwired builders still
  don't justify it.
- **#6 (semantic providers in shadow mode):** this pass produced substantial Part-6 material as a
  #52 byproduct, and it **materially re-frames the decision**. "Shadow mode" is not a flag awaiting
  a flip: `ExtractionCoordinator` discards semantic output entirely, and
  `strategy.authoritativeResult === 'semantic'` **throws `"SemanticOnly mode is not yet supported
  in ExtractionCoordinator."`** [source]. So promoting even one language requires (1) implementing
  that path, (2) a persistent store (only in-memory exists), and (3) a comparison harness —
  because **output is discarded today, there is no measurement of how the semantic path compares
  to the lexical one**. The ledger's "computed on every indexed file, authoritative for none" is
  true but understates it: the computation isn't even retained to evaluate.

---

# Ready to build — no further investigation needed

| # | Why it's ready | Estimate |
|---|---|---|
| **#51** | Confirmed unchanged [source]; three complete builders, same 25-line stage pattern | 1-2 days |
| **#53** | All four failures reproduce identically [live]; each root cause named | ~1-2 days |
| **#49** (measurement half only) | Cheap first cut already exists and is wired; only calibration measurement remains | ~2 days |
| **#19** (remaining half) | Zero-chunk bug already fixed; only the gating half is left, and it's small | ~0.5 day |

**#54 was authorized for a direct fix in this pass and was NOT done** — Part 5 was not reached. It
remains ready but unbuilt.

---

# Honest coverage statement

Parts 1 and 2 received real, non-shallow treatment: 13 items, 5 live reproductions, 3 stale rows
corrected, and concrete estimates on all six Part-2 items. #9 (Part 4) and #6 (Part 6) got real
treatment as byproducts.

**Parts 3, 5, 7, and 8 were not started, and most of Part 4 and half of Part 6 were not.** Part 7
in particular — which the prompt itself called "where the real new investigation work is" — is
entirely untouched. A follow-up pass should start there rather than at Part 3, since #24/#26/#27
are the least characterized and #27 in particular may simply close against an existing finding.
