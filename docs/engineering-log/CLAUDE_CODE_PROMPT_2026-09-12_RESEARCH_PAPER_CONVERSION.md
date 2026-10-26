# Claude Code prompt: turn RepoGuide's grounding/hallucination-mitigation work into real, citable research evidence

Read `docs/RESEARCH_PUBLICATION_PLAN.md` first — it's the plan this prompt executes against,
not a document to summarize back. Then read `LIMITATIONS.md` in full and
`docs/ACCURACY_EVALUATION_METHODOLOGY.md`/`docs/evaluation-harness.md` for current eval-harness
mechanics. Apply `CLAUDE.md`'s Definition of Done to every deliverable below. This is
research-evidence-gathering work, not a product feature — most of it is new eval scripts and
data files under `scripts/`/`eval_data/`/`test/`, plus documentation, not production-code
changes. Do not write any paper prose until the evidence in steps 1-5 actually exists — a draft
built on assumed numbers is worse than no draft.

## State this prompt starts from — confirm, don't assume

The RAGAS scaled run (both repos, NVIDIA judge `nvidia/nemotron-3-super-120b-a12b`) may or may
not have finished by the time this runs. Check `eval_data/` for `axios_ragas_results.*` and
`craftconnect_ragas_results.*` before doing anything else. If they don't exist or the run
failed/stalled, that's step 1. If they exist, verify their NaN rate is <5% (per
`ragas_score.py`'s own threshold) before trusting any number in them, and report the actual
rate either way — don't round up a partial result to "done."

## What to do, in order

### 1. Confirm or complete the RAGAS scaled run

If `eval_data/axios_ragas_results.*` and `eval_data/craftconnect_ragas_results.*` don't exist
yet, this blocks everything else — run the pipeline per `docs/evaluation-harness.md`'s RAGAS
export section (both repos, NVIDIA judge, per the current judge-model configuration). Report
per-repo NaN rate explicitly. If either exceeds 5%, diagnose (rate limiting? a genuinely
unscoreable question shape? something else?) before treating the run as usable evidence.

### 2. Read the two closest related-work papers in full and write a differentiation note

- arXiv 2603.26567, "Beyond Code Snippets: Benchmarking LLMs on Repository-Level Question
  Answering"
- arXiv 2607.00895, "Beyond Document Grounding: Span-Level Hallucination Detection over Code,
  Tool Output, and Documents"

Fetch and actually read both (not abstracts only). Pull their exact evaluation setups, question
counts, and headline numbers. Write `docs/engineering-log/RELATED_WORK_DIFFERENTIATION_2026.md`
— a half-page-per-paper note stating precisely how RepoGuide's evaluation differs (per the
publication plan's §2: they benchmark retrieval configurations / a learned span-level detector;
this work benchmarks a deterministic, source-re-reading verification layer downstream of
retrieval, and reports what it measurably catches). If either paper turns out to overlap more
than the plan assumed, say so plainly rather than forcing the planned framing.

### 3. Build the AnswerGate precision/recall dataset — the paper's central missing artifact

This does not exist yet. Build it from real material, not synthetic cases:

- Pull the real adversarial probes already run and recorded (`adv-hot-3` and its siblings —
  search `docs/engineering-log/` for the sessions that produced them, e.g. the P1/P2/P3 probes
  referenced in `LIMITATIONS.md` §2.1/§2.2/§3.3) as the known-fabricated bucket, plus a matched
  set of recorded known-correct answers as the negative bucket.
- Hand-verify each case's label against real source (file re-read), not against RepoGuide's
  own prior judgment of itself — the label has to come from ground truth, or the resulting
  precision/recall number is circular.
- Run each case through the real, current `AnswerGate.verify()` (via the actual production
  path — `QueryDispatcher`, not a hand-fed unit-test harness) and record pass/revise/block.
- Compute precision, recall, and F1 treating "block or revise-with-flag" as a positive
  detection. Write the dataset and results to `eval_data/gate_precision_recall.json` +
  a short `docs/engineering-log/GATE_PRECISION_RECALL_2026.md` report.
- If the current recorded probe set is too small for a credible number (single digits), grow
  it with new adversarially-constructed cases in the same spirit — a fabricated relation claim
  with no file named, an anaphoric-subject relation claim, an ordering claim — specifically the
  shapes `LIMITATIONS.md` §2.1 discloses as still unverified, since a precision/recall number
  that only covers the already-closed file-scoped-USE-claim case would overstate the gate's
  real coverage.

### 4. Run the gate-disabled ablation

Same golden questions (both repos), same retrieval, `AnswerGate` disabled via the existing flag.
Compare RAGAS faithfulness/factual-correctness against the gate-enabled run from step 1.
Report the delta plainly, including if it's smaller than expected — a null or weak result here
is real evidence too, not a failure to hide.

### 5. Repeated-run variance and human-vs-automated scorer agreement

- Pick a subsample (10-15 questions per repo) and run each 3-5 times through the real pipeline.
  Report variance in RAGAS scores and in gate verdicts — `docs/engineering-log/` already
  documents real session-to-session `IntentType` non-determinism, so expect and report some
  spread rather than being surprised by it.
- Separately, take a 20-30 question subsample and have a human (Rohan, or whoever's available)
  score `provenanceAccuracy` blind (without seeing the automated heuristic's score first),
  then compute agreement (Cohen's kappa or simple percent agreement) against
  `evaluation-harness.md`'s disclosed regex heuristic. This validates or challenges an
  instrument the paper currently leans on without validation — report the result even if it's
  unflattering to the heuristic.

### 6. Check current venue status, don't trust the plan doc's dates blindly

The publication plan named ICSE 2027 SEIP/Tool-Demo (Oct 23, 2026 deadline, as read from
conf.researchr.org on 2026-09-11) and DL4C's next edition as unannounced. Re-check both — dates
and CFP status can move — before any submission-timeline decision is finalized.

### 7. Only after 1-5 produce real numbers: draft the arXiv paper

Follow the skeleton in `docs/RESEARCH_PUBLICATION_PLAN.md` §6. Every number in the draft must
trace to a file produced in steps 1-5 — no number should appear in the paper that isn't also
sitting in `eval_data/` or an engineering-log report with its provenance. Include the
limitations section honestly (model-tier dependence, CraftConnect's non-reproducibility per the
plan's §5, the two-repo external-validity ceiling).

## Definition of Done, applied

1. Any new eval/scoring scripts have real passing runs behind their numbers — not "should work."
2. Nothing produced here gets wired into RepoGuide's production query path — this is
   evaluation tooling, kept in `scripts/`/`eval_data/`/`test/`/`docs/engineering-log/`.
3. No scratch dumps left at repo root.
4. `docs/RESEARCH_PUBLICATION_PLAN.md` gets a short "evidence status" update at the end,
   pointing at every file this produced, so the plan document and the real state don't drift
   apart the way several other docs in this repo have (see `LIMITATIONS.md`'s own currency
   notes for what that drift looks like when it isn't caught).

## What to report back

- RAGAS scaled-run NaN rates and scores (or what blocked completion).
- The two related-work papers' actual numbers and the differentiation note's conclusions.
- The gate precision/recall/F1 number, dataset size, and label provenance.
- The ablation delta.
- Repeated-run variance and human-vs-automated agreement results.
- Current, re-verified venue deadlines.
- Full paths to every file produced.
- Anywhere real source diverged from this prompt's or the plan doc's assumptions — correct
  plainly rather than silently working around it.

I'll independently re-verify the gate precision/recall dataset's labels and the RAGAS NaN
rates against the real output files before treating any number here as settled, same as every
other finding in this engagement.
