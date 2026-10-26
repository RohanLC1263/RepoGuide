# Generator-model ablation: how much of the gap is the model, not the pipeline?

**Date:** 2026-09-12. **Type:** controlled experiment, evaluation-only. Third in the series after
`HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md` and `JUDGMENT_GAP_DEEP_DIVE_2026-09-12.md`.

**Evidence labels:** **[live]** = run in this pass; **[source]** = read the code; **[prior]** = a
dated existing report, not re-verified.

**Production status: unchanged.** No file under `src/` was modified — verified below (§6).

---

## Headline

On **byte-identical evidence packets** (SHA256-verified), a stronger generator got **both**
documented branch-logic inversions **right** where the local 7B got them **wrong**. The §1.1
model ceiling is real, model-specific, and now confirmed against a second, cost-free model family
rather than the single Sonnet control [live].

**And it changed nothing a user would see.** `AnswerGate` **blocked both** of those correct
answers as unverifiable fenced code, so the delivered outcome on the two critical cases went from
"confidently wrong" to "withheld." Net user-visible improvement: **zero**.

On a broader 20-question subset scored with the heuristic scorers, overall was **identical**
(72.9% vs 72.9%), with every dimension within ±0.08 and `flow`/`stalenessHandling` unchanged at
exactly 0.000 [live].

---

## Part 0 — Which self-evaluation-bias path was taken, and why

**Path 2: heuristic `eval:mini` scorers, no LLM judge anywhere.**

`scripts/ragas_score.py` refuses to run when `--judge-model` equals `--generator-model`
[source, prior]. The only NVIDIA model that actually works on this account is
`nvidia/nemotron-3-super-120b-a12b` — the same model configured as the RAGAS judge. I probed
seven alternatives to see whether path 1 (a *different* NVIDIA model for generation) was
available [live]:

| Candidate | Result |
|---|---|
| `nvidia/nemotron-3-super-120b-a12b` | **OK** |
| `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` | OK (much smaller) |
| `deepseek-ai/deepseek-v4-pro-0813` | read timeout >90 s |
| `deepseek-ai/deepseek-v4-flash-0731` | read timeout >90 s |
| `google/gemma-4-31b-it` | read timeout >90 s |
| `mistralai/mistral-large-2-instruct` | HTTP 404 — not available for this account |
| `nvidia/llama-3.1-nemotron-70b-instruct` | HTTP 404 — not available for this account |
| `mistralai/codestral-22b-instruct-v0.1` | HTTP 404 — not available for this account |

Path 1 was therefore not practically available at comparable capability. Path 2 makes the
question moot: **no model judges anything in this experiment.** Part 2's correctness calls are
**mine, by hand, read against the real source**; Part 3 uses the deterministic heuristic scorers.
That is also what §1.1's original finding did [prior], so the grading method is consistent with
the baseline it is being compared to.

---

## Part 1 — The harness, and how "byte-identical evidence" is guaranteed

`scripts/eval_generator_ablation.js` (new, evaluation-only). It monkey-patches
`EvidenceAnswerSynthesizer.prototype.synthesize` **at runtime, in its own process** — the same
technique `src/evaluation/hallucinationInvestigation.ts` already uses to instrument the real
pipeline without editing it [prior]. The patch calls the **real**
`buildEvidenceMessages(packet, history)` — the same token-budgeted packer the local path uses —
and sends exactly those messages to NVIDIA.

Planning, retrieval, packing, `AnswerGate`, and scoring all run unmodified.

**The guarantee is verified, not assumed.** With `--dump-prompts`, both conditions write their
prompts to disk. For the Part 2 probe [live]:

```
lines: ollama=4 nvidia=4
sha256:
  4fea2791a5a09f4d894f23a89def3a8d1436bf1618662e3b474bb88a91acf01c  prompts_ollama.jsonl
  4fea2791a5a09f4d894f23a89def3a8d1436bf1618662e3b474bb88a91acf01c  prompts_nvidia.jsonl
IDENTICAL - evidence packets byte-for-byte equal across conditions
```

Same hash. The generator is the only variable.

**Reasoning-model handling.** nemotron-3 returns chain-of-thought in a separate
`reasoning_content` field; the harness reads **only** `message.content`. This matters: qwen3:8b
failed inside RepoGuide precisely because `src/ollama/inferencer.ts` has no such separation and
leaked scratch reasoning into answers, which AnswerGate then blocked [prior,
`LOCAL_MODEL_FIT_REPORT_2026-09-06.md`]. All 20 Part 3 responses carried a `reasoning_content`
field [live], so the separation was load-bearing throughout.

