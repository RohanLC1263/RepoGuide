# Prompt for Claude Code: ledger #67 complete fix — assignment-style and anonymous-export definitions

Copy-paste this into Claude Code inside the RepoGuide repo. This is the real implementation, scoped
and estimated in `LEDGER67_SCOPING_2026-09-16.md` (root cause confirmed, blast radius measured at 0%
coverage across axios/yarn/medusa/node-retry, fix design traced for dedup safety). Build the complete
fix — all four pieces below — not just the minimal core case.

## What's broken and why (do not re-derive this — build against it)

`extractTsJsTreeUnits`'s dispatch loop (`src/indexing/logicalUnitExtractor.ts`, lines 571-594)
recognizes exactly four top-level node shapes: `function_declaration`, `class_declaration`,
`lexical_declaration`, `variable_declaration`. Four real, measured shapes fall through it and produce
nothing: `exports.x = function(){}` / `X.prototype.y = function(){}` (`expression_statement` >
`assignment_expression`, function-valued), `module.exports = {...}` (same shape, object-valued),
`export default {...}` (`export_statement` > `object` directly, no assignment involved), and
anonymous `export default function(){}` / `export default class {}` (`export_statement` >
`function_expression` / `class`, not the named `_declaration` forms already handled). A fifth,
pre-existing gap sits inside the code that already handles the const-declared object case:
`extractTsJsObjectMethodUnits` only matches `method_definition` children, never a function-valued
`pair` (`bar: function(){}`).

## Step 1: core case — assignment-to-function

Add a branch to the dispatch loop (after the existing `lexical_declaration`/`variable_declaration`
branch) for `declaration.type === 'expression_statement'` wrapping an `assignment_expression` whose
right-hand side is function-like (`function_expression`, `arrow_function`, or their async variants)
and whose left-hand side is a `member_expression` or bare `identifier`. Route it through the existing
`buildTsJsFunctionAndBranchUnits` (unchanged) so it gets branch-unit extraction and metadata for free.

Add `nameFromAssignmentTarget(left, content)`: for a `member_expression` LHS, strip a `.prototype.`
segment if present and return `{ className, symbol }` (`RetryOperation.prototype.retry` →
`{ className: 'RetryOperation', symbol: 'retry' }`; `exports.operation` → `{ symbol: 'operation' }`,
no className); for a bare `identifier` LHS, return `{ symbol: name }`. Pass `forceMethod:
left.type === 'member_expression'` so prototype-style assignments come out as `method` units, matching
how real class methods are typed elsewhere in this file.

## Step 2: object-literal case, and fix the pre-existing `pair`-value gap at the same time

Extract the inner filter+build logic currently inlined in `extractTsJsObjectMethodUnits` (the part
that walks an object node's children and builds units) into a shared helper —
`buildObjectMethodUnits(filePath, content, language, role, objectNode, objectName, parseStatus,
isExported)`. Widen its match condition from `child.type === 'method_definition'` only, to
`method_definition` **or** a `pair` whose value is function-like (`function_expression`,
`arrow_function`). Call this helper from two places: the existing const-declared-object path
(`extractTsJsObjectMethodUnits`, which should now also catch `bar: function(){}` in a `const foo =
{...}` — a real behavior improvement to the case it already claimed to support, not a separate task),
and a new branch in the Step 1 dispatch logic for `right.type === 'object'` on an assignment's RHS
(`module.exports = {...}`).

## Step 3: ESM `export default {...}`

Add a branch recognizing `declaration.type === 'object'` directly under an `export_statement` (no
`assignment_expression` involved — a genuinely different tree shape from Steps 1-2, confirm this
against a real parse before wiring it, don't assume the same code path reaches it). Call the same
`buildObjectMethodUnits` helper from Step 2.

## Step 4: anonymous default-export function/class

Two narrow, independent additions: `declaration.type === 'function_expression'` under an
`export_statement` (the anonymous `export default function(){}` case — a **named** default export
already works via the existing `function_declaration` branch, don't touch that path) and
`declaration.type === 'class'` under an `export_statement` (anonymous `export default class {}`).
Both need a synthesized symbol (e.g. `'default'`) since there's no name node to read — do not invent a
name from context; use a clear, consistent placeholder and document it in the unit's metadata.

## Validation — this is the ship gate, not a formality

1. **Re-parse all four measured repos** (`node-retry` @ `11efd6e4e8`, `axios` @ `26a8729623`, `yarn`
   @ `4287909fa6`, `medusa` @ `40a60e85b1` — the exact commits `LEDGER67_SCOPING_2026-09-16.md` used)
   and confirm every previously-uncovered match from that doc's blast-radius table now resolves to a
   real `function`/`method` unit — not just a spot check, the full set (13 + 6 + 18 + 13 matches).
2. **Confirm zero regressions** across the pre-existing JS/TS units in those four repos'
   `logical_units.db` — a node that already produced a unit before this fix must produce the same
   unit after it. Diff counts per repo, not just a pass/fail.
3. **New test fixtures** for all five shapes (assignment-to-function, assignment-to-object with both
   `method_definition` and `pair`-value children, ESM default-object, anonymous default function,
   anonymous default class) plus one combined-forms fixture exercising a file with several of these
   shapes plus an ordinarily-shaped declaration, to pin the dedup behavior
   `LEDGER67_SCOPING_2026-09-16.md` traced as safe — confirm that trace empirically, don't just trust
   the prior analysis. Follow the existing real-snippet fixture style in
   `src/test/logicalUnitExtractor.test.ts`.
4. **Re-run the Phase 3 held-out set on node-retry** (`docs/engineering-log/PHASE3_HELD_OUT_SET_2026-09-16.md`,
   the same 6 questions from `PHASE3_VALIDATION_2026-09-16.md`) now that its `lib/` should be fully
   indexed. Report whether `nr_bool_4`/`nr_bool_5` — the two inversions ledger #68 attributed entirely
   to this indexing gap — are now indexable and, separately, whether check 6e can now adjudicate them
   (catch, correctly pass, or still miss for a different reason). This is the direct, measurable
   payoff of this fix against a check we already have a documented baseline for — report the honest
   result whichever way it goes, don't assume it will flip both to caught.

## Definition of Done (per `CLAUDE.md`)

1. All four steps implemented; `extractTsJsObjectMethodUnits`'s existing behavior for the const-object
   case is preserved and extended (not narrowed) by the shared helper.
2. Tests per the Validation section above, plus full existing `logicalUnitExtractor` test suite
   re-run clean. Recount any test figures directly (`grep -c "^test("`) before citing them.
3. Full `npm run compile && npm run lint && npm run test:unit` green.
4. No orphaned parallel logic — `buildObjectMethodUnits` is genuinely shared, not duplicated between
   the const-object and assignment-object paths.
5. `docs/ISSUE_LEDGER.md` #67 updated to Fixed, with the real post-fix corpus numbers (not the
   scoping doc's pre-fix numbers) and the Phase 3 re-run result. Cross-reference #68 if the
   re-measurement changes anything about 6e's reported catch rate.
6. Update `README.md`/`LIMITATIONS.md` if either describes JS/TS extraction completeness in a way
   this changes.
7. No scratch files outside `test/`/`scripts/`; no leftover clones beyond what's already in
   `eval_repos/`.
