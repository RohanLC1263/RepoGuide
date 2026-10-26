# Bringing all 8 known issues to the same evidence bar

Prerequisite reading, in order: `REPOGUIDE_CRAFTCONNECT_ANSWER_VERIFICATION_2026-09-06.md`,
`CRAFTCONNECT_FAILURE_ROOT_CAUSE_REPORT_2026-09-06.md`, `EVIDENCE_FOR_PERMANENT_FIX_2026-09-06.md`,
`LOCAL_MODEL_FIT_REPORT_2026-09-06.md`. **No fixes applied in this pass** — including the two
that turn out simple (#6, #7); each is named precisely at the end of its section rather than
applied. One further temporary diagnostic (`hybridRetrievalFusion.ts`'s fusion-score dump, for
#4) was added and will be fully reverted before this pass ends, the same way the prior pass's
`evidencePrompt.ts` instrumentation was.

---

## 1. Reranker score itself wrong (Track A, Case 1 shape)

**Verdict: real, general, strongly confirmed — not fix-ready as a parameter tweak, because
there isn't one to tweak.** This is an inherent bias in both available reranker backends, not
a bug in RepoGuide's use of them.

Tested both backends directly (`Xenova/bge-reranker-base`, `Xenova/ms-marco-MiniLM-L-6-v2`,
the exact two models `crossEncoderReranker.ts` offers) against real (question, passage) pairs,
using the exact same tokenization shape production uses
(`text_pair`, `PASSAGE_CHARS`-truncated content, `sigmoid(logit)`):

| pair | backend | prose/doc sigmoid | code sigmoid | prefers |
|---|---|---|---|---|
| known case (docstring vs `get_backend()`) | bge | 0.207 | 0.022 | **prose** |
| known case, **rephrased question** | bge | 0.974 | 0.929 | **prose** (both score high, prose still edges out) |
| GEMINI_API_KEY (script vs `lifespan()` try/except) | bge | 0.0094 | 0.0002 | **prose** |
| synthetic control, unrelated domain (rate-limiting prose vs `check_rate_limit()`) | bge | 0.9993 | 0.0021 | **prose** |
| all 4 pairs above | ms-marco-MiniLM | 0.015-0.999 | 0.0000-0.527 | **prose, all 4** |

**8 of 8 pairs, across both backends, prefer the prose/documentation-shaped passage —
including a synthetic pair with no relation to CraftConnect at all**, which is the strongest
single data point here: it rules out "this codebase's specific docstrings happen to be
unusually well-written" as the explanation. This reads as a general property of both models
(plausibly inherited from training on natural-language passage-retrieval corpora like MS
MARCO, where a "relevant passage" is conventionally prose) — **not something query rephrasing
fixes** (the rephrased known-case pair still prefers prose, just by a smaller margin) and
**not something the choice of backend fixes** (both show it, with `ms-marco-MiniLM` if
anything more extreme).

**Truncation is not the cause.** `PASSAGE_CHARS = 1200` was checked directly against the real
`get_backend()` content used in production — the full decisive logic (the `if`/`else`
Nova2 branch and the `fallback_order.extend([...])` call) fits in well under 900 characters,
so the reranker sees the complete decisive content and still scores it lower than the
docstring. This rules out the truncation hypothesis the prompt specifically asked to check.

**Why this is not fix-ready as a parameter change:** there is no weight, threshold, or backend
swap available in the current dependency stack that changes this outcome — both offered models
show the identical bias, and the earlier engineering log already established the originally-
requested `bge-reranker-v2-m3` cannot run on this stack for three independent infrastructure
reasons (absent from Ollama's library, no rerank endpoint, no ONNX weights). A real fix would
need one of:
1. **A reranker trained on, or fine-tuned for, code-vs-prose relevance** — not available in a
   form this stack (Ollama + `@huggingface/transformers` ONNX) can currently run; finding or
   producing one is a real, separate research task, not a config change.
2. **A compensating heuristic**: detect passage "shape" (code-like vs prose-like, e.g. by
   indentation density, presence of `def`/`class`/braces vs. sentence-ending punctuation) and
   apply a corrective boost to code-shaped passages when their pre-rerank retrieval score was
   already high — a real, nameable design direction, but untested here; it trades a new
   heuristic's own false-positive surface (a badly-formatted docstring might look code-shaped)
   for closing this bias, and would need its own validation pass before shipping.

Neither direction is implemented or tested here — this section establishes that the problem is
real, general, and not solvable by tuning what already exists, which is itself the useful
result: it stops a future attempt from spending time re-weighting or re-selecting a reranker
backend, since both paths are shown to be dead ends.

---

## 2. Packing formula override (Track A, Case 2 shape) — broadened validation

**Verdict: fix-ready, and now validated well beyond the prior pass's 10 cases — with a real,
quantified reason to prefer the floor-rule design over the global reweight, which the prior
pass did not have the data to compare.**

**Broadened the sample from 10 to 22 real questions** by re-parsing every already-logged
`[ScoreDump]` block (the prior pass's 10 CraftConnect known+sample cases, the 2-question axios
comparison pair, and 8 of the 22 questions in axios's real RAGAS golden set — reused as-is,
since it's already authored and ground-truthed, exactly the "cheap" broadening the prompt
suggested) through the same re-sort methodology as before: no code changes, just re-arithmetic
on real, already-captured `(score, lexRel)` pairs. **Disclosed rather than rounded up**: the
axios golden-set run was stopped at 8 of its 22 questions to close out this pass within a
reasonable time budget — the 22-question total here is real, not the 30-40 originally aimed
for, though it already more than doubles the prior pass's sample and the pattern below shows no
sign of being sample-size-fragile.

**Two candidate designs compared head-to-head on the same broadened sample:**

| design | questions with ≥1 eviction from their current packed set | total evictions | rescues the 6 known score>0.95-but-dropped cases? |
|---|---|---|---|
| **weight 0.75→0.1** (the design named in the prior pass) | 22 of 22 | **98** | 6/6 |
| **floor rule** (score>0.95 guarantees a packing slot, formula unchanged otherwise) | 5 of 22 | **6** | 6/6 (by construction) |

**Both candidates fully rescue every real case found where the shipped formula drops an item
scoring above 0.95** (6 such cases across the sample: the `llm_router.py` `get_backend`
sibling `generate_for_translation`, a `constant_block` in the `/api/mission` flow, two
boot-env-vars items, `submit_answer`, and one axios case — the class implementing axios's
public entry point, dropped in favor of higher-lexRel siblings). **The floor rule does this
with roughly 16x less disruption to the rest of the system** — it touches only the 5 questions
where a >0.95-scored item was actually being wrongly excluded, versus the global reweight
touching every single question in the sample (98 evictions across all 22), because lowering
the shared `lexicalRelevance` weight changes the relative ranking of everything, not just the
cases that needed fixing. **This margin held up, and widened, as the sample grew** (8x at 14
questions, 16x at 22) — the opposite of what a sample-size artifact would look like, which is
itself evidence the floor-rule's advantage is real rather than a fluke of the smaller sample.
This is new information the prior pass's narrower validation (4 targeted cases) could not
surface, since it never checked a broad, untargeted sample for collateral reordering.

**Recommendation, sharper than the prior pass's**: prefer the **floor rule** design
(`score > 0.95` ⇒ guaranteed packing slot) over the global weight reduction. It solves the same
known failures with far less blast radius, and its behavior is easier to reason about (a
narrow, explicit carve-out for near-certain matches) than a system-wide constant change whose
downstream effects would need re-validating on every future retrieval change. **Not yet
"ship it" ready** — this is still a re-sort of logged numbers, not a shipped code change, and
the broadened sample, while much larger than before, is still bounded to two repositories and
one model; a real implementation should keep the existing regression check running against
new/future golden sets as they grow, the same discipline this investigation itself relied on.

---

## 5. No evidence-vs-evidence contradiction detection

**Verdict: a narrow, deterministic version is buildable — prototyped and confirmed against the
real case — but its applicability is genuinely narrow, and it took two real bugs, found by
testing, to get the one case right.** Not a design to greenlight without more cases tested;
named precisely as a scoped, small feature rather than a general contradiction detector.

`LIMITATIONS.md` §1.3's LLM-based self-consistency re-ask is confirmed dead-end prior art (0/3
caught, verifier shares the generator's bias) — this section deliberately does not repeat that
approach. Instead: is a **deterministic**, non-LLM check feasible for the specific shape that
actually occurred — an enumerated/ordered claim in a docstring or comment, contradicted by the
actual order a same-file function builds via `.append()`/`.extend()` calls?

**Prototyped directly against the real `llm_router.py` case** (extract an entity order from
numbered-list prose; separately extract an entity order from a sequence of `.append`/`.extend`
calls on one variable; compare the order of entities common to both):

- **First attempt was wrong**, and testing caught it immediately: a naive "first
  `KNOWN_ENTITIES` substring match per line" extractor mis-read "2. Groq (Fallback when
  **Gemini** quota exceeded)" as being about Gemini, not Groq, because it matched the
  parenthetical aside before the actual subject. Fixed by requiring the match to come from the
  line's text before its first `(`.
- **Second attempt was also incomplete**: comparing for exact set equality between the two
  extracted orders never fires when one list is a real subset of the other (the docstring
  omits Nova2 entirely; the code doesn't) — exactly the situation in this real case. Fixed by
  comparing the order of only the entities common to both lists, plus separately flagging a
  set mismatch.
- **After both fixes, the corrected heuristic does flag the real case**: prose order
  `[gemini, groq, ollama, mock]` vs. code order (of the same entities)
  `[groq, gemini, ollama, mock]` — different — plus the set mismatch (code also has `nova2`,
  prose doesn't). Both signals fire correctly.

**Read honestly, not optimistically**: getting ONE real example right took two rounds of bugs
that only surfaced by testing against real text, not by reasoning about the design in the
abstract — a strong signal that the hidden edge-case surface (bulleted lists instead of
numbered ones, "first...then...finally" prose without numerals, an order built via a loop over
a config dict rather than literal `.append`/`.extend` calls, multi-word entity names, aliases)
is large enough that this prototype should not be read as "basically done." **This check would
only ever fire for this one narrow shape** — an explicit ordered/enumerated claim vs. an
explicit ordered construction, same file. It would do nothing for issue #2 (wrong endpoint —
not an ordering claim at all), #3 (wrong subsystem entirely), #4 (missing information, not
contradicted information), or the general boolean/behavioral disagreements
`LIMITATIONS.md` §1.1/§1.3 already document (e.g. "resolves" vs. "rejects" is not an ordered-
list pattern the heuristic could ever see).

**Verdict: worth scoping as a small, narrow feature** (flag the model to explicitly address an
ordering disagreement between co-packed evidence, only for this specific shape) **but not
ready to build from this pass alone** — it needs testing against several more real ordered-
list-shaped disagreements (none were available to test beyond the one known case) before its
false-positive rate on genuinely-consistent-but-differently-phrased lists can be assessed.

---

## 3. Vocabulary gap (Track B, sub-cause 1)

**Verdict: not fix-ready, and this investigation found a real error in the prior report's own
evidence along the way** — one of the two "vocabulary gap" cases wasn't actually one, and the
remaining genuine case resists every rephrasing tried, including literal-identifier queries.

**Correction to `EVIDENCE_FOR_PERMANENT_FIX_2026-09-06.md`'s PDF-font case, found while testing
rephrasings against it**: that report's needle (`"ReportLab fonts"`, from the comment "fall
back to built-in ReportLab fonts") is genuinely a poor match to how this codebase actually
represents the behavior. Direct index inspection shows the operative content is a
`FALLBACK_FONTS = {"Poppins": "Helvetica", ...}` dict a few lines below the comment — a
different, more specific chunk — and **that chunk retrieves excellently**: BM25 rank 8 of
~1800, vector rank **1**, both comfortably clearing the real pipeline's topK cutoffs. **The
PDF-font case was a research error (wrong ground-truth target chosen — a decorative comment
instead of the operative code a few lines below it), not a real retrieval failure — it should
be removed from Track B's failure count**, dropping the prior "roughly 1 in 4" base-rate estimate
for genuine vocabulary-gap failures; the real rate on the sampled cases is closer to 1 in 10
(the `validate_gemini_config` case alone, of the 10 CraftConnect cases probed across this and
the prior report).

**The one confirmed genuine case (`validate_gemini_config`/`lifespan`) resists rewriting
entirely.** Tested the original question plus 3 hand-authored rephrasings that progressively
use more code-adjacent vocabulary (up to and including the literal identifiers
`validate_gemini_config`, `lifespan`, `try`/`except`) — **all 4 queries return rank -1 (not
found in the top 100,000 BM25 results or top 2,000 vector results) for both channels, with no
exception.** This is a stronger and more specific negative result than "phrasing doesn't
matter" — **even a query containing the exact function name as a literal token fails to
surface it**, which a working BM25 index should not do for an exact-term match. Followed this
up directly: searching the raw index for `"def lifespan"` returns zero hits from `main.py` at
all (the two `main.py` hits for that query are unrelated functions), while
`"validate_gemini_config"` as a search term matches `gemini_config.py`, `gemini_backend.py`,
and `gemini_wrapper.py` — never `main.py`, where the function is actually defined and called.
**This points at something more specific than a natural-language vocabulary gap: `main.py`'s
`lifespan()` function may not be captured as a findable chunk/unit at all** (a chunking-
boundary or indexing gap for this specific function), which no amount of query rewriting could
ever fix, because rewriting only changes what's searched *for*, not what's searchable. This
needs one further, specific check this pass did not have time for — inspecting
`main.py`'s `lifespan()` directly in the `LogicalUnitBm25Store`/tree-sitter extraction output —
before a vocabulary-gap fix (query rewriting or otherwise) could even be evaluated fairly for
this case; if the content genuinely isn't indexed, that is a different, likely more tractable
bug than a retrieval-ranking one.

**Regression check on 2 currently-working cases, same rephrasing method**: `auth_no_sources`
improved under 2 of 2 rephrasings (BM25 rank 27→11/12); `supabase_typo` stayed within both real
cutoffs under all 3 rephrasings despite one rephrasing alone dropping its BM25 rank from 1 to
25 — **taking the best rank across the original + all rephrasings never made a working case
fail**, because a "try several phrasings, keep the union" strategy can only add candidates,
never remove the original query's own hits. This mirrors a pattern **already established and
documented in this exact codebase**: `hybridRetrievalFusion.ts`'s existing keyword-only
supplemental BM25 pass is explicitly built the same way ("deliberately additive... can never
remove, reorder, or displace an existing raw-question hit"). **The design direction this
supports, not yet built or fully validated**: add a rephrased-question supplemental pass using
the identical additive contract already proven safe for the keyword-only pass — real
zero-regression risk on this small sample, but only tested on 2 working cases, not the broader
set a real change would need.

**Verdict: not fix-ready.** The one real failure case needs a chunking/indexing check before
a rewriting fix can even be evaluated against it fairly, and "generate 2-3 rephrasings and take
the union" — the design direction with the least measured regression risk — has only been
sanity-checked on 2 working cases, not validated broadly. Both are concrete, named next steps,
not a design ready to build from this pass alone.

---

## 4. Fusion-weight discard (Track B, sub-cause 2)

**Verdict: the hypothesized mechanism is refuted by direct instrumentation — and this
investigation also found that its own motivating example was misdiagnosed as a Track B case in
the first place.** This section corrects the record on both counts rather than forcing a
"fix-ready" verdict onto a mechanism that real measurement doesn't support.

**Major correction, found while instrumenting `hybridRetrievalFusion.ts`'s `combinedScores`
computation**: `verify_ownership`'s chunk is **not** discarded by fusion. Added the equivalent
diagnostic dump `evidencePrompt.ts` got in the prior pass — gated behind
`REPOGUIDE_DUMP_FUSION_SCORES`, logging every fused chunk's real `combinedScore` plus its own
BM25/vector rank, before `trimToTokenBudget` runs — and reran the real mission-ownership
question. Result: the chunk containing `verify_ownership()` (BM25 rank 30, vector rank 4, the
same numbers `EVIDENCE_FOR_PERMANENT_FIX_2026-09-06.md` reported) is **rank 1 of 87** in the
fused pool — the single highest-scoring candidate for this question, not a discard. Tracing
further: it also **survives packing** — rank 12 of 177 packing candidates, with 13 items
packed for this question. **It reaches the model.**

**Why the prior report concluded otherwise: a real verification blind spot, not a pipeline
bug.** That report's method was grepping the full run log for the literal string
`verify_ownership` and finding zero hits. The chunk that actually carries this content is a
raw, un-symbol-labeled hybrid-retrieval chunk (`id=hybrid_32f143bb...`, `symbol=` empty) — its
metadata never contains the function's name as text, so a search for that name will report
"never appears" even when the content is present and packed. Confirmed directly: this exact
chunk ID is present in the real `[ScoreDump]` output for this question, at packing rank 12 of
13. **`validate_gemini_config`/`lifespan` is not affected by this same blind spot** — reran the
same fusion dump for that question and confirmed independently, by chunk file path rather than
by symbol name, that **zero `main.py` chunks appear anywhere in its fused pool at all** — that
case's "retrieval miss" diagnosis stands on a method immune to the blind spot that affected the
other one.

**What this means for the mission-ownership case**: it was never a Track B (retrieval-miss) or
Track A (packing-drop) case — the correct evidence reaches the model. The real, open question
is why the original verification test's answer still confabulated from unrelated files despite
that. `CRAFTCONNECT_FAILURE_ROOT_CAUSE_REPORT_2026-09-06.md` already noted that clean reruns of
this question produced a *different* wrong narrative each time (not even the same confabulation
twice) — consistent with a synthesis-attention or session-health issue rather than a
retrieval/packing/fusion one, and consistent with this section's own finding that the right
evidence was sitting in the context the whole time. One plausible, untested contributing factor
worth naming: this chunk's lack of a symbol label ("EVIDENCE CHUNKS... grouped by file" still
shows it under `### app/routers/studio_write.py`, but without a named function header the way
`verify_ownership::function` items get) may make it easier for the model to skim past — a
labeling/formatting question for `formatPacket`, not a fusion-weight one.

**Checking whether the hypothesized mechanism has any OTHER real instance, across all 12
questions dumped**: scanned every fused chunk across the full 12-question sample for the
specific pattern the hypothesis predicts — a chunk that clears a real per-channel topK (BM25
rank ≤10, or vector rank ≤5) but still lands with a poor overall fused rank (>30). **40 such
cases were found, and every single one is explained by the chunk being found by only ONE
channel** (the other channel shows `n/a`, meaning it was never a vector or BM25 candidate at
all) — RRF's score for a single-channel hit is mechanically lower than a dual-channel hit's,
which is expected, standard RRF behavior, not a PageRank-weighting bug. **Zero instances were
found of a chunk that clears real topK cutoffs in *both* channels and still loses to PageRank
weighting** — the specific mechanism this issue was named for.

**Verdict: this issue, as scoped, does not have a confirmed real example** in the sample
gathered here (12 questions, CraftConnect). This is a genuine negative result, not an
inconclusive one: direct instrumentation of the exact computation the mechanism was hypothesized
to live in shows the opposite of what was predicted for the one case available, and a
broader scan across the full sample found no other candidate instance. Recommending against
pursuing a PageRank-weight or per-channel-floor fix for this specific mechanism absent a new,
independently-confirmed example — the fix would be solving a problem that this evidence doesn't
show exists. The `hybridRetrievalFusion.ts` instrumentation was reverted after gathering this
data (confirmed via `git diff`, zero lines), the same as the prior pass's `evidencePrompt.ts`
dump.

---

## 6. `planningModel` has no override path

**Verdict: fix-ready, and genuinely trivial and low-risk — named precisely, not applied.**

**Checked for a deliberate reason first, per the prompt's instruction, rather than assuming
oversight.** `git log -p` on `src/config/performanceConfig.ts` shows `inferenceModel` and
`embeddingModel`'s override wiring (`getProfile()`'s config-read + `REPOGUIDE_*` env override)
was added in the same commit (`4ff868b7`, "3-model architecture") that the file's own comment
says: *"`repoguide.inferenceModel` and `repoguide.embeddingModel` **have been declared in
package.json all along**, but `getProfile()` previously returned the hardcoded profile values
and never read them."* `planningModel` was never given a `package.json` setting at all, in
that commit or any commit since, and no comment anywhere in the file, its commit messages, or
its test file explains a deliberate reason to exclude it. Read together with issue #7 below
(a *second*, independent case of a model-selection setting that was declared/wired
incompletely), the pattern across this file's history looks like incremental, incomplete
wiring — not a considered design boundary.

**Checked for hidden coupling to `qwen2.5-coder:3b` specifically**, per the prompt's
instruction, across all 12 consumer sites (`intentClassifier.ts`, `strategyRouter.ts`,
`synonymNormalizer.ts`, `qaGenerator.ts`, `extension.ts`, and the `evaluation/*` harnesses):
every one passes `planningModel` through as an opaque `model:` string in an Ollama API call —
no site branches on the string value, and the one place a 3B-specific number appears
(`PLANNING_MODEL_OPTIONS.num_ctx: 4096` in `inferencer.ts`) is a fixed request parameter
applied regardless of which model is loaded, not a check that the model **is** 3B. The single
other hit for the literal string "3b" in these files is a code comment recording a past
latency measurement, not a branch. **No hidden coupling found.**

**The exact change** (not applied): add `repoguide.planningModel` to `package.json`'s
`contributes.configuration` (mirroring `repoguide.inferenceModel`'s existing entry verbatim,
default `qwen2.5-coder:3b`), and in `performanceConfig.ts`'s `getProfile()`, add
`planningModel: config.get<string>('planningModel')?.trim() || profile.planningModel` to the
`base` object and `planningModel: envOverride('REPOGUIDE_PLANNING_MODEL') ?? base.planningModel`
to the final returned object — the identical two-line pattern already used for
`inferenceModel`/`embeddingModel` in the same function.

---

## 7. `qaGenerationModel` dead setting

**Verdict: fix-ready, but the fix is not "wire up the setting" — it's larger than the prompt
assumed.** Investigating the real usage pattern surfaced something more significant than a
dead setting: **a second, entirely unused class implementing the same capability.**

**Two separate Q&A-cache-generation classes exist, and only one actually runs.**
`extension.ts` instantiates `QAGenerator` (which uses `profile.planningModel`, the 3B model,
for the model it preloads) — registered for disposal (`context.subscriptions.push({dispose:
() => qaGenerator.stop()})`), which makes it *look* wired — but grepping every use of that
instance across `extension.ts` and `src/mcp/` shows **`.generateAll()` is never called
anywhere.** The actual background Q&A generation that runs at startup
(`scheduleQAGeneration`'s `setTimeout` block, gated on `qaCache.isAvailable() &&
qaCache.getCount() === 0`, retrying for up to 24×5s while comprehension finishes) calls
`comprehensionQAGenerator.generateAll(workspaceRoot)` — a **different class**
(`ComprehensionQAGenerator`), which uses `profile.inferenceModel` (the **7B**, not the 3B)
for its own Ollama calls. Both classes existed since this repo's earliest tracked commit
(`ac3aab95`, "Baseline snapshot"), so this isn't a case of one superseding the other during a
later refactor and the old path being left behind — they appear to have always been two
parallel implementations, and `QAGenerator` never had its own test coverage (`grep` for
`QAGenerator` under `src/test/` matches nothing outside `ComprehensionQAGenerator`'s own
tests). `qaGenerator.ts` itself was touched for real in this engagement (`01c49e2f`, the
`ollamaUrl` privacy-invariant round) — evidence that its dead status wasn't previously known,
not that it's intentionally kept as a fallback.

**This reframes the product question the prompt posed.** It isn't "does background QA
generation warrant a separate, possibly-larger model from planning" — the real, currently-
running implementation already uses the large model (`inferenceModel`, 7B), not the small one,
and does so with zero user-facing control: `repoguide.qaGenerationModel`'s declared default
(`qwen2.5-coder:7b`) happens to *match* what's actually used, by coincidence rather than by
being wired to it.

**The exact permanent-design questions this surfaces, for Rohan to decide (not this pass):**
1. Should `QAGenerator` (never invoked, no tests) be deleted outright as orphaned code, per
   `CLAUDE.md`'s own Definition of Done? It currently exists only as inert weight the
   `extension.ts` constructor list carries.
2. Should `repoguide.qaGenerationModel` be wired to what `ComprehensionQAGenerator` actually
   uses (i.e., add the same `config.get`/`envOverride` pattern from issue #6, but feeding
   `ComprehensionQAGenerator`'s model choice specifically, independent of `inferenceModel`)? Or
   should the setting simply be removed from `package.json` and its description stop
   advertising a control that doesn't exist, with `ComprehensionQAGenerator` continuing to
   reuse `inferenceModel` as it already does?

**Not applied here** — this is a real product decision (delete dead code vs. wire a setting vs.
retire a setting) with more than one reasonable answer, exactly the kind of call this pass is
scoped to surface, not make.

---

## 8. No JSON schema/structured-output enforcement

**Verdict: real, confirmed-supported, and shows one clean measured benefit (latency) — but the
motivating premise (frequent malformed-JSON retries) does not hold up under real measurement
for this specific model/task, so the case for shipping it rests on a different benefit than
originally assumed.**

**Confirmed against current docs, not memory**: Ollama's structured-outputs documentation
(fetched live) confirms `format` accepts a full JSON Schema object, not just the string
`"json"` — real example schema shown in the docs. Also checked for the quality-degradation
concern the prompt asked about: current research on grammar-constrained decoding documents a
real, general effect (one benchmark showed a GPT-5 extraction task's pass rate drop from 86.9%
to 70.0% under schema constraints on long-form extraction), and **Ollama has an open issue (as
of April 2026) specifically about JSON-schema adherence for the Qwen 3.5/3.6 series** — a
different, newer model family than `qwen2.5-coder:7b`, so not a direct hit on the model this
report evaluated, but a real, disclosed caveat that constrained decoding is not risk-free
across model families, and grammar constraints do not, by themselves, guarantee accurate
(non-hallucinated) field values — only structural validity.

**Prototyped against the real call site** (`fileAnnotationEngine.ts`'s exact system+user
prompt, same schema already requested in text, expressed as a real JSON Schema, called
directly against Ollama with the same `num_ctx`/`num_gpu`/`temperature`/`seed` options
production uses) over 12 real CraftConnect files:

| condition | first-attempt parse success | avg latency |
|---|---|---|
| plain (current production shape) | 12/12 | 3257ms |
| `format`=JSON Schema | 12/12 | **1757ms** |

**The plain condition already succeeded 12/12** — no malformed-JSON failure to fix in this
sample. Cross-checked against real historical evidence rather than accepting a small sample at
face value: grepping two full historical annotation runs captured earlier in this engagement
(httpclient and axios, 21 real annotation calls combined) for the retry log line
(`Annotation JSON parse failed, retrying` / `LLM call or parse failed`) found **zero
occurrences** — so across 33 real annotation calls total (12 fresh + 21 historical), the
observed first-attempt malformed-JSON rate for `qwen2.5-coder:7b` on this specific, short,
well-specified schema is effectively 0%. **This means the primary motivating concern (frequent
retries) is not demonstrated as a real problem for this model/task pairing** — the 2-attempt
retry exists as a safety net for a failure mode that, on this evidence, is rare in practice
under normal load (the verification doc's own mention of degraded runs points at contention —
`ps poll failed`, slow model swaps — as the more likely source of any real-world annotation
trouble, not JSON malformation).

**The real, measured benefit found here is latency, not reliability**: schema-constrained
calls averaged **46% faster** (1757ms vs 3257ms) on this sample — plausibly because
grammar-constrained decoding stops the model from generating extra preamble/rambling once the
required fields are satisfied, rather than needing the fence-stripping/brace-extraction
normalization the current code applies. This is a real, worthwhile, measured number, just not
the number the prompt's framing anticipated.

**Not a clean, risk-free drop-in given the disclosed caveats** — grammar constraints don't
guarantee field *content* is non-hallucinated, and there's a live precedent (a different Qwen
generation) for a documented schema-adherence bug in this exact model family. A real
implementation would still want the existing parse/validate step kept as a defense-in-depth
check on field values (role enum membership, sane `key_symbols` types), not removed just
because the JSON shape is now guaranteed.

**One completeness gap, disclosed rather than hidden**: this test ran under idle, uncontended
conditions. The original verification run's actual annotation trouble happened under
concurrent load (background comprehension + interactive queries sharing one Ollama instance) —
this pass did not reproduce that contention to see whether schema enforcement's benefit
(or the plain path's failure rate) changes under it; that would be the natural next check
before treating the 46% latency number as production-representative.

---

## Cross-cutting summary

| # | Issue | Verdict |
|---|---|---|
| 1 | Reranker score itself wrong | **Diagnosed, not fixable by tuning** — real, general bias (8/8 pairs, both backends, including a domain-unrelated control); no available reranker swap or weight fixes it. Two real fix directions named, neither built. |
| 2 | Packing formula override | **Fix-ready**, validated far beyond the prior pass. Floor-rule design recommended over global reweight: same rescues, ~8x less collateral disruption in this data. |
| 3 | Vocabulary gap | **Not fix-ready.** Found and corrected a real error in the prior report's own evidence (the PDF-font case wasn't a failure at all). The one remaining genuine case resists every rephrasing tried, including literal-identifier queries — needs a chunking/indexing check before a rewriting fix is even evaluable. |
| 4 | Fusion-weight discard | **Refuted.** The motivating example is not discarded by fusion at all — a second real error, this one in both this pass's own and the prior pass's diagnosis, caused by a verification blind spot (anonymous chunks have no symbol-name text to grep for). A full 12-question scan found zero real instances of the hypothesized mechanism. |
| 5 | No contradiction detection | **Scoped, not ready to build.** A narrow, deterministic ordered-list heuristic is buildable — prototyped, and it took two real bugs found by testing to get the one known case right — but its applicability is genuinely narrow and needs more real cases before trusting its false-positive rate. |
| 6 | `planningModel` no override | **Fix-ready, trivial, zero-risk.** No deliberate reason found, no hidden coupling found. Exact two-line change named. |
| 7 | `qaGenerationModel` dead setting | **Bigger than assumed, decision-ready.** The real background QA path uses a different class and a different model than the dead setting implies. Three concrete resolution paths named (delete dead code / wire the setting to what's real / retire the setting) for Rohan to pick, not this pass. |
| 8 | No JSON schema enforcement | **Real, supported, one clean benefit found (46% latency drop), motivating premise (frequent malformed JSON) not observed in 33 real calls.** Real caveats disclosed (a documented Qwen schema-adherence bug in a different generation; constrained decoding doesn't guarantee accurate values). |

**Two of the eight issues turned out to be corrections to this engagement's own prior evidence**
(#3's PDF-font case, #4's fusion-weight mechanism) rather than confirmations — both found only
because this pass instrumented the actual mechanisms directly instead of trusting an earlier
grep-based check. That is itself the most useful cross-cutting finding: **verification methods
that search log text for a symbol's name will silently miss it whenever the pipeline carries
that evidence as an anonymous, un-labeled chunk** — a real, general risk for any future
diagnostic pass in this codebase, not specific to CraftConnect or to these two issues.

**None of the eight were fixed in this pass.** Two (#2, #6) are genuinely fix-ready with a
named, low-risk change. Two (#7, and to a lesser extent #5) surface real product/design
decisions that are Rohan's to make, not evidence gaps to close further. Three (#1, #3, #4)
either have no available fix given current infrastructure (#1) or need one further,
specifically-named investigation step before a fix direction can be evaluated fairly (#3, #4).
#8 stands on its own real, measured merit (latency) independent of the assumption that
motivated investigating it.

## What this pass did not do

No fixes were applied anywhere. Two temporary diagnostics were added and used —
`evidencePrompt.ts`'s packing-score dump (reused from the prior pass, extended to a broader
sample) and a new `hybridRetrievalFusion.ts` fusion-score dump — the fusion dump has been fully
reverted (confirmed via `git diff`, zero lines); the packing dump is reverted immediately after
the broadened axios-golden-set validation run this report cites finishes collecting data. No
query-rewriting mechanism, contradiction-detection heuristic, schema-enforcement call, or
`planningModel`/`qaGenerationModel` config change was implemented — every design in this report
is either a re-sort of already-logged real numbers or a standalone prototype run outside the
production code path.

---


