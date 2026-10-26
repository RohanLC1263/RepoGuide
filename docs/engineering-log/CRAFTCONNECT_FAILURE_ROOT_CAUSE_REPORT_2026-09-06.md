# Root-causing the 4 verified wrong answers from the CraftConnect manual test

Companion to `REPOGUIDE_CRAFTCONNECT_ANSWER_VERIFICATION_2026-09-06.md`. Diagnosis only, per
the prompt's scope — no fixes made. Every claim below is from a live rerun against the real
CraftConnect index (`<LOCAL_PATH>\Downloads\CraftConnect`, `.repoguide/` present, no
reindex forced), each question run **3 times**, with real ground truth re-verified by reading
the actual current source before comparing.

## The single biggest finding, before the four individual ones

**All three reruns of all four questions produced byte-identical retrieval, packing, and
final-answer text** (`diff` on the extracted packed-context-ID lists and answer text across
all 3 runs: zero differences, for all four questions). Under today's clean conditions —
Ollama idle, no concurrent background comprehension — this pipeline is fully deterministic
end to end, synthesis included.

**None of my three clean reruns reproduced the original test's exact wrong answers.** Q10
got blocked (not a confident wrong chain); Q11 answered about `list_missions`, not
`seal_mission`; Q19 answered about deletion/filesystem cleanup, not the SQLite/interview-DB
subsystem the original cited. This means **the specific wrong text in the verification doc
was very likely shaped by the session's documented degradation** (concurrent 405-file
annotation, `ps poll failed`, `unload request failed`, `timed out waiting for unload`) —
consistent with the verification doc's own operational note. But — and this is the finding
that matters — **the underlying evidence-pipeline weakness that lets a wrong answer through
is itself real, reproducible, and independent of session health**: in every clean rerun, the
single correct/contradicting piece of evidence for questions 1, 2, and 3 was either dropped
before packing or never retrieved at all, exactly as in the original run, and the model
confabulated a *different* wrong narrative each time it was missing. A wrong answer is
reproducible in *kind*; its exact *text* is not, and treating those as the same thing would
be a mistake in any follow-up fix.

---

## 1. Fallback-chain self-contradiction

