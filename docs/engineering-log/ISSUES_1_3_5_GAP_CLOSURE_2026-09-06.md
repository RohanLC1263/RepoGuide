# Issues #1, #3, #5: closing the named gaps from the prior investigation

**Date:** 2026-09-06
**Scope:** Each of #1, #3, #5 had one specific, named reason it wasn't fix-ready in
`ISSUES_1_3_7_INVESTIGATION_2026-09-06.md` / `ALL_8_ISSUES_EVIDENCE_2026-09-06.md`. This pass
closes exactly those gaps with real evidence — it does not redo the general investigation.
**No fixes are shipped in this pass.** All three remain prototypes/designs; every production-file
change made while investigating (#1 Gap B) was reverted and confirmed via `git diff` before this
report was written.

---

## 1. Shape classifier false-positive rate + pre-rerank-rank plumbing

### Gap A: real false-positive rate on a larger, adversarially-targeted sample

The prior test scored 8/9 on hand-picked passages; the one miss was an indented comment block
misclassified as code, but n=9 (n=1 miss) proves nothing about the real rate. This pass
mechanically extracted candidates — not hand-picked — from CraftConnect (`app/`, `.py`), axios
(`lib/`, `.js`), and RepoGuide's own source (`src/`, `.ts`):

- **Prose/comment candidates**: consecutive indented comment-syntax lines (`#`, `//`, `*`/`/*`)
  sharing identical leading whitespace, plus genuine Python docstrings (verified to be the first
  statement of a `def`/`class` body — see bug note below). This is exactly the failure shape
  named in the prior report: consistent indentation, no real code tokens.
- **Code candidates**: consecutive indented real-statement lines (excluding comment/docstring
  lines) sharing identical leading whitespace, same depth as the prose samples.

**Extraction bug caught before trusting any result**: an early version matched any
`"""..."""` pair as a docstring, which wrongly labeled `cursor.execute("""SELECT ...""")`-style
multi-line SQL strings as "prose" ground truth (confirmed by reading `sqlite_community.py` and
`interview_db.py` directly — those triple-quoted blocks are SQL, not docstrings). Fixed by
requiring the preceding non-blank line to be a `def`/`class` header before treating a
triple-quoted block as a docstring. Mentioned because it's the same "verify before trusting"
standard applied to the classifier itself.

**Population found**: 1,374 real prose/comment candidates, 18,124 real code candidates, across
all three codebases.

**Results, n=30/30 adversarial spot-check** (`shapeScore` = the original, n=9-validated
heuristic; `shapeScoreV2` = the refinement below):

| | recall (code) | false-positive rate (prose→code) | precision (code) | accuracy |
|---|---|---|---|---|
| v1 (original) | 1.000 | **0.800** | 0.556 | 0.600 |
| v2 (refined) | 1.000 | **0.100** | 0.909 | 0.950 |

**Full-scale confirmation** (all 1,374 prose candidates, 3,000 of 18,124 code candidates,
deterministically spread across files so no one file dominates the sample):

| | recall (code) | false-positive rate | precision (code) |
|---|---|---|---|
| v1 (original) | 0.995 | **0.808** | 0.729 |
| v2 (refined) | 0.995 | **0.066** | 0.970 |

**The original heuristic's false-positive rate is materially bad at real scale** — 80%+ of real
indented comment/docstring blocks misclassify as code, not the 1-in-9 fluke the small sample
suggested. Root cause, read directly from the false positives: `indented * 3` dominates the
score, and a comment block living inside an indented function body gets that credit for free
regardless of its content.

**Refinement tested against the same sample** (multiple corroborating signals, per the task's own
suggested direction, not just reweighting one term):
1. Count comment-syntax lines (`#`, `//`, `*`, `/*`, including a bare `*/` closer — an earlier
   cut of this refinement excluded the closer via an overly clever negative lookahead, which
   left 2-line JSDoc blocks under-credited; fixed and re-tested, dropping FP rate from 0.267 to
   0.100 on the spot-check).
2. Exclude comment-syntax lines from the indentation ratio entirely — a comment's indentation
   reflects the code around it, not its own content.
3. Add `commentDensity * 4` as a distinct prose signal alongside sentence-ending punctuation.

**Residual failure mode, disclosed honestly**: the 3 remaining false positives at the sampled
scale are all Python **docstring body content with no comment-syntax markers at all** (terse
parameter lists, JSON schema examples) — text that has neither comment syntax nor real sentence
punctuation. No signal this heuristic family uses can see these; a real fix would need a
different signal entirely (e.g., "was this text extracted from inside a docstring span" as
external metadata, which defeats the point of a content-only classifier, or an LLM-based check).

**Verdict on Gap A: materially improved and now trustworthy enough to use as a gate** (6.6%
FP / 97% precision at full scale, no code-recall regression), **with one disclosed residual
failure mode** (vocabulary-free docstring bodies) that a future pass should either accept as a
known miss or address with a different technique.

### Gap B: sourcing pre-rerank rank in production

The named gap was: no clean single pre-rerank *score* threshold exists across the sources
feeding reranking (RRF ~0.001–0.01, `LogicalUnitBm25Store`'s coarse 0.9/0.7/0.6, `FactStore`'s
fixed 0.95) — but raw per-channel **rank** was identified as the clean, comparable signal
instead, if it could be sourced.

**Traced the real path a `hybrid_chunk` item takes to the reranker** (this pipeline is
`RetrievalOrchestrator` → `HybridRetrievalProvider.retrieve()` → `HybridRetrievalFusion
.retrieveContext()`, converted to `EvidenceItem`s by `assemblyToEvidenceItems()` in
[hybridRetrievalProvider.ts](../../src/query/hybridRetrievalProvider.ts), which land in
`evidencePacketBuilder.ts`'s `itemsMap` and from there into `rerankedItems` — confirmed by
reading the actual call chain, not assumed). The **fused** (post-RRF) rank already flows through
today as `provenance.metadata.rank`. The **pre-fusion per-channel** rank (BM25 rank, vector
rank) did not.

**Prototyped the passthrough directly in `hybridRetrievalFusion.ts`** (diff saved, not shipped):
`bm25Results`/`vectorResults` are already ranked (`idx + 1`) right where RRF's `addScore()`
consumes them — the rank data already exists in scope, it just wasn't being kept.

**One real design correction found while prototyping**: attaching `__bm25Rank`/`__vectorRank`
directly onto each array's chunk object doesn't work for a chunk found by *both* channels — BM25
and vector results are resolved from two separate store calls, so the same chunk id exists as two
different object instances, and `combinedScores` keeps only whichever instance's channel ran
`addScore()` first. The fix: build a `Map<chunkId, {bm25Rank?, vectorRank?}>` keyed by id (not by
object identity) before scoring, then attach the merged result onto whichever chunk object
survives into `topChunks`. This is the same `(chunk as any).__x` passthrough-metadata pattern
this file already uses for `__preFusionScore`/`__symbolScore`/`__seedFileScore`.

**Verified safe**: compiles clean (`npm run compile`), and the **full node test suite passes
unchanged (804/804)**, including the two suites most likely to catch a regression
(`hybridRetrievalFusion.bm25Keyword.test.ts`, `hybridRetrievalGapPropagation.test.ts`). The
change is purely additive (new optional fields on `provenance.metadata`; `combinedScores`,
sort order, and scoring math are all untouched). Reverted after verification;
`git diff -- src/query/hybridRetrievalFusion.ts src/query/hybridRetrievalProvider.ts` is empty.

**Verdict on Gap B: viable, cheap, and safe — the direct passthrough option works**, no need to
fall back to re-deriving an approximate rank at rerank time. Only covers `hybrid_chunk`-sourced
items, not `LogicalUnitBm25Store`-sourced or graph-expansion items reaching the reranker through
other providers — extending those would need the same treatment per-provider, not solved by this
one change.

### Overall verdict for #1

**Both gaps land clean. Fix-ready with real evidence**, with two disclosed residual items to
carry into implementation: the docstring-body blind spot (Gap A) and the fact that pre-fusion
rank passthrough only covers the `hybrid_retrieval` provider, not every provider that can feed
the reranker (Gap B).

---

## 3. Structural "reachable from entry point/startup" signal

**The task's own scoping question, answered first, with real data**: is "this symbol is called
from application startup/lifespan" already derivable from data RepoGuide already builds, or does
it need new extraction work?

**Checked `ProgramGraphStore.getDependents()`** (the real, MCP-wired dependency-lookup API)
directly against CraftConnect's real, on-disk program graph (2,548 nodes, loaded from
`.repoguide/graph/graph.json`):