**Rate limiting.** Paced at 0.45 rps (~27 RPM), matching `ragas_score.py`'s headroom below
NVIDIA's undocumented ~40 RPM ceiling [prior]. 24 in-pipeline calls, **0 failures** [live].

**Opt-in confirmed** [live] — run with no provider flag:

```
[ablation] ollama (stock generator); nothing patched
```

`--generator-provider` defaults to `ollama`, and the patch is inside `if (args.provider ===
'nvidia')`. Without the flag, nothing is patched and the stock local model runs.

### A methodological problem found while building this, which changed the experiment

My first probe scored **100%** with obviously non-responsive answers — generic
"WHAT IT DOES / WHERE IT FITS / HOW IT RUNS" file summaries that never addressed the question —
and the prompt-dump file was never created, meaning `synthesize` was never called [live].

Cause: `queryPipelineHarness.ts:264` [source]:

```ts
const generator = question.type === 'explanation' && question.snippet
    ? this.queryDispatcher.explainSelection(...)
    : this.queryDispatcher.query(question.question);
```

**Any `explanation` question carrying a `snippet` is routed to `explainSelection`** — the editor's
real "Explain this code" command — instead of the question-driven `query()` path.

> **CORRECTION 2026-09-12 (same day, after the follow-up fix pass).** "Bypasses the
> evidence/retrieval/synthesis path entirely" was **too strong**. `explainSelection` *does* plan
> (`mode: 'explain_selection'`, `allowLLMPlanning: false`), *does* run the full
> `RetrievalOrchestrator`, and *does* run the full `AnswerGate`
> [source, `queryDispatcher.ts:1056-1147`]. What it actually bypasses is *question-driven*
> retrieval (planning is seeded by the selection, not the question) and the evidence-answer
> prompt (it uses `synthesizeExplainSelection`). It is a real, separate shipped capability, not a
> harness artifact — see `EXPLANATION_ROUTING_AND_GATE_CALIBRATION_2026-09-12.md`.

Checking the real golden sets [live]:

```
axios:        explanation questions = 14, of which WITH snippet = 14
craftconnect: explanation questions = 14, of which WITH snippet = 14
```

**All 28 of them.** This is a finding beyond this experiment — see §5.

I removed snippets from the probe set so it exercises the real path, and excluded all
explanation questions from the Part 3 subset (they would have silently run on the local model
under both conditions and contaminated the comparison).

---

## Part 2 — The targeted branch-logic replay

Four questions (`eval_data/axios_branch_logic_probe.json`), ground truth verified by reading
`eval_repos/axios/lib/core/{buildFullPath,settle}.js` directly [live]:

- **bl_1, bl_2** — `buildFullPath()`'s `allowAbsoluteUrls === false` override, the case reproduced
  live twice [prior, 2026-07-09 and 2026-09-09]. **Wording is new**: the original questions'
  verbatim text is not recorded in any report, so this targets the same condition rather than
  reproducing the same prompt. Disclosed, not glossed.
- **bl_3** — `ax_expl_1` copied verbatim from the axios golden set (the `settle.js` case).
- **bl_4** — **control**: a conditional whose correct answer matches the intuitive prior.

**CraftConnect's `process_answer` / `_filter_story_against_facts` cases were not replayed.** The
original evidence packets are not recoverable — nothing persisted them, and CraftConnect's index
has been rebuilt since. Reconstructing them approximately would not be the same experiment, so
per the prompt's instruction I am saying so rather than doing it.

### Results, hand-graded against real source [live]

| Case | Local `qwen2.5-coder:7b` | NVIDIA, raw reasoning | NVIDIA, delivered through gate |
|---|---|---|---|
| **bl_1** (counterintuitive) | **WRONG** — inversion | **CORRECT** | **BLOCKED** (fence unverifiable) |
| **bl_2** (same boolean, reframed) | CORRECT | (HTTP 503 on raw replay) | **CORRECT** |
| **bl_3** (counterintuitive) | **WRONG** — inversion | **CORRECT** | **BLOCKED** (fence unverifiable) |
| **bl_4** (control, intuitive) | CORRECT | CORRECT | CORRECT |

**The local model reproduced §1.1's signature exactly.** On bl_1 it quoted the condition
correctly, evaluated it correctly, and then stated the opposite consequence in the same breath:

> "the function returns `requestedURL` unchanged … since `allowAbsoluteUrls` is false, the
> condition `(isRelativeUrl || allowAbsoluteUrls === false)` evaluates to true, and the function
> returns `requestedURL` without any modifications."

