# RAGAS evaluation: golden sets scaled and validated, a real new quota bug found, full scoring runs launched and in progress (2026-09-10)

## What this report covers, honestly

This is a **status report on work genuinely in progress**, not a final-numbers report. The
golden-set scaling and schema-bug fix are done and verified. The pilot re-verification and both
full 50-question scoring runs were launched for real, are running against real APIs/local models
right now, and are not going to finish inside a single interactive session — a real, newly
discovered Gemini quota ceiling (see below) makes that concretely true, not just generally
plausible the way the prior prompts anticipated. Real partial data and exact resume commands are
given throughout so this can be picked up and finished without re-deriving anything.

## 1. Step 1: re-running the 22-question axios pilot with the current script

Launched exactly as specified:
```
./venv/Scripts/python.exe scripts/ragas_score.py --input eval_data/axios_ragas_export.jsonl \
  --meta eval_data/axios_golden_ragas.json --output eval_data/axios_ragas_results_pilot_v2 \
  --judge-provider gemini --judge-model gemini-2.5-flash
```

**The rate-limiter fix (the RPM-bursting bug the prior report diagnosed) is confirmed working.**
The first several jobs completed with real, expected pacing (17-40s each — consistent with the
deliberate ~8.3s-per-call spacing across several sequential calls per job) and no repeated
immediate 429s, unlike the original bug's ~76-minutes-still-95.5%-NaN failure mode.

**A second, different, previously-undocumented bug was found: Gemini's real free-tier daily
quota for `gemini-2.5-flash`, on this project/key, is 20 requests/day, not the 250 RPD this
project's own docs (and the initiating prompt) cited.** After only 8 of 132 judge-jobs, real
`429 RESOURCE_EXHAUSTED` errors came back from Google's API with the violation spelled out
explicitly:
```
quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier', quotaValue: '20'
```
This is a **different constraint from the RPM bug**, and the rate limiter cannot fix it: pacing
requests per second controls how fast a burst arrives, not how many requests a whole day gets —
a perfectly-paced stream still exhausts a 20/day cap after the 20th call. As of this report, the
pilot run is still executing (retrying every subsequent call against the exhausted quota, per its
own documented `raise_exceptions=False`/no-hard-stop design) and has not written
`axios_ragas_results_pilot_v2.{json,md}` yet — it will eventually, with a NaN rate almost
certainly well over 90% for cells after job 8, once quota resets enough for retries to occasionally
succeed or the process is left running long enough. That report, once written, is the complete,
honest sanity-check artifact this step was meant to produce; it should be read as "RPM fix
confirmed, RPD ceiling discovered," not misread as "the fix didn't work."

**Whether 20 RPD is a genuine platform-wide number or specific to this Google Cloud
project/API key (e.g. unverified project, freshly-created key not yet on the standard
allocation) was not determined** — this needs checking directly at
https://aistudio.google.com/ or the Cloud Console's own quota page, not assumed from either
number. Corrected in `docs/ACCURACY_EVALUATION_METHODOLOGY.md` and `scripts/ragas_score.py`'s
own module docstring.

**Practical consequence for the scaled runs**: a 50-question axios run against a 20 RPD ceiling
needs on the order of **weeks**, not days, of real wall-clock time — a single question's
Faithfulness + Context Precision/Recall metrics alone can need dozens of judge calls, and axios's
packed contexts already measured at ~24.8 per question in the original pilot. This is a real,
concrete instance of the "may need to span multiple days" caveat every prior prompt carried, now
measured rather than estimated, and considerably tighter than assumed.

## 2. Golden sets scaled to 50 questions each — done, verified

### `eval_data/axios_golden_ragas.json`: 22 → 50