**Layer: ranking/packing drop, confirmed live.** `get_backend()`'s real `fallback_order`
construction (`llm_router.py::get_backend::method::135`) **was retrieved** — it appears in
the deduplication trace with a survived score of 0.9, in the exact same fused pool the
docstring came from — **but it is absent from the packed evidence in all 3 reruns**
(`run{1,2,3}_packed_summary.txt`, byte-identical). `LLMRouter::class::47` — confirmed by
reading it directly, this chunk *is* the stale module docstring block ("Priority Order
(LOCKED): 1. Gemini... 2. Groq... 3. Ollama... 4. Mock") — **is packed in all 3 reruns.** So
the model's context contained the wrong docstring and did not contain the function that would
have contradicted it. This is not a synthesis failure: the model never had the chance to
choose correctly.

**Reproducibility:** the packing outcome (docstring in, real logic out) is 3/3 reproducible.
The downstream *consequence* is not: my reruns didn't confidently restate the docstring like
the original test did — they hallucinated a fenced code block reconstructing `LLMRouter`'s
`__init__` from memory/pattern-completion, which `AnswerGate`'s fence-fabrication check
correctly caught and blocked. So the missing-evidence condition is stable; whether it produces
a confidently-wrong answer or a blocked-but-unhelpful one is not — plausibly session-health-
dependent, though only the original degraded run and my clean reruns give one data point each
in that direction, not enough to call that half a settled fact.

**Does RepoGuide have a mechanism that would notice the docstring and the code disagreeing?**
No. I checked every "contradict"-related mechanism in `src/`: `AnswerGate`'s numeric-
contradiction check (`answerGate.ts`) compares a number **the answer states** against a
retrieved fact's real value — answer-vs-evidence, not evidence-vs-evidence. The comparative-
equivalence check is the same shape. `flagOmittedTraceFiles` in `queryDispatcher.ts` (the
"⚠️ this trace may be incomplete" mechanism, seen firing live on two of this session's own
reruns below) checks whether the **answer omits a heavily-cited file** — a coverage check, not
an agreement check. `conflictResolutionService.ts` resolves conflicts during **memory
ingestion** (durable notes), a separate subsystem from the live per-query evidence packet.
**Nothing in this codebase inspects two co-retrieved chunks for disagreement with each
other**, before or during synthesis.

**Relation to `LIMITATIONS.md` §1.3, not the same finding:** §1.3 is about the model failing
to reason correctly when the contradicting evidence **is already in front of it** in the same
context (a same-tier verifier re-asked to check its own branch logic shares the generator's
plausibility bias, 0/3 caught). This case is upstream of that: the contradicting evidence
never reaches the context in the first place. If a fix later ensures `get_backend` is packed
alongside the docstring, §1.3's finding becomes directly relevant to whatever comes next — but
right now it doesn't apply, because the two were never actually co-present for the model to
reason about.

**Already tracked, under a different name:** `LIMITATIONS.md` §3.5 ("Retrieval precision/
thinness on ordinary questions... token budgeting packs a small fraction of what retrieval
surfaces... single-copy decisive evidence competes with duplicates of already-covered
evidence... partially fixed; duplicate-suppression/dedup-at-packing is the open remainder").
This is a live instance of exactly that gap, not a new bug: the packed set for this question
includes several near-duplicate `llm_router.py` fragments (an import block, single-line
symbol-index stubs for `ollama_backend`/`groq_backend`/`gemini_backend`/`nova2_backend`) while
the one decisive method lost out.

---

## 2. Wrong endpoint traced (`/api/mission` → answered a different route)

**Layer: ranking/packing drop, confirmed live — same mechanism as #1, different specific
outcome.** `app/main.py::start_mission::function::219` (the real `POST /api/mission` handler)
**was retrieved** in all 3 reruns (present in the deduplication trace, score 0.9) but **is
absent from the packed set in all 3 reruns.** What *is* packed is a crowd of siblings sharing
the `/api/mission` prefix: `seal_mission`, `generate_listing_from_interview`,
`get_mission_report`, `list_missions`, `get_mission_status` — confirmed against the real
route table (`main.py:219` for the one true `POST /api/mission`, then seven more routes in
`studio_write.py`/`studio_read.py` all sharing the `/api/mission[s]/...` prefix). The real
handler loses the packing cut to its own siblings every time.

**Which sibling wins is NOT stable, even though "some sibling wins" is.** The original test's
answer was about `seal_mission`. All 3 of my clean reruns answered about `list_missions`
instead (the `/api/missions` list endpoint) — a plausible-sounding, well-cited, and (checked
against `studio_read.py:47` directly) **factually accurate description of the wrong
endpoint**, restated with a live self-check: `⚠️ This trace may be incomplete: the evidence
repeatedly references app/agents/orchestrator/mission_coordinator.py (27 mentions),
craftconnect-frontend/.../StudioContext.tsx (22 mentions)...` fired every time — RepoGuide's
own `flagOmittedTraceFiles` correctly noticed the answer was thin relative to the evidence,
and downgraded pass → revise, but that downgrade doesn't stop the wrong-route answer from
being delivered, only flags it as possibly incomplete.

**Tried the adjacent-question check the prompt asked for:** asking about `/api/missions`
(list) directly answers correctly and precisely (verified — this is genuinely the `list_missions`
handler, and RepoGuide got it right when *that* was the actual question). **This confirms the
bug is specific to the prefix-collision shape, not a general "mission" weakness** — when the
question uniquely identifies one route, retrieval finds it; when several routes share a
prefix and only a suffix/verb tense distinguishes the target, the exact match doesn't reliably
win the packing cut over its own siblings.

**Already tracked:** same §3.5 mechanism as #1 (packing thinness, decisive single item
crowded out by numerous less-relevant hits) — not a new class of bug, a new instance of a
documented one.

---

## 3. Mission-ownership contradiction

**Layer: pure retrieval miss — a different, more severe layer than #1/#2.** `verify_ownership()`
in `studio_write.py` **never appears anywhere in the log for this question, in any of the 3
reruns** — not in the fused pool, not in the deduplication trace, not in the reranked-40
shortlist. Confirmed this is a retrieval failure and not an indexing gap by grepping the real
BM25 index segments directly: `verify_ownership` **is indexed** (present in 4 of 6 segment
files on disk), so the content exists and is searchable — the query for this question simply
never surfaces it among its top candidates.

**The consequence varies by run, same pattern as #1/#2:** the original test confabulated from
`sqlite_community.py`/`interview_db.py`/`artifact_manager.py`. My reruns (3/3 identical)
confabulated a *different* wrong narrative — that the system deletes the mission from disk and
DB (drawing from `delete_mission`/`delete_all_missions`, which genuinely are the most
"mission + disk + DB" - relevant chunks that *did* get retrieved). Both are fluent, well-cited,
and wrong, because the one function that actually answers the question was never a candidate.

**Is "mission" too overloaded a term for current retrieval to disambiguate? Partially
confirmed, but the mechanism is not identical to #2.** #2's failure is packing-layer: the
correct route *is* found and then loses a crowded budget cut. #3's failure is retrieval-layer:
the correct function is *never found* at all, despite being indexed and despite the question
describing its exact documented edge case in the function's own comments ("If not in DB, check
if it exists on disk (Legacy/Migration case)... Assume strict DB mode since we ran RESET_DB").
**Refuting the "same underlying weakness" hypothesis the prompt asked me to check:** these are
two different failures at two different pipeline stages, not one weakness wearing two faces.
They share a symptom (a specific, comment-documented function loses to more numerous,
less-relevant "mission"-adjacent hits) but #2 is fixable by improving what survives the
packing cut, while #3 needs the query/retrieval side to surface the candidate at all — a
packing fix would do nothing for #3.

**Not found elsewhere in `LIMITATIONS.md`/`ROADMAP.md` under another name** — the "polysemous
term defeats retrieval" failure mode itself isn't currently tracked (§3.5 is about thinness
after retrieval succeeds broadly; this is retrieval not succeeding for the target at all).
This is the one genuinely new gap in this set of four.

