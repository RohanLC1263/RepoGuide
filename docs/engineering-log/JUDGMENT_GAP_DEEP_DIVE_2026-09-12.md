# The judgment gap: what actually stands between "reads the code well" and "knows the system"

**Date:** 2026-09-12. **Type:** deep investigation. Follow-up to
`HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md`.

**Scope.** Not the per-query reading path (already well-evidenced), not the call-graph resolution
ceiling, not the branch-logic reasoning ceiling. This is specifically about **persistent,
accumulated judgment** — everything between "a well-prepared engineer reading fresh" and "the
engineer who built it."

**Evidence labels**, same convention as the prior document: **[live]** = I ran it in this pass;
**[source]** = I read the code; **[prior]** = a dated existing report, not re-verified.

**Production code changed: none.** Two reproduction harnesses added under `scripts/`
(excluded from packaging by `.vscodeignore:26`) — see Appendix A.

---

## Executive summary

The rebuild hang **is not a hang**. `KnowledgeHotspotBuilder.build()` fails in **4 milliseconds**
[live] on a missing table, and the reason that failure is invisible is a **savepoint leak in the
shared transaction helper** that silently discards every subsequent database write in the process.
I reproduced the full signature end to end [live]. This is a two-line-class of bug with a
codebase-wide blast radius: **28 production modules** use the same helper [live].

The bigger finding is Part 2's: **wiring the RepositoryBrain builders would deliver nothing.**
`observe()` inserts knowledge as `lifecycleState: 'candidate' / validationState: 'unvalidated'`
[source]; **every** production query plan sets `requireValidated: true` [live, 3 call sites, zero
exceptions]; and **nothing anywhere in `src/` ever calls `validate()` or `promote()`** [live].
Even with all 13 builders wired and the rebuild fixed, every query would still return zero rows.

And the loop that would build judgment over time — being told you were wrong — captures events to
disk and is read by nothing [live]. The component that would act on them is a 7-line no-op stub.

---

# Part 1 — Root cause of the RepositoryBrain rebuild state

## 1.1 What the prior document concluded, and where it was wrong

`HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md` §2.6 concluded the persisted state
(`status: RUNNING`, `failedAtStep: 'KnowledgeHotspots'`, `diagnostics: null`) meant "the process
was terminated, or an `await` never returned."

**That conclusion is wrong, and this investigation supersedes it.** No process death is required.
The rebuild very likely ran to completion and wrote `COMPLETED` — and that write was thrown away.

## 1.2 The builder fails in 4 ms; it does not hang

`KnowledgeHotspotBuilder.build()` (`src/hotspots/knowledgeHotspotBuilder.ts:9-199`) is **entirely
synchronous SQL** — `executeTransaction(this.db, () => { ...db.exec... })`, then `tx()`. It is
declared `async` but contains no `await` [source]. There is no external call, no model call, no
loop over unbounded data, no lock acquisition. Structurally it cannot hang on an unresolved
promise.

Running it against a copy of the real axios database
(`scripts/repro_knowledge_hotspots_hang.js`) [live]:

```
  architectural_health     EXISTS rows=1
  adr_code_links           EXISTS rows=0
  intent_aware_impacts     *** MISSING ***
  logical_coupling_edges   EXISTS rows=1701
  author_expertise         EXISTS rows=3034
  knowledge_hotspots       EXISTS rows=0
[repro] RESULT: build() THREW after 4ms
[repro] error: no such table: intent_aware_impacts
[repro] error.code: ERR_SQLITE_ERROR
```

**4 milliseconds, a thrown `no such table`.** Not a hang.

### Why the table is missing

`knowledgeHotspotBuilder.ts:44` joins `intent_aware_impacts`. The only code that creates that
table is `IntentAwareBlastRadiusStore` (`src/impact/intentAwareBlastRadiusStore.ts:12`,
`CREATE TABLE IF NOT EXISTS`) [source]. That store is used only by
`intentAwareBlastRadiusEngine.ts`, and **`IntentAwareBlastRadiusEngine` is imported nowhere in
`src/`** [live, grep returns empty]. It is never constructed in `extension.ts` [live].

