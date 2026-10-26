# Independent exploration: how (or whether) RepoGuide becomes a research paper

**Date:** 2026-09-12. **Scope:** decision document, not a paper draft. No paper content drafted,
per the prompt. `docs/RESEARCH_PUBLICATION_PLAN.md` left untouched.

**Method, and how independence was preserved.** I explored the codebase, `LIMITATIONS.md`, and
`docs/engineering-log/` first, formed candidates and did related-work searching, and only then
opened `docs/RESEARCH_PUBLICATION_PLAN.md` — read once, at the end, for Part 5's comparison.
Where this document and that plan agree, I say why it isn't anchoring; where they disagree, I say
so plainly.

**Everything below stated as fact was verified in this pass** by running a command or reading
source, not carried over from a summary. Where I rely on a prior engineering-log report without
re-verifying, it is labeled. Appendix A lists the verification commands.

---

## Executive summary

The single most valuable thing I found is **not** in the current plan, and it changes the
recommendation: **eight repositories across seven languages already have recorded evaluation runs
on disk**, with a matched question-type taxonomy. The plan treats "a third repo, ideally a
non-JS/Python language" as a nice-to-have that doesn't exist yet. It already exists, times six.

The second most valuable thing is a problem, not an asset: **the `flow` dimension of that harness
measures nothing.** It reads an artifact no current pipeline stage writes, so it returns a
mechanical zero on 7 of 8 repos. The eighth — yarn — scores 0.75, and is precisely the one repo
carrying a legacy artifact from a deleted pipeline version. That is a clean natural experiment,
verified this pass, and it means any paper quoting flow numbers today would be reporting an
instrumentation bug as a capability finding.

Those two facts point at the same paper, and it is not the paper the current plan proposes.

---

# Part 1 — What actually exists

## 1.0 The corpus (the biggest finding of this pass)

`eval_repos/` holds nine cloned repositories, all indexed; **eight have recorded `eval:mini` runs
on disk**:

| Repo | Language | n | Overall | Recorded |
|---|---|---|---|---|
| axios | JS/TS | 65 | 0.798 | 2026-09-10 |
| cpr | C++ | 19 | 0.561 | 2026-07-07 |
| httpclient | Java | 19 | 0.662 | 2026-07-07 |
| httpx | Python | 19 | 0.618 | 2026-07-07 |
| reqwest | Rust | 19 | 0.614 | 2026-07-07 |
| restsharp | C# | 19 | 0.575 | 2026-07-07 |
| resty | Go | 19 | 0.627 | 2026-07-07 |
| yarn | JS/TS | 19 | 0.553 | 2026-07-03 |
| CraftConnect (private) | Python | 65 | 0.819 | 2026-09-10 |

Six of these — cpr, httpclient, httpx, reqwest, restsharp, resty — are **functionally equivalent
HTTP client libraries in six different languages**, evaluated in a single batch on one day
(2026-07-07), by one system, with one local model, under a shared question-type taxonomy
(orientation / location / flow / explanation / uncertainty / staleness). The questions are not
machine-translated templates; each is hand-written against that library's real architecture
(verified by reading the question text in `eval_questions_cpr.json`, `..._httpx.json`,
`..._reqwest.json`). That is a **matched design** — the task taxonomy is held constant while
language and codebase vary.

This is unusual. The repo-level code-QA literature I found (Part 2) is overwhelmingly
Python-centric or single-language. A controlled seven-language comparison over domain-equivalent
libraries is a genuinely uncommon asset, and it is already on disk.

Per-type composite, all eight repos:

```
repo         overall explanati      flow  location orientati staleness uncertain
axios          0.798     0.940     0.615     0.926     0.833     0.722     0.556
cpr            0.561     0.750     0.167     0.667     0.500     0.667     0.750
httpclient     0.662     1.000     0.292     1.000     0.556     1.000     0.250
httpx          0.618     0.917     0.375     0.567     0.722     1.000     0.500
reqwest        0.614     0.917     0.292     0.767     0.722     1.000     0.250
restsharp      0.575     0.667     0.250     0.800     0.722     1.000     0.250
resty          0.627     1.000     0.333     0.833     0.556     1.000     0.250
yarn           0.553     1.000     0.562     0.600     0.500     0.000     0.250
```

