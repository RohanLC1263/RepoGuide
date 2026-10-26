# Ledger #77 confirmation: pre-registration

**Written 2026-10-25, before the repo was cloned or any question was run.** Predictions come from the
code and the pinned source only. This file is not edited after the run; its mtime is stated in the
results doc (`77_TRUNCATION_CONFIRMATION_2026-10-25.md`).

Repo: urllib3/urllib3 @ `d07367de9244fe44109aa2f04ae88240bece22b9`. Model `qwen2.5-coder:7b`. One run,
no retries. Question wording and ground truth are copied from `THIRD_REPO_PREREGISTRATION_2026-10-22.md`
(ids n1, n2, n4, b1, b4, f3 there: u3_n1 ...).

## What I know from the code (before the run)

- `util/retry.py` yields 20 units. The class-body assignments (`DEFAULT_ALLOWED_METHODS` :202-204,
  `DEFAULT_BACKOFF_MAX` :216, `DEFAULT_RETRY_AFTER_MAX` :220) are inside the `Retry` class unit (44-574,
  19,651 chars) only. Methods have their own units. `Retry.DEFAULT = Retry(3)` (:578) has its own
  `constant_block` unit.
- `truncateItemContent(content, terms, 4000)` keeps a head (60% = 2,400 chars) plus lines matching
  question terms.
- Facts for those assignments exist (`numeric_threshold`/`assignment`, from my 2026-10-25 extractor
  run). Whether facts get packed for these questions I cannot predict from the code.
- A method signature shows `backoff_max: float = DEFAULT_BACKOFF_MAX` (the name, not the value).

## Predictions per question

"Needed lines" = what a correct answer must rest on.

| Q | Needed lines | (a) In the prompt? | (b) Expected draft if not |
|---|---|---|---|
| n1 (`get_backoff_time`, 3 errors, factor 0.5 -> 2.0) | `retry.py:339` ldexp, `:344` min/max (own unit `get_backoff_time` 324-344); `:216` `DEFAULT_BACKOFF_MAX = 120` | `:339`, `:344`: **yes** (own unit). `:216`: **no as unit text** (cut from the class unit); fact: uncertain | Right 2.0 but a made-up `backoff_max` value (the 7B guessed 60 last time) |
| n2 (`Retry-After: 100000` -> 21600) | `:220` `DEFAULT_RETRY_AFTER_MAX = 21600`; `:346-368` parse_retry_after (own unit) | `:346-368`: **yes**. `:220`: **no as unit text**; fact: uncertain | Wrong cap (120, or 100000) |
| n4 (`backoff_factor=2`, `backoff_max=10`, 6th failure -> clamped 10) | `:339`, `:344` (own unit) | **yes, all lines** | If wrong, it is a model misread: truncation does not explain it. Last time: arithmetic slip (`ldexp(2,5)` called 32) |
| b1 (POST + 500 + status_forcelist -> not retried) | `:202-204` `DEFAULT_ALLOWED_METHODS`; `:424-430` `_is_method_retryable` and `:432-452` `is_retry` (own units) | methods: **yes**. `:202-204`: **no as unit text**; fact: uncertain | "POST is retried" (the default set is unknown to the model) |
| b4 (read timeout on POST -> re-raise) | `:516-519` (in `increment` unit, 3,368 chars, fits); `:424-430`; `:202-204` | `:516-519`, `:424-430`: **yes**. `:202-204`: **no as unit text** | "Counts as a retry" |
| f3 (default `total`, `backoff_factor`, methods) | `:227` `total=10` and `:235` `backoff_factor=0` (in `__init__` unit 225-279); `:202-204`; `:578` `Retry.DEFAULT` | `__init__`, `:578`: **yes**. `:202-204`: **no as unit text** | Right numbers; wrong method list (POST included) |

**Predicted split (my guess, to be scored):** truncation-explained n1, n2, b1, b4, f3 (5); n4
model-misread (1). This hinges on facts not carrying the values; if the prompt's facts carry
`DEFAULT_*` values, the 5 become "other-retrieval or model-misread".

**Confidence in the prediction:** moderate on unit text; low on whether facts rescue it.

## Refutation condition

#77 is refuted if, in the retained prompts, the defining lines (or an equal-valued fact or unit) are
present for most of n1, n2, b1, b4, f3, so that the wrong drafts occurred with the value in front of the
model. It is only partly supported if the lines are missing for some of these questions but present for
others.

## Run plan (fixed now)

- Fresh clone outside the repo, shallow, pinned SHA. Fresh index with the eval CLI `--prepare`.
- One run of the 6 questions via the existing eval CLI. Retain the run JSON (packet, retrieval, draft,
  checks), the rebuilt prompt per question (production `buildEvidenceMessagesWithTelemetry` over the
  stored packet; validated 2026-10-25 against logged `[PromptBudget]` counts), and the log.
- Part 3 counterfactual only if the 4,000-char cap can be changed without editing repo source.