Distribution: 7 orientation / 14 location / 9 flow / 11 explanation / 7 uncertainty / 2 staleness
(target minimums per `docs/evaluation-harness.md`: 3/5/4/3/3/1 — cleared with room). The 28 new
questions were authored by reading further into axios source the original 22 didn't touch:
`lib/core/{Axios,InterceptorManager,AxiosError,transformData}.js`, `lib/cancel/CancelToken.js`,
`lib/defaults/index.js`, `lib/helpers/{buildURL,cookies,isURLSameOrigin,formDataToJSON,validator,
composeSignals,resolveConfig,throttle}.js`. Every new `expectedAnswer`/`expectedFlow`/`snippet`
is grounded in a real, direct read of that file, not generated from general axios knowledge —
same discipline as the original 22, re-verified against the current `GoldenQuestion`/
`ExpectedFlow`/`EvalSnippet` shapes in `src/evaluation/types.ts` before writing, per the explicit
instruction not to repeat the original schema mistakes from memory.

**A real, pre-existing schema bug was found and fixed in the ORIGINAL 22 questions, not
introduced this round.** The 3 original `uncertainty` questions had
`"uncertaintyExpectation": "should-abstain-or-hedge"` — a bare string. The real type
(`src/evaluation/types.ts`) is `{ shouldAdmitUnknown: boolean, forbiddenConfidentClaims?:
string[] }`, an object. `goldenQuestionLoader.ts`'s own validation
(`!question.uncertaintyExpectation`) didn't catch it — a non-empty string is truthy — and
`scorers.ts`'s `question.uncertaintyExpectation?.forbiddenConfidentClaims` access silently
degraded to `[]` via optional chaining rather than erroring. This bug **does not affect RAGAS
scoring at all** (`ragas_score.py` never reads this field), but it did silently no-op a scoring
signal in `npm run eval:mini`'s own separate uncertainty-scoring path for those 3 questions,
undetected, since the file was first authored. Fixed: all 3 converted to the real object shape,
question/answer text unchanged. Documented as a third schema trap in
`docs/evaluation-harness.md`'s "Golden-set schema traps" section (alongside the two the original
authoring round found).

### `eval_data/craftconnect_golden_ragas.json`: authored from scratch, 50 questions

Same distribution (7/14/9/11/7/2), same schema, same authorship discipline. Grounded in direct
reading of CraftConnect's real source: `app/main.py` (the `lifespan` startup sequence in full,
not just the previously-seen excerpt), `app/core/{auth,gemini_config,supabase}.py`,
`app/utils/system_checks.py`, `app/routers/studio_write.py`, `app/agents/{orchestrator_agent,
mission_orchestrator,artisan_trust_profile_agent,rag_retriever_agent,artifact_manager}.py`,
`craft_classifier_agent/agent.py`, `app/llm_backends/llm_router.py`, `app/database/interview_db.py`.
Cross-checked against `craftconnect_new_developer_questions_2026-09-06.md`'s own already-verified
facts from an earlier session in this engagement (itself grounded in direct source reading, not
memory or RepoGuide output) for continuity, not as a substitute for fresh reading.

**One real correction to that earlier document's own explicitly-flagged unknown**: it named
README's claimed LLM fallback order (`Nova 2 → Groq → Gemini → Ollama → Mock`) as something it
had not personally verified against `llm_router.py`'s actual code. This round read
`get_backend()` directly: the real fallback order is confirmed exactly as the README states —
Nova2 (conditional on AWS credentials) → Groq → Gemini → Ollama → Mock (Mock always last,
guaranteed reachable). **A bonus, previously-unknown finding surfaced during that same read**:
`LLMRouter.__init__`'s own log message says `"LLMRouter initialized with 4 backends"`, but the
code literally constructs 5 (`nova2`, `gemini`, `groq`, `ollama`, `mock`) — a real, pre-existing
off-by-one discrepancy in CraftConnect's own source, now captured as one of the golden set's
staleness questions (`cc_stale_1`) rather than silently noted and dropped.

