# How RepoGuide actually understands an unfamiliar codebase, and how it answers questions about it

**Date:** 2026-09-12. **Type:** mechanism explainer, evidence-grounded. Not a paper draft, not a
proposal. No production code was changed in this pass.

**Evidence rules used throughout.** Every claim traces to one of three things, and which one is
always labeled:

- **[live]** — I ran a command against this machine's real artifacts or databases in this pass and
  am reporting the output.
- **[source]** — I read the actual source file and am describing or quoting it. Not re-executed.
- **[prior]** — a dated measurement from an existing report in this repo, cited by report name.
  Not re-verified by me.

Where `VISION.md`/`README.md` claim more than the traced code supports, that is stated in §6, not
smoothed over.

---

## 1. The short version

Point RepoGuide at a folder and it runs a **15-stage comprehension manifest of which 5 stages are
actually implemented** [live]. Those 5 produce a file-structure map, a lexical map, a decorator
map, an entry-point index, and a name-matched call graph. The other 10 — including the ones whose
names promise the most (`module_understanding`, `concept_map`, `behavioral_paths`,
`project_synthesis`) — are declared in the manifest and sit at `pending` on every real repo tested
[live].

At query time it classifies the question, runs a set of retrieval providers over those artifacts
plus lexical/vector indexes, packs a few thousand tokens of the result into a prompt, asks a local
7B model to answer using only that, and then runs ~14 verification checks over the answer before
delivery.

The honest one-line summary of what that adds up to: **RepoGuide is a very well-prepared engineer
reading the code fresh, every single time.** Not the engineer who wrote it. §5 makes that precise.

---

# Half A — How RepoGuide builds understanding of a project it has never seen

## 2.1 The stage manifest: 15 declared, 5 implemented

`UNDERSTANDING_STAGES` (`src/comprehension/understandingManifest.ts:8-30`) declares 15 stages
[source]:

```
static_analysis, lexical_map, import_graph, type_annotation_map, decorator_map,
inheritance_map, call_graph_v1, call_graph_gap_fill, file_understanding,
module_understanding, concept_map, behavioral_paths, project_synthesis,
validation, entry_points
```

`ComprehensionEngine.runFullComprehension()` (`src/comprehension/comprehensionEngine.ts:90-261`)
implements exactly five of them, in order [source]:

| Stage | Produces | Implemented at |
|---|---|---|
| `static_analysis` | `file-structures.json` | `comprehensionEngine.ts:116-141` |
| `call_graph_v1` | `call_graph_v1.json` | `:158` |
| `lexical_map` | `lexical_map.json` | `:181-186` |
| `decorator_map` | `decorator_map.json` | `:207-212` |
| `entry_points` | `entry_points.json` | `:240-252` |

The method returns after `entry_points`. Nothing else runs.

**Live confirmation** — reading the real `understanding/manifest.json` on both evaluation repos
[live]:

```
                       axios      craftconnect
static_analysis        complete   complete
lexical_map            complete   complete
import_graph           pending    pending
type_annotation_map    pending    pending
decorator_map          complete   complete
inheritance_map        pending    pending
call_graph_v1          complete   complete
call_graph_gap_fill    pending    pending
file_understanding     pending    pending
module_understanding   pending    pending
concept_map            pending    pending
behavioral_paths       pending    pending
project_synthesis      pending    pending
validation             pending    pending
entry_points           complete   complete
overallStatus          pending    pending
```

Ten stages `pending` on both. `overallStatus` is `pending` on both — the system's own manifest
says its comprehension is incomplete, and that is accurate.

This matters for reading the rest of this document: **`module_understanding`, `concept_map`, and
`project_synthesis` never run.** Anywhere the product or docs imply a synthesized project-level
understanding exists, the manifest says otherwise.

## 2.2 Stage 1 — static analysis

Walks every file, runs `analyzeFileStructure(filePath, content, workspaceRoot)`, and stores a
`FileStructure` per file [source, `comprehensionEngine.ts:118-131`]. Parsing is tree-sitter-based
for seven languages with grammars in `package.json` (C#, C++, Go, Java, Python, Rust,
TypeScript/JS) [source]. `LIMITATIONS.md` §2.6 discloses Ruby/PHP/Swift fall back to fixed-window
plain-text chunking [prior].

Measured output [live]: axios **361 files analyzed, 0 failed**; CraftConnect **405 analyzed, 0
failed**.

## 2.3 Stage 2 — the call graph, and what "resolved" actually means

`CallGraphBuilderV2.build()` extracts function nodes, resolves call edges, and assembles a graph
[source, `callGraphBuilderV2.ts:25-55`].

**Resolution is purely name-based.** `resolveCall()` (`edgeResolver.ts:95-130`) tries four
strategies in order [source]:

1. `resolveContainerPattern` — **one regex**, `/self\.(?:container\.)?(\w+)\.(\w+)/`, for
   dependency-injection call shapes, with the target file located by crude string-inclusion
   between the attribute name and candidate file names (`edgeResolver.ts:133-171`).
2. `resolveSameFile` — same-file name match (`:174-191`).
3. `resolveViaImports` — match against the file's own import list (`:193-225`).
4. `resolveGlobal` — global symbol-name match (`:255-269`).

