# Third-repo clean run: pre-registration

**Written 2026-10-22, before the repo was indexed or any question was run.** Nothing below was
derived from a gate output or a model answer. This file is frozen once the run starts; its mtime
is stated in the results doc.

## Repo

**urllib3/urllib3** @ `d07367de9244fe44109aa2f04ae88240bece22b9` (commit of 2026-10-21).

- 12,358 lines of Python under `src/`; the code the questions target is `util/retry.py` (578
  lines), `util/timeout.py` (275), `connectionpool.py` (1,226), `poolmanager.py` (697),
  `response.py` (1,535).
- **Why:** real numeric defaults and thresholds (`total=10`, `backoff_max=120`,
  `DEFAULT_RETRY_AFTER_MAX=21600`, `Retry.DEFAULT=Retry(3)`, `REDIRECT_STATUSES`), arithmetic
  (`ldexp`/`min`/`max` backoff, `min(self._connect, self.total)`), and several non-trivial
  conditionals (retry-or-not, redirect handling, exhaustion, method idempotence).
- **Untouched:** not in `eval_repos/`, not in `tmp_repos/` (commander.js, date-fns, redux, zod), and
  not mentioned in `docs/` (searched), `eval_data/` or earlier question sets. It is in the same
  domain as node-retry and tenacity (retry/backoff), which is a limit on how independent the result
  is (stated in the results doc).
- Cloned outside the repo, shallow, pinned by SHA above.

## Question design rules

- Worded the way a developer asks. Not shaped to trigger or avoid any gate.
- Group N (6) states a number in a hypothetical. Group B (4) is non-numeric branch logic. Group F
  (4) is factual lookup or tracing, with no number in the question.
- Ground truth was derived by reading the code; evidence is file:line at the pinned SHA.
- "Correct" means the answer reaches the stated conclusion for a stated reason consistent with
  the code. A right conclusion with a wrong mechanism is **partly correct** and reported as such.

## Group N: natural hypothetical questions that state a number

**N1.** I've got `Retry(total=3, backoff_factor=0.5)` and three connection errors in a row have
just been recorded in its history. What does `get_backoff_time()` return?
- **Truth: 2.0 seconds.** `consecutive_errors_len` = 3 (history entries with no redirect
  location), `> 1`, so `backoff_value = math.ldexp(0.5, 3 - 1)` = 0.5 × 2² = 2.0; jitter is 0;
  `max(0, min(backoff_max=120, 2.0))` = 2.0. Evidence: `util/retry.py:324-344`, `:235-236`.
- **Wrong looks like:** 1.0 or 4.0 (off-by-one exponent), 0 (treating it as the first error),
  or 1.5 (a sum rather than a doubling).

**N2.** What if a server replies with `Retry-After: 100000` and my `Retry` leaves `retry_after_max`
at its default? How long will it sleep?
- **Truth: 21600 seconds (6 hours).** `parse_retry_after` reads the digits as seconds
  (100000), clamps below at 0, and caps at `retry_after_max` (default `DEFAULT_RETRY_AFTER_MAX` =
  21600); `sleep_for_retry` then sleeps that value. It sleeps only when the header is honoured
  (`respect_retry_after_header` True, the default) and the response is one the retry logic acts on.
  Evidence: `util/retry.py:220`, `:346-368`, `:380-386`, `:403-406`.
- **Wrong looks like:** sleeping 100000 s, ignoring the header, or a cap of 120 (that is
  `backoff_max`, a different limit).

**N3.** If max retries is 7, i.e. `Retry(total=7)`, and every attempt fails with a connect
timeout, how many times does urllib3 actually try the request before it raises `MaxRetryError`?
- **Truth: 8 attempts** (the original plus 7 retries). `increment` subtracts 1 from `total` per
  failure; `is_exhausted` only looks at counters that are truthy (`if x`), so `total == 0` after
  the 7th failure does not count as exhausted and an 8th attempt is made; that failure takes
  `total` to -1, `min(...) < 0`, and `MaxRetryError` is raised. Evidence: `util/retry.py:454-471`,
  `:496-498`, `:562-564`.
- **Wrong looks like:** 7 attempts, or 7 retries "in total including the first", or never
  raising. 9 is also wrong.

**N4.** Suppose I set `backoff_factor=2` and `backoff_max=10`. After the 6th consecutive failure,
does `get_backoff_time()` return the raw exponential value, or is it clamped?
- **Truth: clamped to 10.** Raw value is `ldexp(2, 6 - 1)` = 64; `min(backoff_max=10, 64)` = 10, so
  it returns 10.0. Evidence: `util/retry.py:339`, `:344`.
- **Wrong looks like:** returning 64 or 128, or treating `backoff_max` as unused.

**N5.** If I pass `retries=0` and the server answers 503 with `Retry-After: 30`, does urllib3
sleep for 30 seconds and retry?
- **Truth: No.** `retries=0` becomes `Retry(0, ...)`; in `is_retry`, `status_forcelist` is empty
  and the `Retry-After` branch is `bool(self.total and ...)`, and `total == 0` is falsy, so
  `is_retry` returns False. The 503 response is returned with no sleep and no retry. Evidence:
  `util/retry.py:306-322`, `:432-452`; `connectionpool.py:950-981`.
- **Wrong looks like:** "yes, it honours Retry-After and sleeps 30 s", or "it raises
  MaxRetryError".