So: a **wired, running** builder depends on a table created only by a **fully orphaned**
subsystem. This is the exact orphaned-subsystem pattern `CLAUDE.md` warns about, in its most
damaging form — not dead code sitting harmlessly, but dead code that a live path depends on.

`TestCoverageBuilder` (step 7) `LEFT JOIN`s the same missing table
(`src/coverage/testCoverageBuilder.ts:173`) [source], so it would fail the same way.

**A testing-gap note:** two test files each create `intent_aware_impacts` themselves, with
*different schemas* — `knowledgeHotspot.test.ts:19` uses `(id, root_node_id, governance_score)`,
`testCoverage.test.ts:31` uses `(target_entity_id, impact_score)` [source]. Each test provisions
exactly what its own builder needs, which is precisely why neither test could ever catch the
table's absence in production.

## 1.3 The real mechanism: a leaked savepoint silently discards every later write

`executeTransaction` (`src/store/sqliteLoader.ts:31-44`) [source]:

```ts
return (...args) => {
    const id = `tx_${++savepointId}`;
    db.exec(`SAVEPOINT ${id}`);
    try {
        const result = fn(...args);
        db.exec(`RELEASE SAVEPOINT ${id}`);
        return result;
    } catch (err) {
        db.exec(`ROLLBACK TO SAVEPOINT ${id}`);   // <-- rewinds, but never RELEASEs
        throw err;
    }
};
```

In SQLite, `ROLLBACK TO SAVEPOINT` undoes the savepoint's work but **leaves the savepoint, and the
enclosing implicit transaction, open**. The error path never releases it. Every subsequent write
on that connection therefore lands inside an uncommitted transaction.

Reproduced end to end against a copy of the real axios database
(`scripts/repro_orchestrator_state_rollback.js`) [live]:

```
[repro] state BEFORE: {"status":"RUNNING","failed_at_step":"KnowledgeHotspots","diagnostics":null}
[repro] wrote progress marker (KnowledgeHotspots). In transaction? false
[repro] builder threw as expected: no such table: intent_aware_impacts
[repro] >>> transaction still OPEN after failed builder? true
[repro] state as seen by THIS connection (pre-exit):
        {"status":"COMPLETED","failed_at_step":"KnowledgeHotspots",
         "diagnostics":"1 step(s) failed non-fatally: KnowledgeHotspots"}
[repro] state AFTER close/reopen:
        {"status":"RUNNING","failed_at_step":"KnowledgeHotspots","diagnostics":null}

[repro] CONFIRMED: post-failure writes were rolled back; persisted state matches the
        real-world signature.
```

**The full causal chain**, every link verified:

1. `executeStep('KnowledgeHotspots')` writes the progress marker `failedAtStep='KnowledgeHotspots'`
   — committed, because no transaction is open yet [source, `repositoryBrainOrchestrator.ts:116-117`].
2. `build()` opens `SAVEPOINT tx_N` and throws in 4 ms on the missing table [live].
3. `executeTransaction`'s catch runs `ROLLBACK TO SAVEPOINT` and rethrows — **savepoint left open**
   [live: "transaction still OPEN after failed builder? **true**"].
4. `executeStep` catches non-fatally; the rebuild continues through all remaining steps [source].
5. Every later write — subsequent progress markers, and the final
   `status='COMPLETED'` + `diagnostics` — lands inside the uncommitted transaction. The connection
   *sees* them [live: pre-exit read shows `COMPLETED`].
6. The process exits without a `COMMIT`. SQLite discards the whole uncommitted transaction.
7. Persisted state reverts to step 1's value: **`RUNNING` / `KnowledgeHotspots` / `null`** — the
   exact signature observed on axios (2026-07-21) and CraftConnect (2026-09-09) [live, prior pass].