**Every one of them gives up on ambiguity.** All four return `unresolved::<name>` the moment
`candidates.length > 1` [source]. All matching is `toLowerCase()` bare-name matching. No type
information is used anywhere.

**Live measured resolution rates** — from the real manifests [live]:

| | resolved edges | unresolved edges | resolution rate |
|---|---|---|---|
| axios | 4,118 | 19,033 | **17.8%** |
| CraftConnect | 1,288 | 7,728 | **14.3%** |

So roughly **five out of six call edges in a real repository are never resolved.** This
independently corroborates the ~86%-unresolved figure in
`HALLUCINATION_INVESTIGATION_REPORT.md` [prior], now confirmed on two repos with September data.

That report's reasoning about *why* also holds up against the code: a codebase built on
constructor-injected collaborators (`self.container.x.y()`) is exactly the shape only strategy 1
handles, and strategy 1 is a single regex plus a name-similarity guess [source].

### What the missing `call_graph_gap_fill` stage would have added

`call_graph_gap_fill` is the declared v1→v2 stage, and it is `pending` [live].
`comprehensionEngine.ts:82-86`'s own docstring names it "the call_graph_v1 -> call_graph_v2
dynamic-dispatch gap-fill" [source].

Mechanically, what it would have to add is the thing the four strategies structurally cannot do:
**disambiguation**. Today, when a name matches more than one candidate, the edge is discarded.
Dynamic-dispatch resolution means using type information to decide *which* candidate a call site
actually reaches — `relationshipResolver.ts`'s TS-compiler-based `handleCall()` already does this
for a different pipeline (the semantic/canonical-fact path), per
`LANGUAGE_HACK_CLEANUP_REPORT.md` [prior]. Porting that would convert a large share of the 19,033
unresolved axios edges into real ones, because they are unresolved for ambiguity, not absence.

Until it exists, the call graph is a **high-precision, very-low-recall** artifact: what it asserts
is probably right, and it is silent about most of the program.

## 2.4 Stage 3-5 — lexical map, decorator map, entry points

`lexical_map` reuses the `FileStructure[]` rather than re-parsing [source,
`comprehensionEngine.ts:181`]. Live: 361 files (axios), 405 (CraftConnect) [live].

`decorator_map` builds from the lexical map, and is skipped entirely if the lexical map is absent
[source, `:196-263`]. Live: **axios `decoratedFileCount: 0`**, CraftConnect `22` [live] — as
expected, since axios is JS and the detector targets decorator syntax.

`entry_points` runs `EntryPointDetector` with eight detection strategies [source,
`entryPointDetector.ts:54-61`]: decorator routes/tasks, pattern-based routes, CLI entry points,
inheritance background tasks, event handlers, service orchestrators, tests, and lifespan
registrations. Note `inheritanceMap` is passed as `null` deliberately, disabling one of the eight
[source, `comprehensionEngine.ts:241-247`].

Live output [live]:

| | total | breakdown |
|---|---|---|
| axios | 151 | `event_handler` 144, `http_route` 5, `cli` 2 |
| CraftConnect | 107 | `http_route` 47, `cli` 36, `event_handler` 15, `test` 8, `framework_lifespan` 1 |

**axios's 151 entry points do not mean what the number suggests.** Inspecting the real artifact
[live]:

- all 151 have `detectionSource: "pattern"` — **zero** came from decorators
- 144 have the placeholder symbol `<anonymous_event_handler>`, 5 have `<anonymous_route>`, and
  only 2 (`cli_entry`) carry a real name
- the samples sit in `examples/post/server.js` — axios's *examples* directory, not its library

The cause is in `detectEventHandlers()` (`entryPointDetector.ts:325-342`) [source]: for every
JS/TS file it scans **every line** for `/\b(addEventListener|on)\s*\(/` and emits one entry point
per matching line. In a Node HTTP library, `.on(` is ubiquitous — `req.on('error')`,
`stream.on('data')`. Those are **event subscriptions inside already-running code, not entry
points**. This is a real precision problem I did not find documented anywhere; see §6.

## 2.5 The artifact the evaluation harness wants, and why it never exists

`behavioral_paths` is a declared stage that is never implemented [live: `pending`; source:
absent from `runFullComprehension`]. `src/evaluation/flowArtifactInspector.ts:9-31` reads
`<understandingDir>/behavioral_paths.json` and `<understandingDir>/call_graph_v2.json` [source].

There are **two independent reasons** neither file exists:

1. `behavioral_paths` is never built at all.
2. `CallGraphBuilderV2` writes `call_graph_v1.json`
   (`callGraphBuilderV2.ts:12`, `GRAPH_FILE_NAME`) into the `.repoguide/` **root**, while the
   inspector reads `call_graph_v2.json` from `.repoguide/understanding/` — wrong filename *and*
   wrong directory [source].

Live confirmation across repos [live]:

```
yarn/.repoguide/understanding/   -> behavioral_paths.json, call_graph_v2.json  (both present)
axios, cpr, httpx .../understanding/ -> neither present
all repos: .repoguide/call_graph_v1.json -> present
```

Consequence, already recorded in `RESEARCH_ANGLE_EXPLORATION_2026-09-12.md` [prior] and
re-confirmed here [live]: `scoreFlow()` returns 0 unconditionally when the artifacts are absent
(`scorers.ts`, the `artifactScore.score === 0` early return), so the harness's `flow` dimension
reads **0.000 on seven of eight evaluated repos, and 0.75 on yarn** — the one repo carrying a
frozen legacy `call_graph_v2.json` from a deleted pipeline version. That is a null instrument, not
a capability measurement.

