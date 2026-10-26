# Evidence for a permanent fix: quantifying the two CraftConnect failure mechanisms

Companion to `CRAFTCONNECT_FAILURE_ROOT_CAUSE_REPORT_2026-09-06.md`, which established two
distinct mechanisms from 2 examples each. This pass is pure evidence-gathering — **no fixes
applied** — to quantify each mechanism precisely enough to design a fix from. One diagnostic
instrumentation block was added to `src/prompts/evidencePrompt.ts` (an env-var-gated score
dump), used to gather the numbers below, and **fully reverted** afterward (`git diff` on that
file is empty as of this report).

## The pipeline has two separate cuts, not one — this matters for both tracks

Before the per-track findings: tracing the real call chain revealed a **two-stage** retrieval
pipeline neither prior report distinguished explicitly.

- **Stage 1 — fusion, in `hybridRetrievalFusion.ts`.** `searchBm25`/`searchVector` pull up to
  50 (+15 keyword-supplemental) BM25 hits and 15 vector hits from the raw `Bm25Store`/
  `LanceStore` chunk indexes. These are combined into `combinedScores` (BM25/Vector/PageRank,
  weighted per the routed strategy) and then cut by `trimToTokenBudget(..., targetChunks, ...)`
  down to a strategy-defined `maxChunks`/`minChunks` **or less, if the token budget binds
  first** — confirmed live: `flow_tracing` declares `{min: 20, max: 50}`
  (`strategyRouter.ts:25`), yet the real logs for both CraftConnect and axios showed
  **"Fused down to 11-13 chunks,"** well under even the 20-chunk floor, meaning the token
  budget inside this trim — not the chunk-count cap — is what actually binds. This stage's
  survivors become `retrievalResult.items`.
- **Stage 2 — packing, in `evidencePacketBuilder.ts` + `evidencePrompt.ts`.** Stage 1's
  survivors are merged with a **separate** `LogicalUnitBm25Store.search(bm25Query, 10, ...)`
  call (`evidencePacketBuilder.ts:299`, `maxResults` hardcoded to **10**, query built from
  `symbolHints + normalizedQuery + phrases` — not the raw question) and `FactStore` expansions,
  then everything is ranked by `blendedScore = item.score + 0.75 * lexicalRelevance(item,
  questionTerms)` (`evidencePrompt.ts:234-236`) and packed greedily into the char budget
  (`formatPacket`, `evidencePrompt.ts:367+`).

**Track A's two known failures are Stage 2 losses** (the target survives Stage 1, is present
in the merged pool, and loses the packing sort). **Track B's two known failures are Stage 1
losses** (the target never appears anywhere in the log — not in the fusion trace, not in the
merged pool, not in packing) — confirmed by grepping the full raw log for both symbol names
(`verify_ownership`, `validate_gemini_config`): zero hits, versus dozens of hits for anything
that did survive. This split is real and load-bearing: a fix at Stage 2 (packing/ranking)
cannot help a Stage 1 loss, and vice versa — exactly the risk the task asked to guard against.

---

## Track A — packing/ranking drop

### The two known cases, with real numbers (not "0.9")

**Case 1 — `llm_router.py` fallback chain.** Both the stale docstring and the real logic
survive Stage 1 and reach the packing pool (68 total items). Real blended-score ranking:

| rank | item | raw `score` | `lexRel` | `blended` |
|---|---|---|---|---|
| 2 | `LLMRouter::class::47` (stale docstring) | 0.950 | 6.1 | **5.52** |
| 5 | `generate_with_fallback::method::233` | 0.425 | 6.0 | 4.93 |
| 19 | **`get_backend::method::135` (the real fallback_order logic)** | 0.784 | 3.7 | **3.56** |

`items: 12 packed` for this question — the target at rank 19 is **7 ranks below the packing
cutoff**, confirmed dropped by direct extraction of the actual packed context IDs (absent from
`llm_router.py`'s packed items: only the docstring, two `generate_with_fallback` chunks, an
import block, and a symbol-index stub survived). **The raw retrieval/rerank score itself
already favors the wrong chunk** (0.950 vs 0.784) — `lexicalRelevance` widens an existing gap,
it doesn't create it from a level playing field.

**Case 2 — `/api/mission` endpoint.** 186 items in the pool. Real ranking:

| rank | item | raw `score` | `lexRel` | `blended` |
|---|---|---|---|---|
| 2 | `list_missions` (`/api/missions`, wrong route) | 0.941 | 6.3 | 5.67 |
| 11 | `get_mission_status` (another wrong route) | **1.000** | 5.0 | 4.75 |
| 12 | **`start_mission` (`app/main.py`, the real `POST /api/mission` handler)** | **0.982** | 5.0 | **4.73** |

`items: 12 packed` — the target at rank 12 misses the cutoff **by exactly one position**,
confirmed dropped by the same direct extraction. Unlike Case 1, `start_mission`'s raw score
(0.982, second-highest of all 186 items) is essentially correct — **the reranker got this one
right; only the packing formula's term-density term pushed it out**, by the narrowest possible
margin.

**These two "same-mechanism" cases are mechanistically different in a way that matters for a
fix:** Case 1's underlying rerank score is already wrong (a reranker/relevance problem);
Case 2's is already right and only loses to `lexicalRelevance`'s 0.75 weight (a pure
packing-formula problem). A packing-formula fix alone would resolve Case 2 but not Case 1.

### 8 new samples — quantifying the base rate

Constructed against other prefix-collision route families (`/api/interview/*`, 6 routes;
`/api/conversation/*`, 4 routes) and a genuine same-symbol-many-files case (`generate()`,
defined in 6 different `llm_backends/*.py` files), run once each (the underlying pipeline was
already established as deterministic on a clean run by the prior report's 3x reruns).

| sample | target rank | items packed | outcome |
|---|---|---|---|
| `submit_answer` (interview) | 19 of 190 | 14 | **DROPPED** — raw score 1.0, lexRel only 2.6; cutoff item is an unrelated frontend tutorial-steps constant with lexRel 3.8 |
| `complete_interview` (interview) | 13 of 80 | 13 | **exact tie at the cutoff** — survives, but by zero margin |
| `get_current_question` (interview) | 2 of 73 | 14 | packed cleanly |
| `understand_message` (conversation) | 1 of 225 | 18 | packed cleanly |
| `reply_message` (conversation) | 4 of 204 | 16 | packed cleanly |
| `GeminiBackend.generate` | 2 of 244 | 11 | packed cleanly |
| `GroqBackend.generate` | 4 of 238 | 13 | packed cleanly |
| `get_stt_status` (interview) | 1 of 225 | 14 | packed cleanly |

**6 of 8 clean, 1 of 8 a clear drop, 1 of 8 a zero-margin survival.** Base rate for this
question shape (prefix-collision route families, same-symbol-many-files), on a clean run: a
**confirmed 12.5% packing-drop rate**, with another 12.5% one packing-formula tweak away from
flipping either direction. The confirmed drop (`submit_answer`) reproduces Case 2's exact
shape: raw score 1.0 (essentially perfect), lost purely to `lexicalRelevance` term-density.

### axios comparison — the Stage-1 fusion cut is repo-general; Stage-2 outcomes are data-dependent

Real axios run, same instrumentation: `flow_tracing` strategy, **"Fused down to 11-13
chunks"** from 73-90 raw BM25+vector hits — the same magnitude cut as CraftConnect, on a
completely different codebase. **This confirms Stage 1's aggressive trim is a general
pipeline characteristic, not a CraftConnect-specific artifact.** The one axios question aimed
at a same-symbol-many-files case (`fetch.js`'s default-exported adapter, competing against
`xhr.js`/`http.js`'s own default exports) answered about `getFetch` — a real helper `fetch.js`
itself calls, not cleanly wrong the way the CraftConnect cases were, and flagged
"may be incomplete." Read plainly: axios shows the same mechanism can fire, but this single
sample is too ambiguous to count as a clean second confirmation — Track A's failure rate looks
CraftConnect-adjacent, not obviously worse there, but this is one repo-comparison data point,
not a survey.

### Candidate rule tested offline (not shipped): reducing `lexicalRelevance`'s weight

Re-sorted the **same already-logged** `(score, lexRel)` pairs with the shipped formula's
weight (0.75) replaced by a candidate weight of **0.1**, and re-ran the itemsPacked-cutoff
check — no code changed, just re-arithmetic on real numbers already captured above.

| case | rank @ 0.75 (shipped) | rank @ 0.1 (candidate) | items packed | outcome @ 0.1 |
|---|---|---|---|---|
| `get_backend` (Case 1) | 19 | 6 | 12 | **would survive** |
| `start_mission` (Case 2) | 12 | 5 | 12 | **would survive** |
| `submit_answer` (new) | 19 | 1 | 14 | **would survive** |
| `complete_interview` (new) | 13 (tie) | 7 | 13 | **would survive, more safely** |

All 4 failing/borderline cases would survive at weight 0.1. Checked the other direction too —
re-ran the same re-sort for all **6 currently-successful** new samples: **all 6 remain
packed** at weight 0.1 (no case flips from correct to dropped). Eviction lists at every cutoff
were inspected directly, not just counted: everything evicted across all 10 cases is
low-value content — frontend tutorial/i18n string constants (`STEPS`, `englishTranslations`),
near-duplicate `flow_context`/branch sub-chunks of a function whose main chunk is *already*
packed, unrelated agent classes, and duplicate hybrid-annotation chunks. Nothing evicted
looked, on inspection, like it would itself be the decisive answer to some other real question
— **with one caveat found by testing across questions, not just within one**: lowering the
weight for `a8_stt_status`'s own ranking would evict `submit_answer`'s chunk from *that*
question's packed set (a chunk that happens to also get retrieved there) — harmless to
`a8`'s own correctness in this sample (its actual target, `get_stt_status`, stays at rank 1
either way), but a reminder that this formula's ranking is shared, global, and any reweighting
has to be validated across many questions, not just the ones it's meant to fix.

**Track A verdict: fix-ready for Case 2 and its shape (a formula reweight, evidenced above,
with real churn inspected and no regression found in this sample); NOT fix-ready for Case 1's
shape**, because Case 1's underlying rerank score is already wrong — even a perfect packing
formula would keep a correctly-scored decisive chunk from being *outranked*, but Case 1's
decisive chunk isn't correctly scored to begin with, so packing it alongside the docstring
(which the weight-0.1 test shows is achievable) only creates the *precondition* for a correct
answer, not the answer itself: **RepoGuide has no mechanism that would make the model prefer
the newly-co-present correct chunk over the docstring it already favored** (confirmed absent
in the prior report — no evidence-vs-evidence contradiction check exists anywhere in `src/`).
Closing Case 1 fully needs two things, not one: this packing fix, *and* progress on the
separately-tracked, harder problem the prior report scoped to `LIMITATIONS.md` §1.3.

**Concrete fix directions for Case 2's shape, with trade-offs, for a future implementation
prompt:**
1. **Lower `blendedScore`'s lexRel weight** (0.75 → ~0.1-0.2, informed by the test above).
   Trade-off: this formula is used everywhere `blendedScore` ranks facts and items (not a
   narrow change) — the a8/submit_answer interaction shows cross-question effects are real,
   so this needs validation on a broader golden set before shipping, not just the 10 cases
   here.
2. **A narrower, targeted rule**: keep the 0.75 weight but add a tie-breaking or floor rule
   specifically for items whose raw `score` already exceeds some high threshold (e.g. > 0.95,
   which both `start_mission` and `submit_answer` clear) — guarantee such items a packing slot
   regardless of lexRel. Trade-off: narrower blast radius than a global reweight, but more
   code paths/edge cases to maintain, and doesn't help Case 1 (whose raw score does *not*
   clear a high threshold).

