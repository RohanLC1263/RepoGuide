# Claude Code prompt: #3 and #5 — scope the missing capability and make a build/no-build call

Read `ISSUES_1_3_5_GAP_CLOSURE_2026-09-06.md` (both sections) first. **This is not another
evidence-gathering round.** Both investigations already concluded the current approach has hit a
real ceiling: #3 needs a graph capability that doesn't exist, #5 needs a matching technique that
doesn't exist. Testing the current heuristics against more cases won't change that conclusion.
This pass's job is to scope what building the missing piece would actually take, and recommend
whether it's worth it — **no implementation in this pass, for either issue.**

## 1. `#3` — framework-registration edges in the graph builder

**The gap, precisely**: RepoGuide's graph builder only extracts edges from literal
call-expression sites. Framework-driven invocation (decorator dispatch, `lifespan=`-style
keyword-argument registration) produces no literal call site, so functions invoked this way
(confirmed for both `lifespan` and, as a control, `start_mission`) show zero inbound edges beyond
the routine file-`contains` edge. `EntryPointDetector` (`src/comprehension/entryPointDetector.ts`,
420 lines) already has decorator-pattern matching that would cover route decorators, but it's
never instantiated anywhere — a second, independent thing to fix even before extending coverage.

**Scope, don't build, two sub-capabilities separately:**

1. **Route-decorator edges** (the easier half — `EntryPointDetector`'s regex matching already
   exists). What would it take to (a) actually instantiate `EntryPointDetector` somewhere real,
   and (b) turn its detections into a new synthesized edge type in the graph (e.g. `invoked_by:
   framework_route`) rather than just a classification label? Estimate: how many files/call sites
   in the graph-builder pipeline would need to change, what's the risk of wiring up a
   420-line class that's sat unused (does it still compile against the current graph schema,
   does its own logic still look correct, are there tests for it already or none at all)?

2. **Keyword-argument registration edges** (`lifespan=lifespan`-style patterns — genuinely new
   detection, nothing in the codebase attempts this today). What would the detection logic need
   to look like (matching a known set of framework registration keywords like `lifespan=`,
   `on_startup=`, `callback=` against a value that's an identifier referring to a function defined
   in the same file/module)? How generalizable is this beyond FastAPI specifically — would a v1
   need to be framework-specific (a small, explicit list of known registration keyword patterns)
   or is there a cheap way to generalize? What's the false-edge risk (an identifier passed as a
   keyword argument that *isn't* actually invoked by the framework, e.g. a config value that
   happens to be a function reference stored for later inspection, not invocation)?

**For each sub-capability, produce:**
- A concrete technical design sketch (not code) — what changes, roughly where, what the new edge
  type/schema addition looks like.
- An effort/complexity estimate (small/medium/large, with reasoning — file count, whether it
  touches the shared graph schema other features depend on, whether it needs new test
  infrastructure).
- A risk assessment — specifically, what could this incorrectly mark as "reachable" that isn't,
  since a graph that's confidently wrong about reachability is worse than one that's honestly
  silent (this is the same trust principle the rest of this engagement has been built around).
- **A recommendation: build sub-capability 1, sub-capability 2, both, or neither, and why** —
  it's legitimate to recommend building the easier half (route decorators, which mostly already
  exists) while deferring the harder half (keyword-argument patterns) if the cost/benefit differs
  meaningfully between them. Don't force a single yes/no answer if the two halves genuinely
  warrant different calls.

## 2. `#5` — synonym-tolerant matching for the contradiction heuristic

**The gap, precisely**: the existing order/set-mismatch heuristic has correct recall on the one
confirmed real contradiction, but failed 0-for-2 on genuinely-agreeing real cases in the expanded
test — both failures traced to literal vocabulary/substring matching not recognizing that
different phrasing describes the same thing (`"named entity"` vs. `"ungrounded entities"`;
`alt_results` vs. "the secondary filter"). There's also an unresolved, separate design question:
where would an implementation's entity vocabulary come from in production (the original
validation used a hand-supplied list including `nova2`, which doesn't appear in the docstring
text at all — a per-case reconstruction using only the file's own numbered-list items doesn't
reproduce that signal).

**Scope, don't build:**

- What would a synonym-tolerant matching step actually look like here — options to evaluate on
  paper (not implement): embedding-similarity comparison between the two matched phrases (cheap,
  local, already have an embedding model in the stack per `profile.embeddingModel`); a curated
  synonym/alias table (cheap but manual, doesn't generalize); or a confidence-gating rule that
  simply refuses to fire unless the vocabulary overlap is already strong (cheapest, but reduces
  recall on real paraphrased contradictions rather than fixing precision on real agreements — be
  explicit about this trade-off rather than presenting it as free).
- Note directly: `LIMITATIONS.md` §1.3 already ruled out one adjacent approach (an LLM
  self-consistency re-ask, which shared the generator's own plausibility bias, 0/3 caught). Is
  embedding-similarity comparison meaningfully different from that dead end, or does it risk the
  same failure mode in a new form (e.g., embeddings rating "named entity validation" and
  "ungrounded entities" as similar for the wrong reason — general semantic closeness rather than
  actually-the-same-check)? Reason through this explicitly rather than assuming embeddings are
  safe just because they're not an LLM call.
- Address the entity-vocabulary-sourcing question directly: is there a real production-viable
  source (e.g., named entities extracted from the graph/symbol index for the same file) or does
  every viable option require some form of hand-curation that doesn't scale?
- **Also weigh population size honestly**: 7 real candidates found in CraftConnect, zero in
  axios. Is this a large enough real-world population to justify building any of the above, given
  it's a defense-in-depth layer (catching self-contradicting evidence) rather than a primary
  source of wrong answers the way #1 and #3 are? Say so plainly if the answer is "probably not
  worth it at current scale."

**Produce**: a design sketch for the most promising option (if any survive the reasoning above),
an effort/risk estimate, and **an explicit recommendation** — build it, defer it until a larger
real population justifies the investment, or retire the existing narrow heuristic rather than
carrying a known-unreliable prototype forward.

## Deliverable

One report, `docs/engineering-log/ISSUES_3_5_BUILD_DECISION_<date>.md`, covering both issues with
an explicit build/defer/retire recommendation per sub-capability, each with its own effort and
risk reasoning — not a single blended verdict. No code shipped in this pass for either issue; the
Definition of Done for this task is decision quality, not code, the same standard the original
"bring all 8 to the same evidence bar" pass was held to.
