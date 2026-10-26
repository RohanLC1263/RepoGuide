# Claude Code prompt: dig deep into what's actually stopping RepoGuide from understanding code like the engineer who built it

## Purpose

`docs/engineering-log/HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md` already established the
honest headline: RepoGuide today approximates a well-prepared engineer reading the code fresh on
every query, not the engineer who built it and carries years of judgment about it. This prompt is
the next layer down — a deep investigation into **why**, specifically: which gaps are ordinary
unfinished engineering (buildable in a bounded amount of work), which are design gaps that were
never architected at all, and which are hard ceilings that no amount of engineering on this
codebase can close because the limit is the underlying model's reasoning, not RepoGuide's
pipeline. Those three categories need different answers, and conflating them would misrepresent
the state of the project.

Read `HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md` and `LIMITATIONS.md` in full first. Do not
re-litigate what's already well-established there (the call-graph resolution ceiling, the
branch-logic reasoning ceiling, the per-query "well-prepared reader" strengths) — this prompt is
specifically about the **persistent-judgment gap**: everything standing between "reads the code
well right now" and "carries accumulated understanding the way someone who built and lived with
the system would."

Apply `CLAUDE.md`'s Definition of Done. This is primarily an investigation; where reproducing a
bug requires a small script, put it under `scripts/` or `test/`, not at repo root, and do not wire
anything new into production paths as a side effect of investigating.

## Part 1 — Root-cause the RepositoryBrain rebuild hang, don't just re-describe it

The prior document established that the observed `orchestrator_state` (`status: RUNNING`,
`failedAtStep: 'KnowledgeHotspots'`, `diagnostics: null`) on two repos seven weeks apart cannot be
a caught builder exception — the code's own non-fatal-catch design would have produced
`COMPLETED` with diagnostics instead. That means the process was killed or a step never returned.
This prompt needs the actual mechanism, not just the diagnosis that it isn't a crash:

- Attempt a real, fresh full rebuild against at least one of the two repos and **watch it live** —
  does `KnowledgeHotspots` actually hang (an `await` that never resolves — check for an unbounded
  operation, an external call with no timeout, a lock, an infinite loop), or does the process get
  killed by something external (OOM, a timeout at a higher layer, the extension host restarting)?
  If you can reproduce it, get a stack trace or thread dump at the hang point, not just a log line.
  If you cannot reproduce it in bounded time, say so plainly and report exactly how long you tried
  and what you observed instead (did it complete? hang somewhere else? behave differently?).
- Read `KnowledgeHotspotsBuilder`'s `build()` implementation specifically for unbounded operations
  — loops over unbounded data, calls to the local model or an external process with no timeout,
  anything that reads or writes at a scale proportional to repo size that wasn't accounted for.
- Whatever you find, state plainly whether this is a **quick, boundable fix** (add a timeout, fix
  a loop) or a **deeper architectural issue** (the builder's approach doesn't scale, needs
  redesigning) — that distinction feeds directly into Part 3's classification.

## Part 2 — Full inventory of what's actually incomplete, filtered specifically for the judgment gap

Systematically walk every declared-but-not-fully-realized piece of the system and classify each
one by whether it's relevant to *per-query code reading* (already well-evidenced as working; not
this prompt's focus) or to *persistent, accumulated, judgment-style understanding* (this prompt's
focus). For each item in the second category, answer: what would it concretely take to close, and
is that bounded engineering work or something structurally harder?

At minimum, cover:

