# Pre-registration: change briefing set S4 (T-020)

**Written and committed before the briefing code exists and before any evaluation run.** After this commit the sampling rule, the ground truth, the counting rules and the pass bars are not changed. If a bug is found in the ground-truth or scoring scripts, the fix and its effect are reported as a deviation in `docs/tasks/T-020-briefing-core.report.md`, with the numbers before and after.

Requirement: FIRST_RELEASE_DESIGN section 5, change briefing (U2): "changed units mapped correctly ≥ 95%" on set S4. Task: `docs/tasks/T-020-briefing-core.md`. Design: ADR-009 sections 1, 2 and the fact diff of 4.

## Files

| File | What it is |
|---|---|
| `scripts/briefing-eval/select_ranges.py` | Selects the 30 commit ranges by the rule below. Deterministic. |
| `briefing_S4_ranges.json` | Its output, frozen: repo, base sha, head sha, bucket, tier-1 files and lines, statuses. |
| `scripts/briefing-eval/ground_truth.py`, `ts_units.js` | Derive the changed units of each range, independently of the briefing code. |
| `briefing_S4_ground_truth.json` | Their output, frozen: 431 changed units in 30 ranges. |
| `scripts/briefing-eval/sessions.py` | The 5 simulated terminal-agent sessions and their expected edits, written by hand. |
| `scripts/briefing-eval/score.py` | Applies the counting rules below to the briefing JSON. |

## 1. Sampling rule (30 commit ranges)

- **Repos:**
  - `ws` (JavaScript, frozen benchmark, pinned `b54ca101`);
  - `python-diskcache` (Python, frozen benchmark, pinned `ebfa37cd`);
  - RepoGuide itself (TypeScript, pinned `4fb30713`).
  - The third frozen benchmark repo, `agenda`, is **sealed** (held out by the benchmark manifest) and is not used.
- **Candidates:**
  - every non-merge commit on the pinned head's first-parent history, as the range `parent..commit`;
  - only commits that change at least one tier-1 file (`.py .ts .tsx .js .jsx`);
  - at most 2,000 changed files.
- **Size buckets** (tier-1 files and tier-1 added+deleted lines):
  - **small:** 1 file and ≤ 20 lines;
  - **medium:** ≤ 5 files and ≤ 200 lines;
  - **large:** ≤ 50 files and ≤ 3,000 lines.
  - Anything larger is excluded, to keep the hand spot-check feasible. The 2,000-file budget is tested separately by a unit test.
- **Order:** candidates are ordered by `sha256("T-020|" + sha)`.
- **Per repo** (10):
  - the first 3 small, 3 medium and 2 large commits in that order;
  - 2 multi-commit ranges `X~5..X` (five first-parent commits), whose end commit is the first in hash order with a bucketed, tier-1, not already picked range.
- **Coverage across the 30:** at least one range with a tier-1 rename, one with a tier-1 deletion, and one multi-file change.
  - If a requirement is missing, the last small single-commit pick of the first repo that has a candidate (order: ws, diskcache, RepoGuide) is replaced with that repo's first hash-ordered candidate containing it.
  - Result: S4-02 (deletion) and S4-03 (rename) replaced two ws small picks.
- **Result:** 30 ranges, of which 10 are JavaScript (ws), 10 Python (diskcache) and 10 TypeScript (RepoGuide). Sizes: 7 small, 14 medium, 9 large.

## 2. Ground truth: what changed, derived independently

**What counts as a unit.** These are top-level and class-member definitions in tier-1 files. Paths under `dist/` or `build/`, and `.min.js` and `.d.ts` files, are excluded as generated.

- **Python** (parsed with the standard `ast` module):
  - module-level functions, async functions and classes;
  - methods, i.e. functions directly in a class body, named `Class.method`;
  - module-level assignments, one unit per assigned name.
  - A unit's span starts at its first decorator.
- **TypeScript/JavaScript** (parsed with the TypeScript compiler API):
  - top-level function declarations, classes, interfaces, type aliases and enums;
  - class methods, constructors, accessors and function-valued properties, named `Class.member`;
  - top-level variables, one unit per declared name:
    - an arrow or function expression is a function;
    - an object literal is a value, and its function-valued members are `name.member`;
    - `require(...)` and `import(...)` declarations are imports, not units;
  - `exports.x = ...` and `module.exports.x = ...` are named `x`;
  - `A.prototype.m = function` and `A.m = function` are named `A.m`;
  - `module.exports = ...` is not a unit.
  - A unit's span starts at the declaration's first token, excluding leading comments.
- **Not units:** nested functions, changes inside them (they belong to the enclosing unit), and code outside any unit.

**Own text.** A unit's lines, minus the lines of its member units (a class without its methods; an object literal without its methods). Trailing whitespace is removed and blank lines are dropped.

**Change classes.** The two versions of every changed tier-1 file are taken from `git diff --name-status -M base head`. Each version is parsed separately, and units are paired by qualified name (occurrence order for duplicates):
- **modified:** a pair whose own text differs. `signatureChanged` records whether the parameters, return annotation or `async` changed (for a class: its bases or heritage); it is secondary.
- **moved:**
  - a pair whose own text is identical but whose file path changed (file rename);
  - or a removed and an added unit of the same kind whose own text is identical once the unit's name is masked (a rename or a cross-file move), counted once under the new name.
  - Code that only moved inside the same file under the same name is **not** a change.