```
getDependents("lifespan"):
  callers: []  readers: []  importers: []  instantiators: []  fallbackConsumers: []
  confidence: LOW
```

`lifespan` is the exact motivating case from issue #3's own report. Read directly from
`graph.json` to rule out a lookup bug (not just an empty API result): the node
`app/main.py::lifespan::function::58` exists in the graph, correctly resolved — but its **only**
inbound edge, of any type, is the routine `contains` edge from its own file
(`file::app/main.py`). Zero `calls`/`reads`/`imports`/`instantiates` edges point at it from
anywhere.

**This is not limited to the ambiguous `lifespan` case.** As a control, checked
`start_mission` — a definitely-real, decorated FastAPI route handler
(`@app.post("/api/mission", ...)`) that the framework definitely does invoke on every matching
request. Same result: the node `app/main.py::start_mission::function::219` exists, and its only
inbound edge is also the same `contains` edge from its file. **Zero edges represent "the
framework invokes this handler."**

**Why**: the graph builder extracts edges from literal, static call-expression sites in source
(`foo()`). Neither FastAPI's route dispatch (`@app.post(...)` decorating a handler, then the
framework calling it internally when a request matches) nor its lifespan registration
(`FastAPI(lifespan=lifespan)` — passing a function *as a value*, not calling it) produces a
literal call-expression AST node anywhere in the visible source. There is no source-level "call
site" for the graph builder to find, by design of how these frameworks work.

