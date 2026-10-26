# Claude Code prompt: next-round investigation for #1, #3, #7 — the harder, higher-value items

Read `docs/engineering-log/ALL_8_ISSUES_EVIDENCE_2026-09-06.md` first. These three are being
prioritized over #5 because they attack failure modes that produce **confidently wrong**
answers or waste developer time on every session, not a narrow edge case — that's the standard
to hold this round to. Mixed scope: #7 includes one safe deletion; #1 and #3 are design/
prototype work, not yet fixes — don't jump ahead of what the evidence supports for those two.

## 1. `#1` — a compensating heuristic for the reranker's code-vs-prose bias

The report ruled out a parameter fix and named one untested direction: detect passage "shape"
(code-like vs. prose-like — indentation density, `def`/`class`/brace presence vs.
sentence-ending punctuation) and apply a corrective boost to code-shaped passages when their
**pre-rerank** retrieval score was already high. Build and test this as a real prototype, not a
proposal:

- Define the shape-detection heuristic concretely and test it against a mix of real code chunks
  and real docstring/comment chunks from both CraftConnect and axios — confirm it classifies
  shape correctly before trusting it to gate anything.
- Calibrate what "pre-rerank score already high" means using real score distributions from
  logged retrieval runs, not a guessed threshold.
- Test the corrected pipeline against all 8 of the report's known (question, passage) pairs —
  does the boost flip the outcome for the ones that should flip (`get_backend` vs. the stale
  docstring; `check_rate_limit` vs. its prose control) without breaking cases where the
  prose/docstring passage is genuinely the better answer?
- Explicitly hunt for the failure mode the report warned about: a badly-formatted docstring
  that looks code-shaped and gets an undeserved boost, or genuinely explanatory prose that gets
  wrongly demoted. Sample enough real docstrings/comments to have real cases to check this
  against, not just the known-failing set.

Report a real verdict: does this heuristic measurably fix the known cases without a new,
comparable false-positive problem? If yes, this is now fix-ready for a future implementation
pass (still don't ship it here). If the false-positive rate looks real, say so — a heuristic
that trades one systematic bias for another isn't progress.

## 2. `#3` — the `lifespan()` indexing check, then (if warranted) the query-rewriting design

**Do the cheap check first.** Inspect `main.py`'s `lifespan()` directly in whatever tree-sitter/
`LogicalUnitBm25Store` extraction output exists for this repo's real index — is it actually
captured as a findable chunk/unit at all? If it is indexed and simply scores poorly, that's a
different problem than if it's structurally invisible to the extractor (e.g., something about
being an `@asynccontextmanager`-decorated nested function trips up chunk boundary detection).

**If it's a real indexing gap**: scope its blast radius before proposing a fix — grep for other
functions in CraftConnect and axios sharing the same shape (decorated async functions, nested
functions, or whatever the specific structural cause turns out to be) and check whether they're
indexed correctly or share the same invisibility. A gap that affects one function is a minor bug;
a gap that affects a whole category of functions across any Python/JS codebase using this
decorator pattern is a much bigger deal and changes this issue's priority materially.

**If it's indexed but low-scoring** (the original vocabulary-gap hypothesis holds after all):
build and test the query-rewriting design named in the report — generate 2-3 rephrasings of the
question (via the existing planning-model call) and take the union of their retrieval results
with the original, using the same additive-only contract already proven safe for
`hybridRetrievalFusion.ts`'s keyword-only supplemental pass (never remove/reorder/displace an
existing hit). Validate on a broader sample than the 2 cases tested so far — aim for the
30-40-question target the packing-formula validation reached, across both CraftConnect and
axios, checking both that it rescues real failures and doesn't regress currently-working
questions.

## 3. `#7` — delete the orphaned class, then investigate a real contention-aware redesign

**Delete `QAGenerator` outright** as part of this pass — confirmed orphaned (never invoked,
no independent test coverage, dead since the earliest commit), exactly the pattern CLAUDE.md
names as this repo's own recurring failure mode. Remove its instantiation/disposal registration
from `extension.ts`, delete the class and its now-unused imports, and confirm nothing else
references it (`src/mcp/` included). Full Definition of Done: tests still pass, nothing orphaned
left behind by the removal itself.

**Then investigate, don't yet build, a real fix for the underlying resource-contention
problem** this session's own CraftConnect test surfaced (background comprehension/annotation
traffic degrading interactive query latency and even causing embedding timeouts under load):
- Spot-check annotation quality between `profile.inferenceModel` (7B, what `ComprehensionQAGenerator`
  actually uses today) and `profile.planningModel` (3B) on the same set of real files — does the
  3B model produce meaningfully worse annotations, or is it adequate for this background task?
- Reproduce the actual contention scenario (concurrent background annotation + interactive
  query against one Ollama instance) and measure whether routing background jobs to the smaller
  model measurably reduces interactive-query latency/degradation, using real timing, not
  estimation.
- Only if both checks are favorable (3B quality acceptable for this task AND contention
  measurably improves), propose wiring `repoguide.qaGenerationModel` (already declared in
  `package.json`, currently dead per issue #7's diagnosis) to actually control
  `ComprehensionQAGenerator`'s model choice, defaulting to something other than a straight copy
  of `inferenceModel`. If either check is unfavorable, recommend retiring the setting from
  `package.json` entirely instead, with reasoning — both are legitimate outcomes, don't force
  a "build the feature" conclusion the evidence doesn't support.

## Deliverable

One report covering all three, each with an explicit verdict at the same bar as before:
fix-ready-with-real-evidence, or a specific, named next step if not — no rounding up. The
`QAGenerator` deletion is the one piece of code this pass should actually ship; #1 and #3's
contention/rewriting/heuristic work stay prototypes until validated broadly enough to trust.