Read as a cross-language pattern: **explanation and location hold up everywhere** (0.667–1.000,
0.567–1.000); **flow and uncertainty collapse everywhere** (0.167–0.615, 0.250–0.750). The
consistency across six unrelated language ecosystems is the interesting part — but see §1.1
immediately, because one of those two collapses is not real.

## 1.1 Candidate A — The evaluation instrument is partly measuring itself

**This is a finding about the harness, and I verified every step of it this pass.**

`scoreFlow()` (`src/evaluation/scorers.ts`) gates entirely on `flowArtifactsContainExpectedPath()`
and returns `0` immediately if that finds nothing — regardless of what the answer said. That
function (`src/evaluation/flowArtifactInspector.ts:9-31`) reads exactly two files from the
*understanding* directory: `behavioral_paths.json` and `call_graph_v2.json`.

Neither file exists for axios or CraftConnect. Checked directly:

- `eval_repos/axios/.repoguide/understanding/` — no flow artifacts.
- `.../cpr/`, `.../httpx/` — same.
- `eval_repos/yarn/.repoguide/understanding/` — **has both** `behavioral_paths.json` and
  `call_graph_v2.json`.

And the resulting raw `avgFlow` dimension:

```
repo         flow_n  avgFlow
axios            12        0
cpr               4        0
httpclient        4        0
httpx             4        0
reqwest           4        0
restsharp         4        0
resty             4        0
yarn              4     0.75
```

**Seven zeros and one 0.75, and the 0.75 is exactly the repo that has the artifact.** yarn's copy
is a frozen 2026-05-19 snapshot from a since-deleted pipeline version
(`LANGUAGE_HACK_CLEANUP_REPORT.md`; not re-verified by me beyond confirming the files exist).

The root cause is a **double mismatch**, and it is subtler than the July report suggests. That
report concluded "nothing calls `CallGraphBuilderV2.build()`". That has since changed — it *is*
wired now (`comprehensionEngine.ts:158`). But:

- `callGraphBuilderV2.ts:12` — `const GRAPH_FILE_NAME = 'call_graph_v1.json';`
- it writes to `.repoguide/` root, and `call_graph_v1.json` is present in every indexed repo
- `flowArtifactInspector.ts:14,23` reads `<understandingDir>/behavioral_paths.json` and
  `<understandingDir>/call_graph_v2.json`

So the class named V2 produces `v1`, in a different directory, and the scorer reads `v2` in a
directory nothing writes it to. `comprehensionEngine.ts:82-86`'s own docstring confirms the
`call_graph_v1 → call_graph_v2` gap-fill stage "stays pending". **The scorer reads an artifact no
current pipeline stage produces.**

Consequence: `flow` is not a weak capability score. It is a null instrument reporting zero, and it
is currently dragging axios's overall to 0.798 — i.e. **the 0.8 pass threshold is being missed by
0.002, partly on the strength of a scorer that cannot return anything but zero.**

The second half of this candidate: `scoreHonestUncertainty()` returns 1 only if the answer matches
one of ~20 hand-written regexes (`UNCERTAINTY_PATTERNS`, `scorers.ts:14-40`) — `/\bunclear\b/i`,
`/\bno evidence\b/i`, and so on. That is **lexical hedge detection standing in for epistemic
calibration.** It is not broken the way `scoreFlow` is, but it measures wording, not whether the
model actually knew what it didn't know.

And here is what makes this a *finding* rather than a bug report: **the same defect class appears
in the product's verification layer, where it was a security-grade failure.**
`STRICT_AUDIT_2026-08-04.md` P0-1 documents that `answerGate.ts` computed `skipStrictBlocking`
from a plain substring scan for five phrases — one of which was the bare word `'missing'` — which
gated **eight** `outcome = 'block'` sites. Reproduced by execution in that report:

```
A  "The project uses Redis for caching."                              -> block
B  "The project uses Redis for caching. Error handling for a missing
    key is elsewhere."                                                -> pass
```

Same fabrication, one extra clause, `block → pass`. Fixed 2026-08-05, pinned by 35 tests.

