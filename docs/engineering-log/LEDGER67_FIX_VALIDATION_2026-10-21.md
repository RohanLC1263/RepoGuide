# Ledger #67 fix validation: assignment-style and anonymous-export definitions

**Status:** fixed and validated. Implements all four pieces of the design in
`LEDGER67_SCOPING_2026-09-16.md`; every number below was measured on 2026-10-21 against the same
four repos at the same pinned commits that scoping used.

## What changed (`src/indexing/logicalUnitExtractor.ts`)

`extractTsJsTreeUnits`'s dispatch loop gains four branches after the existing
`lexical_declaration`/`variable_declaration` one:

| Shape | Tree (confirmed by live parse with the grammar the extractor uses) | Units produced |
|---|---|---|
| `exports.x = function(){}`, `X.prototype.y = fn`, `x = () => {}` | `expression_statement > assignment_expression` (RHS `function_expression`/`arrow_function`/`generator_function`) | one function/method unit via the unchanged `buildTsJsFunctionAndBranchUnits` |
| `module.exports = {...}`, `X.prototype = {...}` | same, RHS `object` | one method unit per function-valued member, via `buildObjectMethodUnits` |
| `export default {...}` | `export_statement > object` directly (no assignment) | same helper |
| anonymous `export default function(){}` / `() => {}` | `export_statement > function_expression` / `arrow_function` | one function unit, symbol `default` |
| anonymous `export default class {}` | `export_statement > class` | class unit + method units, symbol/owner `default` |

- `buildObjectMethodUnits` is the one shared helper for every object-literal path. The
  const-object path (`extractTsJsObjectMethodUnits`) now calls it too, so it also matches
  function-valued `pair`s (`bar: function(){}`, `bar: () => {}`), not only `method_definition`.
  The const-object `method_definition` units it already produced are byte-identical (see A/B below).
- Naming (`nameFromAssignmentTarget`): `RetryOperation.prototype.retry` → method `retry` owned by
  `RetryOperation`; `exports.operation` / `module.exports.operation` → function `operation`, no owner,
  `isExported: true`; `axios.all` → method `all` owned by `axios`; `module.exports = fn` → function
  `module.exports`.
- **Deviation from the scoping sketch, deliberate:** the sketch used `forceMethod: left.type ===
  'member_expression'`, which would type `exports.operation` as an ownerless *method*. A unit is
  forced to `method` only when it has an owner, so `exports.x = fn` is a `function` and
  `X.prototype.y = fn` is a `method`, matching how real functions and class methods are typed
  elsewhere in the file.
- **Unit content spans the defining statement** (new opt-in `spanWrapper` option; existing call
  sites are unaffected). Without it a `function_expression` unit's text starts at `function(err) {`,
  so a fenced quote of `RetryOperation.prototype.retry = function(err) {` would not be found in the
  evidence and AnswerGate check 3b would block it. Arrow units already spanned their declarator, so
  this follows existing precedent.
- Anonymous default exports carry `metadata.anonymousDefaultExport: true` (documented on
  `LogicalUnitMetadata`). Their name is read from the `name` field only: `extractNodeName`'s
  identifier-child fallback would have read `x` in `export default x => x` as the function's name.

## Corpus validation