**Half of the classification work already exists, unused, but doesn't cover the motivating
case**: `src/comprehension/entryPointDetector.ts` (420 lines, a fully-built
`EntryPointDetector` class) already has decorator-pattern matching that would correctly identify
`start_mission` as an `http_route` entry point (its regex matches `app.post`/`app.get`/etc.) —
**but this class is never instantiated anywhere in the codebase** (`grep -rn "new
EntryPointDetector" src/` returns nothing, despite being imported by `comprehensionEngine.ts`) —
a newly-discovered orphaned class, and a real blind spot in this session's prior BFS-based
orphan-census methodology (which checked import-reachability, not instantiation). Even if wired
up, its decorator-based detection would **not** catch the `lifespan` case at all: `lifespan` is
decorated with `@asynccontextmanager`, not a route or `.command` decorator — the actual "this is
a startup hook" signal is the `FastAPI(lifespan=lifespan)` keyword-argument pattern at app
instantiation, a different kind of pattern (argument-passing, not decoration) that neither the
graph builder nor `EntryPointDetector` currently looks for.

**Verdict for #3: this is the "legitimate, useful finding even without a working prototype" the
task explicitly anticipated.** "Reachable from entry point/startup" is **not** cheaply derivable
from data RepoGuide already builds — confirmed with real inbound-edge data for both the
ambiguous case and a clean control case, not inferred from the `lifespan` case alone. Building it
would require genuinely new extraction work in at least two parts: (1) recognizing
framework-registration patterns (route decorators, `lifespan=`/callback keyword arguments) as a
new synthesized edge type in the graph builder — a scoped but real addition, since
`EntryPointDetector`'s existing decorator-pattern code covers the easier half (route decorators)
already; and (2) extending that recognition to argument-passing registration patterns like
`lifespan=`, which nothing in the codebase currently attempts. No boost-mechanism prototype was
built, since building one would boost a signal this pass confirmed does not exist yet — doing so
would be prototyping against data that isn't there.

