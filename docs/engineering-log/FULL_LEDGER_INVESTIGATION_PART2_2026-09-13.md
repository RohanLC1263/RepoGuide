# Full ledger investigation, continued — Parts 7 and 3

**Date:** 2026-09-13. **Type:** investigation and scoping. **No production code changed.**
Continues `FULL_LEDGER_INVESTIGATION_2026-09-13.md` (Parts 1-2).

**Evidence labels:** **[live]** = ran/reproduced in this pass · **[source]** = read the real code ·
**[prior]** = existing dated report/ledger row, not re-verified.

---

## Coverage — read this first

| Part | Status |
|---|---|
| **7** — barely-characterized (#24, #26, #27) | **Complete.** All three root-caused; all three ledger rows were stale |
| **3** — gate/verification design gaps (#12, #13, #14) | **Complete.** Two of three rows were materially stale |
| 5 — quality/measurement (#15, #18) | **Not started** |
| 6 — decision support (#16) | **Not started** |
| 8 — UI trust visibility (#4) | **Not started** |

I stopped at the Part 3 boundary rather than thin out Parts 5, 6 and 8.

**The pattern across this pass is worth stating before the detail: five of the six items examined
were already substantially answered somewhere in the codebase — in source comments, in an existing
check, in a test-runner exclusion block — and the ledger simply didn't know.** The ledger rows were
seeded from a session task list (Part 7) and a July audit backlog (Part 3), not from the code as it
stands. None of the six needed fresh design work as much as it needed someone to read what already
exists.

---

# Part 7 — Barely-characterized items

## #24 — jest "parallel/serial divergence": **already root-caused, in source**

**The ledger row says "not yet root-caused." It was root-caused and documented before this pass
began** — in `scripts/run-tests.js`'s `JEST_EXCLUDED` block [source, lines ~76-102]:

> The 7 jest suites that genuinely fail, excluded from the jest lane so the other 31 can gate CI.
> **These are NOT flaky: three consecutive runs produced byte-identical results (14 failed / 186
> passed / 200 total, same 7 suites every time).** The old ci.yml comment blamed "jest-worker
> resource contention" and quoted 34-41 varying failures. That was measured with jest running ALL
> 156 test files … a bare `npx jest` drags 118 non-jest files through jest workers. Scoped to the
> files that actually use jest, the run takes ~25s and is deterministic.

**My live runs reproduce that record exactly** — over the 38 jest-marker files, default parallel
mode [live]:

```
PARALLEL: suites 31p/7f   tests 186p/14f
```

**14 failed / 186 passed** — identical to the block's recorded numbers. And the real lane
[live]:

```
npm run test:jest  ->  exit 0
[run-tests] jest: 31 file(s) -- 25 together, 6 isolated (native grammar)
Test Suites: 25 passed, 25 total   Tests: 120 passed, 120 total   (+6 isolated, all pass)
```

A dry-run copy of `run-tests.js` with its jest spawn replaced by a print confirms the 7 files the
lane skips are **exactly** the 7 that failed [live]:
`context/typeScriptProjectContext`, `coverage/coverage_integration`, `coverage/testCoverage`,
`e2e/repositoryBrainE2E`, `hotspots/knowledgeHotspot`, `test/repositorySimulation`,
`validity/knowledgeValidity`.

**Answering the prompt's three-way question — same cause, subset, or distinct?** There were
always two separate things conflated under one label:

1. **The "parallel/serial divergence"** — **distinct, and not really a divergence.** The set of
   failing suites is the same in both modes (6 of 7 confirmed identical in serial before it
   stopped). What differs is that **`--runInBand` hard-crashes the Node process** on an uncaught
   `ERR_SQLITE_ERROR` [live] and emits no results at all, whereas parallel mode contains the crash
   to one worker. That is consistent with the recorded reason for `knowledgeHotspot.test.ts`
   ("Worker crash… suite never runs").
2. **The `process.exit()` note in `ROADMAP.md`** — **distinct and a different lane entirely.** All
   test files calling `process.exit()` are the `runtimeBlastRadiusPhase*`/`runtimeDependencyPhase*`
   scripts, which `run-tests.js` excludes as "ORPHANED + no runner integration: script-style,
   registers zero tests" [source]. None are in the jest lane.

Separately, the native-grammar divergence (`jest --runInBand` puts several tree-sitter grammars in
one process and the second provider returns `status:'FAILED'`) is also already root-caused and
**mitigated** in the same file by isolating those 6 suites [source, `run-tests.js:196-208`].

**Real fix scope — the 7 genuine failures, by recorded cause [source]:**

| Suite | Cause | Estimate |
|---|---|---|
| `coverage_integration`, `testCoverage`, `repositoryBrainE2E`, `repositorySimulation`, `knowledgeValidity` | **Schema drift** — fixtures predate current store schemas (`no such table: coverage_history`, `no such column: cx.target_entity_type`, `e.entity_type`) | ~1-2 days total; **same class as #53** and likely overlapping fixes |
| `typeScriptProjectContext` | Mock defect — `ts.createProgram` spy installed twice | ~1-2 hours |
| `knowledgeHotspot` | Worker crash, suite never runs | ~0.5 day to investigate — **note: its subject was modified 2026-09-13 (#22)**, so re-check before assuming the recorded cause still holds |

**Recommend closing #24 as a duplicate of the `JEST_EXCLUDED` record** and replacing it with a
narrower row for the 7 named failures, so the ledger stops describing a solved mystery.

## #26 — "Evidence telemetry was not produced": **a recording gap, not a retrieval failure**

**The emitter** [source, `canonicalValidation.ts:19`] is `validateEvidenceContracts()`, which
reports that message exactly when its `telemetry` argument is `undefined`. It is an eval-harness
contract check, not a product error.

**The root cause.** `QueryDispatcher` calls `this.telemetrySink?.(telemetry)` at three sites —
`:532` (single-shot), `:981` and `:1033` (decomposed) — **all inside the `query()` path**
[source]. **`explainSelection` (`:1093-1147`) never calls it** [source: 0 occurrences]. The
harness resets `currentTelemetry = undefined` per question and only the sink populates it, so any
question routed to `explainSelection` — every `explanation` question carrying a `snippet` — is
validated against `undefined`.

**The distinction the prompt asked for, measured** — the recorded 2026-09-10 axios run [live]:

```
questions reporting the telemetry violation: 14
  by type: {'explanation': 14}
  of those, how many DID retrieve real cited files: 14/14
```

**All 14 are explanation questions, and all 14 retrieved real files.** This is conclusively a
recording gap: `explainSelection` plans, retrieves and gates for real [prior,
`EXPLANATION_ROUTING_AND_GATE_CALIBRATION_2026-09-12.md`], and even emits an
`evaluationContextToken` specifically so RAGAS gets real contexts — it just never hands the
harness its telemetry snapshot.

**Urgency: low.** Answers are unaffected; only the harness's contract report is wrong, and it is
wrong in a way that *looks* alarming.

**Stale detail corrected:** the ledger says 11 questions. The real count on the last full run was
**14**. After 2026-09-12's routing split removed snippets from 7 of those 14, a new run should show
**7** — a testable prediction, not yet re-run.

**Fix scope — READY TO BUILD, ~0.5 day:** `explainSelection` doesn't currently construct a
telemetry object, so it is slightly more than one line — build a snapshot mirroring the `query()`
path's, call `telemetrySink`, and add a test asserting `contractValidation.passed` for a
snippet-bearing explanation question.

## #27 — flow 0% on axios: **same root cause as the `scoreFlow` null instrument — merge**

Confirmed directly [live]:

```
axios/.repoguide/understanding/   -> NEITHER behavioral_paths.json NOR call_graph_v2.json
yarn/.repoguide/understanding/    -> behavioral_paths.json, call_graph_v2.json (both present)

axios        flow_n=12 avgFlow=0
cpr          flow_n= 4 avgFlow=0
httpclient   flow_n= 4 avgFlow=0
httpx        flow_n= 4 avgFlow=0
reqwest      flow_n= 4 avgFlow=0
restsharp    flow_n= 4 avgFlow=0
resty        flow_n= 4 avgFlow=0
yarn         flow_n= 4 avgFlow=0.75
```

**Seven repos without the artifacts score exactly 0; the one repo with them is the only nonzero.**
This is the same mechanism `HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md` §2.5 diagnosed:
`scoreFlow()` returns 0 unconditionally when `flowArtifactsContainExpectedPath()` finds nothing,
and it reads two artifacts no current pipeline stage writes — `behavioral_paths` is a
never-implemented stage, and `CallGraphBuilderV2` writes `call_graph_v1.json` into a different
directory [prior].

**It is not a separate issue.** There is no ledger row for the `scoreFlow` null-instrument finding
itself, so rather than close #27 against a row that doesn't exist, **#27 is re-titled to become the
canonical row for that finding** — one row, one root cause.

---

# Part 3 — Gate/verification design gaps

## #12 — unnamed / anaphoric / ordering relation claims

**The program graph structurally cannot adjudicate an ordering claim** [source]. Its 14 edge types
— `contains`, `imports`, `calls`, `instantiates`, `reads`, `assigns`, `decorates`, `calls_method`,
`implements_interface`, `references`, `fallback_to`, `invoked_by_framework_route`,
`invoked_by_framework_lifespan` — encode *reachability*, never *sequence*. "A calls B" is
representable; "A runs after B" is not. The only ordering-shaped edge, `fallback_to`, is already
covered by gate check 5 (fallback-chain ordering).

So a graph-based ordering verifier isn't merely weakened by #52's 14-18% edge resolution — **it has
no data to verify against at all.** The data that *would* carry ordering is `behavioral_paths`'
per-path step sequence — the same never-built artifact as #27.

**Scoped approach, by claim shape:**

| Shape | Verifiable? | How |
|---|---|---|
| **Ordering** ("A runs after B") | **Not today.** Gated on `behavioral_paths` existing (same prerequisite as #27) | When both symbols appear in one path's ordered steps, compare indices. When either is absent: **cannot verify, never false** |
| **Unnamed relation** ("A delegates to B") | **Partially** | Resolve both symbols to graph nodes; a `calls`/`calls_method` edge supports it. A missing edge must yield **"cannot verify"**, not "false" — at 14-18% resolution, absence of an edge is weak evidence of absence of a call |
| **Anaphoric** ("it uses this instance") | **No** | Requires coreference resolution over prose — a model-capability question, not a graph one. Recommend explicitly out of scope |

**Design constraint, stated as the prompt required:** any verifier here must be **one-sided** — it
may *support* a claim on a found edge, but may only *downgrade to unverified* on a missing one,
never block. A block-on-missing-edge design would fail roughly five of every six real calls.

**Estimate:** the unnamed-relation half, one-sided, **~2-3 days** (symbol-pair extraction from
prose is the hard part; the graph lookup is trivial). The ordering half is **not estimable until
`behavioral_paths` exists**.

## #13 — "no coverage / evidence-sufficiency check": **MATERIALLY STALE — it exists**

**Gate check 6d is an evidence-sufficiency check, and it was built to close exactly this row**
[source, `answerGate.ts`, "6d. Evidence-sufficiency check"]. Its own comment cites the same audit
item the ledger does:

> The gap this closes (Codex audit, ROADMAP.md ~line 499): `gateStatus: pass` could co-occur with
> essentially no retrieved evidence, so a barely-grounded answer presented as a clean pass.

**And the design question the prompt asks me to answer — would blocking on near-zero
`coverageScore` catch the dead-code case without over-blocking? — has already been answered
empirically, in the same comment:**

> WHY NOT packet.coverageScore. It is matchedRequiredEvidence/requiredEvidence and is 0 whenever
> the plan enumerates no required evidence, which is most queries -- **measured across a real
> CraftConnect batch, 9 of 12 answers scored 0 and several of those were correct.** Gating on it
> would fire constantly on good answers.

So `coverageScore` is the wrong signal: a block on it would have fired on 9 of 12 real answers. 6d
instead uses **grounding volume** (`facts + items < THIN_GROUNDING_MIN_SOURCES = 3`), reuses the
threshold validated for the MCP evidence card so Chat and MCP agree, and downgrades `pass →
revise` with a caveat — never a block, because "the project has twice reverted checks for
over-blocking."

**What genuinely remains:**
1. **Volume is not relevance.** A question that retrieves 50 irrelevant items passes 6d cleanly.
   The dead-code case (§ `deadFileDetector`) is exactly this shape: plenty of evidence, from the
   wrong (dead) module.
2. The threshold of 3 was validated once against one CraftConnect batch [prior] and not since.

**Re-scoped:** not a redesign. The residual is a **relevance** check, not a sufficiency check —
and relevance is the hard retrieval problem `deadFileDetector` already failed to solve at
~38%/~13% precision [prior]. **Recommend status `Partial`, with the residual reframed as a
relevance problem and no estimate** — a naive attempt would re-run a precision experiment this
project has already lost.

## #14 — refusal UX inconsistency: **the graceful state exists; the inconsistency is in routing**

**The "graceful insufficient-evidence" third state the prompt asks me to scope already exists**
[source, `withheldAnswer.ts:44-47`]:

```ts
export function classifyWithholding(packet: EvidencePacket): WithholdingKind {
    const groundingVolume = packet.facts.length + packet.items.length;
    return groundingVolume < THIN_GROUNDING_MIN_SOURCES ? 'insufficient_evidence' : 'verification_failed';
}
```

and `renderWithheldAnswer` produces a specific, non-bald message for it: *"I don't have enough
evidence in this repository to answer that. Retrieval found no supporting evidence / only N
sources…"*.

**The actual root cause of the inconsistency:** `renderWithheldAnswer` is called **only on block
paths** — all four call sites (`queryDispatcher.ts:554, :995, :1129, :1223`) are inside `outcome
=== 'block'` branches [live, grep]. So the *same underlying condition* — thin evidence — produces
two different presentations depending on an unrelated factor:

| What happened | Outcome | What the user sees |
|---|---|---|
| Thin evidence **and** a surface check fired (fabricated number/quote/fence) | `block` | The graceful *"I don't have enough evidence…"* message |
| Thin evidence, **no** surface check fired | `revise` (via 6d) | A caveat prefix, then **the answer is still delivered** |

That is exactly the ledger's "sometimes a bald refusal, sometimes a vague ungrounded pass" — and it
is not a missing state, it is two states reached by a coincidence of which checks fired.

**Scoped fix — no new outcome type needed.** The outcome model `pass | revise | block` is
sufficient. What's missing is a rule for **thin evidence with no verifiable content**: when 6d
fires *and* the answer carries no verified artifact (zero `supported_claims`), route to the existing
insufficient-evidence render instead of delivering a caveated answer. Answers that are thin but
*do* carry verified content keep today's `revise` + caveat.

**Risk named:** this converts some currently-delivered answers into withholdings, which is the
over-blocking direction this project has reverted twice. It must be validated against a recorded
batch — how many currently-`revise` answers have zero supported claims, and how many of those were
actually correct — before shipping. **Estimate ~1 day** including that validation; **not ready to
build** until the validation says the conversion rate is acceptable.

---

# Ready to build — no further investigation needed

| # | What | Estimate |
|---|---|---|
| **#26** | `explainSelection` emits a telemetry snapshot via `telemetrySink`, with a contract-validation test | ~0.5 day |
| **#24** (reframed) | The 7 named `JEST_EXCLUDED` failures — 5 schema-drift fixtures (overlaps #53), 1 mock defect; the 7th (`knowledgeHotspot` worker crash) needs a 30-minute re-check first, since its subject changed on 2026-09-13 | ~1.5-2.5 days |

Not ready: **#12** (ordering half blocked on `behavioral_paths`), **#13** (residual is a relevance
problem with a known-failed precedent), **#14** (needs a conversion-rate validation first).

---

# Honest coverage statement

Parts 7 and 3 got real, non-shallow treatment: six items, all root-caused or scoped against source,
with live reproduction wherever behaviour rather than code was the question (#24's two jest runs
and lane dry-run, #26's recorded-run analysis, #27's artifact check).

**Parts 5, 6 and 8 were not started** — #15, #18, #16, #4 remain exactly as the prior pass left
them.

**One methodological note for whoever continues:** every row examined this pass turned out to be
answered, in whole or in part, by something already in the repository. Before scoping any
remaining item, grep the source for the item's own keywords — a comment block, an existing check, a
runner exclusion — before designing anything.