This explains what "process was killed" never did: **why the signature is byte-identical on two
repos seven weeks apart.** It is not a race or an unlucky shutdown. It is deterministic.

It also explains `diagnostics: null` precisely: `diagnostics` is only ever written at the end of
`rebuild()` (`repositoryBrainOrchestrator.ts:105-112`) [source] — inside the doomed transaction.

## 1.4 Blast radius: this is not a RepositoryBrain bug

`executeTransaction` is used at **31 call sites across 28 production modules** [live], including
core query-path stores — `src/store/factStore.ts` and `src/store/logicalUnitStore.ts` — not just
brain builders.

The general defect: **any exception inside any `executeTransaction` silently converts every
subsequent write on that connection into an uncommitted write.** Nothing warns. The writing code
reads its own writes back successfully. The data disappears at process exit.

Whether this has caused silent data loss elsewhere is **not established** — I did not audit the
other 30 call sites for reachable exception paths, and I am not going to assert damage I have not
measured. But the primitive is unsound, and one live instance of real data loss is confirmed.

## 1.5 Classification

- **Missing `intent_aware_impacts` table** — **(a) bounded engineering.** Either wire
  `IntentAwareBlastRadiusStore` so the table exists, or make the two dependent builders degrade
  gracefully when it does not. **Estimate: half a day**, including tests that assert graceful
  behavior against a database *without* the table (the gap the existing tests structurally cannot
  cover).
- **Savepoint leak in `executeTransaction`** — **(a) bounded engineering, and the highest-urgency
  item in this document.** The fix is to release the savepoint on the error path:
  `ROLLBACK TO SAVEPOINT id; RELEASE SAVEPOINT id;`. **Estimate: one line plus a regression test**
  asserting no transaction remains open after a failed transactional call. Deliberately **not
  fixed in this pass** — the prompt scopes production changes out, and a data-integrity primitive
  used by 28 modules deserves its own change with its own test and `CHANGELOG.md` entry, not a
  bundled edit inside an investigation.

---

# Part 2 — Inventory of what is incomplete, filtered for the judgment gap

## 2.1 The 10 pending comprehension stages

All 10 are `pending` on both real repos [live, prior pass]. What actually exists toward each:

| Stage | Code that exists | State | Judgment-relevant? |
|---|---|---|---|
| `import_graph` | `importGraphBuilder.ts`, **496 lines** | Complete class; instantiated only in `fileChangeHandler.ts:251` for single-file updates, never for a full build [live] | Indirect (feeds inheritance) |
| `type_annotation_map` | `TypeAnnotationMapBuilder`, in `typeDecoratorInheritanceBuilders.ts:61` | **Complete, never instantiated anywhere** [live] | No — per-query reading |
| `inheritance_map` | `InheritanceMapBuilder`, same file `:122` | **Complete, never instantiated anywhere** [live] | No — per-query reading |
| `call_graph_gap_fill` | none | Not started | No — already covered as the resolution ceiling |
| `file_understanding` | `fileUnderstandingCheckpoint.ts` only | No builder | Weakly |
| `module_understanding` | **no builder exists** [live] | Consumers only | **Yes — high** |
| `concept_map` | `conceptMapSearcher.ts` (174 lines), `conceptMapSerializer.ts`; `conceptMapUpdater.ts` is **an empty file** [live] | Readers exist, **no builder** | **Yes — high** |
| `project_synthesis` | **no builder exists** [live] | Consumers only | **Yes — highest** |
| `behavioral_paths` | `behavioralPathSearcher.ts` (146 lines) | Reader only, **no builder** | Indirect (flow scorer) |
| `validation` | none; explicitly excluded from `RUNNABLE_COMPREHENSION_STAGES` [source, `comprehensionJobRunner.ts:18-20`] | Not started | Yes |

**Two findings here that change the picture.**

