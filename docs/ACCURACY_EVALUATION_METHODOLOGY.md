# RepoGuide Accuracy Evaluation Methodology

**Status (updated 2026-09-10): harness + export implemented and confirmed working end to end.
Both golden sets scaled to 65 questions each (`axios_golden_ragas.json`, `craftconnect_golden_ragas.json`
— scaled to 50 first, then extended to 65 the same day while the first scoring runs were already
in progress; see "Scaled sets" below for the two-step authorship history)
and RAGAS scoring is running against both — see "Live run status, 2026-09-10" below for real,
current numbers and corrected, load-bearing findings about Gemini's actual free-tier daily quota
(20 RPD observed, not the 250 RPD previously documented here) and Groq's free-tier TPM ceiling
being structurally too small for CraftConnect's request sizes. Judge model finalized 2026-08-29
as a per-repo split — Gemini free tier for axios (public), Groq free tier for CraftConnect
(private, no training on data) — after two rounds of revision from the original Claude-API
sketch; **both legs have since moved to NVIDIA as of 2026-09-10** (see "Judge model" below for
why, and the privacy caveat CraftConnect's move required accepting). See
"Judge model: split by provider, per repo, not Claude" below and "Implementation notes" for the
full reasoning. Originally designed and specified 2026-08-23.** This document defines a
standardized, externally-recognized evaluation method for RepoGuide's answer accuracy,
replacing the ad hoc "does this look right" judgment calls that have driven every prior
finding in `LIMITATIONS.md` and `ROADMAP.md` with a named, reproducible framework that
anyone in the AI/RAG community would recognize and could independently re-run.

## Why this framework, specifically

RepoGuide's chat and MCP surfaces are, structurally, a Retrieval-Augmented Generation (RAG)
system: a question comes in, `EvidencePacketBuilder` retrieves and packs evidence, the local
model synthesizes an answer grounded in that evidence, and `AnswerGate` mechanically checks
the result before delivery. That is exactly the shape **RAGAS** (Retrieval Augmented
Generation Assessment) was built to evaluate — it is the most widely cited, actively
maintained open-source evaluation framework for RAG systems, with defined metrics that map
directly onto RepoGuide's own architecture rather than requiring a bespoke rubric invented
for this project. Confirmed current as of this writing (docs updated December 2025,
`github.com/vibrantlabsai/ragas`).

This does not replace `AnswerGate` or the existing `eval:mini` harness — it sits alongside
them, and is deliberately built to reuse the existing `QueryPipelineHarness` execution path
(see "Harness integration" below) rather than duplicate it. What it adds that the existing
tooling does not have:
- A named, external, third-party-recognizable methodology, not a custom in-house rubric.
- **A judge model that is NOT the model being evaluated.** Every existing automated score in
  `scorers.ts` is either a regex heuristic or (for `grounding`) a check against RepoGuide's
  own evidence packet, computed by RepoGuide's own code. Using `qwen2.5-coder:7b` — the same
  model generating the answers — to also judge those answers would be self-evaluation bias, a
  well-documented pitfall in LLM-as-judge literature.
- A public, reproducible run against a real open-source repo (axios), so the resulting number
  is not just "trust us" — anyone can clone axios, run this harness, and get a comparable
  score.

### Judge model: split by provider, per repo, not Claude

**Status (2026-09-10): both axios and CraftConnect now judged by NVIDIA.** axios switched from
Gemini (20 RPD wall). CraftConnect switched from Groq in two steps: first its model
(`llama-3.3-70b-versatile` deprecated mid-run), then the provider entirely, after discovering
Groq's free tier has NO plain instruct model with enough tokens-per-minute headroom for
CraftConnect's packed-context request sizes (25K-33K tokens/request vs. an 8K TPM ceiling —
a structural, not pacing, incompatibility; see "Live run status" below). This means the
original privacy-driven Groq-for-private-repos rationale no longer holds for CraftConnect on
this free tier — flagged explicitly, not silently dropped; see the NVIDIA bullet below for the
disclosed caveat this required accepting. See "Live run status" below for both real,
live-discovered problems and the corrected setup — this section describes the
history of how the split was chosen; the 2026-09-10 corrections are layered on top of it,
not a rewrite of the original reasoning (public-vs-private judge routing is unchanged).