- **added / removed:** units on one side only.

The ground truth does not use diff hunks or RepoGuide's extractor. The briefing does both, so the two are independent ways of answering the same question.

**Owner spot-check.** Ten ground-truth entries are chosen for the owner by the order `sha256("T-020-spot|" + range id + file + name)`, first 10. They are listed in the report with how to check each one (`git show <head> -- <file>`).

## 3. Counting rule: "mapped correctly" (primary metric, pass bar)

The briefing for range `base..head` is produced by the command-line entry on a clean checkout of `head`, with `--base <base sha> --json`.

- **Briefing units:** the unit-level `ChangeFact`s: `unit_added` → added, `unit_removed` → removed, `signature_changed` or `body_changed` → modified, `moved` → moved.
  - Their `symbol` is the qualified name as above.
  - Their `file` is the new path; for `unit_removed` it is the path where the unit was.
  - Facts on files outside tier 1, or on excluded paths, are ignored.
- **Matching:** a briefing unit matches a ground-truth unit when `file` and qualified name are equal, one-to-one in order. The unit kind (function, value, ...) is not compared.
- **Correct:** matched **and** the change class agrees.
- **Score** = correct / (ground-truth units + briefing units that match no ground-truth unit). False units count against the score as well as missed ones.
- **Pass bar: ≥ 95 %** pooled over the 30 ranges.
  - Also reported per language (JavaScript, Python, TypeScript) and per range.
  - Missed, wrong-class and extra units are listed one by one.
  - Signature-versus-body agreement on matched modified units is reported, with no bar.

## 4. Secondary measures (reported with denominators, no pass bar)

- **`value_changed` precision.** A fact is correct when:
  - the old file at `oldLine` contains the symbol (last name segment);
  - the whitespace-free `before` occurs in the whitespace-free old file text within `oldLine..oldLine+30`;
  - the same holds for `after` in the new file at `line`;
  - and `before ≠ after`.
  - Facts failing the automatic check are judged by hand from the code; the automatic and final counts are both reported.
- **`condition_changed` precision.** A fact is correct when:
  - `before` occurs in the old unit and `after` in the new unit (whitespace-free);
  - they differ;
  - and, judged by hand, they are the same condition changed, not two unrelated conditions paired. All are judged if there are ≤ 40, else a sample of 40 by `sha256("T-020-cond|" + fact id)`.
- **Callers listed that are not callers.** A sample of 40 listed `affectedCallers` (by `sha256("T-020-caller|" + range + caller file + line)`), split by precision label where possible, is judged by reading the code: does that line call (or pass as a callback) the changed unit itself, not a different function with the same name? Reported as wrong / sampled, per label.
- **Time** per range and for the 50k-line repo (axios, ~62k tracked lines; one machine, one run).

## 5. Simulated terminal-agent sessions (5)

`scripts/briefing-eval/sessions.py` defines five sessions on scratch clones (ws, python-diskcache, tinydb, RepoGuide, axios).

**What each session does:**
1. Marks the briefing as read (`--mark-read`).
2. Edits files from the script itself, outside VS Code, like a terminal agent.
3. Commits some edits, stages some, and leaves others unstaged or untracked.
4. Runs `--base last --json`.

**Edits covered across the five:** uncommitted, staged, an added untracked file, a deleted function and a deleted class, a deleted file, a file renamed with `git mv`, changed constants (numbers, a string, a dict entry, a class attribute), changed conditions, renamed functions with their call sites, and one edit already uncommitted when the briefing was marked as read (it must not be reported).

**Expected edits** are written by hand in that file, from the edits themselves:
- unit entries (file, qualified name, class, committed or not);
- `value_changed` and `condition_changed` entries (symbol or owning unit, a fragment of `before` and of `after`, committed or not).

**Scoring:**
- **Missed edit:** an expected entry with no matching fact. A unit entry matches on kind, file and qualified name. A fact entry matches on kind, file, symbol (or owning unit) and the `before`/`after` fragments.
- **Wrong uncommitted mark:** a matched entry whose `committed` flag differs from the expected one. It counts as a failure of "marks the uncommitted ones".
- **False edit:**
  - a unit-level, `value_changed` or `condition_changed` fact that matches no expected entry;
  - or a `condition_added`, `condition_removed`, `call_added` or `call_removed` fact whose owning unit (`unitSymbol`) is not an expected unit.
- **Targets:** 0 missed, 0 wrong marks, 0 false edits, over all five sessions.

## 6. Invocation fixed in advance

- **Ranges:** `node out/changes/changesCli.js <clone at head> --base <base sha> --json` (also `npm run changes -- ...`).
- **Sessions:** `--mark-read`, then `--base last --json`.
- **Fact fields the scorer reads** (ADR-009 `ChangeFact`):
  - `kind`, `file`, `symbol`, `line`, `oldFile`, `oldLine`, `before`, `after`, `committed`;
  - plus `unitSymbol` (the owning unit's qualified name, on fact-level kinds) and `oldSymbol` (on `moved`).
