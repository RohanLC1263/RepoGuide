# Claude Code prompt: root-cause the 4 verified answer failures from the CraftConnect manual test

Read `docs/engineering-log/REPOGUIDE_CRAFTCONNECT_ANSWER_VERIFICATION_2026-09-06.md` in full
first — it's the evidence base for this task: 27 manual questions run against CraftConnect,
independently cross-checked against real source, with 3 confidently-wrong "High/Verified"
answers and 1 overgeneralization found. This task is not to fix them yet — it's to find out
*why* each happened, because the four look superficially similar ("wrong answer slipped past the
gate") but may have completely different root causes, and a fix aimed at the wrong layer
(retrieval vs. ranking/fusion vs. synthesis vs. missing contradiction-detection) won't help.

For each of the four, reproduce the exact question against the same CraftConnect index (repo is
mounted; `.repoguide/` already exists there) and capture the real Output-panel log for that
query — retrieved chunk counts, which providers fired, the fused chunk set, the actual strategy
route chosen — the same kind of detail already visible in the original test's log excerpt in the
verification doc. Don't reason about what probably happened; look at what actually did. Rerun
each 2-3 times before concluding anything: the original log shows the determinism reset
mechanism itself failing intermittently (`ps poll failed`, `unload request failed`, `timed out
waiting for unload`), so a wrong answer could be a reproducible defect or a one-off artifact of a
degraded run, and those need different responses.

## 1. Fallback-chain self-contradiction

Question A ("Does this need AWS credentials...") correctly answered Nova2→Groq→Gemini→Ollama→Mock.
Question B ("If Ollama isn't running...") answered Gemini→Groq→Ollama→Mock — wrong, and it
matches `llm_router.py`'s own stale module/class docstrings rather than the real
`fallback_order`/`full_chain` construction a few lines below in the same file. Find out:
- For question B specifically, what evidence chunks were actually retrieved from
  `llm_router.py` — was the real `fallback_order` logic (inside `get_backend()`) retrieved at
  all, or did retrieval only surface the docstring lines? If both were retrieved, was the
  docstring ranked/weighted higher, or did the synthesis step have both in front of it and still
  picked the wrong one?
- Is this reproducible on a clean rerun, or did it happen to draw a smaller/different chunk set
  than question A even though both target the same file?
- Root-cause question: does RepoGuide have *any* mechanism today that would notice a docstring
  and the code beneath it disagreeing, within the same retrieved evidence set? (Note the parallel
  to `LIMITATIONS.md` §1.3's self-contradiction-check investigation, which was explored for a
  different failure class and shelved — relevant prior art, not necessarily a reason to assume
  the same conclusion applies here.)

## 2. Wrong endpoint traced (`/api/mission` → answered `/api/mission/{id}/seal`)

Every snippet in that answer was real and accurate for `seal_mission()` — this was a retrieval-
relevance failure, not fabrication. Find out:
- Rerun the exact question and inspect the retrieval log: which strategy did it route to, what
  did symbol/BM25 matching actually score for the literal string `/api/mission` against the real
  `POST /api/mission` handler in `main.py` versus the various `/api/mission/{mission_id}/...`
  routes in `studio_read.py`/`studio_write.py`? Is there a scoring reason the parameterized/
  longer route paths out-ranked the shorter exact one, or a chunking reason the actual
  `@app.post("/api/mission", ...)` handler wasn't retrieved as a top candidate at all?
- Is this specific to route-path-shaped queries (many routes sharing a `/api/mission` prefix,
  differentiated only by suffix), or does the same relevance-drift happen on other multi-route
  files? Try 1-2 adjacent questions (e.g. asking about `/api/missions` the list endpoint) to see
  if it's a systemic prefix-collision issue in symbol/route matching or specific to this one case.

## 3. Mission-ownership contradiction

The real code for this exact scenario is `verify_ownership()` in `studio_write.py` (raises 404
if not in the Supabase `missions` table). The answer instead drew from
`sqlite_community.py`/`interview_db.py`/`artifact_manager.py` — an unrelated subsystem. Find out:
- Why didn't `studio_write.py`'s `verify_ownership()` surface for a question that describes its
  exact documented edge case in the function's own comments? Check whether it was retrieved at
  all and lost during fusion/packing, or never retrieved in the first place — those imply
  different fixes (packing budget vs. retrieval query formulation).
- Is "mission" as a search term too overloaded across this codebase (missions table, mission
  files, interview sessions tied to missions) for the current retrieval strategy to disambiguate
  without more query context? Compare against how question 2's routing behaved — both look like
  instances of the same underlying weakness (specific-code-comment-driven answers losing to
  more numerous but less relevant hits) rather than two unrelated bugs; confirm or refute that.

## 4. GEMINI_API_KEY overgeneralization

The answer's citation (`scripts/list_gemini_models.py`) is accurate for that script, but the
generalization to "the system requires this to boot" ignores `main.py`'s actual lifespan, which
only warns and continues if Gemini validation fails. Find out:
- Was `main.py`'s `validate_gemini_config()` try/except block actually retrieved for this
  question and outweighed in synthesis, or never retrieved at all? This is the cleanest of the
  four to isolate because the contradicting evidence lives in a single, short, well-known
  location (`main.py`'s `lifespan()`).
- If it was retrieved but the model still generalized past it, that's a synthesis/prompt-
  adherence issue (holding a broader claim past contradicting evidence in the same context). If
  it wasn't retrieved, that's a retrieval-coverage issue for "what does the app need to boot"
  style questions, which by nature need contributions from many small, scattered guard clauses
  rather than one cohesive chunk.

## Deliverable

For each of the four: a determination of which layer actually failed (retrieval miss, fusion/
packing drop, ranking mis-weight, or synthesis ignoring present contrarian evidence), with the
real log/evidence from a live rerun as proof — not inference from reading the pipeline code in
the abstract. Note anywhere two of the four share the same underlying mechanism rather than
being four independent bugs; that changes how many actual fixes are needed. End with your own
honest read on whether any of these four are already-known, already-scoped issues that
`ROADMAP.md`/`LIMITATIONS.md` already tracks under a different name — if so, cite the
section rather than re-describing a known gap as new. No fixes in this pass unless a root cause
turns out to be trivial and obviously safe (say so explicitly if you take that path); the point
of this task is diagnosis precise enough that a future fix prompt can target the actual layer
that's broken.
