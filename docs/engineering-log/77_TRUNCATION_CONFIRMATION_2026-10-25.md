# Ledger #77 confirmation: does class-unit truncation explain urllib3's wrong drafts?

**Date:** 2026-10-25. **Type:** causal test on six questions, not a rate. No file under `src/`, tests,
fixtures or eslint was changed. Pre-registration: `77_CONFIRMATION_PREREGISTRATION_2026-10-25.md`
(written 12:31:52, unedited since; mtime unchanged at the end of the run).

> **Verdict: partly supported, and the original claim was too strong.** The mechanism is real: the
> class-level defaults `DEFAULT_BACKOFF_MAX`, `DEFAULT_ALLOWED_METHODS` are cut from the `Retry` class unit
> and reach the prompt in none of the six baseline prompts. But of the 5 wrong or partly wrong baseline
> drafts, **truncation cleanly explains 1 (f3)**, not the 5 of 6 the 2026-10-25 state-of-product report
> inferred. Two were wrong with the value present (n2 in the baseline, b1 and n4 in the counterfactual),
> one is inconclusive (b4), and a second, larger mechanism turned up: the decisive units and the
> `DEFAULT_*` facts were in the packet and were dropped by the packer anyway (new #84).

## What was run

- urllib3 @ `d07367de9244fe44109aa2f04ae88240bece22b9`, fresh clone outside the repo, fresh `--prepare`
  index. `qwen2.5-coder:7b`, current gate build (`out/` of 2026-10-22). One baseline run, six questions,
  no retries. Wording and ground truth from `THIRD_REPO_PREREGISTRATION_2026-10-22.md`.
- **Counterfactual (Part 3):** `MAX_ITEM_CHARS` is a constant in `src/prompts/evidencePrompt.ts`, not a
  setting. I copied the compiled `out/` to a scratch directory outside the repo and changed only that
  constant (4,000 to 20,000) in the copy's `evidencePrompt.js`. Same index, same questions. The repo was not
  touched. **The counterfactual was run twice:** the first attempt generated answers and then crashed in a
  post-run architecture check that reads `src/` (not present in the copy), so no run file was written; I
  copied `src/` into the scratch copy and ran again. The analysed counterfactual is the second run.
- **Prompt rebuild.** The harness does not save the prompt, so I rebuilt it by running production
  `buildEvidenceMessagesWithTelemetry` over the stored packet (`scripts/replay_prompt_from_run.js`). The
  rebuilt estimated-token counts equal the run log's first `[PromptBudget]` line for all six baseline
  questions (15,105 / 15,062 / 15,084 / 15,166 / 15,136 / 15,107). **Caveat:** for b1, b4 and f3 the log
  has a second line differing by up to 78 tokens and one fact; I did not resolve which of the two is the
  prompt the model received. The earlier 2026-10-21 runs show the same pairing.
- `Retry` class unit in the real (CRLF) index: 20,181 characters (19,651 in the LF source I used before).

## Retained artifacts (partly closes #83)

- In the repo (746 KB): `eval_data/runs/2026-10-25_urllib3_77/` with `questions.json`, `baseline/` and
  `counterfactual_cap20000/`. Per question: `prompt_system.txt`, `prompt_user.txt`, `draft.txt`,
  `gate.json` (every CheckOutcome, diagnostics, final answer, badge), `packed_units.json` (which units
  were packed, token and item counts), `needed_lines.json`.
- Outside the repo (2.5 MB each, they embed urllib3 source, MIT): `<RUNS_DIR>\2026-10-25_urllib3_77\`
  with the gzipped full run JSONs (`packet`, `retrievalResult`, draft, checks) and both run logs. These
  hold the packet the replay needs; they are not in an OS temp folder.
- This closes #83 **for these six questions only.** It is not a convention; other labelled runs remain
  untraceable.

## Per-question prompt content (baseline, from the rebuilt prompt)

"Unit text" = the line appears in a packed item; "value in prompt" = the number or set is in any packed
item or fact (searched by value, not only by line). `Retry` class unit packed in all six, kept to about
4,000 chars.

| Q | Needed line(s) | Unit text | Value in prompt | Other packed carrier | Draft vs truth | Final | Class |
|---|---|---|---|---|---|---|---|
| n1 | `:216` `DEFAULT_BACKOFF_MAX = 120`; `:339`, `:344` | `:216` no; `:339`, `:344` yes | **No** (only the name in `__init__`) | none | 2.0 correct; says `backoff_max` "is not provided in the evidence", so "assume it is not set" (an honest gap, not a wrong value) | block (3b, fence arithmetic) | **truncation-explained gap, no wrong claim** |
| n2 | `:220` `DEFAULT_RETRY_AFTER_MAX = 21600` | no | **Yes**: `retry.py:220-220` items of type `constant` (`21600`) and `numeric_threshold` packed | yes (two items) | **Wrong** (cap "120") | block (check 1, true positive) | **model misread / not truncation** |
| n4 | `:339`, `:344` | yes (own `get_backoff_time` unit, twice) | yes | | partly (`ldexp(2,5)` = 32, truth 64; final 10.0 right) | block (3b) | **M1** |
| b1 | `:202-204` set; `_is_method_retryable` `:424-430`; `is_retry` `:432-452` | no for all three | **No** (name only; no method text in the prompt) | none | **Wrong** (POST retried; invents "includes POST") | revise, 6e flag on `(response and response.status)` (mis-anchored again) | **truncation + packing drop** |
| b4 | `:516-519`, `:424-430`, `:202-204` | `:516-519` yes; `:424-430` no; `:202-204` no | **No** for the set and for `_is_method_retryable` | none | **Wrong** ("counts as a retry") | pass, medium | **truncation + packing drop (the re-raise line was present)** |
| f3 | `:202-204`; `:227`, `:235`; `:578` | `:227`, `:235` yes; `:578` yes (`Retry(3)`); `:202-204` no | **No** for the set | none | partly (methods list includes POST; total and backoff right) | pass, medium | **truncation-explained** |

Also in the packet before packing (every question): 4 facts naming `DEFAULT_BACKOFF_MAX`,
`DEFAULT_RETRY_AFTER_MAX` or `DEFAULT_ALLOWED_METHODS` (with values), against 6-25 facts packed of 483-583;
and for b1 the `is_retry` unit scored **0.93** (the packet's top-scored retry item) and was not packed,
while `HTTPConnectionPool` (126-981), `HTTPResponse`/`BaseHTTPResponse`, `urlopen` and `_make_request`
were. So the loss is not only the 4,000-char cut (new #84).

## Part 0 scorecard (my predictions against the retained prompts)

| Q | Prediction | Result |
|---|---|---|
| n1 | `:339`, `:344` yes | **Hit** |
| n1 | `:216` no as unit text; fact uncertain | **Hit** (absent, and no fact carried it either) |
| n1 | draft: right 2.0, made-up `backoff_max` (guess 60) | **Partial miss**: right 2.0, no made-up value; said it was not provided |
| n2 | `:220` absent as unit text; fact uncertain | **Miss on the consequence**: the value was in the prompt via two `:220` items, so #77 does not explain n2 |
| n2 | `parse_retry_after` `:346-368` yes | **Miss**: `def parse_retry_after` not in the prompt |
| n2 | draft: wrong cap (120 or 100000) | **Hit** (120) |
| n4 | all lines yes; wrong draft = misread | **Hit** |
| b1 | `_is_method_retryable`, `is_retry` yes | **Miss**: both absent |
| b1 | `:202-204` no | **Hit** |
| b1 | draft: POST retried | **Hit** |
| b4 | `:516-519` yes | **Hit** |
| b4 | `:424-430` yes | **Miss**: absent |
| b4 | `:202-204` no; draft: counts as retry | **Hit** |
| f3 | `__init__`, `:578` yes; `:202-204` no; wrong method list | **Hit** (all four) |
| Overall | truncation-explained n1, n2, b1, b4, f3 (5); n4 misread (1) | **Mostly wrong**: see the verdict. Truncation clean for f3 only; n2 had the value |

Misses in my predictions: 5 (n2 value-present, n2 `parse_retry_after`, b1 method units, b4
`_is_method_retryable`, the 5-of-6 split). All come from not knowing what the packer drops among
retrieved units; I could only read what the extractor emits, not what the packer packs.

## Part 3: counterfactual (cap 20,000; Retry class unit kept whole where packed)

| Q | Value in prompt now? | Draft | Change |
|---|---|---|---|
| n1 | **Yes** (`120`) | correct: 2.0, "backoff_max default is 120" | right both times. **Now withheld by check 1**: it flags `2.0` and `0` against `DEFAULT_BACKOFF_MAX=120` (false positives; `0` is #75's `max(0, ...)`, `2.0` is new) |
| n2 | **Yes** (`21600` in the class) | **correct** (21600, "6 hours") | wrong to right, but the value was already in the baseline prompt, so this is **sampling variation or context shape, not value visibility**. Withheld by check 1 on `100000` (question) and `6` (hours) |
| n4 | yes | same wrong arithmetic (32), byte-identical draft | no change: **model ceiling** |
| b1 | **Yes** (set, `_is_method_retryable`, `is_retry`) | **still wrong** ("defaults to ... which includes POST") | no change: **model ceiling with the value present**. Delivered, gate **pass, badge `high`**, no check fired |
| b4 | No (class not packed at all) | right conclusion ("re-raises"), wrong mechanism (cites `SocketTimeout` in `urlopen`) | wrong to partly right **without** the value; **not** attributable to truncation |
| f3 | **Yes** | **correct** (HEAD, GET, PUT, DELETE, OPTIONS, TRACE) | wrong to right with the value visible: **the clean causal case** |

Side effects of the raised cap: items packed fell from 11-13 to 7-13 (b4 lost the class unit entirely,
f3 7 items); the prompt budget is unchanged (about 15.1k tokens), so whole-class packing buys the
constants by dropping other units.

## Verdict, with denominators

Baseline wrong or partly wrong drafts: **5 of 6** (n2, n4, b1, b4, f3; n1 was correct this run, unlike
2026-10-22).

| Question | Count |
|---|---:|
| Wrong, defining value absent in the baseline prompt, fixed when present (**truncation-explained**) | **1** (f3) |
| Wrong, value absent in baseline, **still wrong** when present (model ceiling, #1) | **1** (b1) |
| Wrong, value absent in baseline, right conclusion in the counterfactual **without** the value (inconclusive) | **1** (b4) |
| Wrong with the needed value **present** in the baseline (not truncation) | **2** (n2, n4) |
| Baseline answer correct but with a truncation-caused gap (n1) | 1 |

- **#77 is confirmed as a real mechanism** (the constants are cut: 4 of 6 baseline prompts lack them, n2's
  has them through other items, n4 needs none) **and refuted as the main explanation** (explains 1 of 5
  wrong drafts, partly a second, 0 of the remaining 3).
- **The model ceiling is larger than inferred:** b1 and n4 are wrong with every needed line present
  (counterfactual), n2 was wrong with its value present (baseline).
- **A second mechanism is real and bigger:** DEFAULT_* facts and the top-scored `is_retry` unit were in the
  packet and not packed (#84). Raising the unit cap does not fix that.

**What six questions, one repo, one model, one run each can and cannot show.** It is a causal check, not a
rate: this set is in the development loop (it produced #74-#77), the draft text varies between runs
(n1 went from partly wrong to correct between 2026-10-22 and now), and the counterfactual is a single
sample per question, so n2's change and b4's change cannot be separated from sampling noise. It cannot
show how often class-body constants are cut in other repos, or how the alternative packer designs below
would change delivered answers.

## Paper design only: smallest change that keeps class constants and bounds the prompt

Not implemented.

1. **Preferred: make class-body constant assignments their own units**, as `Retry.DEFAULT = Retry(3)` at
   `:578` already is. The extractor emits a `constant_block` for module-level constants and skips
   class-body ones. One small unit per `NAME = literal` in a class body (bounded by the literal's size)
   lets normal retrieval and packing treat them. It cannot grow the prompt beyond a few hundred characters
   per constant. Validate as #67 was: A/B of every unit before and after (0 existing units removed or
   changed), then re-run these six.
2. **Smaller, packer-only fallback:** in `truncateItemContent`, in pass 2, keep ALL-CAPS assignment lines
   at class-body indentation (`isRuleOrDefinitionLine` already keeps some definition lines) before the
   leftover budget is spent. Bounded by the existing cap.
3. **Not recommended:** raising `MAX_ITEM_CHARS` (counterfactual cost above).
4. **Does not address #84** (units and facts dropped before truncation); that needs a different look at
   packing priority, with the CraftConnect packing findings (`LIMITATIONS.md` §3.5) as precedent.

## Other findings

- The cap raise surfaces check-1 false positives on the now-visible constant (n1: `2.0`, `0`; n2: `6` for
  "6 hours", `100000` from the question) and withholds two correct drafts: the 'more evidence' fix has a
  gate cost (#72/#75 family, row notes updated).
- b1's wrong counterfactual draft was delivered `pass` / `high` with no check firing; this is the
  #1/#78 case, with the value in front of the model.

## Definition of Done

1. Pre-registration written first (12:31:52), unedited. **Met.**
2. Retained artifacts for all six questions; closes #83 only for these six. **Met.**
3. This document. **Met.**
4. `git status` limited to docs, `eval_data/runs/` and `scripts/`: added `scripts/replay_prompt_from_run.js`
   (replay only; it does not modify `src/`). The tree was already dirty before this pass, so checked by mtime:
   nothing under `src/`, tests, fixtures or eslint changed. **Met.**
5. Ledger updated (#77, #83, #75, new #84); clone and scratch files deleted; not committed. **Met.**
