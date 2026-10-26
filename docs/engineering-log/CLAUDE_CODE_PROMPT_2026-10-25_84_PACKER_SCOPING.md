# Prompt for Claude Code: scope ledger #84 (packer drops decisive, highly ranked evidence)

Copy-paste into Claude Code inside the RepoGuide repo. Recommended model: Opus (packer design
tradeoffs and cross-run analysis); Sonnet is acceptable for Parts 1 and 2 only. This is a scoping
investigation. Change nothing under `src/`, tests, fixtures, or eslint. No new model runs except where
a part says so. Output is one report plus ledger updates.

## Why

`77_TRUNCATION_CONFIRMATION_2026-10-25.md` (ledger #84): on urllib3, the `DEFAULT_*` facts (4 per
question in the packet, only 6-25 of 483-583 facts packed) and, for b1, the top-scored `is_retry` unit
(score 0.93) were in the evidence packet but never packed into the prompt. Raising the truncation cap
did not fix this and crowds out other units. Before designing a fix we need to know: how common is
this, what does the packer pick instead, and what would a different prioritisation change? Do not
assume #84 generalises beyond urllib3 until Part 1 shows it.

Read first, do not re-derive: `docs/ISSUE_LEDGER.md` (#77, #84, #75), the 77 confirmation report, and
the packer code path (find it from the `[PromptBudget]` log line to the function that selects what is
packed; document the real file:line chain and the ordering and budget rules).

## Part 1: how often does the packer drop a decisive, high-ranked item?

Data available without new model runs: the retained urllib3 run in `eval_data/runs/2026-10-25_urllib3_77/`
(baseline plus counterfactual), and any other stored run with packets on disk (inventory them; the 2026-10-25
state-of-product report found few; say how many). For every labelled question where packet and packed
set are both recoverable (rebuild with `scripts/replay_prompt_from_run.js` where needed):
- Which packet items (units and facts) were ranked in the top 10 by retrieval score, and were they packed?
- For each wrong or partly wrong draft: was the item the correct answer needs ranked top-10, top-50,
  or lower, and was it packed? Use ground-truth file:line from the pre-registrations.
- For correct drafts, the same question, so we know the baseline rate of dropping a needed item
  without harm.
Table with denominators. Flag any cell under 5. State plainly if the set is too small to say it
generalises.

## Part 2: what does the packer pick instead?

For the six urllib3 questions, list the packed items in order with their retrieval score, type, and
token cost, and the items not packed above them in score. Identify the rule that excluded each decisive
item (budget, per-type quota, dedup, a score floor, ordering by type, fact cap). Quote the code
(file:line). Distinguish a budget-driven drop from a rule-driven drop, because the fix differs.

## Part 3: counterfactual design on paper, then one cheap test

Paper design: propose the smallest change to prioritisation (for example, reserve budget for
high-scored facts, or promote facts whose symbol appears in the question) and predict, per question, which
items would now be packed and what would be displaced. Write the predictions to a file BEFORE testing.
Test, only if it can be done WITHOUT editing repo source (scratch copy outside the working tree, or a
replay over stored packets that re-runs only the packer, not the model): report the packed set under
the proposed rule for the six questions, and what it displaced. Do NOT run the model in this part. If
the packer cannot be exercised without the model or a source edit, skip the test and say so.

## Part 4: risk and verdict

State: how much of the wrong-draft population #84 could explain (use Part 1 denominators, not the
urllib3 six alone); how many of the b1/n4-style misreads (all lines present, still wrong) it would NOT
help; the risk that promoting facts displaces context and makes other answers worse (name which kind of
question is most exposed); and whether #84 should be built next, deferred, or folded into the
class-constant-unit design from the 77 report. Name the smallest further measurement that would
settle any remaining unknown. If the evidence cannot decide, say so.

## Report

New doc `docs/engineering-log/84_PACKER_SCOPING_2026-10-25.md`, claims labelled [verified-live],
[source], [ledger], or Unknown / not measured. State what this data cannot show (one repo for the
retained packets, one model, small n, questions already used in development).

## Definition of Done (CLAUDE.md, adapted)

1. Packer ordering/budget rules documented with file:line, not summarised from memory.
2. Part 1 rates carry denominators; no generalisation claimed beyond what they support.
3. Part 3 predictions written before any packer replay; mtimes stated.
4. No changes under `src/`, tests, fixtures, or eslint (`git status` limited to docs and `scripts/`).
5. Ledger: update #84 with the findings; add rows for new issues. Remove scratch files. Do not commit.