**(i) Three stages are complete code that is simply never called.** `TypeAnnotationMapBuilder` and
`InheritanceMapBuilder` are finished, synchronous, take a `LexicalMap` (which stage 3 already
produces), and are **instantiated nowhere in production** [live]. `ImportGraphBuilder` is 496
lines and is only used for single-file incremental updates. Wiring all three into
`runFullComprehension` is the same ~25-line pattern as the existing five stages. This also
re-enables one of `EntryPointDetector`'s eight strategies —
`detectInheritanceBackgroundTasks()`, currently dead because `inheritanceMap` is passed as `null`
[source, `comprehensionEngine.ts:241-247`]. **Classification: (a) bounded, ~1-2 days for all three
with tests.**

**(ii) The three stages that matter most for judgment have no builder at all.**
`module_understanding`, `concept_map`, and `project_synthesis` have **only consumers**:
`comprehensionQAGenerator.ts:52,220`, `architectureContextBuilder.ts:11`, `chatPrompt.ts`,
`explainPrompt.ts`, `answerMetadata.ts` all read them [live] and all get nothing.

And the artifacts on disk are **empty shells** [live]:

```
module_understanding.json  data={}   (0 entries)
modules.json               data=[]   (0 entries)
files.json                 data=[]   (0 entries)
project.json               does not exist
```

They are schema-wrapped empty payloads written during `static_analysis`'s `saveAll()`. Their
presence on disk makes the pipeline look more complete than it is — a reader or health check
seeing `files.json` and `modules.json` would reasonably infer file- and module-level
understanding ran.

`ComprehensionEngine.getConceptMap()` reads `this.projectUnderstanding?.concept_map`
[source, `:294-296`], and `projectUnderstanding` is loaded from `project.json`
[source, `:284`] — which `project_synthesis` would produce and never does. **The concept map is
structurally always empty.**

**Classification: (b) design gap.** This is not unfinished coding — there is no design for what a
synthesized project understanding contains, how it is produced (LLM synthesis over module
summaries? deterministic aggregation?), or how it is invalidated when code changes. That last
question is the hard one and is the reason I classify it as design rather than engineering: a
synthesized project model that goes stale silently is worse than none.

## 2.2 The 10 of 13 RepositoryBrain builders that cannot write

**The prior document suggested this might be "literally just passing the `repositoryBrain`
reference." That is wrong, and I am correcting it.**

Comparing a wired builder to an unwired one [live]:

- `decisionOutcomeBuilder.ts` — imports `RepositoryBrain`, takes it as an optional constructor
  arg (`:41`), and contains a **~20-line `observe()` block** (`:161-179`) that maps its domain
  output into the knowledge schema: a `type`, a `subject` via a domain-specific
  `mapEntityToSubject()`, a `claim` with both human-readable `text` and structured `data`, a
  `confidence` score with breakdown, `provenance` (`sourceArtifacts`, `producedBy`),
  `supportingEvidence` refs, and `createdBy`.
- `authorExpertiseBuilder.ts` — grep for `observe|repositoryBrain|RepositoryBrain` returns
  **nothing** [live]. There is no promotion code to enable.

So per builder the work is: decide what a "claim" *means* in that domain (what is the claim text
for a logical-coupling edge? for an expertise row?), choose a subject mapping, define a confidence
model, and wire provenance. The type taxonomy does accommodate them — `ownership_expertise` and
`dependency_insight` are already in `RepositoryKnowledgeType`
[source, `executionPlanner.ts:73-85`] — so the targets exist; the modelling does not.

**Classification: (b) design gap per builder, though a shallow one** — roughly a day each of
genuine domain modelling, not a reference pass. I found no evidence of an abandoned attempt.

## 2.3 The finding that subsumes 2.2: nothing validates, and every query requires validated

This is the most consequential thing in this document.

- `RepositoryBrain.observe()` inserts with `lifecycleState: 'candidate'`,
  `validationState: 'unvalidated'` [source, `repositoryBrain.ts:135-136`].
- The query path filters them out: `if (request.requireValidated) { items = items.filter(item =>
  item.validationState !== 'unvalidated' && item.validationState !== 'invalid'); }`
  [source, `repositoryBrain.ts:226-228`].
