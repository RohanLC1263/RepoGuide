# Claude Code prompt: independently figure out how (or whether) RepoGuide becomes a research paper

This is an open exploration task, not an execution task. A prior planning document,
`docs/RESEARCH_PUBLICATION_PLAN.md`, already exists in this repo and stakes out one specific
framing (a mechanism paper on `AnswerGate` combined with a failure-mode taxonomy). **Do not
start from that document and do not treat it as the answer.** It represents one person's first
pass, made without deep codebase exploration or real related-work reading, and may be wrong,
incomplete, or not the strongest angle available. Form your own independent judgment first —
explore the actual codebase and engineering history fresh, do your own related-work research,
and generate your own candidate framings. Only *after* you've done that independently, read
`docs/RESEARCH_PUBLICATION_PLAN.md` as a cross-check and explicitly note where your own
conclusions agree or disagree with it and why. If your independent research lands on the same
answer, say so and say why that's not just anchoring. If it lands somewhere else, say that too.

## Part 1 — Independent exploration of what actually exists

Before thinking about papers at all, build a real picture of what's in this codebase that could
plausibly be research material. Don't take any existing summary's word for it — read source and
real engineering history directly:

- `VISION.md`, `ARCHITECTURE_FREEZE.md` for what the system claims to be.
- `LIMITATIONS.md` in full — this is the highest-signal document in the repo for research
  purposes, since it's a maintained, dated log of real measured failure modes, not aspirational
  claims.
- A sample of `docs/engineering-log/` — pick at least 8-10 reports spanning different months
  and different subsystems, not just the most recent ones, to get a sense of what's been
  investigated deeply enough to have real evidence behind it (live-verified findings,
  before/after measurements, controlled comparisons) versus what's still speculative.
- `docs/ACCURACY_EVALUATION_METHODOLOGY.md` and `docs/evaluation-harness.md` for what
  measurement infrastructure exists today, and its actual current state (not assumed —
  check `eval_data/` directly for what's actually been run and what numbers exist on disk).
- The actual source for whatever mechanisms come up as candidates below (e.g. if `AnswerGate`
  looks interesting, read `answerGate.ts` itself, not just the docs describing it).

From this, independently identify: what are the 3-5 most distinctive, evidence-backed things
about this system — not what's biggest or most-built, but what's actually unusual relative to
how repo-level code QA / RAG-for-code systems normally get built and evaluated. Candidates
worth genuinely considering (not a checklist to confirm — actively look for reasons each one
might be weaker than it sounds, and look for others not listed here):

- The evidence-verification/gate layer and what it's measured to catch or miss.
- The documented model-capability-ceiling findings (e.g. branch-logic reasoning failures) and
  the negative result on the self-contradiction-check mitigation attempt.
- The retrieval-provider architecture and evidence-packet construction as a system design.
- The RepositoryBrain durable-knowledge subsystem, including its documented gap between
  architecture and real population on live repos.
- The evaluation methodology itself (RAGAS adaptation, dual-repo public/private judge split,
  the disclosed heuristic-scoring caveats) as a methodological contribution.
- Anything else that turns up during exploration that isn't on this list — this list is a
  starting point, not a constraint.

## Part 2 — Independent related-work research

For whichever candidates survive Part 1, do real web research (not from training-data memory —
search and read current sources) to answer, for each: has this specific thing been published
before, and if so, how close is it? Cast a wide net rather than searching only for the terms
that confirm a preferred framing — search for the problem from multiple angles (e.g. if
considering the gate/verification angle, search not just "hallucination detection" but also
"fact-checking pipelines," "claim verification," "grounded generation verification," "RAG
faithfulness enforcement," etc.). For each candidate framing, report: the closest 2-3 real
papers found, how directly they overlap, and an honest assessment of whether this candidate is
still differentiated enough to be worth pursuing after seeing what's already published.

## Part 3 — Independent feasibility assessment

For each surviving candidate, assess against the *real* current state of this project (not an
idealized one): what evidence already exists (cite specific files/numbers), what would need to
be built from scratch, how long that realistically takes for a single-author project, and
whether the claim can honestly be supported given the project's actual scale (one primary
developer, two evaluation repos — one public, one private — no external users, no academic
affiliation). Flag anywhere a candidate's story is more attractive than its actual evidentiary
support would sustain under review.

## Part 4 — Recommendation

State which candidate(s) you'd independently pursue and why, ranked if there's more than one
viable option. Include what you'd deliberately *not* pursue and why (e.g., too close to
existing published work, too weak an evidence base to fix in reasonable time, too narrow a
claim to interest any venue). Then, and only then, read `docs/RESEARCH_PUBLICATION_PLAN.md` and
write a short comparison: where do you agree, where do you disagree, and specifically what in
your independent research changed or confirmed the earlier framing. If you disagree, say so
plainly rather than softening it to avoid contradicting existing project documentation.

## What to report back

- The 3-5 candidates identified in Part 1, with the specific evidence (file/finding citations)
  behind each.
- The related-work findings per candidate from Part 2, including anything that weakens or kills
  a candidate.
- The feasibility read per candidate from Part 3.
- A ranked recommendation with reasoning.
- The explicit comparison against `docs/RESEARCH_PUBLICATION_PLAN.md` from Part 4, including any
  disagreement.
- Do not draft any paper content in this pass — this is a decision document, not a paper draft.
  Save it as a new file, `docs/engineering-log/RESEARCH_ANGLE_EXPLORATION_2026-09-12.md`, and
  leave `docs/RESEARCH_PUBLICATION_PLAN.md` untouched until Rohan decides how to reconcile the
  two.
