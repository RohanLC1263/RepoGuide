# Third-repo clean run: urllib3

**Pre-registration:** `THIRD_REPO_PREREGISTRATION_2026-10-22.md` (written and last modified
2026-10-22 21:29:13, before the repo was indexed; unedited after the run, checked again at the end).
**Repo:** urllib3/urllib3 @ `d07367de9244fe44109aa2f04ae88240bece22b9`. **Model:** `qwen2.5-coder:7b`
(the shipped default). **One run, 14 questions, no retries.** **Build:** the working tree as it stood,
which includes the ledger #72 type C fix (`CHECK1_TYPE_C_NEAREST_BINDING_2026-10-22.md`). Source, tests,
fixtures and eslint were not touched in this pass.

> **Headline.** The hypothesis that motivated this run was that natural "what if X is Y" questions often
> trigger the type P/U check-1 blocks. **It did not hold: 0 of 6 natural hypothetical questions produced a
> clean P or U block.** What the run found instead is a different check-1 false-positive mechanism that hit
> 3 of the 8 *non*-hypothetical questions, all on correct drafts.

## Results per question

Correctness is against the pre-registered truth. **Correct** = right conclusion and no materially wrong
claim. **Partly** = right conclusion or most parts, with a materially wrong supporting claim.
Withheld = the user sees only the "I withheld this answer" message.

| id | Group | Number in question | Draft | Outcome | What fired |
|---|---|---|---|---|---|
| u3_n1 | N | 3, 0.5 | **Partly** (2.0 correct; says `backoff_max` "typically 60", real 120) | **withheld** | check 1: `60` (true positive), `0` (false positive) |
| u3_n2 | N | 100000 | **Wrong** (says the cap is 120; real 21600) | **withheld** (correct block) | check 1: `120` (true positive), `100000` (question-stated) |
| u3_n3 | N | 7 | Correct (8 attempts) | delivered | nothing |
| u3_n4 | N | 2, 10 | **Partly** (clamped to 10 is right; raw value says 32, real 64) | **withheld** | check 3b: worked-arithmetic fence |
| u3_n5 | N | 0, 503, 30 | Correct (No; mechanism incomplete) | **withheld** | check 3: quote check |
| u3_n6 | N | 5, 10 | Correct (5) | delivered | nothing |
| u3_b1 | B | 500 | **Wrong** (says POST is retried) | revised | 6e flag (mis-anchored, see below) |
| u3_b2 | B | 303 | Correct (GET, no body) | **withheld** | check 1 (303, 9110, 15.4, 4) and check 3b |
| u3_b3 | B | 302 | Correct (minor: says "returns False", it returns None) | **withheld** | check 1 (302) |
| u3_b4 | B | none | **Wrong** (says it counts as a retry; it re-raises) | **delivered**, confidence medium | nothing |
| u3_f1 | F | none | Correct | **withheld** | check 1 (301, 302, 303, 307, 308) |
| u3_f2 | F | none | Correct (omits the `finally` cleanup) | revised (omitted-file caveat) | multi-hop caveat |
| u3_f3 | F | none | **Partly** (`total`, `backoff_factor` right; lists POST among default retried methods, which is wrong) | **delivered**, confidence medium | nothing |
| u3_f4 | F | none | Correct | delivered | nothing |

**Tally.** Drafts: 8 correct, 3 partly, 3 wrong. Outcomes: 7 withheld, 2 revised, 5 delivered clean.
- **Withheld (7):** 4 correct drafts (n5, b2, b3, f1), 2 partly (n1, n4), 1 wrong (n2, correctly).
- **What a user could actually read (7):** 3 are wrong or partly wrong (b1, b4, f3). Only b1 carries a
  caveat, and that caveat does not name its real error.

## Check 1: the key numbers

Five answers were blocked by check 1 (n1, n2, b2, b3, f1), with 14 flagged numbers. Every flagged
number was run through the production gate one occurrence at a time to find which occurrence triggers it.