---

## Track B — retrieval miss (never becomes a candidate)

### The two known cases, with real scores

Probed `Bm25Store`/`LanceStore` directly (the same stores and same call shape
`hybridRetrievalFusion.ts` actually uses — `bm25Store.search(question, 50)`,
`embedText` + `lanceStore.queryByVector(vector, 15)`, confirmed by reading the real call sites)
against the real CraftConnect index, real question text, full ranked output (not top-K):

| case | BM25 rank (of ~1800) | BM25 score | Vector rank (of ~1800) | Vector distance |
|---|---|---|---|---|
| `verify_ownership` (mission ownership) | 30 | 689.2 | **4** | 0.341 |
| `validate_gemini_config`/`lifespan` (boot env vars) | **not found in any hit** | — | **not found in top 2000** | — |

**This resolves the task's own question precisely, and the answer is not what the framing
implied:** for the mission-ownership case, BM25 rank 30 is *within* the real pipeline's own
`topK=50`, and vector rank 4 is comfortably within `topK=15` — **individually, both channels
would have surfaced this chunk.** It is not a BM25 term-overlap failure or an embedding-
similarity failure in the sense of "the score is too low" — confirmed directly by reading the
matched chunk's content (verbatim `def verify_ownership(...)`, not a false-positive
substring match). The real cause is **Stage 1's fusion trim**: real logs show
`BM25 found 81 chunks, Vector found 15 chunks... Fused down to 11 chunks` for this exact
question — a combined BM25+Vector+PageRank-weighted score (strategy `flow_tracing`, weights
BM25=0.2/Vector=0.3/PageRank=0.6) cuts ~96 raw candidates down to 11 survivors, and a
per-channel rank of 30/4 is not competitive under *that* combined, PageRank-heavy scoring —
PageRank weighted at 0.6 here means a chunk's importance in the **import/call graph**, not its
question-relevance, dominates the combined score, and `verify_ownership` (a small,
leaf-level auth-check function) plausibly has low graph centrality regardless of how well it
matches the question lexically or semantically. This is a materially different, more specific
diagnosis than "retrieval never found it": **retrieval found it in both channels; a
PageRank-heavy fusion weighting for this strategy is what discarded it.**

