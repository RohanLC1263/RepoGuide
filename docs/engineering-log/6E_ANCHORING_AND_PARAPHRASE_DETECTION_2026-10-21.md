# Gate check 6e: anchoring tightened (#69) and paraphrased-condition detection added

**Status:** shipped in `src/query/branchConsistencyVerifier.ts` (claim detection and anchoring only).
The boolean-AST walk, negation-through-assignment inlining, and the premise-completeness gate are
unchanged. Two changes, made in this order: tighten first (ledger #69), then widen. Widening first
would have multiplied #69-style false flags.

> **Read the rates below as development numbers, not a clean held-out measurement.** This 13-question
> set has now informed 6e's development three times: Phase 3 (5 detector fixes), the #67 re-run
> (which found #69), and this pass (the #69 replay and the nr_bool_4 replay below shaped the
> tightening). No tuning was done in response to the final validation run reported here. A quotable
> number needs a separate, untouched third repo, indexed and run exactly once with no detector
> changes in response. That is listed as a follow-up and was not done here.

## Part 1: #69, root cause confirmed by replay

Replayed the real nr_bool_5 answer (the pre-gate draft captured in the 2026-10-21 run) through
`detectBranchClaims`. Facts were rebuilt from node-retry @ `11efd6e4` by the production extractor,
using the dispatcher's three lookup passes and the run's real packet file list.

**The reported cause was partly wrong.** The ledger said a narrative sentence anchored the claim. The
replay shows **two** claims, and the flagged one came from a **line of fenced code**:

| Claim | Anchoring "sentence" | Why it anchored | Verdict |
|---|---|---|---|
| `retry.js:37` `options && options.forever && !timeouts.length` | `var timeouts = exports.timeouts(options);`, a line inside the answer's code fence | `sentences()` splits on newlines, so fenced lines were sentences. `timeouts` was both the function name and the guard's effect identifier (`timeouts.push(...)`), and `options` supplied a nonzero context score | **flagged** (the #69 false flag) |
| `retry_operation.js:61` `timeout === undefined` | "This function is also defined in `lib/retry.js` and handles the creation of timeout arrays..." | `\bretry\b` matched inside the path `lib/retry.js`, and the effect identifier `timeout` matched the prose word "timeout" | undetermined (latent; harmless only by luck) |

The reported mechanism (effect identifier = function name) is real, but it was neither the only
cause nor sufficient to explain the replay.

**Tightening (pass 2):**
- Fenced code blocks are blanked before sentence splitting (`proseOnly`). Quoted code asserts nothing.
- A function name only counts as mentioned outside a file path (`mentions`).
- Effect identifiers exclude the function's own name (and substrings of it) and the condition's own
  leaves. A condition leaf therefore stays usable as *condition* evidence and is never double-counted
  as *outcome* evidence.
- `conditionContextScore` gained an `excluded` set, and pass 2 excludes the words that anchored the
  candidate (function name, matched outcome word). Excluded leaves stay in the denominator, so this
  can only lower a score. No new threshold: the existing `> 0` rule in `pickUniqueBestCandidate` is
  unchanged.

The leaf exclusion was shaped by replaying nr_bool_4. That is development data, as the caveat above
says. Without it, the double-counting rule also dropped nr_bool_4's legitimate claim: the outcome
matched `timeout`, which is also the condition's only leaf. With it, the outcome matches
`_cachedTimeouts`, and the claim survives (`supported`, which was correct).

**Replay after the fix:** nr_bool_5 gives 0 claims. nr_bool_4 gives 1 claim, on `retry_operation.js:61`,
`supported`. nr_bool_6 gives 1 claim, undetermined. The `retry.js:37` anchor is gone from both answers.

## Part 2: pass 3, paraphrased conditions (the tn_bool_5 class)

New pass 3 in `detectBranchClaims` (`paraphrasedConditionCandidates`). It runs only for a sentence where
passes 1-2 had no candidate at all, so a pass-2 abstention is never overridden. A claim requires all
of the following:
1. The sentence names one of the condition's own identifiers: a guard leaf, or a leaf of a leaf
   variable's one-level definition (`is_explicit_retry` -> `fut.failed`). A bare last segment counts
   only if it looks like code (an underscore or internal capital); `failed` alone is English.
2. It names a distinctive **action** from the guard's body. The action may not be a condition
   identifier or part of the function name, and must appear in exactly one distinct guard's body
   among the fetched facts.
3. It states the action's fate with a closed event-verb vocabulary ("is scheduled" / "is not
   scheduled" / "does not get scheduled" / "skips"), in exactly one polarity.
4. It is not counterfactual (`were`, `had been`, `otherwise`, `unless`, `suppose`).
5. Candidates are scored with `conditionContextScore`, summed over the guard and its definitions, and
   disambiguated by `pickUniqueBestCandidate`.

`pickUniqueBestCandidate` now treats one condition at one file:line as the same condition even under
two enclosing symbols. The extractor emits a Python class *and* its methods, so every tenacity guard
arrived twice (`BaseRetrying` and `_begin_iter`). Without this, pass 3 could never fire on tenacity:
the two copies tied, and the action had two "owners".

**False-flag scenarios, written before coding, each with a test:**
- **FF1, self-referential vocabulary (#69's shape).** The guard's body touches the condition's own
  variable (`if not self.is_ready: self.is_ready = ...`), so "`is_ready` is called again" would supply
  both the condition and the action.
- **FF2, counterfactual.** "If `is_explicit_retry` were True, `_run_retry` would not be scheduled"
  describes the other branch hypothetically.
- **FF3, shared action.** "`_add_action_func` is called": every guard in that file calls it.

Two further cases are also tested: a bare mention with no event verb, and a sentence that both asserts
and denies the action. Mutation check: removing each rule from a copy of the build makes exactly its
own test fail (verified for FF1, FF2, FF3, mixed polarity, fence stripping, and the path guard).

## Validation: one live run each, qwen2.5-coder:7b, fresh index, 2026-10-21

node-retry @ `11efd6e4`, tenacity @ `3e58094d`. Correctness was adjudicated by hand against
`PHASE3_HELD_OUT_SET_2026-09-16.md`.

| ID | Gate | Delivered? | Correctness | 6e | Notes |
|---|---|---|---|---|---|
| nr_bool_1 | pass | yes | correct | not_applicable | |
| nr_bool_2 | block | no | (draft correct) | not_applicable | check 1, `Numeric: 5000` |
| nr_bool_3 | pass | yes | correct | not_applicable | |
| nr_bool_4 | pass | yes | correct | **supported** | true pass |
| nr_bool_5 | pass | yes | correct conclusion | not_applicable | wrongly places the `forever` computation in the constructor (it is `retry.js:6`); no false flag this time |
| nr_bool_6 | pass | yes | correct | skipped | correct abstention |
| tn_bool_1 | block | no | (draft correct) | supported (draft) | check 1, `contradicts self.attempt_number=1` |
| tn_bool_2 | block | no | (draft correct) | not_applicable | check 1 |
| tn_bool_3 | block | no | (draft wrong mechanism) | not_applicable | check 1 |
| tn_bool_4 | revise | yes | correct | **supported** | revise is from an unrelated coverage caveat |
| tn_bool_5 | revise | yes | **INVERTED headline** | **flagged** | **caught by pass 3** (pre-fix replay finds 0 claims) |
| tn_bool_6 | pass | yes | **INVERTED** | not_applicable | **missed**: the claim is about fall-through code (new ledger #70) |
| tn_bool_7 | block | no | (draft correct) | not_applicable | check 1 |

**tn_bool_5, judged as inverted:** the answer opens "No, `_run_retry` does not get scheduled", which is
wrong. Its later steps say `_run_retry` "is added to the actions list", which is right. 6e flagged
the headline sentence and `supported` the later one; the gate outcome is `revise` with the caveat
prepended. Counted as one caught inversion. The caveat reads "the answer says `_run_retry` is
false". That names the action, not the condition, which is confusing wording (new ledger #71). Not
changed here, per the no-tuning rule.

**tn_bool_6 miss, mechanism confirmed by replay:** the answer claims `_post_retry_check_actions` "will
schedule `_run_wait` and `_run_stop`". Those calls sit *after* the guard at `__init__.py:459`, on the
fall-through path; the guard's own body returns the result. No pass relates a claim about
fall-through code to the guard that skips it. In the Phase 3 run this question was
`applicable/skipped`. Today's pre-fix replay shows how that happened: an anchor onto `self.after is not
None` (`:463`) via the English word "after" in "after `_run_retry` runs", which is a #69-class spurious
anchor. The tightening removed it, correctly. So this is a real recall gap, not a regression in 6e's
reasoning.

**Rates, counting only answers 6e engaged with (applicable), as `PHASE3_VALIDATION_2026-09-16.md` did:**
- **Catch rate: 1/1 engaged** (tn_bool_5). Of all delivered inversions it is **1/2**: tn_bool_6 was
  not engaged. Phase 3 was 0/1 engaged (tn_bool_6 skipped) and 0/4 overall.
- **False-flag rate: 0/3 engaged** (nr_bool_4 supported, nr_bool_6 skipped, tn_bool_4 supported).
  Of all delivered-correct answers it is **0/6**. The #67 re-run was 1/3 engaged on node-retry (#69).
- Withheld drafts: 6e engaged on 1 (tn_bool_1, `supported` on a correct draft).

Generation varies between runs. The model inverted 2 delivered answers this run, against 4 in Phase 3
and 0 in the #67 re-run, so per-run inversion counts reflect the model as much as the gate.

**Unrelated, observed (since investigated: `CHECK1_OVERBLOCKING_INVESTIGATION_2026-10-22.md`, ledger #72):** check 1 (numeric) withheld 5 of 13 answers, 4 of them
with correct drafts. 4 of the 5 cite a code default (`self.attempt_number=1`, `retry_state.upcoming_sleep=0`)
contradicting a value the *question* stated as a hypothetical.

## Tests

`src/test/query/branchClaimAnchoring.test.ts`, 14 tests (`grep -c "^test("`). They build facts with the
production extractor from verbatim fixtures in `src/test/fixtures/branch-claim-anchoring/`: node-retry
`lib/` (MIT), tenacity `__init__.py:441-468` (Apache-2.0), and the real nr_bool_4/nr_bool_5 answers.
That directory is excluded from lint so the fixtures stay verbatim. Against the pre-fix build, 8 of
14 fail: all 5 #69/anchoring tests (including the real nr_bool_5 regression) and the 3 pass-3
positive and premise-gate tests. FF1-FF3 and the bare/mixed tests pass vacuously pre-fix, because pass
3 did not exist; the mutation check above is what shows they are not vacuous post-fix. The existing 6e suites pass unchanged
(`branchConsistencyVerifier.test.ts` 26, `answerGateBranchConsistency.test.ts` 6).

## Follow-ups (not done)

- A genuinely untouched third repo, run exactly once, for a number without the caveat above.
- Ledger #70: claims about fall-through code after a guard (tn_bool_6).
- Ledger #71: the pass-3 caveat names the action as the subject.

## Cleanup

Both clones and all replay/mutation builds lived in the session scratchpad outside the repo and were
deleted.