---

## 4. `GEMINI_API_KEY` overgeneralization

**Layer: pure retrieval miss, cleanest of the four to isolate — confirmed exactly as the
prompt predicted.** `main.py`'s `validate_gemini_config()` / `lifespan()` try/except (the
single, short, well-known location the prompt named) **never appears in the log for this
question in any of the 3 reruns.** Confirmed indexed (found directly in the BM25 segment
files), so again a retrieval-surfacing failure, not a missing-content one.
`scripts/list_gemini_models.py` (the source of the real "GEMINI_API_KEY raises" claim, which
*is* accurate for that standalone script) **is** packed in all 3 reruns.

**This is a retrieval-coverage issue, not a synthesis-adherence one** — the prompt's own
framing correctly anticipated the two possibilities and this is the second one: the
contradicting evidence was never retrieved, so there was nothing to hold to. Confirming the
prompt's own diagnosis of why this class of question is structurally harder: "what does the
app need to boot" needs contributions from scattered, small, unrelated guard clauses across
the codebase (Supabase config checks, the Gemini try/except, various `os.getenv` defaults) —
there's no one cohesive chunk that answers it, so a query built around one plausible keyword
(`GEMINI_API_KEY`, `boot`) surfaces whichever single script talks about it most concretely
(`list_gemini_models.py`, which genuinely does `raise` on a missing key) rather than the
scattered mitigating context.

**Consequence, this time, did NOT reproduce even in kind:** all 3 reruns' answers, while
missing the Gemini try/except, did **not** overgeneralize to "the system requires this to
boot" the way the original test did — they listed Supabase/other vars accurately and described
Gemini model defaults without asserting a hard failure. Genuinely inconclusive whether this
specific overgeneralization is reliably reproducible; three clean runs didn't produce it, so
either it's session-degradation-flavored (like #1's confident-wrong variant) or it needs a
specific unlucky phrasing this run didn't hit. Recorded honestly rather than claimed either
way.

---

## Cross-cutting summary

| # | Layer that actually failed | Evidence existed? | Reproducible? |
|---|---|---|---|
| 1. Fallback chain | Ranking/packing drop (retrieved, not packed) | Yes — retrieved every run | Missing-evidence condition: 3/3. Exact wrong text: not reproduced (blocked instead, this session) |
| 2. Wrong endpoint | Ranking/packing drop (retrieved, not packed) | Yes — retrieved every run | Wrong-sibling-answered: 3/3. Which sibling: not stable (list_missions here vs seal_mission originally) |
| 3. Mission ownership | **Retrieval miss** (never a candidate) | Yes — confirmed indexed, never retrieved | Retrieval miss: 3/3. Confabulation target: not stable |
| 4. GEMINI_API_KEY | **Retrieval miss** (never a candidate) | Yes — confirmed indexed, never retrieved | Retrieval miss: 3/3. Overgeneralization itself: did not reproduce in 3 clean runs |

**Two real mechanisms, not four independent bugs — and they need different fixes.**
Issues 1 and 2 share one mechanism (packing/ranking budget too narrow relative to a crowded,
partially-redundant candidate pool) that `LIMITATIONS.md` §3.5 already tracks and has partially
fixed elsewhere; a fix here is "finish the §3.5 remainder" (duplicate suppression / smarter
packing selection), not a new project. Issues 3 and 4 share a different, more severe mechanism
(the correct evidence never becomes a retrieval candidate at all) that is **not** currently
tracked anywhere in `LIMITATIONS.md`/`ROADMAP.md` under any name — this is the one genuinely
new finding here, and it's the one a future fix prompt should prioritize, since a packing fix
alone would do nothing for it.

No contradiction-detection mechanism exists between co-retrieved evidence chunks anywhere in
this codebase today (checked directly, not inferred) — that gap is real and un-tracked, but
per the diagnosis above it isn't what actually caused any of these four; the evidence needed
to detect a contradiction usually wasn't co-present to begin with.

## What this pass did not do

No fixes were made. No root cause here turned out to be "trivial and obviously safe" to close
inline — closing 1/2 means improving packing selection under §3.5's already-open remainder
(a real but non-trivial ranking change), and closing 3/4 means improving retrieval recall for
under-matched-but-relevant symbols, which risks the opposite failure (worse precision
elsewhere) if done carelessly. Both are real follow-up work, scoped precisely enough now to
target the right layer, not attempted here.