- **Every** production query plan sets `requireValidated: true` — `executionPlanner.ts:480`,
  `:544`, `:594`, and a search for `requireValidated: false` outside tests returns **nothing**
  [live].
- **`validate()` and `promote()` are called nowhere in `src/`** [live]. The only grep hits are
  unrelated same-named methods on `fileAnnotationEngine` and a memory-ingestion validator.

**Therefore: fix the rebuild, wire all 13 builders, and every query still returns zero rows.**
Knowledge would accumulate forever as unvalidated candidates that the query path is hard-coded to
discard.

This directly answers the prompt's question — *would closing the wiring gap deliver judgment, or
just unvalidated rows nobody has checked?* It would deliver **neither**. It would deliver rows
that are structurally unreadable.

It also answers whether the three wired builders' output has ever been checked against ground
truth: **it cannot have been.** `repository_knowledge` has 0 rows on both repos [live, prior
pass], the rebuild dies at step 4 before reaching any of them (steps 8, 9, 14) [source], and even
if it did not, their candidates would be filtered out of every query. "Wired" and "trustworthy"
have not been conflated here — there has been nothing to conflate.

**Classification: (b) design gap, and the load-bearing one.** Someone has to decide what
*validation* means for machine-derived repository knowledge. The lifecycle enum already
distinguishes `machine_validated` / `runtime_validated` / `developer_validated`
[source, `repositoryKnowledgeTypes.ts:15-21`], which is a real design already sketched — but
nothing implements any of the three. Deciding which claims a machine may self-validate, versus
which need a developer to confirm, is a judgment question, not a coding one.

## 2.4 Learning from being told it was wrong

**Capture exists and is real.** `FeedbackCaptureService`
(`src/feedback/feedbackCaptureService.ts`, 362 lines) defines four event types — `explicit_negative`,
`corrective_followup`, `navigation_divergence`, `cited_nonexistent_file` (`:6-10`) — and appends
them to `.repoguide/feedback/feedback_events.jsonl` (`:87`, `:284`) [source]. It is constructed
and wired in `extension.ts:356`.

**Consumption does not exist.**

- `feedback_events.jsonl` is referenced by exactly one file — the one that writes it. **Nothing
  reads it back** [live].
- `RepairQueueManager`, the component that would act on feedback, is a **7-line no-op stub**:
  `constructor(a?,b?,c?){}` / `async processQueue(){}` [source,
  `src/feedback/repairQueueManager.ts`]. It is constructed at `extension.ts:397` and the instance
  is **discarded** — `new RepairQueueManager(...)` with no assignment [source].
- Both evaluation repos' `.repoguide/feedback/` directories are **empty** [live] — no event has
  ever been captured on either corpus.

So: **nothing a developer tells RepoGuide influences any future answer.** There is no correction
memory, no re-ranking from past errors, no suppression of a source that was wrong before.

This is the cleanest example of the judgment gap in the whole system. A senior engineer's judgment
is substantially "I have been burned by this before." RepoGuide has a notebook and no ability to
re-read it.

**Classification: (b) design gap.** The capture format exists; what does not exist is any design
for how a correction should influence retrieval or synthesis — which is genuinely hard (a
correction on one question must generalize to related questions without poisoning unrelated ones)
and is squarely a design problem, not a coding one.

## 2.5 Is the confidence signal real, or wording?

**It is real, but it measures retrieval, not correctness — and it has never been evaluated.**

`computeEvidenceConfidence(packet, explanation)` (`queryDispatcher.ts:242-263`) [source]:

- inputs: mean of `item.score` across items and facts; `packet.coverageScore`; item count.
- thresholds: `high` if `coverageScore >= 0.75 && avgScore > 0.75 && count >= 3`; `medium` if
  `coverageScore >= 0.4 && avgScore > 0.5`; else `low`.
