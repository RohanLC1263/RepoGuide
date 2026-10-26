# Gate check 1: nearest-binding attribution (ledger #72 type C)

**Status:** shipped in `src/query/answerGate.ts` (`findNearbyNumericFacts` and four small helpers).
Scope is **type C only**, from `CHECK1_OVERBLOCKING_INVESTIGATION_2026-10-22.md`. Types P (a hypothetical
value compared with an initial value) and U (an unsupported hypothetical) are **not touched** and still
withhold the same answers. The fix is an attribution change, not an exemption.

> **Read the numbers below as development numbers, not a clean measurement.** The 13-question set has
> now informed 6e three times and check 1 twice, and the six type C cases were the specification for
> this fix. A quotable rate needs a separate, untouched repo run once with no changes in response.

## What changed

Before: a number paired with **every** fact whose symbol appeared within 150 characters of it. After,
the same helper narrows which symbols a number may pair with, in three ways. None removes a number from
the check, and each falls back to the plain 150-character window when the pairing is ambiguous.

| Rule | What it does | Falls back to the old window when |
|---|---|---|
| **Fence region** | A number inside a fenced block pairs only with symbols inside that block; prose never pairs across a fence into code | never needs to (a fence delimiter is unambiguous) |
| **Attachment** | A number attached to an identifier (`max_delay=10`, `exp_base: 2`, `attempt_number == 6`, `stop_after_delay(60`, "`max` is `10`", "`min` (default is 1000)") may pair only with a fact whose symbol is the same name or a longer/shorter spelling of it (word-set containment, either direction) | no attached identifier; or either name reduces to no distinctive words |
| **Paragraph** | A number with no attached identifier, in a paragraph or list item that names its own code identifiers, pairs only within it | the paragraph names no code identifiers at all ("It equals 0.70."); sentence ends are deliberately not boundaries |

The "attached identifier" test reads only the ~80 characters to the number's left and requires a
code-shaped name before a prose binding (`is`/`of`/`to`), so "the exponent is 5" attaches to nothing.

**Reused, no parallel path:** `findNearbyNumericFacts` is still the only pairing helper, and it still uses
`symbolProximityTokens`. The contradiction loop, the one-distinct-value ambiguity guard, the fraction
guard and the own-line guard are unchanged.

## Step 1: the six cases reproduce, from the investigation's own data

Fixtures in `src/test/fixtures/check1-type-c/`: tenacity `stop.py`, `wait.py`, `__init__.py` @ `3e58094d`
(Apache-2.0, verbatim as checked out on Windows, so CRLF) and the three drafts exactly as
`qwen2.5-coder:7b` produced them. The numeric facts passed to the gate are the real ones from that run.
All six numbers flag on the unmodified gate: `10` and `8` (tn_bool_2), `10` and `2` (tn_bool_3), `5` and
`60` (tn_bool_7). Test status on the pre-fix gate is in the next section.

## Step 3: tests (`src/test/query/numericNearestBinding.test.ts`, 20 tests: `grep -c "^test("`)

Written before the fix and run against a copy of the built gate with the four rules disabled, then against
the fixed gate:

| Group | Tests | Pre-fix | Post-fix |
|---|---|---|---|
| Type C, real drafts (one per number) | 6 | **fail** | pass |
| Type C found by the stored-run replay (`ax_flow_12`: "`min` (default is 1000 ms)") | 1 | **fail** | pass |
| Type C, synthetic (adjacent symbol with no fact) | 1 | **fail** | pass |
| True positives (TP1-TP7): assignment, adjacent symbols in both orders, "is" binding, alias (`timeout` vs `request_timeout`), same-fence, symbol-less number | 7 | **pass** | pass |
| Out of scope pinned: type P (`attempt_number == 3` still flagged) | 1 | pass | pass |
| Ambiguous cases keep today's behaviour (prose "the attempt number ... equal to 5"; identifier-free sentence pairing across a boundary) | 2 | pass | pass |
| Wrong `samplesCount` default still blocks, `min` default does not | 1 | **fail** (the `min` half) | pass |
| Recall gain: two adjacent symbols that both have facts | 1 | **fail** | pass |

The pre-fix gate was the same build with the four rules switched off, which reproduces the old logic
exactly (the old and new gates agree on 821 of 825 stored answers, see below).

**Mutation check** (on the first, 18-test build; each rule disabled alone in the built output): fence region fails 2 tests; attachment 4;
paragraph 1 (the `2 ** 5 = 32` case); compatibility 8. Every rule is load-bearing.

**Two findings that changed my plan:**
- The old gate **does not** block an answer with two adjacent symbols that both have facts
  (`max_delay=10, upcoming_sleep=9`): two distinct values nearby make it give up. So the prompt's
  "adjacent symbols, the wrong one is the real contradiction" case is **not** a true positive on the old
  gate. TP2/TP3 use a neighbour without a fact (passes before and after); the both-have-facts case is a
  separate **recall gain** test, honestly labelled.
- One of the six, `tn_bool_7`'s `5`, is **only partly fixable** (below).

## Step 4: validation

### 4.1 Replay of all stored gated runs

825 answers across 43 stored run JSONs (the investigation counted 828; 3 predate the telemetry the replay
needs). Each stored draft was run through the **old** gate (rules disabled) and the **new** gate with the
same packet and re-fetched supplemental facts.