---

## 5. Contradiction-detection heuristic: recall and false-positive rate across real cases

The existing heuristic (docstring/comment numbered-list order vs. same-file
`.append()`/`.extend()` order, already fixed twice) had exactly one validated real case
(`llm_router.py`). Mined CraftConnect and axios for more real occurrences of the same shape.

**axios: zero candidates found.** Searched `lib/` for any numbered list (`1.`, `2.`, ...) inside
a `//` or `/* */` comment, in any file — none exist anywhere in axios's source. This is an
honest, disclosed null result for one of the two named repos, not a shortfall in search effort:
axios's comment style simply doesn't use this shape.

**CraftConnect: 6 new real candidates found** (files containing both a numbered
docstring/comment list and `.append()`/`.extend()` calls in the same file) — plus the original
`llm_router.py` case, 7 total:

| # | File | Real relationship (read directly, not assumed) | Heuristic verdict |
|---|---|---|---|
| 1 | `llm_backends/llm_router.py` (original) | Genuine contradiction: docstring order `gemini,groq,ollama,mock`; code builds `groq,gemini,ollama,mock` (plus `nova2`, unlisted) | **Correctly FLAGGED** (true positive) |
| 2 | `agents/output_validator.py` | Genuine **agreement**: 5-step docstring, code runs all 5 checks in the exact stated order (step 3 phrased "named entity" in the docstring, "ungrounded entities" in the code's error string — same check, different words) | **Wrongly FLAGGED** (false positive — driven entirely by the set-mismatch signal missing the synonym, not a real order disagreement) |
| 3 | `agents/rag_retrieval_engine.py` | Mixed: genuine primary→secondary→tertiary cascade order is followed in code exactly as documented; code also has a real 4th "fuzzy fallback" stage the docstring never mentions (a legitimate omission) — but the mechanism's own set-mismatch flag actually fired because "secondary" isn't literally in the code (the variable is `alt_results`), not because it detected the fuzzy stage | **Flagged, but for a partly wrong reason** — right verdict, unreliable mechanism |
| 4 | `agents/market_agent.py` | Numbered list is business rules/invariants, not a construction order — no real correspondence to the file's `.append()` calls | **Correctly silent** (&lt;2 common entities, true negative) |
| 5 | `agents/prompt_templates.py` | Numbered list describes prompt structure/rules — no vocabulary overlap with the paragraph-building `.append()` calls | **Correctly silent** (true negative) |
| 6 | `agents/mission_orchestrator.backup.py` | Numbered list is high-level responsibilities — no overlap with the `audit_steps`/`created_artifacts` trace | **Correctly silent** (true negative) |
| 7 | `agents/listing_content_assistant.py` | Numbered list is cultural-sensitivity prose guidance — no overlap with the unrelated `constraint_lines` (colors/shapes/style) | **Correctly silent** (true negative) |

**A new, real bug was found and fixed while re-testing against the known case (case 1), the same
way the original two bugs were found** — disclosed honestly rather than only showing the final
clean pass: the first cut of this reconstruction returned **NO_FLAG** for `llm_router.py`,
contradicting the already-confirmed ground truth. Root cause: when several entities are matched
inside the *same* `.extend([...])` call (the real case here — all four backend names are
arguments to one `extend`), an order derived only from "which call" ties on that call's single
line number, and a stable sort's tie-break silently fell back to prose order — mechanically
guaranteeing "orders agree" whenever multiple matched entities came from one call, which is
exactly backwards for a contradiction detector (it hides disagreements instead of surfacing
them). Fixed by also ordering ties by each entity's character offset *within* the matched call's
argument text, not just which call it came from. Re-tested against case 1 after the fix: correctly
flags again, matching the original validated result exactly (order `gemini,groq,ollama,mock` vs
`groq,gemini,ollama,mock`).

**One more honest methodological limitation surfaced by this exercise**: the original
`llm_router.py` validation used a hand-supplied `KNOWN_ENTITIES` vocabulary (all 5 backend names,
including `nova2`, which never appears in the numbered docstring text at all — only in
surrounding prose). This pass's per-case entity vocabulary is derived only from each file's own
numbered-list items (the only source available without hand-curation per file), which is
narrower — re-running case 1 this way reproduces the order-mismatch finding exactly, but does
**not** reproduce the original's `nova2` set-mismatch signal, because `nova2` was never a
numbered item to begin with. This means the set-mismatch signal specifically depends on how an
implementation would source its entity vocabulary in production — a real, unresolved design
question this pass did not have a clean answer for, separate from the order-comparison logic
itself (which reproduced correctly).

**Recall and false-positive rate, read honestly across all 7 real cases**:
- **1/1 genuine contradictions correctly flagged** (100% recall on the only confirmed
  true-positive case available).
- **Of the 2 cases with a genuine, real step-by-step correspondence to evaluate (cases 2, 3): 1
  clean false positive and 1 flagged-for-a-partly-wrong-reason** — i.e., 0 of 2 genuinely-agreeing
  real cases came back clean. Both failures trace to the same root cause: literal
  vocabulary/substring matching cannot see that "named entity validation" and "ungrounded
  entities" describe the same check, or that `alt_results` implements "the secondary filter."
- **4/4 correctly silent** on numbered lists with no real relationship to the file's
  append/extend calls — the heuristic does not hallucinate correspondences that aren't there.

### Verdict for #5

**Not ready to build.** The heuristic correctly catches the one known real contradiction and
correctly ignores four unrelated numbered lists, but **it produced a wrong or unreliable signal
on both new cases where a genuine step-by-step correspondence actually existed** — a 0-for-2
record on exactly the population (genuinely-related lists, phrased differently) the original
report named as the untested risk. This is a small sample (7 cases, all from one repository, since
axios had none of this shape), but it's the realistic population this feature would actually see
in practice, and the failure mode is systematic (literal vocabulary matching, not phrasing- or
file-specific noise) rather than a fluke. **Named next step**: before this could be trusted, the
set-mismatch/order-mismatch signals need either a synonym-tolerant matching step or a
confidence-gating rule that only fires when the vocabulary overlap between prose and code is
itself strong (e.g., require an exact- or near-exact string match, not just substring
containment) — and the entity-vocabulary-sourcing question above needs a real answer before the
set-mismatch signal specifically can be trusted at all.

---

## Summary

| Issue | Verdict this pass | Named next step if not fix-ready |
|---|---|---|
| #1 Gap A (classifier FP rate) | **Fix-ready** — 6.6% FP / 97% precision at full scale (n=1,374 prose, n=3,000 code), refinement tested and validated | Residual: docstring-body-only content with no comment syntax still misclassifies (disclosed, not fixed) |
| #1 Gap B (rank plumbing) | **Fix-ready** — prototyped, compiles clean, 804/804 tests pass, reverted | Only covers the `hybrid_retrieval` provider; other providers feeding the reranker need the same treatment separately |
| #1 overall | **Fix-ready with real evidence** | — |
| #3 (structural entry-point signal) | **Not derivable from existing data — confirmed, not assumed** | Needs new graph-builder extraction: framework route-decorator edges + `lifespan=`-style callback-argument edges, neither of which exist today |
| #5 (contradiction detection) | **Not ready to build** | Needs synonym-tolerant or confidence-gated matching before the set/order-mismatch signals can be trusted; 0/2 genuinely-agreeing real cases came back clean |

**No fixes were shipped in this pass.** `git diff` on every production file touched while
investigating (`src/query/hybridRetrievalFusion.ts`, `src/query/hybridRetrievalProvider.ts`) is
empty, confirmed after the full test suite passed against the prototype and before this report
was written.