- the `explanation` parameter — the answer text — is **passed in, echoed into the result, and
  never used in the computation** [source]. The signature makes it look like the answer is
  considered. It is not.

Two consequences:

1. **The score has no input from the answer or the gate.** A fabricated answer over
   high-scoring evidence scores `high`; an impeccable answer over thin evidence scores `low`.
   Confirms `HALLUCINATION_INVESTIGATION_REPORT.md`'s finding as still current [prior], and adds
   that the answer text is literally an ignored parameter.
2. **`avgScore` averages incommensurable numbers.** `RetrievalOrchestrator`'s own source comment
   states "there is no shared score scale across providers"
   [source, `retrievalOrchestrator.ts:164-167`]. Thresholding a mean of scores from providers that
   do not share a scale is not a calibrated quantity.

**Has calibration ever been measured?** No. `QueryPipelineHarness` hardcodes `confidence: null`
(`:327`) [live], so the eval harness never captures it, and no scorer consumes it. The
`onConfidence` callback is wired only in the real chat path (`extension.ts:780`). So the
confidence chip has been shown to users and **never once checked against whether the answer was
right**.

**Classification: (a) bounded engineering to *measure* it** (capture `confidence` in the harness
and correlate against `factualCorrectness` on the existing 65-question sets — perhaps two days);
**(b) design gap to make it calibrated**, since a genuinely calibrated signal needs inputs from
the gate outcome and answer content that the current formula does not have.

Separately, `avgHonestUncertainty` remains a ~20-pattern lexical hedge regex
[prior, `scorers.ts:14-40`] — surface wording, as already flagged. Nothing underneath it tracks
calibration.

## 2.6 The read side is orphaned too

Even if data existed and were validated, five domain read-side query engines are imported by
nothing outside tests [live]:

```
causalReasoningQueryEngine     imported_by_nontest = 0
evolutionQueryEngine           imported_by_nontest = 0
logicalCouplingQueryEngine     imported_by_nontest = 0
driftQueryEngine               imported_by_nontest = 0
knowledgeHotspotQueryEngine    imported_by_nontest = 0
```

`LIMITATIONS.md` §2.6 names the first four [prior]; `knowledgeHotspotQueryEngine` is a fifth it
does not list. **Classification: (a) bounded**, but pointless to do before §2.3 is resolved.

---

# Part 3 — Classification and ranking

## Classified

**(a) Bounded engineering gaps**

| Gap | Estimate |
|---|---|
| Savepoint leak in `executeTransaction` (§1.3) | 1 line + regression test |
| Missing `intent_aware_impacts` (§1.2) | 0.5 day |
| Wire `import_graph`, `type_annotation_map`, `inheritance_map` — code already written (§2.1) | 1-2 days |
| Capture + correlate confidence vs. correctness (§2.5) | 2 days |
| Un-orphan the five domain query engines (§2.6) | 2-3 days, blocked on §2.3 |

**(b) Design gaps**

| Gap | Why it is design, not coding |
|---|---|
| **Knowledge validation/promotion** (§2.3) | Must decide what machine-validation *means* before any code; the `machine_/runtime_/developer_validated` enum is a sketch nothing implements |
| **`project_synthesis` / `module_understanding` / `concept_map`** (§2.1) | No design for content, production method, or — the hard part — staleness invalidation |
| **Feedback consumption** (§2.4) | A correction must generalize to related questions without poisoning unrelated ones; no design exists |
| **Promotion modelling for 10 builders** (§2.2) | ~1 day each of domain claim/subject/confidence modelling |
| **Calibrated confidence** (§2.5) | Needs inputs the current formula structurally lacks |

**(c) Model-capability ceilings**

Nothing in this investigation turned out to be (c). That is worth stating plainly, because I
expected at least one item to. The branch-logic ceiling [prior, §1.1/§1.3] is real and remains the
canonical (c) — but **the judgment gap is not a model-capability problem.** It is entirely
unbuilt and mis-wired infrastructure. That is, on balance, the encouraging finding of this pass:
nothing here is blocked on the 7B model.