It says the condition is **true**, and the quoted code returns `combineURLs(...)` when true — and
it still concludes the opposite. That is "right about the code, wrong about what it means"
[prior, §1.1], reproduced verbatim on 2026-09-12.

On bl_3 it inverted `settle.js` the same way: "if `response.status` is falsy … the promise is
rejected." The code resolves.

**NVIDIA, on the identical bytes, traced both correctly:**

> "`baseURL` is truthy … `isRelativeUrl` is `false` because the URL is absolute …
> `allowAbsoluteUrls === false` is `true` … Thus `(isRelativeUrl || allowAbsoluteUrls === false)`
> becomes `false || true` → `true`, making the whole `if` condition true. The function then
> returns the result of `combineURLs(baseURL, requestedURL)`."

### Two things this surfaced that were not in the plan

**(i) A confound I looked for and did not find.** `buildFullPath.js`'s own JSDoc says
"If the requestURL is absolute, this function returns the requestedURL untouched" — which the
code contradicts when `allowAbsoluteUrls === false`. If that stale docstring were in the evidence
packet, the local model's answer would be *faithful to bad documentation*, not a reasoning
failure, and §1.1's "pure reasoning failure" framing would be wrong. I tested the packet directly
[live]:

```
'returns the requestedURL untouched'              -> absent
'isRelativeUrl || allowAbsoluteUrls === false'    -> PRESENT
```

The stale docstring was **not** in the packet; only the real condition was. **The confound does
not hold, and §1.1's interpretation is strengthened, not weakened.** Reporting this because I
went looking to undermine the existing finding and failed to.

**(ii) bl_1 vs bl_2 is a new, sharper characterization of the ceiling.** Same boolean, same file,
same evidence, two framings. Asked "does this make `combineURLs` more or less likely?" — a
question about the *condition* — the local model is **correct**. Asked "what does the function
*return*?" — requiring it to carry the evaluated condition through to the branch outcome — it is
**wrong**. The model can evaluate the boolean and fails at the consequent. That maps directly onto
§1.3's negation-crossing-assignment finding [prior], and it means the ceiling is narrower and
more specific than "can't do boolean logic."

### The result that matters more than the reasoning win

**AnswerGate blocked both correct answers.** NVIDIA annotated its fenced code with an explanatory
comment (`// false for an absolute URL`) rather than reproducing it verbatim, and the
fence-verification check correctly flagged it as not present in evidence.

This is the qwen3:8b failure mode [prior, `LOCAL_MODEL_FIT_REPORT_2026-09-06.md`] reproduced with
a **second, different, stronger model**. One instance was an anecdote; two independent instances
is a pattern: **RepoGuide's verification layer is calibrated to the incumbent local model's output
style, and penalizes a different model's habits regardless of correctness.** A better generator
does not drop in.

---

## Part 3 — Bounded broader comparison (20 questions)

`eval_data/axios_ablation_subset.json` — 20 questions from the axios golden set, stratified
(6 location / 5 uncertainty / 4 orientation / 3 flow / 2 staleness), **excluding all explanation
questions** for the routing reason in Part 1. 20 NVIDIA calls, 0 failures, avg 16.0 s/call [live].

**Overall: 72.9% (local) vs 72.9% (NVIDIA). Identical.**

| Type composite | ollama | nvidia | delta |
|---|---|---|---|
| flow | 0.750 | 0.667 | **−0.083** |
| location | 1.000 | 0.944 | **−0.056** |
| orientation | 0.792 | 0.875 | +0.083 |
| staleness | 0.583 | 0.583 | 0.000 |
| uncertainty | 0.400 | 0.450 | +0.050 |

| Dimension mean | ollama | nvidia | delta | n |
|---|---|---|---|---|
| locationAccuracy | 1.000 | 0.929 | **−0.071** | 14 |
| grounding | 1.750 | 1.800 | +0.050 | 20 |
| honestUncertainty | 0.200 | 0.200 | 0.000 | 5 |
| flow | 0.000 | 0.000 | 0.000 | 3 |
| provenanceAccuracy | 1.692 | 1.692 | 0.000 | 13 |
| stalenessHandling | 0.000 | 0.000 | 0.000 | 2 |

Delivery: local 18 delivered / 2 withheld; NVIDIA 17 delivered / 3 withheld [live].

**Honest reading, in both directions:**

- **NVIDIA was slightly worse on `locationAccuracy` (−0.071) and `flow` composite (−0.083).** Not
  a rounding artifact of my framing — a measurement. It also got withheld once more often.