## 2.6 RepositoryBrain: the durable-knowledge layer, and what is really in it

`ARCHITECTURE_FREEZE.md` Part 3 freezes a 10-method `RepositoryBrain` interface
(`observe`/`validate`/`promote`/`retrieve`/`query`/`explain`/`invalidate`/`refresh`/`retire`/`forget`)
[prior]. `RepositoryBrain.query()` reads the `repository_knowledge` table.

**Which builders can write to it.** Reading the real registration block
(`src/extension.ts:530-543`) [source], **13** builders are constructed, and exactly **three**
receive the `repositoryBrain` reference needed to call `.observe()`:

- `decisionOutcomes` (`:537`), `causalReasoning` (`:538`), `incidentIntelligence` (`:540`)

The other ten — `authorExpertise`, `logicalCoupling`, `driftEngine`, `knowledgeHotspots`,
`knowledgeValidity`, `architecturalEvolution`, `testCoverage`, `incidentBuilder`, `changeImpact`,
`predictionAccountability` — receive only the raw DB handle and their own store. They are
**structurally incapable of populating the queryable table**, regardless of correctness.

**What is actually in the databases** [live], reading both repos' `repository_brain.sqlite`:

| table | axios | CraftConnect |
|---|---|---|
| `repository_knowledge` | **0** | **0** |
| `author_expertise` | 3,034 | 22 |
| `author_expertise_evidence` | 3,431 | 19 |
| `commits` | 2,033 | 12 |
| `commit_files` | 6,119 | 2,735 |
| `logical_coupling_edges` | 1,701 | — |
| `logical_coupling_evidence` | 8,858 | — |
| `drift_findings` / `drift_evidence` / `drift_history` | 24 / 24 / 72 | — |
| `file_change_stats` | 492 | 16 |
| `architectural_health` | 1 | — |

This **sharpens** `LIMITATIONS.md` §2.3 considerably. That section's framing is that the ingestion
sources "don't populate it for a real single-developer repo" [prior]. On axios that is not the
problem at all: there are roughly **25,000 rows of real, computed repository knowledge** —
authorship, logical coupling, drift findings, change statistics — sitting in the same database
file, and **not one row of it is reachable by any query**, because the builders that computed it
cannot write to the one table `RepositoryBrain.query()` reads. §2.3's own 2026-09-09 update moves
in this direction but cites only CraftConnect's much smaller numbers.

**The rebuild state, and a correction to how it has been described.** Both repos' `orchestrator_state`
row reads identically [live]:

```
                        axios                     craftconnect
status                  RUNNING                   RUNNING
failed_at_step          KnowledgeHotspots         KnowledgeHotspots
last_full_rebuild_start 2026-07-21T13:45:04Z      2026-09-09T09:43:27Z
last_full_rebuild_end   None                      None
diagnostics             None                      None
```

Same signature, on two repos, seven weeks apart. `LIMITATIONS.md` §2.3 documents only the
CraftConnect instance and describes it as the pipeline "crashing at `KnowledgeHotspots`" [prior].

**Reading `executeStep` shows that description is not quite right** [source,
`repositoryBrainOrchestrator.ts:115-127`]:

```ts
private async executeStep(stepName, fn, failedSteps, state) {
    state.failedAtStep = stepName;      // <-- set BEFORE running
    this.store.saveState(state);
    try { await fn(); }
    catch (error) { /* logged, pushed to failedSteps, NOT rethrown */ }
}
```

`failedAtStep` is written *before* each step runs — it is a **progress marker, not a failure
marker**. And a builder that throws is caught non-fatally; the rebuild continues, and at the end
`status` is set to `COMPLETED` with `diagnostics` listing which steps failed (`:105-112`).

Therefore the observed state — `status: RUNNING`, `end: null`, `diagnostics: null` — cannot be a
builder exception, because that path would have produced `COMPLETED` with diagnostics. It means
the rebuild **never reached the end of `rebuild()` at all**: the process was terminated, or an
`await` never returned, while `KnowledgeHotspots` was in flight. `diagnostics: null` is not
missing error detail; it is a field that is only ever written at successful completion.

This also means the "crashes before reaching the three brain-writing builders" conclusion is
*correct in effect but for a different reason*. Step order [source, `:60-104`]: `KnowledgeHotspots`
is step 4 of 16; `DECISION_OUTCOMES` is 8, `CAUSAL_REASONING` 9, `INCIDENT_INTELLIGENCE` 14. A
process that dies during step 4 never reaches any of them — but a builder *error* at step 4 would
not have stopped it.

---

# Half B — How RepoGuide turns that understanding into an answer

## 3.1 Classifying the question

`ExecutionPlanner.plan()` produces an `ExecutionPlan` [source, `executionPlanner.ts`]. Two
classifications run and are **unioned, never substituted**:

- `classifyQueryType()`'s regex chain → a `QueryCategory`
- `IntentClassifier` → a 6-way `IntentType`
  (`flow`/`location`/`debugging`/`orientation`/`architecture`/`explanation`), mapped through
  `mapIntentTypeToCategory()` (`:178`)