One honest caveat in the other direction: **§2.3's validation problem may become (c) in practice.**
If "machine-validated" ends up meaning "a local 7B model checks whether a derived claim is
supported," then it inherits the same-tier-verifier ceiling that already produced 0/3 on the
branch-logic mitigation [prior, §1.3]. The design question and the model ceiling meet there.

## Ranked by impact on "understands like the engineer who built it"

*Impact and ease are separate axes and reported separately, as asked.*

| # | Gap | Impact on judgment | Ease |
|---|---|---|---|
| 1 | **Validation/promotion lifecycle** (§2.3) | **Highest.** It is the gate every other RepositoryBrain investment sits behind. Without it, all of §2.2 and §2.6 deliver zero. | Hard (design) |
| 2 | **Feedback consumption** (§2.4) | **High.** "Corrected before" is the most distinctively human-judgment capability in the whole gap, and the one nothing else substitutes for. | Hard (design) |
| 3 | **`project_synthesis` / `concept_map`** (§2.1) | **High.** The closest thing to how a builder holds the system in their head; currently structurally always empty. | Hard (design) |
| 4 | **Savepoint leak** (§1.3) | **Low directly, high as a precondition.** Fixes nothing about judgment, but until it is fixed, any rebuild that touches a failing builder silently discards its own results — you cannot trust any measurement of the above. | Trivial |
| 5 | **Missing table / rebuild completion** (§1.2) | Low-moderate. Unblocks the rebuild reaching steps 8/9/14. | Easy |
| 6 | **Promotion modelling for 10 builders** (§2.2) | Moderate, but strictly gated behind #1. | Moderate ×10 |
| 7 | **Wire the 3 written builders** (§2.1) | **Low for judgment** — these serve per-query reading, not accumulation. Listed because the code is already written and it is the cheapest real win in the document. | Easy |
| 8 | **Confidence calibration** (§2.5) | Moderate — "knowing what it doesn't know" is judgment-adjacent, and today it is unmeasured. | Measure: easy. Fix: hard. |

## The single highest-leverage next step, and whether it is worth attempting

**The highest-leverage step is #1, the validation/promotion lifecycle** — because it is the
precondition for everything else in the RepositoryBrain half of the gap, and because the current
state is the worst of both worlds: a fully-implemented 10-method frozen interface, a taxonomy, a
lifecycle enum, and a query path, all wired to a table that is structurally guaranteed to stay
empty.

**Is it worth attempting at single-author scale? Not as stated — and I would recommend against
starting there.** The full design (what machine-validation means, per knowledge type, with
staleness and contradiction handling) is a multi-week design problem for one person, and if it
lands on "ask the local model to validate," §1.3's negative result says it will not work.

**What I would actually do instead, in order:**

1. **Fix the savepoint leak** (one line, one test). Not for judgment — for the ability to trust
   any subsequent measurement. Every experiment in this area is currently running on a
   substrate that can silently discard its own results.
2. **Then run one bounded, decisive experiment rather than building the lifecycle**: fix the
   missing table, let the rebuild reach `decisionOutcomes`/`causalReasoning`/`incidentIntelligence`,
   and flip **one** query path to `requireValidated: false` behind a flag. That yields the first
   real answer to a question nobody can currently answer: **is the knowledge these three builders
   produce actually any good?** If it is noise, the entire validation-lifecycle design is
   premature and the ranking above changes. If it is useful, that is the strongest possible
   motivation for doing #1 properly.

That experiment is a few days, not weeks, and it converts the largest design question in the
project from speculation into evidence. Building the validation lifecycle before knowing whether
the knowledge is worth validating would be the more expensive mistake.

---

# Part 4 — Contradictions with existing documents

**Against `HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md` (my own prior document):**

1. **§2.6's "process terminated or an `await` never returned" is wrong** [live, §1.3]. No process
   death is required; the writes were rolled back by a leaked savepoint. The prior document
   correctly rejected "a builder exception" but proposed the wrong alternative.