| | Count |
|---|---|
| Unchanged check-1 outcome | **821** |
| Newly passing | **0** |
| Newly blocking | **4** (one question, 4 runs) |

**The 4 newly blocking are `axios ax_flow_12`**, in four runs. The draft says `samplesCount` "(default
is 50)" and `min` "(default is 1000 milliseconds)". The real defaults (`lib/helpers/speedometer.js`) are
**10** and 1000, and `50` is the call-site argument at `progressEventReducer.js:7`.
- `50` is a **genuine error** and now blocks: "contradicts `samplesCount=15`". The cited fact is a different
  call site's value (`AxiosTransformStream.js:18`), so the *diagnostic text* is imprecise even though the
  block is right.
- The old gate passed it **by accident**: a spurious second candidate (`bytesCount=0`, assembled from the
  word "bytes" in the next bullet plus "count" in `samplesCount`) made two distinct values nearby and
  cancelled the check. The paragraph rule removed that false candidate, so the real contradiction surfaced.
- My first build also flagged `1000` ("`min` (default is 1000)"), which is a **new false positive I
  introduced**: "(default is N)" did not attach to the name before it. The replay caught it; the
  `(default is N)` attachment shape and a regression test fixed it. Only `50` now blocks.

**So "newly blocking should be zero" did not hold, and the one case is a correct catch, not a regression.**
That is a stricter gate on one genuinely wrong answer, not a looser one. It also shows the paragraph rule
can *surface* a contradiction that ambiguity used to hide, which is why the stored-run diff mattered.

**Zero newly passing is the honest headline for breadth:** type C does not occur in any stored run. The
older sets rarely put several numbers next to several symbols. The fix is justified by the Phase 3 set and
the synthetic cases, not by a measured frequency elsewhere.

**Replay fidelity.** The *old* replay reproduces the stored numeric flags on 785 of 825 answers; the other
40 differ because the stored runs were produced by earlier gate versions (ledgers #64, #65 and others
landed since). Both arms of the diff use today's gate, so the diff isolates this change.

### 4.2 The 13 Phase 3 questions, one live run (clones at the pinned commits, fresh index)

Drafts for `tn_bool_2`, `tn_bool_3` and `tn_bool_7` were **byte-identical** to the fixtures (the
determinism reset holds), so this run and the unit replays measure the same text.

| id | Gate | Check-1 flags before (2026-10-22 run) | After |
|---|---|---|---|
| nr_bool_2 | block | `5000`, `6000` (type U) | `5000`, `6000` (unchanged) |
| tn_bool_1 | block | `3` (type P) | `3` (unchanged) |
| tn_bool_2 | block | `10`, `8`, `3` | **`3`** (and the separate fence block, ledger #73) |
| tn_bool_3 | block | `10`, `2`, `6`, `5` | **`6`, `5`** |
| tn_bool_7 | block | `5`, `60`, `3` | **`5`, `3`** |
| other 8 | pass / revise | no check-1 flag | unchanged |

**Flagged numbers: 13 -> 8. Previously withheld answers that now pass check 1: none.** Of the six type C
numbers, **five are cleared** (`10`, `8`, `10`, `2`, `60`). The sixth, tn_bool_7's `5`, stays flagged: two of
its three occurrences are "the attempt number is greater than or equal to 5" and "3 is less than 5". The
number has no syntactic owner and "attempt number" is a genuine plain-language reference to the symbol, so
this is exactly the ambiguous case the rules say to keep. It is also arguably a type P shape (a threshold on
the attempt number compared with its initial value).

Every withheld answer still carries a type P or U number, so none newly passes.

**`tn_bool_3` is still withheld, so the concern is not yet live.** Its draft is **wrong** (it says
`exp_base ** exponent` is computed; the ground truth says it never is) and nothing else in the gate catches
that. Still blocked only by its type P numbers (`6`, `5`). If type P is ever fixed and nothing else
catches it by then, that draft will be delivered. This fix does not change that.

### 4.3 Caveat

13 questions, one model, one run, two small retry libraries, shaped by the specification of this very fix.
Not a clean measurement. Nothing here supports a claim about the rate of type C in real use.

## Residual risk of what shipped

- **Paragraph rule can lose a true pairing.** "The `confidence_threshold` is on line 65.\n\nIn `process_answer`
  it is compared with 0.70." now pairs the `0.70` only inside the second paragraph, so it is not compared
  with the threshold fact. The old gate would. The stored-run replay found no instance (0 newly passing), but
  that is absence of evidence. Mitigation is the identifier-free fallback; the cost is accepted for the
  six-case benefit and recorded in the ledger.
- **Attachment relies on a lexical shape.** A number written in an unusual form (`limit ⇒ 4`) is unattached
  and keeps the old behaviour: safe, just not fixed.
- **Compatibility is word-set containment**, so `max_attempt_number=3` is still compared with
  `attempt_number` (the name contains the other's words). That is the "ambiguous, keep" side of the rule.

## Cleanup

Both clones, the old-gate copy of `out/`, the replay scripts and the run outputs lived in the session
scratchpad outside the repo and were deleted. `out/` is git-ignored.
