# Prompt for Claude Code: investigate check 1 (numeric) over-blocking on correct answers

Copy-paste this into Claude Code inside the RepoGuide repo. This is an investigation, not a fix. Do
not change gate code in this pass. The goal is to establish WHY check 1 withheld correct answers and
how widespread it is, so a fix can be designed on evidence.

## Why this matters

In the latest Phase 3 run (`6E_ANCHORING_AND_PARAPHRASE_DETECTION_2026-10-21.md`), check 1 withheld 5
of 13 answers, 4 of them with drafts judged correct. The two block reasons the write-up records:
`nr_bool_2: Numeric: 5000` and `tn_bool_1: contradicts self.attempt_number=1`. Check 1 runs before
6e, so every withheld answer is invisible to 6e. A user also sees "I withheld this answer" on a
correct answer, which damages trust in the gate itself.

## Working hypothesis (unconfirmed, test it, do not assume it)

Both numbers look like values supplied BY THE QUESTION (nr_bool_2 asked about `maxRetryTime` 5000 ms;
tn_bool_1 asked about `attempt_number == 3`). The hypothesis: in boolean "what if X is Y" questions,
check 1 treats numbers the user stated, echoed back in the answer, as claims about the code and
compares them to real constants or defaults in the code. If the data shows a different cause, report
that instead.

## Read first, do not re-derive

Check `docs/ISSUE_LEDGER.md`, `LIMITATIONS.md`, and prior numeric-contradiction work in
`docs/engineering-log/` (an earlier pass fixed over-blocking that caused 8 of 14 abstentions, and a
"residual gaps" pass followed; `TIMEOUT_CLASSIFICATION`/`TIMEOUT_RAG` is a documented false
contradiction). State which known issues this overlaps with before concluding anything is new.

## Part 1: reproduce and capture

Re-clone outside the repo and index fresh: `tim-kos/node-retry` @ `11efd6e4e896e06b7873df4f6e187c1e6dd2cf1b`
and `jd/tenacity` @ `3e58094d3bc414975aad9eadf343a32bdb3b89b3`. Run the 13 questions in
`PHASE3_HELD_OUT_SET_2026-09-16.md` on `qwen2.5-coder:7b`. For every answer that check 1 blocks or
revises, save: the question, the full draft answer, the exact check-1 diagnostic text, the numeric
claim it extracted, and the code fact it compared against (file, line, fact type).

## Part 2: classify every check-1 block

For each blocked answer, decide with evidence:
- Where did the flagged number first appear: the question text, the model's prose, or a quoted code
  block?
- Is the contradiction real (the answer misstates the code), or is it a value the question
  hypothesized?
- Which code fact was it compared against, and is that comparison meaningful for the claim made?
  (tn_bool_1: is `self.attempt_number=1` an initial default being compared with a hypothetical 3?)
Produce a table: id, flagged number, source of number, compared fact, verdict (true positive, false
positive, unclear).

## Part 3: measure breadth beyond this set

Run the same classification on existing eval sets that contain boolean or "if X is Y" questions
(CraftConnect, axios, sampler/Go if its set is still on disk). Report: how many questions contain a
number in the question text, how many of those check 1 blocked or revised, how many were false
positives. If a set can't be re-run cheaply, say so and use stored run JSONs instead.

## Part 4: fix design (paper only, do not implement)

Propose a fix and weigh it honestly. The likely direction is to exempt numbers that appear in the
user's question from the contradiction check. Analyze the cost: what real fabrications could this let
through (e.g., the model copying a number from the question and asserting it as a code fact)? List
the true-positive cases that must keep blocking, and the regression tests you would write, one per
false positive found plus the true positives. Give a componentized time estimate.

## Report

New dated doc in `docs/engineering-log/` (e.g. `CHECK1_OVERBLOCKING_INVESTIGATION_2026-10-22.md`)
with the Part 2 table, Part 3 breadth numbers, the confirmed or refuted hypothesis, the fix design
and estimate. Add a ledger row for the confirmed cause. State plainly what this set can and cannot
show (13 questions, one model, one run).

## Definition of Done (per `CLAUDE.md`)

1. Every check-1 block in the 13-question run is classified with evidence, not assumed.
2. Hypothesis explicitly confirmed or refuted.
3. Breadth measured on at least one other eval set, or the limitation stated.
4. Fix design and estimate exist; no gate code changed (confirm the diff is docs and ledger only).
5. Ledger updated; no scratch files outside `test/`/`scripts/`; both clones deleted. Do not commit.