The `validate_gemini_config`/`lifespan` case is the more severe of the two: absent from BM25
even at 1746 raw hits, absent from vector even at the full 1802-chunk table — genuinely never
found by either channel at all, before fusion is even relevant. One nuance worth recording
plainly: a `lifespan` *fact* (a bare structural symbol-index entry, `score=0.95, lexRel=0`,
no bearing on the actual try/except content) does reach the packet via `FactStore`, but this
is not the contradicting evidence the question needed — it is a name-only signal.

### Characterizing the vocabulary gap directly

For `validate_gemini_config`: the question ("what environment variables... need to boot...")
shares almost no literal vocabulary with the function itself (`validate_gemini_config`,
`lifespan`, `_GEMINI_KEY`) or its one-line docstring ("Validates Gemini configuration"). The
one lexical bridge that exists — "GEMINI_API_KEY" — actually points *away* from the right
answer, toward `scripts/list_gemini_models.py`, which uses that literal string and does
genuinely `raise` on it. **This is a real vocabulary gap, not a mechanical bug**: the
try/except in `lifespan()` doesn't itself mention any environment variable name — it wraps a
function call and logs a generic warning — so no phrasing of the natural question would
literally match it; a developer would need to already know to look at `lifespan()` specifically.

For `verify_ownership`: weaker gap than expected. The question ("mission exists on disk but
isn't in the database") shares real, meaningful terms with the function's own docstring
("Verify that the current user owns the mission") and inline comments ("Legacy/Migration
case", "RESET_DB") — enough that both BM25 and vector found it at usable ranks. **The
"CraftConnect surprise" here is that the vocabulary gap is NOT the operative cause for this
case** — the gap hypothesis holds for the boot-env-vars question but does not hold for the
mission-ownership question, whose real cause is the PageRank-weighted fusion cut above.
Conflating the two as "the same polysemy problem" (as one might from presence/absence alone)
would have pointed a fix at the wrong mechanism for half of Track B.

### 8 new samples — quantifying the base rate

Comment-documented edge cases across 8 different files, same direct-probe method (real BM25/
vector search, full ranking, no LLM calls):

| sample | BM25 rank | within topK=50? | Vector rank | within topK=15? |
|---|---|---|---|---|
| Gemini vision fall-through | 13 | yes | 3 | yes |
| Mentor pricing fallback | 204 | no | 4 | yes |
| TTS fallback | 22 | yes | 23 | no |
| Trend-data fallback | 91 | no | **1** | yes |
| PDF font fallback | **not found** | no | **not found** | no |
| Auth "needs_review" | 27 | yes | 2 | yes |
| Story-already-valid | 8 | yes | 18 | no |
| Supabase URL typo | **1** | yes | **1** | yes |

**6 of 8 cleared at least one channel's real topK; 2 of 8 (mentor pricing, PDF fonts) did
not clear BM25, and PDF fonts cleared neither channel** — a second genuine "never found by
either channel" case, same shape as the boot-env-vars question, and for the same underlying
reason on inspection: `pdf_generator.py`'s font-fallback comment doesn't mention "font" by a
name a user's question would naturally use, sharing almost no vocabulary with "What font does
the PDF generator use." **This gives Track B a real, quantified base rate: roughly 1 in 4
comment-documented edge cases (2 of 8 new samples, plus both original known cases) fails to
clear at least one retrieval channel's real topK on a natural-language question — and that
1-in-4 splits into two different sub-causes** (true vocabulary gap: boot-env-vars, PDF fonts;
survivable-per-channel-but-lost-to-fusion-weighting: mission-ownership, and plausibly mentor
pricing given its similarly weak BM25 rank alongside a decent vector rank).

### axios comparison — same shape, milder in this sample

Two comment-documented axios cases probed the same way: `ReadableStream` fallback (BM25 rank
5, vector rank 30) and FormData boundary handling (BM25 rank 4, vector rank 337) both cleared
BM25's real topK=50 comfortably; a third (`Object.keys()` RangeError fallback) cleared vector's
topK=15 (rank 1) but missed BM25's topK=50 (rank 68, just past the cutoff). Run through the
**full live pipeline** (not just the probe), the ReadableStream question **answered
correctly** this time — confirming that when a channel's rank clears the real cutoff, survival
through fusion is plausible, not guaranteed, consistent with the CraftConnect
mission-ownership finding that clearing per-channel cutoffs is necessary but not sufficient.
**Vocabulary-gap-driven retrieval misses are not CraftConnect-specific** — axios shows the
identical channel-imbalance pattern (good BM25/weak vector, or the reverse) — but this small
sample didn't reproduce a full double-miss the way CraftConnect's boot-env-vars/PDF-font cases
did, so "is axios's *rate* the same as CraftConnect's" remains open; the *mechanism* clearly
transfers.

### Verdict: NOT yet fix-ready as a single fix — two sub-causes need two different responses

Track B is **more diagnosed than it was, but not ready for one fix** — it just split into
two distinguishable sub-mechanisms that a single intervention can't both address:

1. **True vocabulary gap** (boot-env-vars, PDF fonts, ~2 of 10 sampled cases): the question's
   natural phrasing shares almost no terms with the target, in either channel. This needs
   query expansion/rewriting or a different retrieval signal entirely (e.g., synthetic
   query variants, or indexing comments/docstrings with extra weight) — a real, substantial
   design project, not a parameter tweak. **Not fix-ready**: this report identifies the
   category but doesn't test a candidate rewriting strategy against real data the way Track A's
   weight test does, and doing that properly (generating and validating query rewrites) is
   follow-up work in its own right.
2. **Fusion-weight discard of a per-channel survivor** (mission-ownership, plausibly mentor
   pricing): the item clears BM25 and/or vector's real topK individually but loses the
   PageRank-heavy combined fusion score for its routed strategy. This is closer to
   fix-ready than (1) — the mechanism is precisely identified (strategy `flow_tracing`'s
   PageRank=0.6 weighting) — but this report did not instrument `combinedScores` itself
   (the fusion-stage formula, distinct from Track A's packing-stage `blendedScore`) with real
   numbers the way it did for Track A; that instrumentation is the concrete next step before a
   fusion-weight fix could be proposed with the same confidence as Track A's.

**Sketch of where a Track B fix would start, once instrumented**: either lower PageRank's
weight for `flow_tracing`-routed queries specifically, or apply a "per-channel top-K survivor
floor" (any item that clears BM25 or vector's own real topK gets a minimum combined-score
floor before the PageRank term can discard it) — analogous in spirit to Track A's high-raw-
score-floor idea. Both are plausible; neither has been tested against logged numbers the way
Track A's has, so neither should be treated as more than a hypothesis yet.

---

## Cross-cutting

- **Two stages, two formulas, two failure populations** — Stage 1 fusion (BM25/Vector/
  PageRank combined score + token-budget trim) causes Track B; Stage 2 packing
  (`blendedScore` = rerank score + 0.75×lexRel) causes Track A. A fix at one stage cannot
  reach the other's failures, confirmed by tracing real call sites, not inferred from symptom
  similarity.
- **Within Track A, two further sub-causes** (reranker-already-wrong vs. packing-formula-
  override-of-a-correct-score) that the same reweight fix does not equally address.
- **Within Track B, two further sub-causes** (true vocabulary gap vs. fusion-weight discard)
  that need different fixes entirely.
- So: **not two bugs, and not really two mechanisms either — four distinguishable failure
  shapes across two pipeline stages**, one of which (Track A's Case-2 shape) is genuinely
  fix-ready with a tested candidate change; the other three need further, differently-shaped
  work before a fix should be attempted.

## What this pass did not do

No fixes were applied — `evidencePrompt.ts`'s diagnostic instrumentation was added, used, and
fully reverted (confirmed via `git diff`, zero lines). No `combinedScores`/fusion-stage
instrumentation was added (identified as the concrete next step for Track B's second
sub-cause, not executed here). No query-rewriting strategy was designed or tested for Track
B's vocabulary-gap sub-cause. The weight-0.1 test is a re-sort of already-logged numbers, not
a code change, and was validated against 10 cases, not the full corpus — a real fix still
needs broader validation before shipping.