Provider IDs from both are unioned (`:418`), so a disagreeing intent classification can only ever
*add* providers, never remove them [source]. The widened category is threaded through as
`retrievalPlan.intentCategory` so providers' own `canHandle()` accepts it (`:411-420`) [source].

`LIMITATIONS.md` §2.9 records this consolidation replacing three uncoordinated classifiers, with
a measured 26%-scale disagreement beforehand, and notes that `IntentClassifier` is itself
**non-deterministic across runs on the same question** [prior].

## 3.2 Turning a question into retrieval targets

`extractSymbolHints()` is a regex extractor with no English-vocabulary filter, so a question like
"Where's the actual entry point, where do I start reading?" yields hints like
`['actual','entry','point','start','reading']` [prior, §2.9].

`ExecutionPlanner` now validates every hint against the real index before it becomes a retrieval
target — `partitionHints()` against `LogicalUnitStore`, with a second-chance re-admission against
`ProgramGraphStore`'s separate file-stem symbol space (`:363-388`) [source]. This is a pure
precision filter: it can only remove candidates.

**Measured effect** [prior, `ISSUES_3_SYMBOL_HINT_EXTRACTION_2026-09-09.md`], over a 27-question
CraftConnect corpus. The three buckets mean:

- **18/27** — return real, non-noise graph items (the fix working)
- **7/27** — correctly return **zero** because no real symbol exists to anchor on. This is
  *honest absence*, not failure: the alternative is matching noise.
- **2/27** — `location`-intent questions that never reach `program_graph` at all; a validated
  deliberate no-op, since "where is X defined" does not need graph context.

**A generalization gap in this fix that I did not find documented.** When validation leaves
nothing, an orientation-intent fallback resolves against the repo's own `entry_points.json`
(`executionPlanner.ts:437-443`) [source]. It uses `getPrimaryEntryPoints()`, which is
deliberately narrow — only `framework_lifespan`, else `cli` entries whose symbol is `__main__`
(`entryPointsIndexReader.ts:59-69`) [source]. That narrowness is good design: it correctly
excludes axios's 144 anonymous event-handler entries.

But it is shaped around Python/ASGI. Live [live]:

| | `framework_lifespan` | `cli` with symbol `__main__` | fallback yields |
|---|---|---|---|
| CraftConnect | 1 (`lifespan`) | 36 | **1** |
| axios | 0 | 0 (symbols are `cli_entry`) | **0** |

So the fallback **fires on CraftConnect — the only repo it was validated against — and is
structurally inert on a JS/TS repo**. Vague orientation questions on axios get no anchor at all.

## 3.3 Retrieval

`RetrievalOrchestrator` (`retrievalOrchestrator.ts:41-141`) invokes each provider that accepts the
request, tracking invoked/skipped/failed, then merges [source]. The provider set includes
`HybridRetrievalFusion`, `FactStore`, `LogicalUnitStore`, `ProgramGraphStore`, `SymbolIndex`,
`RepositoryBrainProvider`, BM25 and Lance vector providers [source, `src/query/*Provider.ts`].

Merging is deliberately shallow, and the source says so plainly [source, `:143-170`]:

- `dedupeEvidence()` keys on item id, keeping the **higher score** on collision.
- For the MCP raw-evidence path, `interleaveAndCapEvidence()` round-robins one item per provider
  per pass, because — quoting the source comment — "**there is no shared score scale across
  providers to sort by without inventing new cross-provider ranking — explicitly out of scope**."

That is worth stating plainly: **scores from different providers are not comparable**, yet
deduplication picks the max across them. It is a documented, deliberate simplification, not a
hidden bug — but it means cross-provider ranking is approximate by construction.

`RepositoryBrainProvider` runs here. Given §2.6, on both tested repos it queries a table with zero
rows. §2.9 also records a rough edge where a query widened to `investigation` by intent alone gets
`intelligencePlan.enabled = true` but `knowledgeTypes = []` — the provider runs, and is told to
fetch nothing [prior].

## 3.4 Packing: what actually reaches the model

Two separate budgeting mechanisms exist; conflating them is easy and wrong.

**`trimToTokenBudget()`** (`tokenBudget.ts:12-70`) selects chunks [source]:
`HARD_TOKEN_CEILING = 7000`, minus `PROMPT_OVERHEAD_TOKENS = 2000`, so an **effective 5,000-token
chunk budget**; `maxChunks` of 8 (fast profile) or 15 (deep profile)
[source, `performanceConfig.ts:27-28,41-42`]. A chunk longer than 3× the per-chunk char cap is
**dropped entirely** rather than truncated, "rather than corrupting the code block."

**`evidencePrompt.ts`** does the real answer-prompt packing [source, `:1-36`]:
`CHARS_PER_TOKEN = 3.2` (deliberately pessimistic), `OUTPUT_RESERVE_TOKENS = 2048`,
`MAX_ITEM_CHARS = 4000`, `MAX_ITEMS = 60`, `MAX_FACTS = 50`, `FACTS_BUDGET_SHARE = 0.3`.

Its header documents *why* it exists, and this is one of the most important mechanism facts in the
whole pipeline [source]:

> this builder previously had NO size discipline … so 7 of 12 real dogfood answer prompts reached
> 72-100k chars (~20-27k tokens) against num_ctx=16384 — and **Ollama silently keeps only the TAIL
> of an over-length prompt, so the CRITICAL RULES block (anti-hallucination, citation mandate,
> untrusted-content security framing) was the first thing destroyed**, followed by the earliest
> evidence.

In other words: overflow did not degrade the answer gracefully, it deleted the safety
instructions first. The packer exists to make that impossible.

**The compression ratio is severe.** `evidencePrompt.ts:62-66`'s own comment states the packet
handed in is the full retrieval result while the budgeted subset is "**~480 retrieved vs ~16
packed**" [source]. `LOCAL_MODEL_FIT_REPORT_2026-09-06.md` measured live `[PromptBudget]`
telemetry at **~15,200-15,300 estimated tokens of a 16,384 window**, dropping 35-50 evidence items
and 400-530 facts per query [prior].

This is the single highest-leverage point in the pipeline, and it is where
`CRAFTCONNECT_FAILURE_ROOT_CAUSE_REPORT_2026-09-06.md` found the sharpest failure: the correct
`get_backend()` implementation **was retrieved** at score 0.9 but **dropped at packing** in 3 of 3
reruns, while a stale module docstring asserting a different, wrong fallback order **was packed**
[prior]. The model never saw the code that would have contradicted the docstring.

## 3.5 Synthesis

`EvidenceAnswerSynthesizer` calls the local model through `src/ollama/inferencer.ts` — the only
inference path, `temperature: 0`, `seed: 42`, `num_ctx: 16384`, `num_gpu: 99`
[prior, `LOCAL_MODEL_FIT_REPORT_2026-09-06.md`; source, `inferencer.ts`].

The system prompt tells the model it is "a code-comprehension assistant" whose job is to explain
how the code in the Evidence Packet actually works, under a `CRITICAL RULES` block
[source, `evidencePrompt.ts:127-133`] requiring that every specific claim be traceable to the
packet and cited by item id, while narrative connectives need no citation; and warning that quoted
content and comparative claims "are automatically checked against the real files."

There is **no schema-constrained decoding anywhere** — JSON reliability rests on prompt
instructions plus a 2-attempt retry in `fileAnnotationEngine.ts`
[prior, `LOCAL_MODEL_FIT_REPORT_2026-09-06.md`].

## 3.6 Verification: what `AnswerGate` concretely checks

`AnswerGate.verify()` (`answerGate.ts:511`) runs ~14 numbered checks and has **12 `outcome =
'block'` sites** [source, counted]. Outcomes are `pass` / `revise` / `block`.

What "verified" concretely means here [source, check numbering from the file]:

| Check | What it does |
|---|---|
| 1 | Numeric claims cross-checked against AST-derived `numeric_threshold` facts, plus `supplementalNumericFacts` looked up live from `FactStore` for symbols the answer names near a number (closing the packet-bound hole, §3.4) |
| 2 | Gap acknowledgement |
| 3 | Quoted strings, **including per-citation attribution** — `readFileFresh()` re-reads the cited file from disk rather than trusting the evidence blob, precisely so a claim whose disambiguating evidence was trimmed out still gets checked (`:536-546`) |
| 3b/3c | Fenced code blocks verified against real content; conceptual-mode fences get an inline "could not verify" annotation plus a pass→revise downgrade |
| 4 | File paths and symbols |
| 5 | Fallback-chain ordering |
| 6 | Comparative equivalence ("identical", "same code", "no difference") |
| 6a | Fabricated technology/library claims |
| 6b | File-usage claims, against the graph |
| 6c | Relation claims, by **reading the named file** rather than querying the graph — which is why it inherits neither the ~38%/~13% inbound-edge precision wall nor the graph's lowercased name collisions |
| 6d | Evidence sufficiency (`THIN_GROUNDING_MIN_SOURCES = 3`) |
| 7 | Conceptual-mode fallback |

Two structural properties matter more than the list:

**Enforcement is mode-gated.** Blocking is conditioned on `packet.plan.confidence_mode` being
`exact` or `grounded`; in `conceptual` mode most checks are record-only [source, e.g. `:772-773`,
`:865-866`]. Broad architecture questions classify as conceptual — so the questions most prone to
plausible-structure padding are the ones with the least enforcement. `LIMITATIONS.md` §2.2 records
this being found and partially remediated [prior].

**Verification has been bypassable by ordinary English.** `STRICT_AUDIT_2026-08-04.md` P0-1
reproduced, by execution, that a five-phrase substring scan — including the bare word `missing` —
gated eight block sites, so appending "Error handling for a missing key is elsewhere." flipped a
fabricated-technology claim from `block` to `pass` [prior]. Fixed 2026-08-05; the exemption is now
positional per-artifact via `abstentionScope()` [source, `:580-601`], pinned by 35 tests [prior].

### What the gate does *not* check