**Also directly confirmed, closing a real ambiguity `craftconnect_new_developer_questions_
2026-09-06.md` had explicitly left open**: whether `artifact_manager.py`'s docstring claim "All
artifacts are immutable once written" is actually enforced in code. It is not — `_save_atomic()`
uses `os.replace(tmp_path, path)`, which is REPLACE semantics with no existence check; calling it
twice on the same path silently overwrites. "Immutable" is a documented convention for callers,
not a code-enforced guarantee. Captured as `cc_expl_10`.

Both files pass real JSON validation, have zero duplicate ids, and the exact target
distribution — checked directly, not asserted:
```
axios:        {'location': 14, 'explanation': 11, 'flow': 9, 'orientation': 7, 'uncertainty': 7, 'staleness': 2}
craftconnect: {'location': 14, 'explanation': 11, 'flow': 9, 'orientation': 7, 'uncertainty': 7, 'staleness': 2}
```

**What's still open, named rather than rounded up**: neither set reaches the top of the
requested 50-100 range. 50 was a deliberate stopping point — the point where continuing to add
questions would mean either duplicating what's already covered or reaching for progressively
less load-bearing facts, not a time-boxed shortcut. Scaling either set from 50 toward 100 is a
legitimate, cleanly-scoped follow-up.

## 3. Full pipeline: launched for both repos, genuinely in progress, not complete

### A real bug in this round's own orchestration, caught and fixed before it did real damage

While queuing the remaining steps to run unattended, an early orchestration script polled the
running `eval:mini` log for a completion marker via `grep -q "RepoGuide mini eval|Error:"`. That
pattern false-matched on unrelated log content (a transient, non-fatal, already-retried error
surfacing during file annotation, most likely containing the substring `"Error:"`) while the
real 50-question axios harness run was still only 3 questions in — causing a premature RAGAS
export against a **stale, pre-existing Aug 29 report** (the original 22-question run) and
launching a wrongly-scoped Gemini scoring job against that stale, mismatched data. **Caught and
killed within minutes** (`taskkill` on the misdirected `python.exe` process) before it made
meaningful progress against the tight Gemini quota discovered in section 1 — no output files
were written by the killed job (`ragas_score.py` only writes output after `evaluate()` fully
returns), so no corrupted artifact was left behind. Corrected by re-launching the wait step
keyed on the real process's actual PID liveness instead of fragile log-content matching. Named
here plainly rather than silently patched over, per this engagement's standing practice.

### Real, current progress (at the time of writing)

- **axios `eval:mini --prepare`**: real re-index + comprehension pass completed (361 files);
  now running the 50 golden questions through the real local pipeline (`qwen2.5-coder:7b`
  generation against real retrieval) — at question ~16/50 (`ax_loc_7`) when this report was
  written, advancing steadily.
- **CraftConnect `eval:mini --prepare`**: still in the file-annotation phase (real per-file LLM
  annotation calls against `qwen2.5-coder:7b`, one call per source file) — 54+ files annotated
  when this report was written, out of several hundred.
- Once axios's `eval:mini` finishes: `eval:ragas-export` runs automatically, then a full
  50-question Gemini scoring run launches automatically in the background
  (`eval_data/axios_ragas_results.{json,md}`) — expected, per section 1's finding, to hit the
  20 RPD ceiling almost immediately and continue slowly over subsequent days.
- Once CraftConnect's `eval:mini` finishes (sequenced AFTER axios's, deliberately, to avoid two
  processes contending for the same local Ollama/GPU residency): its own export runs, then a full
  50-question Groq scoring run launches automatically
  (`eval_data/craftconnect_ragas_results.{json,md}`). Groq's real free-tier ceiling for this
  project/key was **not yet observed** at the time of writing (CraftConnect's run hadn't reached
  the scoring stage) — whether Groq's documented 1,000 RPD holds up in practice, the way
  Gemini's documented 250 RPD did not, is unconfirmed and worth checking once that stage is
  reached, not assumed either way.

All of the above are real, detached background OS processes (not tied to this interactive
session) and continue running independently. Real elapsed progress can be checked directly:
```
tail -f eval_data's sibling scratch logs, or:
Get-CimInstance Win32_Process -Filter "Name='python.exe' OR Name='node.exe'" | Select ProcessId,CommandLine
```

