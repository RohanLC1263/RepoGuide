# Cross-verification: RepoGuide's 27 answers on CraftConnect (2026-09-06)

Independently checked against real CraftConnect source (not RepoGuide's own citations) after the
manual test run. Overall: RepoGuide is largely reliable and its confidence signal correlates with
actual answer quality, but two real, consequential wrong answers slipped through with a
"Verified"/"High" badge, plus one self-hedged answer that pointed at the wrong file for an
otherwise-correct quote.

## Verdict

Trustworthy enough to lean on for orientation/location questions and for anything it declined to
answer (every block/low-confidence case checked out as a correct refusal). Not yet trustworthy
enough to accept a "High confidence / Verified" flow or fallback-chain answer without spot-checking
the cited file yourself — both real errors found were in that category, not in the hedged ones.

## Confirmed accurate (spot-checked against source)

- Frontend location, auth-via-Supabase-JWT, ViT-model-missing-falls-back-to-deterministic-stub,
  ChromaDB corruption auto-recovery, story-is-LLM-generated, ImageQualityAgent/ArtisanTrustProfileAgent
  safety-guard descriptions — all matched the actual files I re-read.
- The "NEVER guess or invent facts / FORBIDDEN: inventing dates..." quote (causal_analysis
  question) is a real, verbatim quote — it's in `app/agents/prompt_templates.py`, not the three
  files RepoGuide flagged as "worth checking" for the retrieval gap. So: right quote, wrong
  suggested source list. It still correctly declined full confidence rather than asserting a
  location it hadn't confirmed — that's the right instinct even though the specific pointer was off.

## Correctly declined (gate worked as intended)

"Where's the entry point" and "voice-interview language" and "new craft/artform" were all
Blocked/Low — in each case the fabricated-looking citation it flagged really doesn't exist where
claimed (`app/main.py:290-290 time.time()` isn't a real symbol location, `language_switcher.tsx`
and `dataset_config.json` weren't found). Correct behavior: withholding rather than guessing.

Two of these blocks (`new craft/artform`, `voice-interview language`) line up exactly with real
retrieval degradation visible in your Output log: `Vector search failed: Embedding request timed
out (30000ms). Is Ollama responsive?` fired right before both. Ollama's embedding endpoint had
gone unresponsive under load at that point in the run, vector search returned 0 chunks, and the
confidence gate correctly downgraded the answer instead of confidently answering on BM25-only
evidence. That's a good sign — the gate is reacting to real degraded evidence, not noise.

## Real errors found (High/Verified badge, but wrong)

**1. LLM fallback chain — self-contradictory across two of your own questions.**
- Q "Does this need AWS credentials..." answer states the chain as "Nova 2 Lite → Groq → Gemini →
  Ollama → Mock" — **correct**, matches the real code in `app/llm_backends/llm_router.py`
  (`get_backend()`'s actual `fallback_order` construction: nova2 conditionally first, then groq,
  gemini, ollama, mock).
- Q "If Ollama isn't running locally..." answer states the chain as "Gemini → Groq → Ollama →
  Mock" — **wrong** on two counts: missing Nova2 entirely, and Groq/Gemini reversed versus the
  real code. This is RepoGuide parroting `llm_router.py`'s own **stale module/class docstrings**
  ("Fallback Order: Gemini → Groq → Ollama → Mock", "Priority Order (LOCKED): 1. Gemini... 2.
  Groq...") instead of the actual `fallback_order`/`full_chain` logic a few lines below in the
  same file. Both docstrings are themselves wrong/outdated in the real repo — a genuine CraftConnect
  documentation bug — but RepoGuide trusted the comment over the code in one answer and got the
  code right in another, with no indication to you that the two answers disagree.
- Practical impact: a developer reading only the Ollama-fallback answer would misunderstand both
  the real chain order and Nova2's existence as primary backend.

**2. "Walk me through /api/mission → result" answered a different endpoint.**
- You asked about the mission-creation flow. RepoGuide's answer is entirely about
  `POST /api/mission/{mission_id}/seal` in `app/routers/studio_write.py` — the finalize/lock-in
  endpoint, a completely different piece of the API. Every code snippet quoted in the answer is
  real and accurately transcribed (I verified `seal_mission()` matches line-for-line), so this
  isn't fabrication — it's a retrieval-relevance failure that produced a fluent, well-cited,
  "Verified" answer to a question you didn't ask, with nothing flagging that it drifted off-topic.
  This is arguably the more dangerous failure mode of the two: hallucination-shaped errors get
  caught by the gate here; "confidently answered the wrong question" did not.

**3. "Mission exists on disk but isn't in DB" — contradicts the actual behavior.**
- Answer claims the system "assumes the mission is owned by the user who created it and allows
  them to access it." The actual code for exactly this scenario —
  `verify_ownership()` in `app/routers/studio_write.py`, which I re-read and already confirmed in
  an earlier pass — does the opposite: if the mission isn't found in the Supabase `missions`
  table, it raises `HTTPException(404, "Mission not found in registry")`, full stop. The answer's
  top sources (`sqlite_community.py`, `interview_db.py`, `artifact_manager.py`) show it retrieved
  from the interview-session/SQLite subsystem instead of the actual mission-ownership code path —
  a different part of the codebase that happens to also deal with "on disk, maybe not in DB."
  Marked "Medium/Verified with notes," which undersells how wrong the practical takeaway is.

## Overgeneralized (technically sourced, misleading as stated)

"What environment variables does this need to boot" leads with `GEMINI_API_KEY`, citing
`scripts/list_gemini_models.py` raising if it's missing — true for that standalone script, but
`app/main.py`'s actual boot path (`lifespan()`) only *warns* if Gemini config validation fails
("diagnostics may not work") and continues booting. The answer's own evidence is accurate; the
generalization to "the system requires this to boot" is not, and could send a developer chasing a
non-existent hard requirement while missing that Supabase env vars are the ones with real,
system-wide failure modes (which the same answer does get right).

## Operational note, not an accuracy issue

The Output log shows background comprehension annotation (405 files) running concurrently with
your Q&A queries for the entire ~47-minute session, all sharing one local Ollama instance. Later
in the run: `Model state reset skipped: ps poll failed`, `unload request failed: TypeError: fetch
failed`, `timed out waiting for unload`, and the two embedding timeouts above. Determinism resets
that normally take ~200ms were spiking to 15-26 seconds by the second half of the run. Worth
letting "Annotation complete: 405 files annotated" finish before running a back-to-back benchmark
like this again — the contention appears to be a real contributor to the two blocked answers and
likely to general latency, not necessarily to the three wrong-but-confident answers above (those
look like retrieval/synthesis issues, not resource contention).