- **The 10 `pending` comprehension stages** (`module_understanding`, `concept_map`,
  `project_synthesis`, `import_graph`, `type_annotation_map`, `inheritance_map`,
  `call_graph_gap_fill`, `file_understanding`, `behavioral_paths`, `validation`) — for each, find
  whatever code exists toward it (even unwired/orphaned code counts — check `src/intent`,
  `src/evolution`, `src/drift`, `src/causal` per `LIMITATIONS.md` §2.6's partial-wiring notes) and
  assess how far from real it actually is. `module_understanding`, `concept_map`, and
  `project_synthesis` matter most here — they're the closest thing in the design to a synthesized,
  holistic model of the project, which is arguably closer to "how the engineer who built it thinks
  about it" than RepositoryBrain's historical-knowledge angle. Don't skip these in favor of only
  re-investigating RepositoryBrain, which is already the most-documented piece.
- **The 10 of 13 RepositoryBrain builders that cannot write to the queryable table** — for each,
  is wiring them in literally just passing the `repositoryBrain` reference (as the prior document
  suggests for at least two of them), or is there a real reason they were left out (e.g., their
  output isn't trustworthy enough yet, needs a validation step first)? Don't assume it's trivial —
  check whether an attempt exists somewhere and was abandoned, and if so why.
- **Whether any mechanism exists for RepoGuide to learn from being told it was wrong.** A senior
  engineer's judgment is partly built from having been corrected before. Search for any feedback
  loop — a user marking an answer wrong, a correction being stored and influencing future answers
  to the same or similar questions — and report plainly if nothing like this exists at all, versus
  existing but unwired, versus existing and working.
- **Whether the confidence/uncertainty machinery reflects real calibration or only surface
  wording.** `avgHonestUncertainty` is already flagged as a lexical hedge-detector. Investigate
  whether anything underneath the surface phrasing tracks actual calibrated confidence (e.g., does
  confidence correlate with retrieval coverage or gate outcomes in a way that's been measured?),
  or whether "knowing what it doesn't know" is entirely a wording effect with no real signal behind
  it.
- **Whether closing the RepositoryBrain wiring gap would actually deliver judgment**, or whether
  it would just be "0 rows" becoming "queryable rows nobody has validated are correct." Check
  whether any of the three currently-wired builders' output (`decisionOutcomes`, `causalReasoning`,
  `incidentIntelligence`) has ever been checked against real ground truth, or whether "wired" has
  been conflated with "trustworthy" anywhere in this codebase's own history.

## Part 3 — Classify and prioritize

For every gap found in Parts 1-2, classify it as one of:

- **(a) Bounded engineering gap** — a real fix exists and is estimable (name the estimate).
- **(b) Design gap** — never architected, needs real design work before implementation, not just
  coding.
- **(c) Model-capability ceiling** — closing RepoGuide's own code cannot fix this; it's a limit of
  the underlying model's reasoning (per the same category as the branch-logic ceiling already
  documented). Be honest if something you expected to be (a) or (b) turns out to actually be (c)
  once you dig in.

Then rank the (a)- and (b)-class gaps by how much closing each one would actually move RepoGuide
toward "understands like the engineer who built it," not by how easy each is — ease and impact are
separate axes and should be reported separately, not conflated into one score.

## Constraints

- Investigation and diagnosis primarily. Small reproduction scripts under `scripts/`/`test/` are
  fine; no changes to production query/comprehension paths in this pass unless a fix is truly
  trivial (a few lines, already-scoped, low-risk) — if you make any such fix, it needs its own
  test and its own entry in `CHANGELOG.md`, not a silent bundled change.
- Every claim needs a citation (file/function) or a live-reproduction result, labeled the same way
  as the prior mechanism document ([live] / [source] / [prior]).
- Flag explicitly if anything found here further contradicts `LIMITATIONS.md` or
  `HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md` — don't silently reconcile, name it.
- Deliverable: a new file, `docs/engineering-log/JUDGMENT_GAP_DEEP_DIVE_2026-09-12.md`.

## What to report back

- The rebuild-hang root cause (or a clear account of the reproduction attempt and its result).
- The full classified-and-ranked gap inventory from Parts 2-3.
- Explicit answer to: of everything found, what is the single highest-leverage next step toward
  closing the judgment gap, and is it worth attempting given the project's single-author scale?
- Anywhere this investigation changed a conclusion from the prior mechanism document.

I'll independently spot-check the rebuild-hang finding and at least two of the classified gaps
against real source/behavior before treating this as settled.