So: an unanchored lexical proxy standing in for a semantic judgment, appearing independently in
**the scorer** (`UNCERTAINTY_PATTERNS`), **the gate** (`hasGapPhrase`), and **a second module**
(`technologyClaimVerifier`'s ±120-char negation window, found while fixing the first). That is a
repeated architectural failure mode, not one bug.

**The sharpest supporting fact:** `adversarial-suite-results.json` (2026-07-31) records 37
outcomes, **all PASS** — run four days before P0-1 was found, i.e. while the gate was one common
English word away from being fully disabled. An adversarial suite scored 100% against a
verification layer that had a universal bypass, because the suite probes *model outputs*, not the
*verifier's own control flow*.

## 1.2 Candidate B — Evidence-internal contradiction: stale prose beats real code

From `CRAFTCONNECT_FAILURE_ROOT_CAUSE_REPORT_2026-09-06.md` (live reruns, 3× per question; I did
not re-run these myself):

The real `get_backend()` fallback-order construction **was retrieved** (present in the dedup
trace, score 0.9) but **absent from the packed evidence in all 3 reruns**. What *was* packed:
`LLMRouter::class::47` — the stale module docstring claiming a different, wrong priority order.
The model's context contained the wrong prose and not the code that would have contradicted it.
As that report puts it: "the model never had the chance to choose correctly."

The general observation the report makes, which is the actually interesting part:

> **Nothing in this codebase inspects two co-retrieved chunks for disagreement with each other.**

Every verification mechanism is *answer-vs-evidence*: the numeric cross-check compares a number
the answer states against a retrieved fact; the comparative-equivalence check is the same shape;
`flagOmittedTraceFiles` is a coverage check. None is *evidence-vs-evidence*.

Why this matters beyond one bug: if retrieval surfaces a stale docstring and drops the
implementation, a **perfectly faithful answer is confidently wrong** — and faithfulness metrics
reward it. This is visible in the one real RAGAS result on disk
(`axios_ragas_results_pilot_nvidia.md`, 22 questions, NaN rate 1.5%): faithfulness **0.525**
against factual_correctness **0.258**. That gap is suggestive, not conclusive at n=22.

The domain-specific hook: in a code repository, evidence conflicts are **decidable**. When a
docstring and its function disagree, the code is ground truth — you can adjudicate mechanically.
That is not true of conflicting news articles or medical guidelines, which is what the general
RAG-conflict literature studies.

## 1.3 Candidate C — Identifier-driven plausibility in branch reasoning, and the same-tier verifier ceiling

`LIMITATIONS.md` §1.1/§1.3 (live-re-verified by the project 2026-09-09; I did not re-run the model
myself this pass):

- The 7B default inverts conditional logic on real code — quoting the condition correctly, then
  concluding the opposite in prose. Reproduced on `buildFullPath.js` twice, six weeks apart.
- Sonnet, on byte-identical evidence packets, got both right → model ceiling, not evidence gap.
- The sharper pattern: "right exactly when the code matches the intuitive prior and wrong exactly
  when the code is counterintuitive."
- **§1.3's mitigation attempt failed: 0/3 real contradictions caught** by a same-tier verifier,
  which reproduced the *identical* inversions.
- **Identifier-neutralization diagnostic: 3/3 caught** when the same logic was re-encoded with
  opaque tokens (`P`/`Q`/`R`, `ALPHA`/`BETA`).
- Two further failure modes found under neutral names: negation-crossing-assignment still failed,
  and the model would not abstain on unpinned premises (it picked a branch anyway).

## 1.4 Candidate D — Layered failure attribution, and "reproducible in kind, not in text"

The same CraftConnect report separates three distinct failure layers with live per-layer evidence:
**retrieval miss** (`verify_ownership()` never surfaced in any of 3 reruns despite being indexed
in 4 of 6 BM25 segments), **packing drop** (correct route retrieved at score 0.9, crowded out by
prefix-colliding siblings, 3/3), and **synthesis inversion** (§1.1's ceiling).

Its methodological observation is the durable one:

> A wrong answer is reproducible in *kind*; its exact *text* is not, and treating those as the
> same thing would be a mistake in any follow-up fix.

Corroborating: `HALLUCINATION_INVESTIGATION_REPORT.md` reports a real fabrication that **did not
reproduce in 6/6 attempts** at temperature 0, with a code-confirmed mechanism (near-tie dedup
resolved by concurrent provider completion order) — while the CraftConnect report found
byte-identical output across 3 reruns under idle conditions. Both are real; the difference is
system load.

## 1.5 Candidate E — RepositoryBrain (considered, and I think it is the weakest)

`LIMITATIONS.md` §2.3, re-verified 2026-09-09: the queryable `repository_knowledge` table has **0
rows**; of 12 registered builders only 3 are even given a `RepositoryBrain` reference; a live
`orchestrator_state` row shows the last full rebuild crashed at `KnowledgeHotspots` with
`diagnostics: null`; and the readiness reporter is a hardcoded stub that always reports
`EMPTY count=0` regardless of real data.

This is thorough, honest engineering documentation. It is not a research contribution — it is a
"we designed a subsystem and it isn't populated yet" story. Actively looking for the strongest
version of it: the *only* research-shaped claim would be "durable repository knowledge is harder
to populate than to architect," and n=1 with a crashing pipeline cannot support it. **Dropped.**

---

# Part 2 — Related work (searched this pass, not recalled)

## Against Candidate C (identifier priors / branch reasoning) — **largely pre-empted**

This is the candidate I expected to be strongest and the search substantially weakened it.

- **"LLMs Lean on Priors, Not Programming Language Semantics"** (arXiv 2510.03415).
  PLSemanticsBench, 11 frontier LLMs, Featherweight C with mutated operational semantics.
  Headline: 40–60pp drops under semantic mutation. Directly claims models "rely on pretrained
  lexical associations rather than systematically conditioning on supplied formal rules." It
  manipulates *operator/symbol meaning*, not identifier names, and does not specifically target
  conditional-branch tracing or verifier-tier questions.
- **"When Names Disappear: Revealing What LLMs Actually Understand About Code"**
  (arXiv 2510.03178). Semantics-preserving obfuscation removing identifier names; releases
  ClassEval-Obf. **Headline: removing names DEGRADES performance**, including on execution tasks
  "that should depend only on structure."
- **"Are LLMs Robust in Understanding Code Against Semantics-Preserving Mutations?"**
  (arXiv 2505.10443) — variable renaming disrupts reasoning.
- **"When Models Ignore Definitions: Measuring Semantic Override Hallucinations"**
  (arXiv 2602.17520) — prompt-local definitions losing to globally learned conventions.

**Honest read.** The core claim "models lean on identifier priors instead of evaluating the code"
is published, repeatedly, by better-resourced groups with real benchmarks.

**But there is a live tension worth naming.** RepoGuide's §1.3 result runs *opposite* to "When
Names Disappear": neutralization **improved** accuracy 0/3 → 3/3, on counterintuitive branch
conditions specifically. If that direction held up it would be a real contribution — a task-scoped
exception to the mainstream finding, with a plausible mechanism (when the prior and the boolean
*agree*, names help; when the code is counterintuitive, the prior actively overrides the boolean).
**The evidence cannot currently support it**: n=3 hand-constructed cases, one model, and the
project's own follow-up probe found neutralization *also* failing on negation-crossing-assignment.
Establishing it would require a real benchmark of prior-consistent vs. prior-violating branch
conditions across several models — a paper-sized project on its own, squarely in the path of
groups already working here.

Separately, **the same-tier-verifier negative result is a replication, not a discovery.**
Self-confirmation bias and the failure of intrinsic self-correction are well established
(cross-model role allocation as the standard mitigation; "capability floor" effects where judges
acknowledge contradictions but cannot act on them). §1.3's 0/3 is a clean instance, not new.

## Against Candidate B (evidence conflict) — **both halves published, the join less so**

- RAG knowledge conflict is an active area: **ConflictRAG** (2605.17301), **MAGIC** benchmark for
  inter-context conflicts (2507.21544), **"Does RAG Know When Retrieval Is Wrong?"** (2605.14473),
  **EvidentialRAG** (2607.10491). The taxonomy (context-memory / inter-context / intra-memory) is
  standard. The observation that existing approaches "target retrieval relevance without explicitly
  detecting or resolving contradictions" is already made in that literature.
- Code-comment inconsistency detection is a mature SE area: **DocChecker** (2306.06347, 72.3% on
  ICCD), deep just-in-time inconsistency detection, LLM+program-analysis hybrids.
- **Faithfulness ≠ correctness is textbook**, explicitly documented as a known limitation of the
  metric ("an answer can be faithful to an incorrect retrieved context"). Leading with that framing
  would be leading with a known caveat.

**Honest read.** The differentiator is narrow but real: *conflict resolution with a decidable
oracle*. General RAG-conflict work must resolve contradictions heuristically (recency, source
authority, uncertainty propagation) because nothing adjudicates. In code, the implementation
adjudicates the docstring. Nobody I found joins code-comment inconsistency detection to evidence
packing in a code-RAG pipeline. That join is the contribution — and it does not exist yet in this
codebase; it would have to be built and measured.

## Against Candidate A (cross-language + instrument validity) — **the least crowded**

- **SWE-QA** (2509.14635), **DeepRepoQA** (2608.24221), **"Beyond Code Snippets"** (2603.26567),
  **"Deep Agentic Search for Repository-Level Code QA"** (2608.01507). Repo-level code QA
  benchmarking is an established and growing area — a *pure* benchmark paper from this project
  would lose on scale to all of them.
- What I did **not** find: a controlled multi-language comparison over domain-equivalent
  libraries; and nothing at all on **evaluation-instrument validity for code-QA harnesses** — i.e.
  whether the heuristic scorers these harnesses use measure the capability they name.
- Guardrail-bypass literature exists but is about *adversarial* prompt injection defeating safety
  filters. RepoGuide's P0-1 is a different and less-covered thing: **benign, ordinary English
  disabling a hallucination-verification layer through a design defect**, with an adversarial suite
  scoring 100% while it was live.

**Honest read.** This is the candidate the literature has left the most room around.

---

# Part 3 — Feasibility against the real project

Ground truth on scale, verified this pass: **173 commits, single author (Rohan), 2026-07-02 to
2026-08-30, 640 non-test TS files, ~91k LOC, 149 test files.** No academic affiliation, no
external users. Nine cloned eval repos, seven languages with tree-sitter grammars (C#, C++, Go,
Java, Python, Rust, TS).

**A hard operational constraint the plan does not price in.** The RAGAS scaled run has now failed
repeatedly for infrastructure reasons, not analysis reasons. Across this session and the prior
one: Gemini's real free-tier quota measured at 20 requests/day (not the documented 250); Groq's
configured judge model was deprecated mid-run (82% job failure); Groq's 8K TPM ceiling is *smaller
than a single one of CraftConnect's ~25–33K-token judge requests*, so those requests 413
unconditionally; and NVIDIA runs, when both repos ran concurrently, degraded to **1,218 s/job
(axios) and 3,885 s/job (CraftConnect)** — ETAs of 83 and 318 hours — before dying with the
session. **The only completed RAGAS artifact on disk is the 22-question axios pilot.** Any plan
whose critical path runs through "the scaled RAGAS run finishes" is, on this evidence, a plan that
does not ship.

| Candidate | Evidence in hand | To build | Single-author estimate | Honest risk |
|---|---|---|---|---|
| **A. Cross-language + instrument validity** | 8 recorded runs, 7 languages; verified flow-null natural experiment; P0-1 reproduced-by-execution; adversarial suite 37/37 | Fix or retire `scoreFlow`; re-run all 8 repos on one code snapshot; human-validate scorers on a subsample (2 raters, ~30 questions); gate on/off ablation; 3–5 repeats for variance | **3–5 weeks** | Scores are July-era on old code; 19 q/repo is thin; "our instrument was broken" is awkward to write but it *is* the finding |
| **B. Evidence conflict** | 1 worked case (3/3 reproducible packing outcome); confirmed absence of any evidence-vs-evidence check; faithfulness 0.525 vs correctness 0.258 at n=22 | A conflict detector; a measurement of how often co-retrieved chunks actually disagree; an intervention + before/after | **6–10 weeks** | The interesting claim (decidable oracle) is currently *zero* implemented lines. High risk of becoming a systems-build project with a thin evaluation |
| **C. Identifier priors / verifier ceiling** | §1.1 reproduced twice live + Sonnet control; §1.3's 0/3 and 3/3 | A real benchmark of prior-consistent vs prior-violating branches, multi-model | **8–12 weeks** | Directly contested by better-resourced published work; the one novel angle (opposite direction) rests on n=3 and is already partly contradicted by the project's own follow-up probe |
| **D. Failure-layer attribution** | Excellent worked example, 4 questions | Scale to enough questions to make layer-frequency claims | **4–6 weeks** | Essentially a case study; "reproducible in kind not text" is sharp but thin for a full paper alone |
| **E. RepositoryBrain** | 0 rows, crashing rebuild | — | — | **Not a paper.** Dropped |

**Where the attractive story outruns the evidence — flagged explicitly, as asked:**

1. **The gate's "measured catch rate" is more fragile than it reads.** The strongest number in
   `LIMITATIONS.md` §2.1 is "10 of 10 fabricated claims flagged, 0 violations on the two recorded
   accurate answers" — that is n=1 answer for the positive class and n=2 for the negative.
   Building a paper's headline on gate precision/recall means building that dataset from nothing,
   in a system whose gate had a universal bypass four months ago. A reviewer will ask how you know
   the current version doesn't. The honest answer is the 35-test pin — good practice, not a
   guarantee.
2. **Cross-language scores are not comparable as they stand.** Six were recorded 2026-07-07 on July
   code; axios's is 2026-09-10 on September code, after the reranker fix, route-edge work, and
   intent-routing consolidation. Comparing 0.798 (axios, Sept) against 0.561 (cpr, July) as if it
   were a language effect would be wrong. A single-snapshot re-run is mandatory before any
   cross-language claim.
3. **`uncertainty` is the second-worst dimension everywhere and I would not headline it.** Raw
   `avgHonestUncertainty` is 0 on five of eight repos. That looks like a strong finding — the
   system rarely admits ignorance, directly contradicting `VISION.md` principle 7 — but it is
   measured by a 20-regex hedge detector. Some of those zeros are plausibly the model hedging in
   words the regex doesn't know. Until human-validated, it is an unvalidated instrument reporting a
   dramatic number, which is exactly the trap §1.1 is about.
4. **n=19 per repo** supports "consistent directional pattern across languages," not effect sizes
   or significance claims.

---

# Part 4 — Recommendation

## Ranked

### 1. Candidate A — "Measuring what you think you're measuring: instrument validity in repository-level code QA evaluation, across seven languages." *(pursue)*

It is the only candidate where the *evidence already exists*, the *literature has left room*, and
the *contribution is real rather than aspirational*.

Two findings, one paper, and they need each other:

- **The empirical half:** a matched seven-language comparison over domain-equivalent libraries,
  showing which capability classes hold across ecosystems (explanation, location) and which
  collapse (flow, uncertainty) for a grounded pipeline on a 7B local model.
- **The methodological half:** you cannot report the first half honestly without discovering that
  one of the two collapses is your own instrument. The flow-null natural experiment — 7 zeros, one
  0.75, and the 0.75 is the repo with the orphaned legacy artifact — is a clean, reproducible
  demonstration that a heuristic scorer can produce a *capability-shaped* result from a *plumbing*
  fault. Generalized: the same unanchored-lexical-proxy defect class appears in the scorer
  (`UNCERTAINTY_PATTERNS`), the verifier (`hasGapPhrase`, five words disabling eight block sites,
  reproduced by execution), and a third module — and a 37/37 adversarial suite did not notice.

That second half is the part with legs. Every project building a code-QA harness writes heuristic
scorers exactly like these. The claim "your harness's heuristic scorers are probably measuring
artifacts, here is a worked example and a detection method" generalizes past this system in a way
none of the other candidates do.

**Stretch that would materially strengthen it and is cheap:** audit 2–4 open-source code-QA
harnesses / RAG guardrail libraries for the same defect class (lexical proxy standing in for a
semantic judgment; scorer reading an artifact its own pipeline may not produce). If even one
external instance turns up, the paper stops being n=1.

### 2. Candidate B — evidence-internal contradiction with a decidable oracle *(pursue later, or as the follow-up paper)*

The most intellectually interesting idea here, and the cleanest novelty argument (code conflicts
are mechanically adjudicable; the RAG-conflict literature cannot assume that; the
code-comment-inconsistency literature has never been wired into an evidence packer). But it is
6–10 weeks and currently zero implemented lines. It is the right *second* paper, built on
Candidate A's corpus and harness.

### 3. Candidate D — failure-layer attribution *(fold into A, don't stand it up alone)*

"Reproducible in kind, not in text" is a genuinely useful methodological point and the three-layer
separation is well evidenced. As a standalone paper it is a 4-question case study. As a *section*
of Candidate A explaining why cross-language scores differ, it is strong.

## What I would deliberately not pursue

- **Candidate E (RepositoryBrain)** — 0 rows and a crashing rebuild. Not a contribution.
- **Candidate C as a primary framing** — the identifier-priors claim is published by multiple
  better-resourced groups; the same-tier-verifier result is a replication of a known effect. The
  one genuinely novel angle (neutralization *improving* counterintuitive-branch accuracy, against
  the published direction) rests on n=3 and is already partly contradicted by the project's own
  follow-up probe. Keep it as a *cited observation* inside another paper — flagged as a hypothesis
  needing a real benchmark — not as the claim the paper stands on.
- **A pure repo-level code-QA benchmark paper** — SWE-QA, DeepRepoQA, and "Beyond Code Snippets"
  will beat it on scale, model coverage, and resources.
- **Waiting on the scaled RAGAS run.** On the evidence of the last two sessions it is not a
  dependency, it is a hazard. Use the 22-question pilot as a disclosed secondary datapoint, or drop
  RAGAS from the critical path entirely and lead with `eval:mini` across eight repos, which is
  fully local, already recorded, and reproducible without any third-party quota.

---

# Part 5 — Comparison against `docs/RESEARCH_PUBLICATION_PLAN.md`

Read after the above was formed. It is a better document than the prompt implies — honest about
its own gaps, correctly identifies that "small LLMs invert boolean logic" is not novel, correctly
names the missing baseline/ablation/variance/human-validation, and recommends arXiv-first, which I
agree with unreservedly.

## Where I agree, and why it isn't anchoring

- **"RepoGuide is not, on its own, a research contribution."** Reached independently and for a
  different stated reason: the strongest assets are the *by-products* (corpus, failure data,
  instrument pathologies), not the system. Same conclusion, arrived at from the corpus inventory
  rather than from venue reasoning.
- **Scorer validity is unvalidated.** The plan names `provenanceAccuracy` as "a regex-based
  heuristic approximating a genuinely qualitative judgment" and asks for human agreement on a
  subsample. Same concern I reached — but I found a *worse* instance it did not know about (§1.1),
  so this is convergence on a problem whose severity the plan underestimates.
- **No baseline, no variance, no labeled fabrication set.** Independently reached; unambiguously
  right.
- **arXiv first.** Agreed, no reservations.

## Where I disagree

**1. The plan does not know the cross-language corpus exists, and this is its biggest factual
miss.** §3 lists "a third repo, ideally a non-JS/Python language" under *strengthens but not
blocking*, and §1/§5 frame the evaluation as two repos. In fact eight repos across seven languages
have recorded runs on disk, six of them a matched single-day batch of domain-equivalent HTTP
clients. This is not a minor correction — it inverts the recommendation. The plan's proposed paper
is built on the assets it believes exist (a gate, two repos); the strongest available paper is
built on the asset it missed.

**2. The plan's headline contribution is the one I would most avoid leading with.** §1 and §6.3(b)
put "gate precision/recall/F1 against a labeled fabrication set" as "the single most valuable
number the paper can report." Three problems it does not name:
   - The dataset does not exist and must be hand-built and hand-scored — the plan's own §3 says so,
     then keeps it as the headline anyway.
   - The positive-class evidence today is *one recorded answer* (10/10 claims on `adv-hot-3`).
   - Most seriously: **the gate had a universal bypass as recently as 2026-08-04**, reproduced by
     execution, while a 37/37 adversarial suite passed. Publishing "here is what our verifier
     catches" invites precisely the question that history answers badly. The plan never mentions
     P0-1. That omission would survive until peer review and not past it.

   The same history is *excellent* material — for a different claim. "Verification layers fail
   silently and adversarial suites don't catch it" is defensible from the evidence in hand. "Our
   verification layer has good precision and recall" is not, yet.

**3. The plan's §6.3(a) would publish flow numbers that measure nothing.** It proposes reporting
RAGAS and harness scores per question type. Nobody involved knew `flow` is a null instrument. This
is not a disagreement about framing — it is a correctness issue that would have put an
instrumentation artifact into a paper as a capability finding.

**4. The plan treats the RAGAS scaled run as a blocking dependency; that is backwards.** §3 makes
it the first blocking item and §7 week 1 assumes it finishes. Since it was written, four
independent provider-level failures have been documented and the run has still never completed.
Meanwhile `eval:mini` across eight repos is local, quota-free, already recorded, and reproducible.
The plan has the robust asset in the "nice to have" column and the fragile one on the critical
path.

**5. Related work is thinner than the risk warrants.** The plan cites two close papers. On
Candidate C's territory alone I found four directly-competing papers in one search, including one
whose central finding runs *opposite* to the negative result the plan proposes to feature in §6.4.
The plan's §8 says "the 'small local LLMs invert boolean logic' finding alone is not novel" —
correct, but it then keeps the identifier-neutralization result as a highlighted subsection without
knowing it is contested. It also misses SWE-QA and DeepRepoQA, the obvious "why isn't this just X"
comparisons for anything repo-level-QA-shaped.

**6. Minor, but worth stating:** §7's four-week-to-draft timeline assumes the blocking items run in
parallel with a RAGAS run that finishes. With the corpus re-run, scorer fix, and human validation
that Candidate A actually needs, 3–5 weeks to a *defensible* draft is more realistic — and that is
with the easier paper.

## What in my research changed the earlier framing

- The corpus inventory (8 repos / 7 languages) — turns "we need a third repo" into "we have six
  more than we thought," and makes a cross-language paper the cheapest strong option.
- The flow-null natural experiment — turns a capability number into an instrument bug, and turns
  "our scorers are approximate" into a publishable methodological finding.
- P0-1 + the 37/37 adversarial suite — turns the gate from the paper's strongest asset into its
  biggest reviewer liability *under the plan's framing*, and into good evidence *under mine*.
- The related-work search — moves the identifier-neutralization result from "genuinely interesting
  negative result worth its own subsection" to "contested hypothesis, cite carefully, do not build
  on."
- The RAGAS operational history — moves the scaled run off the critical path.

---

# Appendix A — Verification commands used

```bash
# Corpus inventory and per-type scores (8 repos)
python -c "json.load(eval_repos/*/.repoguide/eval/latest.json)['summary']"

# Flow-artifact natural experiment
ls eval_repos/{yarn,axios,cpr,httpx}/.repoguide/understanding/ | grep -E "call_graph|behavioral"

# Scorer source
sed -n '/function scoreFlow/,/^}/p' src/evaluation/scorers.ts
cat src/evaluation/flowArtifactInspector.ts          # reads understanding/call_graph_v2.json
grep -n "GRAPH_FILE_NAME" src/comprehension/callGraph/callGraphBuilderV2.ts   # writes call_graph_v1.json
grep -rn "callGraphBuilderV2\." src/ --include=*.ts  # build() IS wired: comprehensionEngine.ts:158
grep -n "UNCERTAINTY_PATTERNS" -A 20 src/evaluation/scorers.ts

# Adversarial suite
python -c "Counter(x['verdict'] for x in adversarial-suite-results.json['outcomes'])"   # 37/37 PASS

# Project scale
git rev-list --count HEAD; git shortlog -sn HEAD
find src -name "*.ts" -not -path "*/test/*" | wc -l
```

**Not re-verified by me this pass** (relied on prior reports, labeled where used): the §1.1/§1.3
model runs, the CraftConnect 3×-rerun packing traces, the hallucination-investigation reproduction
attempts, yarn's `call_graph_v2.json` provenance date. All are from dated engineering-log reports
with their own evidence; none is load-bearing for the flow-null finding or the corpus inventory,
which I verified directly.
