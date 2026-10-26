# Claude Code prompt: next-round investigation for #1, #3, #5 — closing the specific named gaps

Read `ALL_8_ISSUES_EVIDENCE_2026-09-06.md` and `ISSUES_1_3_7_INVESTIGATION_2026-09-06.md` first.
Each of these three has a **specific, named reason** it isn't fix-ready yet — this round's job
is to close that exact gap, not to redo the general investigation. **No fixes applied in this
pass** — all three stay prototypes/designs until validated broadly enough to trust, same
standard as every prior evidence-gathering round.

## 1. `#1` — bound the shape classifier's real false-positive rate, and settle the pre-rerank-rank plumbing question

The prior round found a real signal (rank-based trust restoration works on the known
`get_backend` case) and a real problem (the shape classifier misclassified 1 of 9 real passages
— a comment block — as code-shaped). Two concrete gaps, close both:

**Gap A — false-positive rate is currently based on n=1.** Pull a much larger real sample
specifically targeting the failure category found, not a generic mix: comment blocks and
docstrings with consistent indentation (the exact shape that fooled the classifier), from
CraftConnect, axios, and RepoGuide's own source. Aim for at least 25-30 real prose/comment
passages alongside a similar count of real code passages. Report the classifier's actual
precision/recall on this larger, adversarially-targeted sample — not the original 9. If the
false-positive rate on comment blocks specifically is still material, say so and consider
whether a refined heuristic (e.g. weighting sentence-ending punctuation more heavily, or
requiring multiple corroborating signals rather than indentation alone) closes the gap — test
any refinement against the same sample, don't just propose one.

**Gap B — there is no clean "pre-rerank score" in production today** (three retrieval channels
use incompatible scales). Decide, with evidence, how this would actually get sourced if built:
- Check whether `hybridRetrievalFusion.ts` could cheaply preserve each item's pre-fusion
  per-channel rank (BM25 rank, vector rank) as metadata carried through to the reranking stage,
  without disrupting the existing `combinedScores` computation — prototype this as a passthrough
  field and confirm it doesn't change any existing test's outcome.
- If that's not cheap or safe, evaluate the alternative proxy explicitly (e.g., re-deriving an
  approximate rank at rerank time from the item's already-available BM25/vector scores) and
  state its accuracy cost.
- Report which option is actually viable, with real evidence, not just "one of these should
  work."

**Deliverable for #1**: a real precision/recall number on the enlarged adversarial sample, and a
concrete, evidenced decision on how pre-rerank rank would be sourced. Only call this fix-ready if
both land clean — if the false-positive rate is still a real concern or neither plumbing option
is clean, say so and name what would need to change.

## 2. `#3` — design something that isn't lexical rewriting

Query rewriting was tested properly this round and conclusively does not fix the severe case
(`lifespan`, 460→340 of ~1100-1300 candidates — still two orders of magnitude off). Don't retest
rewriting variants; the report already earned that conclusion. Instead, design and prototype a
**structural, non-lexical relevance signal** — the report's own suggested direction: "this
function is invoked from the app's own startup/lifespan hook," surfaced independent of whether
the question shares vocabulary with the code.

- Inventory what RepoGuide's existing program graph / dependency tooling
  (`get_dependents`/`get_dependencies`, `programGraphBuilder.ts`, entry-point detection used
  elsewhere in the codebase) can already answer cheaply — is "this symbol is called from
  application startup/main/lifespan" already derivable from data RepoGuide already builds, or
  does it require new extraction work? Answer this before designing further; it changes the
  scope materially.
- Prototype a concrete mechanism: e.g., a small boost (additive, not displacing existing
  survivors, same safe contract as the fusion supplemental pass) applied to a chunk that graph
  data shows is reachable from a small set of known structural anchors (app entry point, startup
  hooks, route registration) even when its lexical/BM25 score is low.
- Test it against `lifespan` (the motivating severe case) and at least 4-5 other real questions —
  both other known vocabulary-gap cases and currently-working questions — to check it rescues
  the target case without becoming a blunt "boost everything near the entry point" hammer that
  drowns out genuinely more relevant results.

**Deliverable for #3**: a real before/after rank for `lifespan` under the new signal, and a
regression check against currently-working cases. If the required graph data doesn't already
exist and would need substantial new extraction work, report that honestly as the actual cost of
this direction — that's a legitimate, useful finding even without a working prototype.

## 3. `#5` — test the contradiction-detection prototype against real cases beyond the one it was built on

The two-bug-fixed heuristic (ordered-list-in-prose vs. `.append`/`.extend` order in the same
file) only has one real validated case (`llm_router.py`). Before it can be scoped as a buildable
feature, it needs real cases beyond the one it was tuned against — tuning and testing on the
same single example is not evidence of generalization.

- Mine CraftConnect and axios for other real occurrences of the same narrow shape: a
  docstring/comment stating an explicit ordered or enumerated claim, paired with a same-file
  function that constructs an analogous order via `.append()`/`.extend()` calls (or the
  equivalent construct in axios's language) — both agreeing and disagreeing examples, if any
  exist. Aim for at least 5-8 additional real cases beyond the original one.
- Run the existing (already-bug-fixed) heuristic against all of them unmodified. Report real
  recall (does it correctly flag genuine disagreements) and real false-positive rate (does it
  wrongly flag consistent lists phrased differently, e.g. bullets instead of numerals, or an
  order built via a loop over a dict rather than literal `.append` calls — the exact edge cases
  the original report named as untested).
- If the sample turns up new bugs the way the first two rounds did, fix and re-test the same way,
  and disclose the iteration honestly rather than presenting only the final clean pass.

**Deliverable for #5**: a real recall/false-positive picture across 6-9 total cases (not 1), and
an honest verdict on whether the narrow scope (ordered/enumerated claims only) is worth building
as a small feature, or whether the edge-case surface found here is too large to trust yet.

## Deliverable (all three)

One report covering all three, each closing with the same bar as before: fix-ready-with-real-
evidence, or a specific, named next step if not. No fixes shipped in this pass for any of the
three — the point of this round is to either earn a fix-ready verdict with real numbers or
identify precisely what's still missing, not to build anything yet.