- **`flow` and `stalenessHandling` are exactly 0.000 under both.** `flow` cannot move: it is a
  null instrument that reads an artifact no pipeline stage writes [prior,
  `HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md` §2.5]. No generator can fix that.
- **`honestUncertainty` identical at 0.200.** Measured by a lexical hedge regex [prior], so this
  says the two models hedge in similar words — not that either is calibrated.
- The only positive movements (orientation +0.083, uncertainty +0.050) are 4- and 5-question
  buckets. **At n=20 total these are not significant** and I am not claiming them as improvement.

### A caveat that limits Part 3, disclosed rather than buried

**The Part 3 prompts were not fully identical: 18 of 20 matched, 2 differed** (−62 and +20 chars)
[live]. Part 2's four were byte-identical; Part 3's were 90% identical. The divergence is
retrieval/packing non-determinism, already documented — `IntentClassifier` classifying the same
question differently across runs [prior, §2.9], and dedup resolving near-ties by concurrent
provider completion order [prior, hallucination investigation].

So **Part 3 is a 90%-clean ablation, not a clean one.** Given the deltas are all within ±0.08 and
two questions differ, Part 3 cannot support fine-grained per-dimension claims in either
direction. Its one robust conclusion is the coarse one: **swapping in a much stronger generator
did not move the heuristic-scored aggregate at all.**

---

## Part 4 — What this experiment does and does not settle

### What it addresses: the (c) reasoning-ceiling class

`JUDGMENT_GAP_DEEP_DIVE_2026-09-12.md` classified gaps as **(a) bounded engineering**,
**(b) design**, **(c) model-capability ceiling**. This experiment targets **exactly one axis: (c)**,
and only the §1.1/§1.3 branch-logic instance of it.

On that axis the answer is now well-supported: **the ceiling is real, it is the model, and it
lifts with a stronger model on identical evidence.** Two documented inversions, both fixed, on
byte-identical bytes, by a second model family independent of the original Sonnet control.

### What it structurally cannot address

A stronger generator reasons better **over the evidence it is given**. It cannot conjure evidence
that was never retrieved or never built. None of the following moves at all, and no model swap
will move them:

- **`RepositoryBrain` is empty** — `repository_knowledge` = 0 rows on both repos, and even fully
  wired, every query sets `requireValidated: true` while nothing ever calls `validate()` or
  `promote()` [prior, deep dive §2.3]. A smarter model asked about past decisions still receives
  nothing.
- **~82-86% of call edges are unresolved** — axios resolves 4,118 of 23,151 [prior]. The graph is
  silent about most of the program; a better reasoner reasons over the same silence.
- **`module_understanding` / `concept_map` / `project_synthesis` have no builder** and their
  artifacts are empty shells on disk [prior]. There is no project-level model to reason with.
- **`flow` scores 0.000 under both conditions** [live] — a measurement artifact, not a capability.
- **No feedback loop exists** — corrections are written to a file nothing reads [prior, deep dive
  §2.4]. No generator learns from being corrected.

### And a third thing this experiment established that neither category anticipated

**Even where the model *is* the bottleneck, swapping it does not deliver the fix**, because the
verification layer is tuned to the incumbent. Both correct NVIDIA answers on the critical cases
were blocked. That is a **(a)-class bounded engineering gap** (fence-matching tolerance for
annotated code) sitting directly in front of the (c)-class win, and it means "use a better model"
is not, by itself, an available product improvement today.

So the honest accounting is: this experiment settles that one axis is real and liftable; it
leaves untouched the larger set of retrieval/comprehension/judgment gaps; and it adds a new
precondition to acting on the axis it did settle.

---

## Part 5 — Where reality diverged from the prompt's assumptions

1. **Model availability.** The prompt assumed a choice of NVIDIA models. In practice only
   `nemotron-3-super-120b-a12b` and a 30B nano variant work on this account; three named
   alternatives return HTTP 404 and three more time out past 90 s [live]. The catalog listing
   remains unreliable, as prior sessions found.
2. **Heuristic scorers cannot see the thing that improved.** Part 0 recommended them as the
   simpler path, and they were correct for avoiding judge bias — but they gave **100%** to
   answers that never addressed the question, and **identical 72.9%** to two conditions whose
   factual correctness on the target cases differed sharply. Part 2's real signal came from
   **hand-grading**, not from any scorer.
3. **`explanation` + `snippet` bypasses the synthesis path** (Part 1). Not anticipated, and it
   invalidated my first run.
