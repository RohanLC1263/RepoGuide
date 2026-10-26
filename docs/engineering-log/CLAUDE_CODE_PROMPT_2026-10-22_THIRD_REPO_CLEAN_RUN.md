# Prompt for Claude Code: clean third-repo run (measure only, change nothing)

Copy-paste into Claude Code inside the RepoGuide repo. Recommended model: Sonnet. This is a measurement
pass. Do NOT change gate code, tests, or fixtures. The only files you create are the pre-registration
doc, the results doc, and ledger rows.

## Why

Check 1 (ledger #72) still withholds answers when the question states the numbers (types P and U), and
6e (#68) has only been measured on a set that already shaped development. We do not know (a) how often
natural "what if X is Y" questions trigger the P/U blocks, or (b) 6e's catch and false-flag rate on code
it has never seen. The answer to (a) decides whether the P/U exemptions are worth building. This run
must be clean: untouched repo, questions and ground truth fixed BEFORE any run, one run, no tuning.

## Step 1: pick the repo (untouched, justified)

Not allowed: axios, yarn, medusa, node-retry, tenacity, CraftConnect, sampler, commander.js, date-fns,
redux, zod (anything in `eval_repos/`, `tmp_repos/`, or the Phase 3 / earlier eval sets). Pick ONE
public repo, 3k-30k lines of JS/TS or Python, with real numeric defaults/thresholds and several
non-trivial conditionals (retry, rate limiting, pagination, caching, or backoff logic are good fits).
Clone outside the repo, pin the exact commit SHA, record it. State why you picked it.

## Step 2: pre-register BEFORE running anything

Write `docs/engineering-log/THIRD_REPO_PREREGISTRATION_2026-10-22.md` with 14 questions and a ground
truth for each, derived by reading the code yourself (file:line evidence). Commit-free; just write it.
- 6 natural boolean/hypothetical questions that state a number ("what happens if max retries is set to
  7?", "what if the timeout is 0?"). Write them the way a developer would ask, NOT shaped to trigger
  or avoid any gate.
- 4 non-numeric branch questions ("what happens when X is falsy / the callback is omitted?").
- 4 factual lookup/tracing questions ("where is Y defined, what calls it?").
Ground truth must say what a correct answer contains and what a wrong answer would look like. Do not
look at any gate output or model answer before this file is final. After the run, do not edit it.

## Step 3: run once

Index fresh, run all 14 on `qwen2.5-coder:7b`, one run, no retries, no re-asking. For every answer
save: question, full draft, final delivered/withheld/revised outcome, every `CheckOutcome` result, the
exact check-1 and 6e diagnostics, and whether 6e engaged (a claim was detected).

## Step 4: classify and measure (the deliverable)

1. For each of the 14: correctness of the DRAFT vs the pre-registered ground truth (correct / partly /
   wrong), and correctness of what the user would actually see.
2. Check-1 blocks: for each, the flagged number, whether it came from the question, and its type
   (P hypothetical-vs-initial, U unsupported hypothetical, C proximity, other/true positive). Report the
   rate separately for the 6 numeric-hypothetical questions and for the other 8. This is the key number.
3. Exposure test, per type P/U block: would exempting question-stated numbers have delivered a wrong
   draft? (tn_bool_3 style.) Count how many of the blocks were on correct drafts vs wrong drafts.
4. 6e: how many answers it engaged with (denominator), catches, false flags, misses on wrong drafts.
5. Any false positive from the fence check (#73) or any other gate; any wrong-fact diagnostic.
6. Report plainly what 14 questions, one model, one repo can and cannot show. Do not extrapolate.

## Step 5: recommendation (evidence only)

State whether the data supports building the P/U exemptions, supports a narrower fix, or supports
nothing yet, and what the next-smallest measurement would be. If results are mixed, say so.

## Definition of Done (per CLAUDE.md, adapted for a measurement pass)

1. Pre-registration doc written before the run and unedited after (state file mtimes).
2. Exactly one run; all 14 outcomes and diagnostics in the results doc
   `docs/engineering-log/THIRD_REPO_CLEAN_RUN_2026-10-22.md`.
3. No source, test, fixture, or eslint changes (confirm with `git status` limited to docs).
4. Ledger: update #68 (6e measured rates on an untouched repo), #72 (observed P/U rate), and add rows
   for any new issue found, fixed or not.
5. Clone deleted; no scratch files outside `test/` or `scripts/`. Do not commit.