The independent judge originally sketched here was Claude (Sonnet) via the Anthropic API —
the strongest available option and the most "standard RAGAS setup" a reader would recognize.
That was superseded twice, in conversation with Rohan on 2026-08-29:

**First pass:** swap Claude for a second, local Ollama model, to avoid needing an API key at
all and stay consistent with RepoGuide's own local-first positioning. Real cost: a local
judge is very likely weaker at nuanced faithfulness/relevancy judgments than a frontier
hosted model.

**Second pass, current:** Rohan asked for free-tier hosted alternatives instead of a weak
local judge, which surfaced a real distinction the first pass glossed over — the judge sees
the *retrieved evidence context* for every question, not just the question and answer, and
axios (public) and CraftConnect (Rohan's own private repo) have very different stakes for
where that context is allowed to go. The final split:

- ~~**axios → Gemini** (`gemini-2.5-flash`...)~~ **Retired 2026-09-10, see below.** Originally:
  Frontier-class judge quality via Google AI Studio's free tier, no credit card. Google's free
  tier explicitly uses free-tier inputs/outputs to improve its models — a real privacy cost, but
  axios is a public repo, so its retrieved context carries no confidentiality concern regardless
  of where it's sent. **Correction (2026-08-29)**: an earlier version of this doc quoted a 1,500
  requests/day free-tier figure for Gemini Flash — that number is real but applies to a
  different, higher tier; `gemini-2.5-flash`'s documented free tier is **10 RPM / 250 RPD /
  250K TPM**. **Second correction (2026-09-10, the one that actually mattered)**: the REAL daily
  cap hit against a live project/key was **20 RPD, not 250** — see "Live run status" below.
  Retired as axios's judge for this reason; `gemini` remains a supported `--judge-provider` in
  `scripts/ragas_score.py` for anyone whose project/key gets the documented, higher quota.
- **axios → NVIDIA** (`nvidia/nemotron-3-super-120b-a12b` via build.nvidia.com's free NIM
  catalog, no credit card — **adopted 2026-09-10**, replacing Gemini). Real free-tier rate
  limit, looked up directly rather than assumed from Gemini/Groq's numbers: NVIDIA publishes no
  official RPM/RPD figure on a docs page; the real, well-corroborated number comes from
  NVIDIA's own developer forum, where numerous independent free-tier users report hitting 429s
  at exactly **40 RPM** and an NVIDIA moderator's own reply confirms the ceiling without
  disputing that figure. No published daily cap was found — a materially different, and so far
  less punishing, risk profile than Gemini's hard 20 RPD wall.
  **Model choice, corrected after a live-probe discovery**: the originally intended
  `meta/llama-3.3-70b-instruct` (ChatNVIDIA's own documented default model) looked right on
  paper but turned out to be dead — it's still listed by both `ChatNVIDIA.
  get_available_models()` and the catalog's own `GET /v1/models`, but a real
  `chat/completions` call returns `410 Gone`, retired 2026-08-26. Six other listed 70B+ models
  tried next (`llama-3.1-70b-instruct`, Llama 4 Scout/Maverick, two more Nemotron/Llama 70B
  variants, `nemotron-4-340b-instruct`, `llama3-chatqa-1.5-70b`, `llama2-70b`, `mixtral-8x22b`)
  all 404'd or 410'd too — the catalog listing does not reflect what a given free-tier account
  can actually invoke, only a live call does. `nvidia/nemotron-3-super-120b-a12b` is what a
  live probe confirmed actually works: NVIDIA's current-generation Nemotron 3 line, a
  120B-total/12B-active MoE reasoning model — larger and newer-generation than the requested
  "Llama 3.1/3.3-70B-class or better" floor, and architecturally distinct from `qwen2.5-coder:7b`
  (the generator). Judge quality is otherwise untested by this project. One operational note
  discovered live: this is a *reasoning* model (emits a `reasoning_content` chain-of-thought
  block before its answer), which blew through `ChatNVIDIA`'s default token budget and failed
  nearly every job with `LLMDidNotFinishException` until `max_completion_tokens=8192` was added
  to the client config.
- **CraftConnect → Groq, then NVIDIA (two separate real problems found on Groq, in sequence).**
  First: `openai/gpt-oss-120b` via Groq's free tier (30 RPM / 1,000 RPD / 8,000 TPM / 200,000
  TPD per Groq's own rate-limits docs). Groq's terms prohibit training on customer inputs, free
  tier or paid — the property that mattered here, since CraftConnect's retrieved code context is
  exactly what a hosted judge would otherwise be free to learn from. **Model corrected
  2026-09-10**: the original choice, `llama-3.3-70b-versatile`, was deprecated by Groq (confirmed
  via Groq's own `/docs/deprecations` page) and was discovered live, mid-scoring-run,
  hard-failing 82% of jobs with `model_not_found` 404s. `openai/gpt-oss-120b` was Groq's own
  top-listed migration recommendation for that exact model.
  **Provider abandoned entirely, same day, for a second and more fundamental reason**: once a
  real full-scale run actually reached Groq with `openai/gpt-oss-120b`, CraftConnect's packed
  judge requests (25K-33K tokens each — its evidence packets run large) immediately 413'd
  against Groq's flat 8,000 TPM ceiling. This is not a pacing problem the rate limiter can fix —
  a single request already exceeds the per-minute budget on its own, the same *shape* of hard
  wall as Gemini's 20 RPD (a ceiling no client-side pacing can work around), just on a different
  axis (tokens/minute instead of requests/day). Checked Groq's full free-tier model list for an
  alternative before giving up on Groq: the only free models with enough TPM headroom
  (`groq/compound`/`compound-mini`, 70K TPM) are **agentic systems that autonomously perform live
  web search and code execution** — disqualifying for two independent reasons, not just one:
  (a) an agentic judge could leak CraftConnect's private code into third-party search queries,
  defeating the entire reason Groq was chosen for this repo, and (b) RAGAS's Faithfulness/Context
  Precision/Recall metrics require the judge to reason strictly from the given retrieved context,
  not supplement it with open-web lookups. No plain, non-agentic Groq free-tier model has
  adequate TPM for this workload.
  **Switched to NVIDIA 2026-09-10** (`nvidia/nemotron-3-super-120b-a12b`, same model and setup as
  axios) — **with an explicitly disclosed, unresolved privacy caveat**: NVIDIA's own
  documentation states free-tier requests are processed statelessly with no training on
  prompts/responses, but at least one independent report disputes this specifically for
  free-tier usage, and the conflict was not resolved by further research. This materially changes
  CraftConnect's privacy posture from the original Groq guarantee — surfaced to the user directly
  as a decision, not defaulted past silently, and the user chose to proceed with NVIDIA accepting
  this caveat. Revisit if NVIDIA later publishes an unambiguous free-tier data policy, or if
  CraftConnect's evidence-packet size is reduced enough to fit Groq's 8K TPM ceiling.

### Free-tier limits are the real constraint

RAGAS does not make one judge call per question — Faithfulness decomposes the answer into
claims and verifies each one, ResponseRelevancy generates several reverse-engineered
questions, and Context Precision/Recall each reason over the full retrieved-context set
(axios's packed contexts already measured at ~24.8 per question). Five LLM-scored metrics ×
50-100 questions is very likely several hundred to low-thousands of judge calls per repo, well
past Gemini's 250 RPD and plausibly past Groq's 1,000 RPD too, and RAGAS's own `evaluate()`
defaults to 16 concurrent workers with no rate-limit awareness — that alone will 429 against
either free tier immediately.

`scripts/ragas_score.py` now passes a `RunConfig` with conservative `max_workers` (2 for
Gemini, 5 for Groq, 3 for NVIDIA, overridable via `--max-workers`) and generous retry/backoff
(`max_retries=15, max_wait=90`) so a run throttles and recovers instead of failing outright —
but a 50-100-question run may still legitimately need to span multiple days per repo to stay
under the daily caps. Run the 22-question axios pilot first specifically to get a real,
measured call count before assuming the full scaled run fits in a day.
- **`ollama` (local) remains supported** as a fourth `--judge-provider` option in
  `scripts/ragas_score.py`, for anyone who wants zero external calls at all, at the cost of
  the weakest judge quality of the four.

**Correction, live-measured 2026-09-10: Gemini's real free-tier daily quota for
`gemini-2.5-flash` is 20 requests/day, not 250.** Re-running the 22-question pilot with the
current script (rate-limiter included) surfaced real `429 RESOURCE_EXHAUSTED` errors from
Google's own API with the quota violation spelled out explicitly:
`quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier', quotaValue: '20'` — after only
8 of 132 judge-jobs. This is a **different, orthogonal constraint** from the RPM-bursting bug
the rate-limiter was built to fix, and the rate limiter cannot address it: pacing requests
per-second controls how fast a burst arrives, but has no mechanism to enforce or work around a
hard per-day ceiling — a perfectly-paced stream of calls still exhausts a 20/day quota after the
20th call, regardless of how slowly they're spaced. The RPM fix itself is confirmed working as
designed: the first several jobs completed with real, expected pacing (17-40s each, no
immediate repeated 429s the way the original bug manifested), and only the ninth-and-later jobs
hit the wall, at which point every subsequent call keeps 429ing until the daily quota resets
(next UTC/Pacific-midnight boundary), not from anything this script can fix. Practical
consequence: a 50-100 question scaled run against Gemini needs closer to **weeks**, not days, of
real wall-clock time at a genuine 20 calls/day ceiling, given a single question's Faithfulness +
Context Precision/Recall metrics alone can need dozens of calls. Whether 20 RPD is a hard
platform-wide free-tier number or specific to this Google Cloud project/API key (e.g. an
unverified project, a newly-created key not yet on the standard allocation) was not
determined — worth checking directly at https://aistudio.google.com/ or Google Cloud's own
quota console before assuming it's fixed. `scripts/ragas_score.py`'s own module docstring still
cites 250 RPD from the original documentation lookup (undisputed as a published figure, but
apparently not what this project/key actually gets); read it alongside this correction, not
instead of it. `docs/evaluation-harness.md` doesn't cite a specific quota number at all, so
nothing there needs correcting.

Whichever provider, the judge is always architecturally distinct from `qwen2.5-coder:7b`
(RepoGuide's own generator) — using the same model to both answer and judge would be
self-evaluation bias. `scripts/ragas_score.py` takes `--judge-provider {ollama,gemini,groq,nvidia}`
and `--judge-model`, reads the relevant API key from the environment
(`GOOGLE_API_KEY`/`GROQ_API_KEY`/`NVIDIA_API_KEY`, never passed on the command line), and —
for the `ollama` provider specifically, where an accidental match is actually possible —
refuses to run if `--judge-model` equals `--generator-model` (default `qwen2.5-coder:7b`).

## Metrics used, and what each one actually measures for RepoGuide

Per-question, RAGAS is given `{question, answer, contexts, ground_truth}` and computes:

| Metric | What it measures | RepoGuide-specific reading |
|---|---|---|
| **Faithfulness** | Fraction of claims in the answer that can be inferred from the retrieved contexts | An independent, LLM-judged re-measurement of exactly what `AnswerGate` tries to enforce mechanically. If this tracks `AnswerGate`'s own pass/revise/block outcome closely, that's real evidence the gate is doing its job; if it diverges, that's a finding in itself. |
| **Response Relevancy** | Does the answer actually address the question asked | Catches the `LIMITATIONS.md §1.2` failure mode (plausible-sounding answers that pad or drift off the actual question) from a different angle than the existing heuristics. |
| **Context Precision** | Of the retrieved contexts, how many were actually relevant | A direct, external measurement of retrieval quality — bears on `LIMITATIONS.md §3.5`'s disclosed "thin/off-target packets" finding. |
| **Context Recall** | Whether the retrieved contexts contain everything needed to produce the ground-truth answer | Requires a real reference answer (see Golden Question Sets below). Measures whether retrieval failure or generation failure is the dominant error mode — the single most useful diagnostic split this adds over the existing tooling. |
| **Factual Correctness** | Precision/recall of factual claims in the answer against the reference answer | This is the actual **accuracy** number in the colloquial sense the request asked for — not a proxy, a direct claim-level comparison against a human-verified reference. |
| **Semantic Similarity** | Embedding-similarity between answer and reference | A cheap, non-LLM sanity check alongside Factual Correctness — catches cases where the two disagree sharply (e.g., a factually-correct-but-oddly-scored answer) worth a manual look. |

The RAGAS score most worth quoting as "RepoGuide's accuracy" is **Factual Correctness**,
because it is the metric closest to plain-language "was the answer right." Faithfulness and
the two context metrics are reported alongside it because a single blended number (RAGAS's
own "ragas score" convention) would hide whether a problem is retrieval or generation — and
that distinction is the whole point of running this instead of just asking "did it pass."

## Golden question sets: requirements, not a new invention

Reuses the existing `GoldenQuestionSet` schema and type distribution already documented in
`docs/evaluation-harness.md` (`orientation` / `location` / `flow` / `explanation` /
`uncertainty` / `staleness`, minimum 3/5/4/3/3/1). The only addition: every question's
`expectedAnswer` field is now also literally the RAGAS `ground_truth` for that sample, so no
new authoring format is needed — the existing schema was already RAGAS-shaped, it just wasn't
being used that way.

**Authorship discipline, unchanged from the existing doc and enforced here too:** questions
are written from real, direct reading of the target repository's source, never generated by
RepoGuide itself. `axios_golden_ragas.json` (delivered with this document, see below) was
authored this way — every question and reference answer below cites the specific file and
version (`axios@1.16.1`, the version checked out in `eval_repos/axios` at authoring time) it
was verified against.

### Scaled sets (2026-09-10): `eval_data/axios_golden_ragas.json`, `eval_data/craftconnect_golden_ragas.json`

Both scaled to 50 questions, matching distributions: 7 orientation, 14 location, 9 flow,
11 explanation, 7 uncertainty, 2 staleness — well past the documented structural minimum (19),
at the low end of the requested 50-100 range (a deliberate choice given the real time cost of
hand-verifying each question against source; see "What's still open" below).

- `axios_golden_ragas.json` scaled from the original 22-question pilot by reading further into
  `lib/core/{Axios,InterceptorManager,AxiosError,transformData}.js`, `lib/cancel/CancelToken.js`,
  `lib/defaults/index.js`, and `lib/helpers/{buildURL,cookies,isURLSameOrigin,formDataToJSON,
  validator,composeSignals,resolveConfig,throttle}.js` — files the original 22 didn't touch.
- `craftconnect_golden_ragas.json` authored from scratch, grounded in direct reading of
  CraftConnect's real source (`app/main.py`'s lifespan, `app/core/{auth,gemini_config,supabase}.py`,
  `app/utils/system_checks.py`, `app/routers/studio_write.py`, `app/agents/{orchestrator_agent,
  mission_orchestrator,artisan_trust_profile_agent,rag_retriever_agent,artifact_manager}.py`,
  `craft_classifier_agent/agent.py`, `app/llm_backends/llm_router.py`, `app/database/interview_db.py`),
  cross-checked against `craftconnect_new_developer_questions_2026-09-06.md`'s own already-verified
  facts from an earlier session (also direct-source-grounded, not RepoGuide- or memory-generated).
  One real, live-verified correction to that earlier document's own unconfirmed guess: it flagged
  README's claimed LLM fallback order (`Nova 2 → Groq → Gemini → Ollama → Mock`) as unread from
  source; `app/llm_backends/llm_router.py`'s actual `get_backend()` code confirms this order is
  exactly right, with one bonus finding — the constructor's own log message claims "4 backends"
  while the code literally constructs 5 (`nova2`, `gemini`, `groq`, `ollama`, `mock`), a real,
  pre-existing off-by-one in CraftConnect's own source, now one of the golden set's staleness
  questions.
- **A real, pre-existing schema bug was found and fixed while scaling, in the original 22
  questions, not introduced by this round:** the 3 original `uncertainty` questions carried
  `"uncertaintyExpectation": "should-abstain-or-hedge"` — a bare string, not the
  `{ shouldAdmitUnknown: boolean, forbiddenConfidentClaims?: string[] }` object shape
  `src/evaluation/types.ts`'s `UncertaintyExpectation` interface actually requires.
  `goldenQuestionLoader.ts`'s own validation (`!question.uncertaintyExpectation`) didn't catch it
  since a non-empty string is truthy; `scorers.ts`'s `question.uncertaintyExpectation?.forbiddenConfidentClaims`
  access was silently degrading to `[]` via optional chaining instead of erroring. Fixed by
  converting all 3 to the real object shape (ids/question/expectedAnswer text unchanged) — this
  didn't affect RAGAS scoring (which never reads this field at all) but did silently no-op a
  scoring signal in `npm run eval:mini`'s own separate uncertainty-scoring path for those 3
  questions until now.
- **Extended the same day to 65 each** (9 orientation / 18 location / 12 flow / 14 explanation /
  9 uncertainty / 3 staleness), while the first Gemini/local-generation runs from the 50-question
  scale were already in progress — a deliberate use of the real wall-clock wait time the free-tier
  quota (see below) imposed anyway, not a second, separate task. axios's +15 came from reading
  `lib/core/AxiosHeaders.js`, `lib/helpers/parseHeaders.js`, `lib/helpers/speedometer.js`, and
  `lib/utils.js`'s `findKey`/`merge`. CraftConnect's +15 came from reading
  `app/services/mission_service.py` and `app/routers/studio_read.py`, which surfaced a real,
  previously-unconfirmed finding: `studio_read.py` has its OWN, separately-implemented
  `_check_ownership()`, distinct from `studio_write.py`'s `verify_ownership()` — for a mission
  with no `owner_id` set, `studio_write`'s check would reject a non-admin (a null owner_id never
  equals a real user id) while `studio_read`'s check gates its entire body on
  `owner_id is not None` and silently allows access when that's false. A genuine divergence, not
  a naming difference, now captured directly in the golden set (`cc_orient_9`, `cc_flow_12`,
  `cc_expl_14`) rather than left as the open question the original corpus doc posed.
- **Important limitation on the runs already launched before this extension**: the first
  `eval:mini` invocations for both repos were already running against the 50-question files when
  the extension to 65 happened, and `eval:mini` reads its question file once at startup — so
  those specific runs (and everything chained from them: the RAGAS exports and scoring launched
  in this round) only ever cover the original 50 per repo, not the +15. The 15 new questions per
  repo are real, validated, and ready, but need a fresh `eval:mini` invocation to actually be
  exercised — noted here so the 65-question count isn't mistaken for what the in-flight runs are
  actually scoring.
- **What's still open**: neither set reaches the top of the requested 50-100 range. 65 is a
  deliberate stopping point for this round, not a ceiling — scaling further is a legitimate,
  cleanly-scoped follow-up.

## Harness integration

**Reuses `QueryPipelineHarness` as-is for question execution — do not rebuild the pipeline
runner.** The one real gap: `PipelineQuestionOutput`/`EvalQuestionResult`'s `capturedContext`
(`src/evaluation/types.ts`) carries retrieved-item **identifiers** (`retrievedChunkIds`,
`citedFiles`), not text. RAGAS's `contexts` field needs the actual retrieved text the model
saw. `queryEvidenceExporter.ts` is deliberately NOT the right reuse target for this — its own
header comment states it exports "references only, never evidence content" by design (staleness
safety). Getting real content requires capturing `EvidencePacket.items[].content`/`.facts` at
the point `EvidencePacketBuilder.buildPacket()` returns it during a harness-driven run, before
synthesis — the harness needs a new, eval-only capture hook, not a repurposed production one.
The exact lowest-risk place to add that hook is left to whoever implements it against the
current pipeline call chain (`queryPipelineHarness.ts` → wherever it invokes the dispatcher),
since that call chain is exactly the kind of thing that needs to be read against current
source and verified by running the existing `eval:mini` regression, not guessed at from
outside.

**Export function needed:** given an `EvalRunResult` (already produced by the existing,
working harness) plus the newly-captured per-question context text, produce a RAGAS-schema
JSONL:
```json
{"question": "...", "answer": "...", "contexts": ["...", "..."], "ground_truth": "..."}
```
one line per golden question, keyed by the same `id` for traceability back to the source
`EvalQuestionResult` (needed when triaging a low score — you want to go straight back to the
full captured answer/telemetry, not just the four RAGAS fields).

## Scoring

`scripts/ragas_score.py` (delivered with this document, see below): a real, runnable Python
script using the actual `ragas` package, with the judge backend selected per-run via
`--judge-provider` (see "Judge model: split by provider, per repo, not Claude" above):

```bash
# axios (public) -- NVIDIA free tier (build.nvidia.com), switched from Gemini 2026-09-10
python3 scripts/ragas_score.py --input eval_data/axios_ragas_export.jsonl \
  --meta eval_data/axios_golden_ragas.json --output eval_data/axios_ragas_results \
  --judge-provider nvidia --judge-model nvidia/nemotron-3-super-120b-a12b

# CraftConnect (private) -- switched to NVIDIA 2026-09-10 after Groq proved structurally
# incompatible (8K TPM ceiling smaller than a single ~25-33K-token judge request; Groq's only
# free models with enough TPM are agentic web-search systems, unusable for a private repo's
# judge). Privacy caveat: NVIDIA's free-tier training/data-retention policy is disputed, unlike
# Groq's unambiguous no-training terms -- see "Judge model" above before treating this as settled.
python3 scripts/ragas_score.py --input eval_data/craftconnect_ragas_export.jsonl \
  --meta eval_data/craftconnect_golden_ragas.json --output eval_data/craftconnect_ragas_results \
  --judge-provider nvidia --judge-model nvidia/nemotron-3-super-120b-a12b
```

Needs `NVIDIA_API_KEY` (NVIDIA, used for both repos above as of 2026-09-10) in the environment
— `GOOGLE_API_KEY` (Gemini) and `GROQ_API_KEY` (Groq) also still work as `--judge-provider`
options but are no longer used by either repo's actual run (see "Retired"/"abandoned" notes
above). All three are free to obtain with no credit card (https://build.nvidia.com/,
https://console.groq.com/keys, https://aistudio.google.com/apikey). RepoGuide's own generation
stays fully local/Ollama either way — only the scoring step makes an external call, and only
for whichever repo's evaluation that provider is actually appropriate for.

## What this does and does not tell you

**Does:** produce a real, named, third-party-reproducible number for how often RepoGuide's
answers are factually correct against a verified reference, with retrieval vs. generation
failure attributable separately.

**Does not:** replace the need for `LIMITATIONS.md`'s qualitative findings. RAGAS scores a
sample of questions against a fixed reference; it will not by itself discover a new failure
class the way the branch-logic investigation (`§1.1`) did — that came from noticing a pattern
across failures, not from a metric crossing a threshold. Treat a RAGAS run as validating (or
refuting) the existing qualitative findings with a number, not as a replacement for reading
what actually went wrong on the low-scoring questions.

**Does not, on its own, retire the local-CI-blind-spot problem.** Like `eval:mini` and the
adversarial suite before it, this requires a resident Ollama model and cannot run in GitHub
Actions — it is, and should stay, a manual/scheduled local run, not a per-PR gate. Say so
explicitly in whatever report cites its numbers, so a reader doesn't assume this is
continuously re-verified the way `npm run test:unit` is.


---

## Implementation notes (2026-08-29)

Where the implementation departed from the sketch above, and why. The sketch deliberately
left the capture-hook location open "since that call chain needs to be read against current
source"; this is what reading it produced.

### The capture hook went in `emitFinalAnswer`, not `EvidencePacketBuilder.buildPacket()`

The design doc proposed capturing where `buildPacket()` returns. The better seam turned out
to be the **existing** eval-only `shadowContext` token in `queryDispatcher.ts`, which was
already gated behind `emitEvaluationContext` — a flag only the eval harness sets — and
already parsed by `queryPipelineHarness.ts`. Extending it added the text alongside the
identifiers it already carried, rather than introducing a second capture mechanism (which
`CLAUDE.md`'s Definition of Done #3 forbids).

That seam is also the point where both delivery paths converge: `emitFinalAnswer` is called
by the single-shot path *and* by `runDecomposedQuery` with its merged `unionPacket`, so a
decomposed answer reports the union of evidence its sub-answers used. Hooking the builder
would have fired once per sub-question and needed re-merging anyway.

Two further delivery paths had to be wired before coverage was complete, both found by
running the harness rather than by reading:
- the **gate-BLOCKED** path returns before `emitFinalAnswer`, so withheld answers exported
  no contexts. A withheld answer still retrieved evidence, and "retrieved nothing" is the
  opposite diagnosis from "retrieved, then refused to use it".
- **`explainSelection`** is a separate generator, and every `explanation`-type golden
  question runs through it.

All three now call one `evaluationContextToken(packet)` helper.

### `contexts` is the PACKED subset, not the whole packet

This one materially changes the numbers. `EvidencePacket` is the full retrieval result;
the model only ever sees what `buildEvidenceMessages`'s token-budgeted packer fits into the
prompt. On a real axios run those differ by roughly **30x — ~480 retrieved against ~16
packed**. Exporting the unpacked set would have made Context Precision judge thirty times
more contexts than the model saw and report a retrieval catastrophe that never happened.

`formatPacket` now records the ids it packs (additive to the telemetry it already returned;
the prompt text is byte-identical), `packedEvidenceIds()` exposes them by running the real
prompt builder rather than reimplementing selection, and the capture filters on them.
Measured effect on the axios export: 10,574 contexts → 546, averaging 24.8 per question.

### Type choice

`CapturedContext` gained an optional `retrievedContexts?: RetrievedContextText[]` rather
than a sibling type. The harness already threads `CapturedContext` end-to-end
(`runQuestion` → `EvalQuestionResult` → `reportWriter`); a parallel type would have meant
threading a second object down the same path. Optional so every existing construction site
stays valid — and *absent* vs *empty* are kept meaningfully distinct: absent means the
capture never ran, empty means retrieval genuinely returned nothing. The exporter reports
those separately, because collapsing them would let a silent capture regression read as
"retrieval got worse".

### Running it

```bash
npm run eval:mini -- --repo <path> --questions eval_data/<set>.json --use-existing-artifacts
npm run eval:ragas-export -- --repo <path> --questions eval_data/<set>.json --output eval_data/<repo>_ragas_export.jsonl
python3 scripts/ragas_score.py --input eval_data/<repo>_ragas_export.jsonl --meta eval_data/<set>.json --output eval_data/<repo>_ragas_results
```

`eval:ragas-export` reads the report `eval:mini` already wrote (`<repo>/.repoguide/eval/latest.json`,
overridable with `--input`) rather than re-running the pipeline — re-running would double
local model time and, worse, would score a *different* set of answers than the eval report
the numbers are compared against.