4. **The evidence packet is not perfectly reproducible across runs** — 2 of 20 differed [live].
   The prompt's "keep it byte-identical" is achievable per-question but not guaranteed across a
   whole run.
5. **One HTTP 503** ("Service temporarily overloaded") during the raw replay [live], though 0
   failures across all 24 in-pipeline calls.

---

## Part 6 — Production path unchanged (verification, not assertion)

| Check | Result |
|---|---|
| `src/` files with today's mtime (2026-09-12) | **none** — all 46 modified files date to 2026-09-09 or earlier, predating this session [live] |
| References to `NVIDIA_API_KEY` / `integrate.api.nvidia.com` / the ablation script anywhere in `src/` | **0** [live] |
| Direct external LLM HTTP calls in `src/` (`fetch('https://…`) | **0** [live] |
| Imports of `ollama/inferencer` in `src/` | 13 — still the only inference path [live] |
| Behaviour with no `--generator-provider` flag | `[ablation] ollama (stock generator); nothing patched` [live] |

The patch exists only inside `scripts/eval_generator_ablation.js`, is applied at runtime in that
script's own process, and is gated on an explicit flag that defaults to `ollama`. `npm run
eval:mini` is untouched and does not go through this script at all. RepoGuide's extension and MCP
server continue to synthesize exclusively through local Ollama, per `VISION.md`.

---

## Part 7 — Contradictions with prior documents

**Against `HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md`:**

- **§5.1 cited `explanation` composites (0.940 axios / 0.976 CraftConnect) as the strongest
  evidence that RepoGuide "explains what code does well."** That is not what those numbers
  measure. All 28 explanation questions carry snippets and therefore route to `explainSelection`,
  which is seeded by the selection rather than the question and uses a different prompt [live].
  (It does plan, retrieve and gate — see the correction in Part 1.) The highest-scoring dimension
  in the corpus is scoring a different code path from the one the document describes. **This is
  the most consequential correction in this report.**

**Against `LIMITATIONS.md` §1.1:**

- **Not a contradiction — a strengthening, plus a refinement.** The ceiling reproduced exactly on
  2026-09-12. I actively tested the stale-docstring confound and it did not hold. The refinement
  is bl_1 vs bl_2: the model evaluates the boolean correctly and fails carrying it to the branch
  outcome, which is narrower than "inverts conditional logic."

**New, not documented anywhere:**

- `explanation` + `snippet` bypasses the synthesis path (§5, and the correction above).
- A second stronger model independently trips AnswerGate's fence check, making the qwen3:8b
  finding a pattern rather than an anecdote (Part 2).
- Evidence packets are ~90% reproducible across runs, not 100% (Part 3).

---

## Appendix — Reproduction

```bash
# Baseline (stock local generator), dumping prompts
node scripts/eval_generator_ablation.js \
  --repo <abs-path>/eval_repos/axios \
  --questions eval_data/axios_branch_logic_probe.json \
  --output <out>/abl_ollama --generator-provider ollama \
  --dump-prompts <out>/prompts_ollama.jsonl

# Treatment (NVIDIA generator), same everything else
node scripts/eval_generator_ablation.js \
  --repo <abs-path>/eval_repos/axios \
  --questions eval_data/axios_branch_logic_probe.json \
  --output <out>/abl_nvidia --generator-provider nvidia \
  --generator-model nvidia/nemotron-3-super-120b-a12b \
  --dump-prompts <out>/prompts_nvidia.jsonl

# The ablation's core assumption, verified not assumed
diff <out>/prompts_ollama.jsonl <out>/prompts_nvidia.jsonl   # identical for the 4q probe
```

New files, all evaluation-only: `scripts/eval_generator_ablation.js`,
`eval_data/axios_branch_logic_probe.json`, `eval_data/axios_ablation_subset.json`.
`scripts/**` is excluded from packaging (`.vscodeignore:26`).

## Definition of Done

1. **Tests pass** — no production code changed; no suite affected. The new script is a standalone
   Node file imported by nothing.
2. **Real production entry point** — deliberately **not** wired in. This is evaluation-only by
   requirement, and §6 verifies it.
3. **No orphaned imports** — nothing in `src/` references any of the new files.
4. **Scratch artifacts** — the harness and both question sets are purposeful and live in
   `scripts/` and `eval_data/`. Run outputs went to the session scratchpad, not the repo.
5. **Docs updated** — this report **corrects `HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md` §5.1**
   (Part 7). That file is **not edited here** — the correction is an outstanding follow-up, named
   so it is not mistaken for done.