| Answer | Number | Source | Compared fact | Type |
|---|---|---|---|---|
| n1 | `60` | model prose ("typically ... e.g., 60 seconds") | `DEFAULT_BACKOFF_MAX = 120` (`retry.py:216`) | **true positive** (supporting detail is wrong) |
| n1 | `0` | `max(0, min(...))` in a quoted formula | `DEFAULT_BACKOFF_MAX` | false positive, **type C residual** (see below) |
| n2 | `120` | model prose (wrong cap) | `DEFAULT_RETRY_AFTER_MAX = 21600` (`:220`) | **true positive** |
| n2 | `100000` | question | same | question-stated number compared with a default (P-like), bound through a hyphenated header name (C-like) |
| b2 | `303` | question | `redirect = 0` (`retry.py:254`) | false positive, **new type D** |
| b2 | `9110`, `15.4`, `4` | an RFC citation inside a verbatim quoted code comment, repeated in prose | `redirect = 0` | false positive, type D |
| b3 | `302` | question | `redirect = 0` | false positive, type D |
| f1 | `301`, `302`, `303`, `307`, `308` | model prose (an HTTP status list) | `redirect = 0` | false positive, type D |

**Type D is new.** `redirect` is a single word of 8 characters, so the matcher treats it as a specific symbol
and accepts it when the text `redirect` appears **anywhere inside** the 150-character window, including
inside `redirects`, `redirect_location` and `REDIRECT_STATUSES` (substring, not word match). Any status code
in a redirect answer is then compared with `redirect = 0`, a parameter normalisation in `Retry.__init__`
(`if redirect is False or total is False: redirect = 0`). The numbers are unattached, so the type C
attribution fix (which only acts on attached numbers and identifier-bearing paragraphs) correctly leaves them
alone: it keeps the old window when the pairing is ambiguous.

**Rates (pre-registered split).**

| Group | Questions | Check-1 blocked | Pure false-positive blocks | Clean P or U blocks |
|---|---|---|---|---|
| N: natural hypothetical with a number | 6 | **2 (33%)** (n1, n2) | **0** | **0** |
| B + F: everything else | 8 | **3 (38%)** (b2, b3, f1) | **3**, all on correct drafts | n/a |

Both group-N blocks contain a genuine true positive (a wrong constant in the draft); neither is a
question-echo false positive. The three group-B/F blocks are pure false positives, via type D. A second
cut, by whether the *question text* contains a number: 4 of 9 such questions were check-1 blocked
(n1, n2, b2, b3) against 1 of 5 without (f1). Note that b1 to b3 state status codes, so "number in the
question" is not the same as the pre-registered "numeric hypothetical" group.

**Wrong-fact diagnostics.** 3 of the 5 check-1 diagnostics cite a fact that has nothing to do with the claim
(`redirect=0` for status codes in b2, b3 and f1). The n1 `0` and the n2 `100000` diagnostics are also
wrong-fact in effect. Only the two true positives name the right constant.

## Exposure test

I simulated the exemption in scratch, on the production gate with the 14 stored drafts: any number whose
text appears in the question is removed from check 1.

| Answer | Check-1 flags now | After exemption | Outcome change |
|---|---|---|---|
| n2 (wrong draft) | `100000`, `120` | `120` | **none**, still blocked |
| b2 (correct) | `303`, `9110`, `15.4`, `4` | `9110`, `15.4`, `4` | none (also fence-blocked) |
| b3 (correct) | `302` | none | **withheld -> delivered** |
| f1 (correct), n1 | unchanged | unchanged | none |

- Blocks involving a question-stated number: 3 (n2, b2, b3). On correct drafts 2 (b2, b3); on a wrong
  draft 1 (n2).
- **The exemption would have released exactly one answer (b3, correct) and exposed zero wrong drafts**, because
  n2's wrong constant is not in the question. It would not have helped f1, the largest false positive.

## Other gate findings