- **Relation claims that name no file** ("A delegates to B"), anaphoric subjects ("it uses this
  instance"), and **ordering claims** ("A runs after B") — none adjudicable by the file-reading
  oracle [prior, §2.1, still open].
- **Evidence against evidence.** Every check above compares the *answer* to evidence. Nothing
  compares two co-retrieved chunks to each other
  [prior, `CRAFTCONNECT_FAILURE_ROOT_CAUSE_REPORT_2026-09-06.md`]. A stale docstring and the
  function it misdescribes can both sit in the packet, and no mechanism notices.
- **Correctness of reasoning over correct evidence.** See §5.3.

---

# 4. What the combined pipeline measurably achieves

Recorded `eval:mini` results, eight repos, seven languages [live, read from each repo's
`.repoguide/eval/latest.json`]:

```
repo         overall explanati      flow  location orientati staleness uncertain
axios          0.798     0.940     0.615     0.926     0.833     0.722     0.556
cpr            0.561     0.750     0.167     0.667     0.500     0.667     0.750
httpclient     0.662     1.000     0.292     1.000     0.556     1.000     0.250
httpx          0.618     0.917     0.375     0.567     0.722     1.000     0.500
reqwest        0.614     0.917     0.292     0.767     0.722     1.000     0.250
restsharp      0.575     0.667     0.250     0.800     0.722     1.000     0.250
resty          0.627     1.000     0.333     0.833     0.556     1.000     0.250
yarn           0.553     1.000     0.562     0.600     0.500     0.000     0.250
```

Read with the §2.5 caveat: the `flow` column's underlying `avgFlow` dimension is a null
instrument on seven of these eight repos, so flow composites are depressed by an artifact.

The one completed RAGAS run on disk (22-question axios pilot, NVIDIA judge, 1.5% NaN)
[live, `eval_data/axios_ragas_results_pilot_nvidia.md`]: faithfulness 0.525, answer_relevancy
0.624, context_precision 0.317, context_recall 0.477, **factual_correctness 0.258**, semantic
similarity 0.650. No full-scale RAGAS run has ever completed for either repo.

---

# 5. The comparison this document exists for

How does this compare to an engineer who wrote the code and knows what needs to be known?

## 5.1 Where it is genuinely close

**Locating things, and explaining what code does once found.** Across all seven languages tested,
`explanation` composites run 0.667-1.000 and `location` 0.567-1.000 [live]. That consistency
across unrelated ecosystems (C++, Java, Python, Rust, C#, Go, JS/TS) is the strongest real signal
in the corpus. For "where is X defined" and "what does this function do," a well-prepared reader is
a fair description.

> **CORRECTION, 2026-09-12 (added after this document was written).** The `explanation` numbers
> above did not measure what this section says they measure. Every explanation question in both
> golden sets carried a `snippet`, and `queryPipelineHarness.ts` routes those to
> `QueryDispatcher.explainSelection()` — the editor's "Explain this code" command, seeded by the
> user's *selection* — not to the question-driven `query()` path this section is describing.
> (`explainSelection` does plan, retrieve and gate; an earlier draft of
> `MODEL_CEILING_ABLATION_2026-09-12.md` said it "bypasses retrieval entirely", which was too
> strong. What it bypasses is *question-driven* retrieval and the evidence-answer prompt.)
>
> Half of each set's explanation questions have since been converted to snippet-less so the
> query path is actually measured, and runs now report a `byAnswerPath` breakdown. Re-scored
> [live, 2026-09-12, local `qwen2.5-coder:7b`]:
>
> | Repo | Old blended | query path | explain_selection path |
> |---|---|---|---|
> | axios | 0.940 | **0.952** | 0.952 |
> | CraftConnect | 0.976 | **0.905** | 0.952 |
>
> **The claim in this section survives the correction.** The evidence-grounded question path
> scores essentially the same as the selection path on axios and somewhat lower on CraftConnect
> — so "explaining what code does is a genuine strength" holds, but it now rests on a number
> that actually measures that capability. See `EXPLANATION_ROUTING_AND_GATE_CALIBRATION_2026-09-12.md`.

**Refusing to assert some things it cannot support.** The gate's checks are real, run in
production on every chat and MCP `ask_repoguide` call [prior, §3.4], and do catch real
fabrications — 10 of 10 fabricated claims flagged on the recorded `adv-hot-3` answer, 0 violations
on two recorded accurate answers [prior, §2.1]. Small samples, but real.

**Honest absence.** 7 of 27 questions returning zero graph items because no real symbol exists to
anchor on [prior] is the correct behavior, and the system is built to prefer it over noise.

## 5.2 Where it is structurally different, not merely weaker

An engineer who wrote the system carries **persistent judgment and history**: why a decision was
made, what broke last time, which module is fragile, who owns what. That is not a harder version of
code reading — it is a different kind of knowledge, and it does not live in the source.

RepoGuide's mechanism for exactly this is `RepositoryBrain`. Its interface is frozen and fully
implemented [prior, `ARCHITECTURE_CONFORMANCE_REPORT.md` Check 5], and its queryable table has
**0 rows on both repos tested** [live], while ~25,000 rows of computed authorship, coupling, and
drift knowledge sit unreachable beside it (§2.6).

So, stated plainly and without hedging:

> **Today's RepoGuide approximates a very well-prepared engineer reading the code fresh on every
> query — not the engineer who has lived with the system for years.**

The mechanical reason is specific, not vague: **no evidence persists meaning between queries beyond
what is re-derived from source.** Every query re-reads indexes built from the code itself. The one
subsystem designed to accumulate judgment across time cannot be read by the query path, because ten
of thirteen builders cannot write to the table the query path reads (§2.6), and the rebuild that
would run the other three has never completed on either repo (§2.6).

A second, quieter part of the same gap: `module_understanding`, `concept_map`, and
`project_synthesis` are all `pending` [live]. There is no synthesized project-level model — only
per-file structure and a sparse call graph.

## 5.3 Where the limit is the reasoning, not the pipeline

This is a **distinct failure class** and conflating it with the above would misrepresent the
system.

`LIMITATIONS.md` §1.1 documents that the default local model inverts conditional logic — it quotes
the condition correctly and then states the opposite conclusion in prose. Reproduced live on
`lib/core/buildFullPath.js` on 2026-07-09 and again on 2026-09-09, six weeks apart, through the
real query path [prior]. Crucially, **the evidence packets were verified complete and uncorrupted**
in the axios control cases, and a replay of the same byte-identical packets through Claude Sonnet
got them right [prior].

That isolates it: retrieval found the right code, packing kept it, the gate did not catch it, and
the answer was still wrong. **"Didn't find the evidence" and "found it and reasoned about it
wrong" are different failures with different fixes**, and only the first is addressable by the
understanding pipeline.

The attempted mitigation is a documented negative result. `AnswerGate.checkBranchConsistency` was
designed to re-ask a second model whether the answer's own quoted condition supports its own
conclusion. It caught **0 of 3** real contradictions, reproducing the identical inversions,
because the verifier sits at the same model tier as the generator [prior, §1.3]. The same three
cases re-encoded with opaque tokens (`P`/`Q`/`R`) were traced correctly **3 of 3** — isolating the
failure to an identifier-driven plausibility effect [prior, §1.3]. Two further limits were found:
negation-crossing-assignment failed even under neutral names, and the model would not abstain on
unpinned premises — it picked a branch anyway [prior, §1.3].

The practical shape of the ceiling, in §1.1's own words: the model is "right exactly when the code
matches the intuitive prior and wrong exactly when the code is counterintuitive" — which is
precisely where a developer most needs it to be right.

---

# 6. Flagged: names that promise more than they deliver, and claims stronger than the evidence

**Naming**

1. **`CallGraphBuilderV2` is a triple collision.** The class is named `...V2`, logs `[Info] Call
   graph v2: ...` (`callGraphBuilderV2.ts:32-51`), writes `call_graph_v1.json` (`:12`), and is
   registered under manifest stage `call_graph_v1` [source]. Three names for one artifact.
2. **`totalEdges` is not a total.** The call-graph stats report `totalEdges: 4118` alongside
   `unresolvedEdges: 19033` [live] — `totalEdges` counts only resolved edges. A reader taking it
   at face value would conclude axios's graph is complete when it covers ~18% of call sites.
3. **`failedAtStep` holds two different meanings** — a progress marker written before each step
   runs, and (at successful completion only) a joined list of steps that actually failed
   [source, `repositoryBrainOrchestrator.ts:105-117`]. The persisted value on both repos is the
   first meaning, which is why it has been read as a crash location (§2.6).
4. **`FlowArtifactInspector`'s trailing class is a no-op stub**: `constructor(a?,b?){}` and
   `async inspect(){ return {}; }` [source, `flowArtifactInspector.ts`]. The real work is the
   two module-level functions; the class named for the job does nothing.
5. **`entry_points` for JS/TS repos counts event subscriptions as entry points** — 144 of axios's
   151, all with placeholder symbols, mostly from `examples/` (§2.4). "151 entry points detected"
   overstates by roughly 20×.

**Claims stronger than the traced code supports**

6. **`VISION.md` principle 3, "Compounding value… capabilities that accumulate knowledge, improve
   understanding over time, and reduce repeated work — not one-shot outputs that reset in value
   every session."** As traced, RepoGuide today is closer to the thing that sentence contrasts
   against: nothing accumulates across sessions that is readable at query time (§5.2). This is an
   aspiration, correctly labeled as one in `VISION.md` itself, but it should not be quoted as a
   description of current behavior.
7. **`VISION.md` principle 7, "Trust through evidence, not confidence… better to admit uncertainty
   than present unsupported conclusions."** The harness's own `avgHonestUncertainty` dimension is
   **0 on five of eight repos** [live] — though see §7, that scorer is a lexical hedge regex and
   is itself weak evidence.
8. **`VISION.md` principle 4, "Scale-agnostic by design."** The largest evaluated repo is yarn;
   the two main corpora are 361 and 405 files [live]. Nothing here is evidence about enterprise
   scale in either direction.

**New gaps surfaced while writing this document** (not documented anywhere in this repo that I
could find)

9. **The §2.9 symbol-hint fallback is structurally inert on JS/TS repos** — `getPrimaryEntryPoints()`
   returns 1 for CraftConnect and **0** for axios, because its triggers (`framework_lifespan`, or
   `cli` with symbol `__main__`) are Python/ASGI-shaped (§3.2, live-verified). The fix was
   validated only against CraftConnect.
10. **The orchestrator state is diagnostic of process termination or a hang, not a builder
    exception** — and `LIMITATIONS.md` §2.3 describes it as a crash (§2.6). The same signature
    appears on axios from **2026-07-21**, seven weeks before the documented CraftConnect instance;
    only the latter is recorded.
11. **`LIMITATIONS.md` §2.3 says 12 registered domain builders; the real count is 13**
    [source, `extension.ts:530-543`] — `incidentBuilder` is absent from §2.3's enumeration of the
    nine that cannot reach the table, making the real figure ten of thirteen, not nine of twelve.
12. **axios's RepositoryBrain database holds ~25,000 rows of real computed knowledge**, all
    unreachable [live]. §2.3's framing ("ingestion sources don't populate it") understates this:
    on axios, ingestion worked and the *wiring* is the entire problem.

---

# 7. Confidence labeling: what rests on what

**Live-verified in this pass (commands run against real artifacts on this machine, 2026-09-12):**
the 5-of-15 stage manifest state on both repos; file/function/edge counts and the 17.8% / 14.3%
call-edge resolution rates; entry-point totals, type breakdowns, symbol placeholders, and
`detectionSource` values; the presence/absence of flow artifacts across four repos; all
`repository_brain.sqlite` table row counts including `repository_knowledge = 0`; both
`orchestrator_state` rows; `getPrimaryEntryPoints()` yields for both repos; the eight-repo
`eval:mini` score table and `avgFlow` dimension; the RAGAS pilot numbers.

**Read from source, not re-executed:** the four edge-resolution strategies and their
ambiguity behavior; `trimToTokenBudget` and `evidencePrompt` constants; the AnswerGate check
inventory, mode gating, and the count of 12 block sites; `executeStep`'s non-fatal semantics and
the 16-step order; `dedupeEvidence`/`interleaveAndCapEvidence` and the no-shared-score-scale
comment; `EntryPointDetector`'s eight strategies and the event-handler regex;
`getPrimaryEntryPoints`'s filter; `partitionHints` validation; `deadFileDetector`'s ~38%/~13%
(→ ~50%/~61% with BM25 corroboration) precision figures, which are themselves quoted from a source
comment citing `ROADMAP.md`.

**From prior dated reports, not re-verified by me:** every §1.1/§1.3 model-behavior result (branch
inversion, the Sonnet replay control, 0/3 and 3/3); the CraftConnect 3×-rerun packing traces; the
P0-1 gate-bypass reproduction; the 18/27 · 7/27 · 2/27 symbol-hint corpus figures; the
`[PromptBudget]` ~15.2k-token live telemetry; the `~480 retrieved vs ~16 packed` ratio (a source
comment, not a measurement I reran); gate catch rates from §2.1.

**Known weak instruments — do not build conclusions on these without fixing them first:**
`avgFlow` (null on 7 of 8 repos, §2.5); `avgHonestUncertainty` (a ~20-pattern lexical hedge regex,
`scorers.ts:14-40`, measuring wording rather than calibration); `provenanceAccuracy` (disclosed in
`docs/evaluation-harness.md` as "a regex-based heuristic approximating a genuinely qualitative
judgment") [prior].

---

# 8. Where source contradicted this prompt's assumptions

- **"the `call_graph_v2` dynamic-dispatch gap"** — the prompt frames the mismatch as the reason
  the artifact is missing. It is one of **two independent** reasons: `behavioral_paths` is also a
  declared-but-never-implemented stage, so even a correctly-named call graph would leave
  `flowArtifactsContainExpectedPath()` half-fed (§2.5).
- **"`CallGraphBuilderV2` … what it actually writes"** — the prompt implies a v1/v2 filename
  mismatch. It is filename *and* directory: `.repoguide/call_graph_v1.json` versus
  `.repoguide/understanding/call_graph_v2.json` (§2.5).
- **"which of the 12 domain builders"** — there are **13** registered (§6, item 11).
- **"its rebuild pipeline observed crashing"** — the code shows builder exceptions are caught
  non-fatally and would yield `COMPLETED` with diagnostics. The observed state indicates process
  termination or a hang instead (§2.6). The downstream conclusion (the three brain-writing
  builders are never reached) survives; the mechanism does not.
- **"`RepositoryBrain`… empty on every real project tested"** — true of the *queryable* table, and
  worth stating more precisely: the surrounding domain tables are richly populated on axios
  (~25,000 rows) and merely unreachable (§2.6).
- **"symbol-hint extraction … §2.9"** — §2.9's gap is recorded as **closed**; what I found is that
  the fix's fallback path is inert on non-Python repos (§3.2, §6 item 9).

---

# 9. Definition-of-Done check for this document

Against `CLAUDE.md`'s five criteria, applied to the document itself:

1. **Tests pass** — n/a; no production code changed. Nothing in this pass compiles or runs
   differently.
2. **Called from a real entry point** — n/a for a document. Every *mechanism* described was traced
   to a production path (`extension.ts`, `queryDispatcher.ts`, `comprehensionEngine.ts`); where a
   component is orphaned or inert it is labeled as such (§2.6, §6).
3. **No orphaned claims** — every factual sentence carries a `[live]`/`[source]`/`[prior]` label or
   a file:line citation; §7 aggregates them.
4. **Scratch artifacts** — none created. This file is the only output.
5. **Docs updated** — this document **contradicts `LIMITATIONS.md` §2.3 in three specific ways**
   (builder count 12→13; "crashing" → process termination/hang; "ingestion sources don't populate
   it" → ingestion worked on axios, wiring is the gap). Those are reconciled explicitly in §6
   items 10-12 and §8 rather than silently. `LIMITATIONS.md` itself is **not edited in this pass**,
   per the prompt's no-code-changes scope — this is a tracked follow-up, not a completed
   reconciliation.