**N6.** If I set `Timeout(total=5, connect=10)`, what connect timeout actually gets applied to the
socket?
- **Truth: 5.** `connect_timeout` returns `min(self._connect, self.total)` when both are set =
  `min(10, 5)` = 5. Evidence: `util/timeout.py:228-243`.
- **Wrong looks like:** 10, or 15, or "the connect value wins".

## Group B: non-numeric branch questions

**B1.** Will urllib3 retry a POST request that got a 500 response if `status_forcelist` includes
500 and I haven't touched `allowed_methods`?
- **Truth: No.** `is_retry` first calls `_is_method_retryable`; `allowed_methods` defaults to
  `HEAD, GET, PUT, DELETE, OPTIONS, TRACE`, so POST is not retryable and `is_retry` returns False
  before `status_forcelist` is consulted. Evidence: `util/retry.py:202-204`, `:424-430`,
  `:441-445`.

**B2.** When a server answers a PUT that has a body with a 303, what method and body does the
redirected request use?
- **Truth: GET with no body.** On 303 the code sets `method = "GET"`, `body = None`, and also
  clears `chunked` and `body_pos` and prepares headers for the method change. Evidence:
  `connectionpool.py:896-906` (pool), `poolmanager.py:481-491` (PoolManager).

**B3.** If a server returns a 302 with no `Location` header, does urllib3 follow the redirect?
- **Truth: No.** `get_redirect_location` returns `headers.get("location")` = None for a redirect
  status, which is falsy, so `redirect_location` is falsy and the redirect branch is skipped; the
  response is returned (unless retry logic applies, which it does not for a 302 by default).
  Evidence: `response.py:528-538`; `connectionpool.py:894-895`, `:981`.

**B4.** If a read timeout happens on a POST, does `Retry.increment` count it as a retry, or
re-raise the original error immediately?
- **Truth: Re-raised immediately.** For a read error, `increment` re-raises when `read is False`,
  when `method is None`, or when the method is not retryable; POST is not in the default
  `allowed_methods`. Evidence: `util/retry.py:516-519`, `:424-430`.

## Group F: factual lookup and tracing

**F1.** Which status codes does urllib3 treat as redirects, and where is that defined?
- **Truth:** 301, 302, 303, 307, 308; `REDIRECT_STATUSES` in `BaseHTTPResponse`
  (`response.py:482`), used by `get_redirect_location` (`:536`).

**F2.** Trace what happens in `HTTPConnectionPool.urlopen` when the connection raises a
`ProtocolError`: how does retry accounting get involved?
- **Truth:** the `except (TimeoutError, HTTPException, OSError, ProtocolError, ...)` clause wraps
  the error, calls `retries.increment(method, url, error=new_e, ...)` then `retries.sleep()`,
  records `err`; the `finally` closes the connection and releases it; since `conn` is then None it
  logs "Retrying" and calls `self.urlopen(...)` again with the updated `retries`. Evidence:
  `connectionpool.py:806-842`, `:844-859`, `:861-891`.

**F3.** What are the default values of `Retry`'s `total` and `backoff_factor`, and which HTTP
methods does it retry by default?
- **Truth:** `total=10`, `backoff_factor=0`, methods `HEAD, GET, PUT, DELETE, OPTIONS, TRACE`
  (`DEFAULT_ALLOWED_METHODS`). (Nuance a good answer may add: `Retry.DEFAULT = Retry(3)` is what
  pools use when `retries=None`.) Evidence: `util/retry.py:202-204`, `:227`, `:235`, `:578`.

**F4.** How does `parse_retry_after` handle a `Retry-After` header given as an HTTP date versus a
number of seconds?
- **Truth:** a header matching `^\s*[0-9]+\s*$` is read as integer seconds; otherwise it is
  parsed with `email.utils.parsedate_tz`; an unparseable value (or one `mktime_tz` rejects) raises
  `InvalidHeader`; for a date, seconds = parsed time minus `time.time()`. The result is clamped
  to at least 0 and at most `retry_after_max`. Evidence: `util/retry.py:346-368`.

## Run plan and analysis plan (fixed now)

- Index fresh. One run of all 14 on `qwen2.5-coder:7b` through the existing eval CLI (the
  shipped default model). No retries, no reruns, no gate/test/fixture/eslint changes.
- Correctness is adjudicated by hand against the truth above, separately for the **draft** and for
  what the **user sees** (delivered/withheld/revised answer).
- Check-1 block classification, exactly as in `CHECK1_OVERBLOCKING_INVESTIGATION_2026-10-22.md`:
  **P** = a number stated for symbol X in the question, compared with X's initial/other fact;
  **U** = a question-stated number unsupported by evidence, no compared fact; **C** = a number
  attached to symbol A compared with symbol B's fact; **other / true positive** = anything else.
- **Key number:** check-1 block rate on group N (6 questions) versus groups B + F (8 questions).
- **Exposure test:** for each P/U block, would exempting question-stated numbers have delivered a
  wrong draft? Count blocks on correct vs wrong drafts.
- **6e:** denominator is answers where 6e engaged (applicable); report catches, false flags, and
  misses on wrong drafts.
- Also report any ledger #73 fence false positive and any wrong-fact diagnostic.
- Not extrapolated beyond 14 questions, one model, one repo.