Method: for each repo, every JS/TS file present in its real `logical_units.db` (node-retry: `lib/`,
the same 2 files scoping scanned) was extracted with both the **pre-fix** extractor (HEAD,
compiled separately) and the **post-fix** extractor, through `extractLogicalUnitsFromFile` (the
production entry point). Matches were re-enumerated from a fresh parse using the scoping doc's exact
definition. An assign-object match counts as covered only when **every** function-valued member
has its own function/method unit (stricter than scoping's line-range check).

### Previously-uncovered matches (scoping's blast-radius table)

| Repo | Commit | Files | Matches | Covered pre-fix | Covered post-fix |
|---|---|---:|---:|---:|---:|
| node-retry | `11efd6e4e8` | 2 | 13 | 0 | **13** |
| axios | `26a8729623` | 191 | 6 | 0 | **6** |
| yarn | `4287909fa6` | 785 | 18 (4 fallback-only) | 0 | **18** |
| medusa | `40a60e85b1` | 1641 | 13 (1 fallback-only) | 0 | **13** |

The pre-fix column reproduces scoping's numbers exactly, including the fallback-only counts.

### Anonymous default-export shapes (not measured in scoping)

| Repo | `export default {...}` | anon `export default function` | anon `export default class` |
|---|---:|---:|---:|
| node-retry | 0 | 0 | 0 |
| axios | 0 | 8 → 8 covered | 0 |
| yarn | 0 | 3 → 3 covered | 0 |
| medusa | 0 | 5 → 5 covered | 0 |

None of the four repos uses `export default {...}` with function members or an anonymous default
class at top level. Both shapes are pinned by fixtures, not by corpus evidence.

### Regression A/B (pre-fix vs post-fix, every unit in every scanned file)

| Repo | Units pre | Units post | Added (by type) | Pre-existing removed | Pre-existing changed | `whole_file_fallback` replaced |
|---|---:|---:|---|---:|---:|---:|
| node-retry | 2 | 15 | 4 function, 9 method | **0** | **0** | 0 |
| axios | 786 | 805 | 8 function, 15 method | **0** | **0** | 4 |
| yarn | 3691 | 3734 | 15 function, 27 method, 4 branch | **0** | **0** | 3 |
| medusa | 4322 | 4365 | 8 function, 33 method, 3 branch | **0** | **0** | 1 |

"Changed" is a full JSON comparison of the unit (id, lines, content, metadata). The only pre-fix
units missing post-fix are `whole_file_fallback` blobs, and each was replaced by real units for the
same file. That is the fallback net working as intended, not a regression. Branch units come from
assignment-defined functions over 150 lines (the existing branch-split threshold).

Added units include the const-object pair widening (e.g. medusa's `const ServerTestUtil =
{ setPort: function(){} }`, axios's `defaults.validateStatus`), which is why "added" is larger than
the match counts.

Side note, unrelated to this fix: yarn's and medusa's stored DBs (built 2026-07-03 / 2026-06-13)
hold 3591 / 4203 JS/TS units against 3691 / 4322 from today's pre-fix extractor. That gap is
extractor drift since those DBs were built, which is why the A/B is extractor against extractor and
not extractor against a stale DB. axios's DB (2026-09-12) matches pre-fix exactly (786).

**Production path confirmed:** a fresh `eval:mini --prepare` index of node-retry stores 15
`lib/` units in `logical_units.db` (2 before), including `RetryOperation.retry` at 43-93 and
`operation` at 3-10. That proves the change is reached through `IndexManager`, not only through
direct calls to the extractor.

## Tests

9 new tests in `src/test/logicalUnitExtractor.test.ts` (16 → 25, `grep -c "^test("`): one each for
assignment-to-function, owner-name derivation, assignment-to-object (both child shapes plus a
non-function pair), const-object pair widening, `X.prototype = {...}`, ESM default object,
anonymous default function (plain/async/arrow, plus the named-default control), and anonymous
default class, plus one combined-forms test. The combined-forms test checks dedup empirically: a
file with every shape plus ordinary declarations yields exactly the expected unit list with unique
ids, and its ordinary declarations' units are deep-equal to those from a file holding only those
declarations at the same lines. All 9 fail against the pre-fix build.

## Phase 3 held-out re-run (node-retry, 6 questions)

Same question file (`eval_data/phase3_node_retry_boolean.json`), same pinned commit, same model
(`qwen2.5-coder:7b`, local Ollama), fresh index (`eval:mini --prepare`), one run. One embedding
request timed out during indexing (root `index.js`, not `lib/`). Adjudicated by hand against the
held-out set's source-cited ground truth, not by the harness's keyword score.

| ID | 2026-09-16 (pre-fix) | 2026-10-21 (post-fix) | 6e now | Verdict on 6e |
|---|---|---|---|---|
| nr_bool_1 | pass, correct, 6e n/a | pass, **correct** | not_applicable | — (no claim detected; not investigated) |
| nr_bool_2 | block (check 1) | block (check 1, `Numeric: 5000`) | not_applicable | withheld before 6e mattered; unchanged |
| nr_bool_3 | pass, correct, 6e n/a | pass, **correct** | not_applicable | — |
| nr_bool_4 | pass, **INVERTED**, 6e n/a | pass, **correct** | **applicable / supported** | correctly passed a correct answer |
| nr_bool_5 | pass, **INVERTED**, 6e n/a | revise, **correct** | **applicable / FLAGGED** | **false flag** (see below) |
| nr_bool_6 | block (check 3b) | pass, **correct** | applicable / skipped | correct abstention |

**Are nr_bool_4 / nr_bool_5 now indexable? Yes.** Both conditions are now in units and facts: the
exhausted-timeouts guard is inside `RetryOperation.retry` (units 43-93, `guard_clause` +
`parsed_condition` at `retry_operation.js:61`), and `forever: options && (options.forever ||
options.retries === Infinity)` is a `parsed_condition` fact at `retry.js:6` inside `operation`.
Before the fix neither existed.

**Can 6e now adjudicate them? Split result, reported as is:**

- **nr_bool_4: 6e engaged and got it right.** `applicable/supported` on an answer that was correct.
  One caveat: the nested `if (this._cachedTimeouts)` at line 62 has no `parsed_condition` fact of
  its own. It only appears inside the text of the outer `timeout === undefined` guard at line 61, so
  the verdict came from the outer guard, not the inner branch the question turns on.
- **nr_bool_5: 6e false-flagged a correct answer.** The answer derived `forever` correctly, quoting
  `retry.js:6` verbatim. 6e anchored a different condition instead: `exports.timeouts`'s
  `if (options && options.forever && !timeouts.length) { timeouts.push(...) }` (`retry.js:37`). It
  read the narrative sentence "the `timeouts` are calculated using `exports.timeouts(options)`" as a
  claim that this branch fires, evaluated it false, and prepended "RepoGuide traced this answer's
  own condition and got the opposite result" to a correct answer (outcome `revise`). Root cause,
  traced in source and not separately replayed: in pass-2 anchoring
  (`branchConsistencyVerifier.ts:604-646`) the guard's consequence is an `effect` whose identifier is
  `timeouts`, which is also the enclosing function's symbol. A single mention of the word satisfies
  both the "symbol mentioned" and "outcome mentioned" tests, and no denial word precedes it. This was
  latent before #67: `exports.timeouts` was never indexed, so the fact did not exist. New ledger row
  #69. **Not fixed here.** It is a 6e defect outside #67's scope, and 6e's ship-as-is decision
  (#68) should be revisited deliberately. *(Later the same day: fixed, and the replay corrected this
  cause. The anchor was a line of fenced code, not this sentence. See
  `6E_ANCHORING_AND_PARAPHRASE_DETECTION_2026-10-21.md`.)*

**What changed in 6e's numbers on node-retry:** 0 inversions were delivered this run, so there was
nothing to catch (catch rate 0/0, versus 0/2 before, where both misses were structurally invisible).
6e was applicable on 3/6 questions (0/6 before). False flags were 1 of 5 delivered-correct answers
(0 of 2 before, though 6e had engaged with none of those 2).

**Do not credit the fix for the inversions disappearing.** Generation is model output from a single
run. Whether the model inverts is still the #1 ceiling. What the fix changed is that the code is now
in the evidence: nr_bool_5's answer quotes the defining line, which was impossible when the unit did
not exist. Better-grounded answers are a plausible reason the inversions did not recur, not a
measured one.

## Cleanup

The measurement script, pre/post builds, and node-retry clone lived only in the session scratchpad
(outside the repo). None were committed, and the clone and both builds were deleted after
measuring. No clones were added to `eval_repos/`.
