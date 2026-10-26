# Claude Code prompt: gather evidence until a permanent fix can actually be designed

Read `docs/engineering-log/CRAFTCONNECT_FAILURE_ROOT_CAUSE_REPORT_2026-09-06.md` first — it
established two distinct, real mechanisms behind the 4 verified wrong answers, each currently
supported by only 2 example questions × 3 reruns. That's enough to know the mechanisms are real,
not enough to design a durable fix without risking a narrow patch that regresses something else.
This task is pure evidence-gathering — **no fixes** — until each mechanism is understood at the
level of "here is the exact scoring/algorithmic reason, quantified across enough cases to trust
a general fix," not "here is what happened in these two instances."

Explicitly not in scope: implementing any change to retrieval, ranking, or packing. If a fix
looks obvious partway through, name it precisely in the report and stop — don't apply it.

## Track A — packing/ranking drop (issues #1 and #2, tied to `LIMITATIONS.md` §3.5)

The mechanism: a decisive single chunk loses the packing-budget cut to a crowd of near-duplicate
or sibling chunks, even though it scored comparably in retrieval. Before proposing anything:

1. **Read the actual current packing/dedup code precisely** — the packer that applies
   `tokenBudget`/`maxChunks`, and whatever partial dedup logic already exists per §3.5's "partially
   fixed" status. Establish exactly what's already deduped (what similarity/key is compared,
   what threshold) and what §3.5 calls "the open remainder" in concrete code terms, not the
   prose description alone.
2. **Quantify the two known cases precisely**: for the `llm_router.py` fallback-chain question
   and the `/api/mission` endpoint question, get the real retrieval scores (not just "0.9") for
   every candidate in the fused pool before packing, and the actual packing budget
   (`tokenBudget`/`maxChunks` for whichever strategy these routed to) versus how much of that
   budget the near-duplicate/sibling chunks consumed. Is the budget full when the decisive chunk
   gets cut, or is there slack being wasted on redundant content?
3. **Sample 8-10 new queries** deliberately constructed to hit the same shape — other
   prefix-collision route families in CraftConnect (there are several: `/api/interview/*`,
   `/api/mission/*` beyond what's already tested), other symbols with many near-duplicate
   stub/import references, other files where one decisive function competes against several
   shallow mentions of the same name. For each, record: was the decisive chunk retrieved, did it
   survive packing, what were the actual scores. This is the sample size needed to say "this
   happens under condition X, Y% of the time" rather than "this happened twice."
4. **If the axios golden set/index is available**, run an equivalent handful of queries there
   too — is this CraftConnect-shaped (a project with genuinely many near-identical route/symbol
   patterns) or general to any repo with repeated symbol names?
5. **Test a candidate rule offline against the logged data**, without shipping it: if you dedup
   by X or re-weight packing selection by Y, would the decisive chunk have survived in every
   sampled case, and would anything that currently packs correctly have been evicted instead?
   This is the evidence that would let a future fix prompt implement with confidence rather than
   guess-and-check in production.

## Track B — retrieval miss (issues #3 and #4, currently untracked)

The mechanism: the correct chunk is indexed but never becomes a retrieval candidate at all —
more severe than Track A, and currently the least understood of the two.

1. **Get the actual scores, not just presence/absence**, for the two known cases
   (`verify_ownership` in `studio_write.py`; `validate_gemini_config`/`lifespan` in `main.py`):
   what BM25 score and what vector/embedding similarity score did each get against its real
   question, and how do those compare to the cutoff that made it into the fused pool? Establish
   whether this is a BM25 term-overlap problem, an embedding-similarity problem, a fusion-weight
   problem (these questions routed to `architecture_analysis`/`behavior_explanation` strategies —
   confirm their actual BM25/Vector/PageRank weights and whether reweighting would plausibly
   have helped), or some combination.
2. **Characterize the vocabulary gap directly**: does the question's actual wording share
   meaningful terms with the target function's identifier, docstring, or nearby comments, or is
   this a case where a developer's natural phrasing (e.g., "mission exists on disk but isn't in
   the database") has near-zero lexical overlap with the code's own vocabulary (e.g.,
   "Legacy/Migration case," "RESET_DB")? This determines the fix category — query
   expansion/rewriting, a different embedding model, hybrid-weight tuning, or something else —
   and guessing which one without this data risks fixing the wrong thing.
3. **Sample 8-10 new queries** targeting known comment-documented edge cases across CraftConnect
   (the codebase has several — grep for comments describing "if X but not Y" / edge-case handling
   the way `verify_ownership`'s does) to see how often "the answer lives in a comment/guard-clause
   whose vocabulary doesn't match natural questions about it" causes a retrieval miss, versus how
   often retrieval actually handles this fine and these two were unlucky.
4. **Check whether this is repo-general or CraftConnect-specific** the same way as Track A, if
   axios's index is available for comparison.

## Deliverable

A dated evidence report, `docs/engineering-log/EVIDENCE_FOR_PERMANENT_FIX_<date>.md`, with:
quantified findings per track (not anecdote), the precise scoring/algorithmic root cause
identified concretely enough to write a design spec from, and an explicit, honest verdict for
each track: **is there now enough evidence to design a permanent fix, or does this still need
more investigation** — say so plainly either way, don't round up to "ready" because more work was
done. If a track does reach fix-ready clarity, sketch 1-2 concrete fix directions with their
real trade-offs (what precision/recall risk each carries) for a future implementation prompt to
pick up — but implement nothing here. Definition of Done for this pass is evidence quality, not
code shipped.