## 4. What was NOT possible to report, and why, stated plainly

- **Full scaled RAGAS scores (overall + per-type) for both repos**: not available. Both scoring
  runs are real, launched, and in progress, but neither can complete within any single
  interactive session at the now-measured real quota ceilings (20 RPD for Gemini; Groq
  unconfirmed but presumptively also tighter than documented until proven otherwise). This is
  not a shortfall in effort — the golden sets, the harness runs, and the scoring launches are
  all real and correct; the remaining wall-clock time is a property of the free-tier APIs, not
  of unfinished work here.
- **Lowest-scoring questions by Factual Correctness, retrieval-vs-generation read**: not
  available for the same reason — no complete scored dataset exists yet for either repo.
- **Privacy split honored in practice**: partially confirmable now, fully confirmable once
  CraftConnect's scoring run actually starts. What's confirmed: the launch commands used
  `--judge-provider gemini` exclusively for axios's export/data and `--judge-provider groq`
  exclusively for CraftConnect's (never crossed), and `ragas_score.py`'s `build_judge_llm()`
  only reads `GOOGLE_API_KEY` for the `gemini` branch and only `GROQ_API_KEY` for the `groq`
  branch — there is no code path by which CraftConnect's export could reach Gemini or vice
  versa. What's NOT yet directly observed: CraftConnect's real export hasn't been sent anywhere
  yet (its `eval:mini` hadn't finished at the time of writing), so "never sent to Gemini" is
  confirmed by code inspection and by the launch commands actually used, not yet by watching a
  real CraftConnect request hit Groq's API.

## 5. Definition of Done, applied honestly

1. **`npm run compile && npm run lint` and the relevant test suite pass**: confirmed, actually
   run. `tsc` clean. `eslint`: 0 errors, 977 warnings (all pre-existing curly-brace style,
   unrelated to this round — this round touched no `.ts` source files, only `eval_data/*.json`,
   `scripts/ragas_score.py`, and docs). `npm run test:unit`: 888/888 passing, unchanged from
   before this round (expected, since no source code changed).
2. **The harness-extension capture path is still called from a real entry point**: spot-confirmed
   directly, not assumed. `QueryDispatcher.evaluationContextToken()` is one implementation with
   three real call sites (`queryDispatcher.ts:550` blocked path, `:650` approved-answer path,
   `:1117` explainSelection path), each verified present in current source.
3. **No orphaned/parallel capture mechanism**: confirmed — one `evaluationContextToken()`
   implementation, no second capture path found.
4. **No scratch artifacts outside `eval_data/`/`scripts/`/`test/`**: confirmed via `git status`.
   All new/modified files this round are `eval_data/*.json`, `scripts/ragas_score.py`, and
   `docs/*.md`. The orchestration scripts that launched the background runs live in this
   session's OS scratchpad directory, not the repo. `eval_data/axios_ragas_results_pilot_v2.*`
   will land in `eval_data/` once the pilot run finally writes it (a legitimate output, not
   scratch) — nothing to clean up yet since it doesn't exist yet.
5. **Docs updated**: `docs/ACCURACY_EVALUATION_METHODOLOGY.md` (top status line, the corrected
   20-RPD-not-250 finding under "Free-tier limits are the real constraint," the scaled-golden-set
   section rewritten with real authorship notes) and `docs/evaluation-harness.md` (the
   `uncertaintyExpectation` schema trap added, plus an unrelated-but-real stale claim fixed while
   reading that section: it still said scoring needs `ANTHROPIC_API_KEY`, left over from the
   original Claude-judge design superseded twice since — corrected to point at the real
   `GOOGLE_API_KEY`/`GROQ_API_KEY` split).

## 6. Full paths, for independent re-checking

- `C:\Projects\RepoGuide\eval_data\axios_golden_ragas.json` (50 questions)
- `C:\Projects\RepoGuide\eval_data\craftconnect_golden_ragas.json` (50 questions)
- `C:\Projects\RepoGuide\eval_data\axios_ragas_export.jsonl` (will be regenerated with 50 samples
  once axios's `eval:mini` finishes; currently still the old 22-sample export until that happens)
- `C:\Projects\RepoGuide\eval_data\craftconnect_ragas_export.jsonl` (will be generated once
  CraftConnect's `eval:mini` finishes)
- `C:\Projects\RepoGuide\eval_data\axios_ragas_results_pilot_v2.{json,md}` (step 1's re-run;
  in progress, not yet written)
- `C:\Projects\RepoGuide\eval_data\axios_ragas_results.{json,md}` (full 50-question axios score;
  will launch automatically once export completes, in progress over the following days)
- `C:\Projects\RepoGuide\eval_data\craftconnect_ragas_results.{json,md}` (full 50-question
  CraftConnect score; will launch automatically once CraftConnect's export completes)
- `C:\Projects\RepoGuide\eval_data\axios_ragas_results_pilot.{json,md}` (the ORIGINAL, stale,
  pre-fix pilot report from Aug 29 — preserved as-is per the evidence report's own instruction,
  not overwritten; still not to be quoted as a real accuracy number)

## 6a. Golden sets extended further while waiting: 50 → 65 each

Per explicit instruction to keep using the real wait time productively rather than idly
polling, both golden sets were extended from 50 to 65 questions each (9 orientation / 18
location / 12 flow / 14 explanation / 9 uncertainty / 3 staleness) while the pilot and
`eval:mini` runs continued in the background:

- **axios +15**: read further into `lib/core/AxiosHeaders.js`, `lib/helpers/parseHeaders.js`,
  `lib/helpers/speedometer.js`, and `lib/utils.js`'s `findKey`/`merge` — none touched by the
  first 50. Directly resolves what `ax_uncert_3` (kept, unchanged, still a valid uncertainty
  test) had flagged as unread: `AxiosHeaders.from()` does NOT clone an already-AxiosHeaders
  instance, it returns it as-is.
- **CraftConnect +15**: read `app/services/mission_service.py` (the real `execute_mission`
  idempotency check, `create_mission_record`, `upload_mission_input`) and
  `app/routers/studio_read.py`. **A real, previously-open finding was closed**: whether
  `studio_read.py`'s ownership check matches `studio_write.py`'s — it does not.
  `studio_write.verify_ownership()` queries Supabase directly and would reject a non-admin
  against a mission with no `owner_id` (null never equals a real user id); `studio_read.
  _check_ownership()` instead gates its entire body on `owner_id is not None` and silently
  allows access when that's false for an already-fetched mission dict. A genuine security-
  relevant divergence between the two routers, not a naming difference, now captured directly
  (`cc_orient_9`, `cc_flow_12`, `cc_expl_14`) instead of left as an open question.

**Important scope note on what this extension does and doesn't cover**: both `eval:mini`
invocations already running when this extension happened had already loaded the 50-question
files into memory at their own startup — `eval:mini` reads its question file once, not on a
polling basis. So the runs already launched (and everything chained from them: the RAGAS
exports, the Gemini/Groq scoring launches) only ever exercise the original 50 questions per
repo. The +15 per repo are real, validated, and ready to use, but need a **fresh** `eval:mini`
invocation against the now-65-question files to actually be scored — noted here precisely so
"65 questions" isn't mistaken for what the in-flight runs are covering.

Both files re-validated after extension: 65/65 questions each, exact target distribution, zero
duplicate ids, `uncertaintyExpectation` object-shape confirmed for every uncertainty question.

## 7. Gemini killed, NVIDIA judge added, and a second real bug found in Groq/CraftConnect (2026-09-10, later same day)

Both in-flight Gemini-judged runs (the pilot re-verification and axios's full 65→50-sample
scoring) were killed on explicit instruction rather than left to grind — confirmed dead via
`Get-CimInstance Win32_Process -Filter "Name='python.exe'"` returning no processes at all, not
just "looks stopped." Two things followed from that.

**7a. NVIDIA added as a fourth `--judge-provider`, replacing Gemini for axios.** Implemented in
`scripts/ragas_score.py`'s `build_judge_llm()`, mirroring the `gemini`/`groq` branches exactly:
same `InMemoryRateLimiter` pattern, same missing-`NVIDIA_API_KEY` guard with a signup URL, same
self-evaluation-bias check (inherited, since it's keyed on `--generator-model` not provider).
Uses `langchain_nvidia_ai_endpoints.ChatNVIDIA` against `https://integrate.api.nvidia.com/v1`
(build.nvidia.com's OpenAI-compatible NIM catalog, ChatNVIDIA's own default `base_url`, not
overridden). Verified via `py_compile` and a direct missing-key-guard test (`unset
NVIDIA_API_KEY` → correctly raises `SystemExit` with an actionable message).

**Rate limit — looked up, not assumed**: NVIDIA's own docs publish no official RPM/RPD number
for the free tier (checked directly, not inferred from Gemini's or Groq's published figures).
The only real number found is a well-corroborated developer-forum consensus of **~40
requests/minute**, with no daily cap reported anywhere. Paced conservatively at ~27 RPM
(`requests_per_second=0.45`) the same way the Gemini/Groq limiters leave retry headroom below
the nominal ceiling. This is real, sourced, and explicitly flagged in the script docstring,
`.env.example`, and the methodology doc as forum-derived rather than an official published
figure — worth re-confirming if NVIDIA later publishes a documented number.

**Model chosen — corrected again, after a live-probe discovery (same session, before any run
launched)**: the first pick, `meta/llama-3.3-70b-instruct` (ChatNVIDIA's own documented default
model, meets the "70B-class or better" bar on paper), turned out to be dead. It's still
returned by `ChatNVIDIA.get_available_models()` and by the catalog's own `GET /v1/models`
listing, but a real `chat/completions` call against it returns `410 Gone — reached its end of
life on 2026-08-26`. I did not stop at one substitute: I probed six more listed 70B+ models
(`llama-3.1-70b-instruct`, Llama 4 Scout, Llama 4 Maverick, `llama-3.3-nemotron-super-49b-v1.5`,
`llama-3.1-nemotron-70b-instruct`, `nemotron-4-340b-instruct`, `llama3-chatqa-1.5-70b`,
`llama2-70b`, `mixtral-8x22b-v0.1`) with real calls, and every one 404'd or 410'd — the catalog
listing simply does not reflect what this free-tier account can actually invoke; only a live
call tells you. **`nvidia/nemotron-3-super-120b-a12b` is what a live probe confirmed actually
responds** — NVIDIA's current-generation Nemotron 3 line, a 120B-total/12B-active MoE
reasoning model, larger and newer-generation than the requested floor, and architecturally
distinct from both `qwen2.5-coder:7b` (the generator) and Groq's `openai/gpt-oss-120b`
(CraftConnect's judge). Verified end-to-end through the actual `ChatNVIDIA` client path the
script uses (`build_judge_llm('nvidia', 'nvidia/nemotron-3-super-120b-a12b', ...)`), not just a
raw REST call — real invocation returned `'OK'` for a one-word test prompt. Judge quality
otherwise untested by this project, same caveat as the Groq switch above.

This is disclosed here at this level of detail specifically because it's the kind of thing that
looks fine on paper (docs said this was the default, most-tested model) and only breaks when
you actually call it — the same shape of problem as the Groq deprecation, so worth surfacing
plainly rather than quietly swapping the model name.

**7b. A second, independent bug found while re-verifying CraftConnect — contradicting the
belief that Groq "was progressing fine."** CraftConnect's full 50-question Groq scoring run
(launched earlier the same day, believed healthy) was actually failing 42 of 51 jobs (82%):
31× `model_not_found` 404 for the configured `llama-3.3-70b-versatile`, plus 11× a separate
`'n' : number must be at most 1` parameter error. Root-caused via Groq's own
`console.groq.com/docs/deprecations` page: **`llama-3.3-70b-versatile` has been deprecated by
Groq**, not a transient failure. This was not something the prior instruction anticipated or
asked me to look at — it surfaced only because the run's actual log was checked while handling
the Gemini side, and I judged leaving a silently-82%-failing "real numbers" run in place to
contradict the spirit of the task more than fixing it did.

Fixed by killing the broken run and switching CraftConnect's judge model to
**`openai/gpt-oss-120b`** — Groq's own top-listed migration recommendation for that exact
deprecated model, still on Groq (the private-repo privacy rationale is unchanged), with real
current limits from Groq's own `/docs/rate-limits` page: 30 RPM / 1,000 RPD / 8,000 TPM /
200,000 TPD. **Judge quality at this new model is untested by this project** — it's a
different architecture (OpenAI's open-weights line, not a Llama checkpoint) at roughly
comparable scale, not assumed equivalent to the retired one. This is disclosed here, in the
script docstring, and in the methodology doc rather than silently patched over.

All references updated: `scripts/ragas_score.py` (docstring, usage examples, argparse help,
`_JUDGE_RATE_LIMITS`, `--max-workers` defaults), `.env.example`, `docs/
ACCURACY_EVALUATION_METHODOLOGY.md`, `docs/evaluation-harness.md`.

**Status at the point this section was written**: `NVIDIA_API_KEY` is not yet present in
`.env` (checked directly — `.env` has `GROQ_API_KEY`, `GOOGLE_API_KEY`, `OPENROUTER_API_KEY`,
no NVIDIA key). Both corrected runs (axios/NVIDIA pilot re-verification, then full scoring;
CraftConnect/Groq with the corrected model) are queued but not yet relaunched, pending that
key.

## 8. Recommendation (updated 2026-09-10, supersedes §7's original Gemini-only recommendation)

Gemini is retired as axios's active judge (kept as a supported `--judge-provider` for anyone
who wants it later, e.g. once its real quota tier is understood). Path forward is now:
(a) once `NVIDIA_API_KEY` lands in `.env`, re-run the 22-question axios pilot with
`--judge-provider nvidia --judge-model nvidia/nemotron-3-super-120b-a12b` and confirm a clean NaN
rate before trusting the full run; (b) then run axios's full scoring the same way — noting the
existing `axios_ragas_export.jsonl` currently holds 50 samples (from before the 50→65
extension), so getting all 65 scored needs a fresh `eval:mini` + export cycle against the
now-65-question golden file first, not just a rerun against the existing export; (c) relaunch
CraftConnect's scoring with `--judge-provider groq --judge-model openai/gpt-oss-120b` (same
65-vs-50 export caveat applies there too). None of this is a further code change —
`scripts/ragas_score.py` already supports all four provider paths as of this round.

## 9. Both full runs actually launched; one real fix mid-flight; a second, more fundamental Groq problem forced a provider change for CraftConnect (2026-09-10, later still)

**axios**: fresh `eval:mini --prepare` run against the 65-question golden set completed for
real (verified: fresh timestamp, 65 results in `latest.json`). Export produced 65 samples but
blocked the scorer at startup: row 46 (`ax_uncert_6`) has a genuinely empty `contexts` list —
the same already-tracked telemetry gap flagged earlier, now actually enforced by
`validate_rows()`'s deliberate hard-stop (a real safety check from an earlier round, not a bug
to loosen). Per the explicit instruction not to investigate telemetry now, the pragmatic,
disclosed fix was to exclude just that one row and score the other 64
(`axios_ragas_export_64.jsonl`) rather than touch the validation or the capture hook.
The first launch also crashed once more, harmlessly: a transient DNS failure
(`getaddrinfo failed`) reaching huggingface.co for a routine embeddings-model version-check,
unrelated to NVIDIA/RAGAS logic and not something introduced this round. Fixed by setting
`HF_HUB_OFFLINE=1` (the embeddings model was already cached locally from the pilot run minutes
earlier), which also removes an unnecessary network dependency going forward. The 64-question,
384-job NVIDIA scoring run is genuinely in progress as of this writing.

**CraftConnect**: fresh `eval:mini --prepare` against the 65-question set completed for real
(verified the same way). Export produced 65 clean samples (no empty-context rows this time).
The corrected `--judge-provider groq --judge-model openai/gpt-oss-120b` run was launched — and
hit a second, independent, more fundamental problem than the model deprecation already fixed
earlier today: **CraftConnect's packed judge requests are 25,000-33,000 tokens each, but
Groq's flat free-tier TPM ceiling for any plain instruct model is 8,000** — a single request
already exceeds the per-minute budget, so it 413s every time regardless of pacing (the rate
limiter cannot fix this, the same *shape* of hard wall as Gemini's 20 RPD, just on a different
axis). Compounding it, the daily token quota (200,000 TPD) was already 99% consumed by job
45/390, with the API demanding 2-3 hour waits per subsequent retry. This was killed rather than
left to grind, on the same standing principle applied to Gemini earlier today.

I checked Groq's complete free-tier model catalog before concluding Groq was unworkable here:
the only free models with enough TPM (`groq/compound`/`compound-mini`, 70K TPM) are **agentic
systems that autonomously perform live web search and code execution** — disqualifying for two
independent reasons: (a) an agentic judge could leak CraftConnect's private code into
third-party search queries, defeating the entire reason Groq was chosen for this repo, and
(b) RAGAS's Faithfulness/Context Precision/Recall metrics require the judge to reason strictly
from the given retrieved context, not supplement it with open-web lookups. No plain Groq
free-tier model has adequate TPM for this workload — this is a structural incompatibility, not
a config mistake.

This directly contradicts something I would otherwise have quietly worked around: switching
CraftConnect's judge provider changes its privacy posture, which was the entire point of
choosing Groq for a private repo in the first place. I did not decide this unilaterally.
I checked NVIDIA's own stated data-training policy for free-tier calls before presenting
options, and found it **genuinely disputed** — NVIDIA's own docs claim stateless, no-training
processing, but at least one independent report claims free-tier inputs are logged and used to
improve NVIDIA's models, and I could not resolve the conflict with further research. I put this
to the user directly, with four real options (switch to NVIDIA and accept the caveat, truncate
judge contexts to fit Groq's ceiling, wait/retry on Groq as-is despite it not actually fixing
the structural problem, or pause CraftConnect and report axios only). **The user chose to
switch CraftConnect to NVIDIA, explicitly accepting the disputed-privacy caveat.**

CraftConnect is now queued to run with `--judge-provider nvidia --judge-model
nvidia/nemotron-3-super-120b-a12b` (identical setup to axios), sequenced to start after axios's
NVIDIA run finishes rather than run concurrently — both would draw on the same NVIDIA account's
shared ~40 RPM budget, and running them at once would throttle both. All code comments and both
methodology docs have been updated to disclose this two-step Groq failure and the accepted
privacy caveat, not just the provider swap itself.

**A real secret-exposure bug was also found and fixed in this pass, unprompted**: `.env.example`
— documented as "safe to commit, no real secrets" — had the user's actual `NVIDIA_API_KEY`
value sitting in it in plaintext (with the same stray-space typo already fixed in the real
`.env`, suggesting it was pasted into the wrong file originally). Confirmed via full git history
that it was never actually committed, but it sat in the working tree in a file meant to be
shared, and was echoed into this session's own transcript when the file was read earlier.
Scrubbed immediately (restored to an empty placeholder, matching the other two key lines);
flagged directly to the user with a recommendation to rotate the key out of caution, since a key
that appeared in a conversation transcript should be treated as potentially exposed regardless
of git history.