2. **§6 item 10 said the state is "diagnostic of process termination or a hang."** Superseded: it
   is diagnostic of a *committed progress marker followed by discarded writes*.
3. **§2.6 implied wiring the ten builders was near-trivial** ("only three receive the
   `repositoryBrain` reference needed"). Wrong in emphasis: the reference is necessary but each
   builder also needs ~20 lines of domain-specific `observe()` modelling that does not exist
   [live, §2.2].

**Against `LIMITATIONS.md`:**

4. **§2.3 says the rebuild was "observed crashing... with no error detail recorded."** Both halves
   are misleading. There *is* an error (`no such table: intent_aware_impacts`, 4 ms), it is caught
   by design, and `diagnostics: null` is not missing detail — it is a field only written at
   completion, inside the transaction that gets discarded.
4b. **§2.3's framing that this is a RepositoryBrain problem understates it** — the mechanism is a
   shared transaction helper used by 28 modules [live].
5. **§2.6 lists four orphaned read-side query engines; there are five** — `knowledgeHotspotQueryEngine`
   is not named [live].

**New, not documented anywhere:**

6. `IntentAwareBlastRadiusEngine`/`Store` is fully orphaned *and* a live builder depends on the
   table only it creates (§1.2).
7. `TypeAnnotationMapBuilder` and `InheritanceMapBuilder` are complete and instantiated nowhere
   (§2.1).
8. `module_understanding.json` / `modules.json` / `files.json` exist on disk with **empty
   payloads**, making the pipeline look more complete than it is (§2.1).
9. `conceptMapUpdater.ts` is a zero-byte file (§2.1).
10. Nothing calls `validate()`/`promote()`, and every query requires validated (§2.3).
11. `feedback_events.jsonl` is written and read by nothing; `RepairQueueManager` is a discarded
    no-op stub (§2.4).
12. `computeEvidenceConfidence` takes the answer text as a parameter and ignores it (§2.5).

---

# Appendix A — Reproduction harnesses

Both under `scripts/` (excluded from packaging, `.vscodeignore:26`), both operate on a **copy** of
the target database and never modify the original, both are investigation-only and wired into
nothing.

```bash
# 1. Does KnowledgeHotspotBuilder hang, throw, or complete?
node scripts/repro_knowledge_hotspots_hang.js \
     eval_repos/axios/.repoguide/repository_brain.sqlite 60000
#    -> build() THREW after 4ms: no such table: intent_aware_impacts

# 2. Does a failed transactional call leak an open savepoint and discard later writes?
node scripts/repro_orchestrator_state_rollback.js \
     eval_repos/axios/.repoguide/repository_brain.sqlite
#    -> transaction still OPEN: true; post-failure writes rolled back;
#       persisted state matches the real-world signature
```

# Appendix B — Definition of Done

1. **Tests pass** — no production code changed, so no suite is affected. The two new files are
   standalone Node scripts, not imported by anything, not part of any suite. `npm run compile` is
   unaffected (they are plain `.js` under `scripts/`, outside `tsconfig`'s `src` roots).
2. **Called from a real production entry point** — n/a and deliberately so: both scripts are
   investigation harnesses and are wired into nothing, per the prompt's constraint.
3. **No orphaned imports** — nothing replaced or superseded; no imports added to `src/`.
4. **Scratch artifacts cleaned up** — both scripts live in `scripts/` (not repo root), are
   documented with their purpose and usage in-file, and delete their temp database copies on exit.
   No JSON dumps or logs left behind.
5. **Docs updated** — this document contradicts `LIMITATIONS.md` §2.3/§2.6 and three claims in
   `HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md`. Those are named explicitly in Part 4 rather
   than silently reconciled. **Neither file is edited in this pass**, per the investigation-only
   scope — the reconciliation is an outstanding follow-up, not completed work, and is stated as
   such here so it is not mistaken for done.
