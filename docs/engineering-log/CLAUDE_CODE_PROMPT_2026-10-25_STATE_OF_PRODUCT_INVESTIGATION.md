# Prompt for Claude Code: state-of-the-product investigation (evidence only, no changes)

Copy-paste into Claude Code inside the RepoGuide repo. Recommended model: Opus (cross-cutting
analysis over many artifacts; Sonnet is acceptable if you want it cheaper, but the error taxonomy in
Part 2 needs careful judgment). This is an investigation. Change no source, tests, fixtures, or
eslint. No new model runs unless a part says so. Output is one report plus ledger rows.

## Goal

Decide what to build next on evidence. We have several candidates and no ranking evidence:
(a) type D whole-word fix (#74), (b) wrong drafts reaching users (6e caught 0 of 3 wrong drafts on
urllib3), (c) retrieval completeness (the sm_dep_2 class), (d) the #23 RepositoryBrain decision,
(e) fence/quote check false positives (#73, #76). The vision pillars are: finding things, reasoning
and tracing correctly, compounding understanding over time, knowing its own limits.

Read first: `docs/ISSUE_LEDGER.md`, `LIMITATIONS.md`, the last five reports in `docs/engineering-log/`
(CHECK1_TYPE_C, THIRD_REPO_CLEAN_RUN, CHECK1_OVERBLOCKING, 6E_ANCHORING, LEDGER67_FIX_VALIDATION).
State which findings below overlap with known ledger rows before calling anything new.

## Part 1: inventory every stored answer with ground truth

Find every stored run on disk (eval_data/, run JSONs, engineering-log artifacts, the 828-answer set,
the Phase 3 and urllib3 runs). For each, record: how many answers, which repo/model/gate version, and
whether a correctness label or ground truth exists. Produce a table. Then say how many answers have a
trustworthy correctness label. Do not label unlabeled answers in this part. If fewer than ~50 labeled
answers exist across all runs, say so plainly: that bounds every later conclusion.

## Part 2: error taxonomy of every WRONG or PARTLY WRONG labeled draft

For each labeled wrong or partly wrong draft (Phase 3 set, urllib3 set, any other labeled set), assign
ONE primary cause by tracing the evidence the model was actually given:
- R1 retrieval miss: the needed code was not in the evidence at all.
- R2 retrieval partial: the code was present but a needed neighbor (caller, constant, sibling) was not.
- M1 model misread: all needed code was present and the model reasoned wrongly.
- M2 model fabrication: a claim with no support in the evidence.
- I1 index gap: the code exists in the repo but the indexer produced no unit for it (like #67).
- Q ambiguous question / ground truth disputed.
For each, name the claim type of the wrong claim (numeric constant, branch condition, call-graph edge,
definition location, default value, control flow, other) and whether any gate check applied to that
claim type. Show the evidence (what was retrieved, file:line of the truth). Table plus counts. This is
the central deliverable: it says whether the next investment belongs in retrieval, the index, the
model-facing prompt, or the gate.

## Part 3: gate coverage map

Using Part 2, build a matrix: claim type vs which numbered check can see it (1, 2, 3, 3b, 3c, 4, 5,
6, 6a, 6a2, 6b, 6c, 6c2, 6d, 6e, 7). For each wrong claim, was it (a) detectable by an existing check
but missed, (b) not detectable by any current check, or (c) caught. Do not speculate about hypothetical
checks. Report counts. Separately: of the answers the gate withheld or revised, how many drafts were
correct (the cost side). One table giving catch rate and false-block rate by claim type, with
denominators, and a note when a denominator is below 5.

## Part 4: wiring and dormant-subsystem audit (cheap, code only)

Per CLAUDE.md, trace from `src/extension.ts` and `src/mcp/mcpServer.ts`. For each, state wired or
orphaned and, if wired, whether its output reaches an answer or only a file:
- PageRankGraphBuilder, CommunityClustering / `community_summaries.json`
- RepositoryBrain (13 builders, 3 write; #23)
- the compounding-understanding mechanisms (what actually accumulates across sessions and is read back)
Answer the pillar-3 question directly: does the product get better with use today, yes/no, with the
file:line evidence.

## Part 5: user-visible reality check

Using stored answers only: for each delivered answer, what does the user see (confidence badge,
caveat text, citations)? Sample 10 delivered answers, 5 wrong and 5 correct if available, and report
whether a user could tell them apart from the UI alone. Include the badge correlation (Spearman 0.2643
was the last figure) and state whether that number is still current for the present gate build; do not
recompute unless the data is already on disk.

## Part 6: candidate scorecard

Score each candidate (a) to (e), plus any new one the evidence surfaces, on: evidence strength for the
problem (cite parts above), size of the affected answer population, risk of making wrong answers
more likely to ship, effort estimate, and which vision pillar it serves. Rank them. State the single
best next step and the single largest unknown, and name the smallest measurement that would resolve
that unknown. If the evidence cannot rank two candidates, say so rather than forcing an order.

## Report

New doc `docs/engineering-log/STATE_OF_PRODUCT_INVESTIGATION_2026-10-25.md` with Parts 1 to 6, labeling
every claim [verified-live], [source], [ledger], or Unknown / not measured. Add or update ledger rows
for anything new. State plainly what the stored data cannot show (small n, one model, shared domain,
single adjudicator).

## Definition of Done (per CLAUDE.md, adapted)

1. Every wrong labeled draft is classified with traced evidence, not assumed.
2. Part 3 denominators stated; no rate quoted without one.
3. Part 4 answers are backed by an import chain from a real entry point.
4. No source/test/fixture/eslint changes (`git status` limited to docs).
5. Ledger updated; no scratch files outside `test/` or `scripts/`. Do not commit.