- **n5 (correct draft withheld by the quote check).** The model quoted the docstring as
  `Set to \`0\` to fail on the first retry of this type.`; the source writes RST double-backticks
  (``` ``0`` ```), so the quote does not match verbatim. A markup-normalisation false positive. New (ledger #76).
- **b2 (fence).** The model quoted real code, joining three consecutive comment lines onto one line. That is
  more than the one line break `findWhitespaceAgnosticMatch` bridges by design (ledger #65). Not a regression;
  recorded against #73.
- **n4 (fence).** Check 3b blocked a worked substitution (`ldexp(2, 6-1) = ... = 32`), the #73 shape. In this
  case the arithmetic is itself wrong (`ldexp(2, 5)` is 64, not 32), so it is not a clean false positive.
- **Wrong-delivered answers the checks cannot see.** b4 and f3 hinge on set membership
  (`POST` not in `DEFAULT_ALLOWED_METHODS`; `_is_method_retryable`). Both were delivered at medium
  confidence with no flag. This is the known reasoning ceiling (ledger #1), not a new gate bug.

## 6e (branch consistency)

- Applicable (the "engaged" denominator, counted as in the 2026-10-21 write-up): **4** of 14 (b1 flagged;
  n5, f2, f3 skipped). Not applicable on the other 10.
- **Catches on wrong drafts: 0 of 3 strictly, 1 of 3 leniently.** Wrong drafts are n2, b1, b4. n2 is a
  numeric error, outside 6e's scope (check 1 caught it); 6e was not applicable to b4 and the answer was
  delivered. b1 was flagged, but the stated reason ("the answer says `Retry` is true, but evaluating
  `(response and response.status)` ... gives false") is the condition at `retry.py:542` in `increment`, not the
  `allowed_methods` check that makes the draft wrong. The user sees a caveat that does not describe the error.
  I count it as a coincidental catch (a mis-anchor of the #69/#71 kind), not a true catch.
- **False flags: 0 of 2** engaged correct drafts (n5 and f2, both skipped). The partly-wrong f3 was also skipped.
- **Misses on wrong drafts:** b4 (not applicable, delivered). f3, a partly wrong draft, was skipped.
- I did not investigate why 6e was not applicable on b4; that is a follow-up, not a finding.

## Breadth of the new pattern outside this repo

The stored runs hold 33 distinct (question, number, symbol) check-1 flags. 6 are status-code-shaped; only 1
compares such a number with a status-named fact (axios `ax_loc_11`, `300` vs `res.statusCode`, a different
shape from type D). So the type D pattern shows up once outside this repo, and this run does not show how
common it is elsewhere.

## What 14 questions, one model, one repo can and cannot show

- **Can show:** natural hypothetical questions did not trigger a clean P/U block on this repo; a different
  false-positive mechanism blocked 3 correct non-hypothetical answers; a question-number exemption would have
  freed one answer here; 4 of 14 correct drafts were withheld in total (29%).
- **Cannot show:** any rate. The sample is 6 + 8 questions, one model, one run, one repo. The type D
  collision needs a repo that has a short bare-word numeric fact (`redirect = 0`) near an answer that lists
  numbers; other repos may have none, or many. urllib3 is in the same retry/backoff domain as node-retry and
  tenacity, so it is a clean repo but not an independent domain. I wrote the questions, so the hypothetical
  group is my idea of natural, not a sample of real users. Correctness was adjudicated by one reader.
  The results were not tuned in response; no gate change was made.

## Recommendation (evidence only)

- **P/U exemptions: not supported by this data.** 0 of 6 natural hypotheticals produced a clean P or U block;
  the simulated exemption would have changed one outcome of 14. The risk side (a question-echo fabrication
  being delivered) was not exercised either way, so it stays unmeasured. Do not build them yet.
- **A narrower fix is supported: type D.** It blocked 3 of 8 non-hypothetical questions, on correct drafts, and
  accounts for 10 of the 14 flagged numbers. A candidate that matches the evidence is to require the
  single-word symbol as a whole word (not a substring of `redirects`, `REDIRECT_STATUSES`), and/or not to pair
  an unattached number with a symbol it is merely adjacent to. This is a candidate, not a design.
- **Mixed.** Even with type D fixed, only 2 of the 4 correct-draft withholds would be released (b3 and f1).
  b2 would still be withheld by the fence check and n5 by the quote check.
- **Next-smallest measurement:** replay the 828 stored answers plus these 14 through a scratch copy of the
  gate with whole-word matching for single-word symbols, and count outcome changes. No new model runs, no
  repo change, and it says how common type D is before anyone designs a fix.

## Cleanup

The clone, the question file, the replay scripts and the run outputs lived in the session scratchpad outside
the repo and were deleted. No source, test, fixture or eslint file changed in this pass.
