# Ledger #67 scoping: CommonJS/ESM assignment-style definitions missing from the index

**Update 2026-10-21:** implemented and validated. See `LEDGER67_FIX_VALIDATION_2026-10-21.md`.

**Status (original):** scoping only. No evaluator/extractor code was modified in this pass. Every number below
is measured directly against real source and the real built index, not assumed or estimated.

## Confirmed mechanism (`src/indexing/logicalUnitExtractor.ts`)

`extractTsJsTreeUnits` (lines 553-600) walks each top-level node once and dispatches on
`node.type` (or, for an `export_statement`, its first named child's type). The dispatch loop
(lines 571-594) recognizes exactly four shapes: `function_declaration`, `class_declaration`,
`lexical_declaration`, `variable_declaration`. Anything else falls through with no `continue` and
produces nothing for that node.

A live parse (via the exact grammar RepoGuide itself uses — see below) confirms all three
motivating patterns are `expression_statement` wrapping `assignment_expression`:

```
exports.operation = function(options) {...}          -> expression_statement > assignment_expression
                                                          (left: member_expression, right: function_expression)
RetryOperation.prototype.retry = function(err) {...}  -> expression_statement > assignment_expression
                                                          (left: member_expression, right: function_expression)
module.exports = { foo() {}, bar: function() {} }     -> expression_statement > assignment_expression
                                                          (left: member_expression, right: object)
```

`expression_statement` is not one of the four dispatched types, so all three are silently
unhandled by the loop. Confirmed this is not caught elsewhere in the file:

- `extractTsJsConstantBlocks` (line 644) filters `topLevelNodes` to
  `node.type === 'lexical_declaration' || node.type === 'variable_declaration'` only (line 654) —
  `expression_statement` is excluded before this function ever sees it.
- `extractTsJsObjectMethodUnits` (line 814) and `extractTsJsArrowFunctionUnits`/
  `extractTsJsPromptUnits`/`extractTsJsConfigUnits` all route through `tsJsVariableDeclarators`
  (line 1233), which returns `[]` for anything that isn't `variable_declarator` /
  `lexical_declaration` / `variable_declaration` (lines 1234-1240) — `expression_statement` is
  excluded here too.
- The only other reference to `expression_statement` in the file (line 1561, inside
  `getAssignmentNode`) is for Python's `assignment`/`augmented_assignment`/`annotated_assignment`
  node types — a different grammar, unrelated to this gap.

**Confirmed: genuinely unhandled, not routed anywhere.** Every function reachable from
`extractTsJsTreeUnits` was checked, not assumed from the ledger row.

**A severity detail the ledger didn't previously state:** this is not an all-or-nothing failure.
`wholeFileFallback` (line 1399) only fires when a file's ENTIRE unit list is empty (checked at the
caller, `units.length === 0`, line 1393). A file that mixes ordinarily-shaped declarations (which
produce real units) with assignment-style ones (which produce none) gets **partial, silently
incomplete coverage with no fallback net** — worse than the all-or-nothing case, because nothing
signals the gap. `retry_operation.js` is exactly this shape: its `function RetryOperation(...)`
constructor is indexed, and everything past it (9 `.prototype.*` methods) is not, with no
whole-file fallback to catch the miss.

**Grammar used for this measurement:** `languageDetector.ts:48-50` parses BOTH `javascript` and
`typescript` with `require('tree-sitter-typescript').typescript` — never
`tree-sitter-javascript`, never a `.tsx`-specific grammar. Every count below uses that same
grammar, so the node shapes match exactly what the real extractor sees.

## The `module.exports = {...}` object-literal case: confirmed real, and worse than expected

Tested directly (both via hand-built fixtures and against real matches found in the corpus below).
`module.exports = { foo() {}, bar: function() {} }` parses to `assignment_expression` with
`right: object`, containing two structurally different child shapes:

```
foo() { return 1; }        -> method_definition
bar: function() { return 2; } -> pair (value: function_expression)
```

`extractTsJsObjectMethodUnits` — the function that already extracts methods from a **const**-
declared object (`const foo = { bar() {} }`) — only matches `method_definition` (line 828,
`.filter(child => child.type === 'method_definition')`). It does not look inside a `pair`'s value
even for the const-declared case it already supports. So this measurement surfaced **two gaps**,
not one: (1) the assignment-to-object-literal case ledger #67 predicted, entirely unhandled
because `extractTsJsObjectMethodUnits` is never reached from an `expression_statement`, and
(2) a narrower, pre-existing gap in that same function — `key: function(){}`-style properties are
invisible even in the const-declared case it already handles. Both were found as real matches in
the corpus below (medusa's `use-api.js`, `use-container.js`, `use-server.js` all use
`key: function(){}`/arrow-value pairs inside a `module.exports = {...}` block).

## Blast radius, measured against real corpora (not estimated)

For each repo: every JS/TS file already present in the real built `logical_units.db` (i.e., files
RepoGuide's own indexer actually walked, respecting its file cap and ignore patterns) was
re-parsed directly with the same grammar, and every top-level `expression_statement` whose
expression is `member_expression`/`identifier = function_expression`/`arrow_function`, or
`member_expression = object` containing at least one `method_definition` or function-valued
`pair`, was checked against the real indexed units for that file (does any `function`/`method`
unit's line range cover it?).

| Repo | Commit | JS/TS files scanned | Matches found | Covered by a real unit | Fallback-only | Fully uncovered |
|---|---|---:|---:|---:|---:|---:|
| node-retry (already measured, Phase 3) | `11efd6e4e8` | 2 | 13 | 0 | 0 | 13 |
| axios | `26a8729623` | 191 | 6 | **0** | 0 | 6 |
| yarn | `4287909fa6` | 785 | 18 | **0** | 4 | 14 |
| medusa | `40a60e85b1` | 1641 | 13 | **0** | 1 | 12 |

**Coverage rate is 0% on every real repo measured, node-retry included.** The ledger's working
hypothesis — that axios and medusa, being more ESM/class-heavy, might be "mostly unaffected" — is
**corrected, not confirmed**. It is directionally right about *magnitude* (axios has 6 matches
across 191 files; node-retry has 13 across 2 files, i.e. its entire public API) but wrong about
*consequence*: every assignment-style definition found in axios, yarn, and medusa is exactly as
invisible as node-retry's. The bug's reach scales with how much of a given codebase uses the
assignment-definition style, not with repo size or "modernness," and every repo checked has at
least some of it:

- **axios**: 6 matches, all in `lib/axios.js` (`axios.all`, `axios.formToJSON`) and two helper
  files (`AxiosURLSearchParams.js`'s `prototype.append`/`prototype.toString`,
  `validator.js`'s `validators.transitional`/`validators.spelling`). Small in count, but these are
  real, load-bearing public API methods, not vendored code.
- **yarn**: 18 matches, concentrated in `packages/acceptance-tests/pkg-tests-fixtures/` (vendored
  legacy npm packages used as test fixtures — `path-parse`, `resolve`) plus one real hit each in
  `pkg-tests-specs` and `docusaurus/config/webpack/ansi-loader.js`. Most of yarn's own core
  packages are ESM/TypeScript and don't exercise this pattern; the vendored fixtures do.
  4 of the 18 landed in files that produced zero other units and fell to
  `whole_file_fallback` — technically "indexed" as one low-confidence blob, not as a citable
  function/method.
- **medusa**: 13 matches, split between `integration-tests/environment-helpers/*.js` (test
  scaffolding, several using the `module.exports = { key: fn }`-with-`pair`-values shape) and
  **real application source**: `packages/core/framework/src/mikro-orm-cli/bin.ts`'s
  `ConfigurationLoader.registerTsNode`, and `packages/core/utils/src/modules-sdk/query-context.ts`'s
  `QueryContextFn.isQueryContext` — both real `.ts` files, confirming this is not purely a
  legacy-`.js`/CommonJS phenomenon even before the ESM check below.

## ESM reachability: confirmed reachable, via a different node shape, plus two adjacent gaps found

Checked directly, not assumed. `export default { foo() {}, bar: () => 2 }` parses as
`export_statement` whose first named child is `object` directly — no `assignment_expression`
involved at all, a genuinely different tree shape from the CommonJS case. Traced against the
dispatch loop: `declaration = firstNamedChild(node)` is the `object` node; it matches none of the
four recognized types (`function_declaration`/`class_declaration`/`lexical_declaration`/
`variable_declaration`), so it also falls through and produces nothing. **Confirmed reachable in
ESM, via the same root cause (an unrecognized declaration shape at the dispatch loop) but a
different tree shape than the CommonJS assignment case** — a fix targeting only
`expression_statement` would miss this one.

**Two further, closely-related gaps surfaced while checking this, not part of #67's original
scope but found by the same method:**

- `export default function() {...}` (anonymous default-exported function) parses to
  `export_statement` > `function_expression` — **not** `function_declaration`. The dispatch
  loop's `declaration.type === 'function_declaration'` check does not match it, so it is also
  invisible. (A **named** default export, `export default function foo() {...}`, correctly
  parses as `function_declaration` and is already handled.)
- `export default class {}` (anonymous default-exported class) parses to `export_statement` >
  `class` — not `class_declaration`. Same gap, same cause, class version.

These were not measured for blast radius in this pass (out of the prompt's explicit scope) but are
recorded here so a future fix pass doesn't have to rediscover them.

## Fix design sketch (not implemented)

**1. Core case — assignment-to-function** (`exports.x = function`/`X.prototype.y = function`,
covers 100% of node-retry's gap and all 6 of axios's matches):
add a branch to `extractTsJsTreeUnits`'s dispatch loop, after the existing
`lexical_declaration`/`variable_declaration` branch:
```
if (declaration.type === 'expression_statement') {
    const assignment = firstNamedChild(declaration); // assignment_expression, if present
    if (assignment?.type === 'assignment_expression') {
        const left = assignment.childForFieldName('left');
        const right = assignment.childForFieldName('right');
        if (left && right && (left.type === 'member_expression' || left.type === 'identifier')) {
            if (isFunctionLike(right)) {
                units.push(...buildTsJsFunctionAndBranchUnits(filePath, content, language, role,
                    node, right, parseStatus,
                    { symbol: nameFromAssignmentTarget(left, content), isExported: exported, forceMethod: left.type === 'member_expression' }));
            }
            // object case, below
        }
    }
    continue;
}
```
Needs one new small helper, `nameFromAssignmentTarget`, to turn a `member_expression` LHS into a
`{ className, symbol }` pair (`RetryOperation.prototype.retry` -> `{className: 'RetryOperation',
symbol: 'retry'}`, stripping `.prototype.`; `exports.operation` -> `{symbol: 'operation'}`) or a
bare `identifier` LHS into `{ symbol: name }` directly.

**2. Object-literal case** (`module.exports = { ... }`, both `method_definition` and function-
valued `pair` children — covers the medusa/yarn matches and the pre-existing const-object gap
found above): extract the inner filter+build logic currently inlined in
`extractTsJsObjectMethodUnits` (lines 822-833) into a shared helper,
`buildObjectMethodUnits(filePath, content, language, role, objectNode, objectName, parseStatus,
isExported)`, widened to match `method_definition` OR a `pair` whose value is function-like. Call
it from both the existing const-declared-object path (`extractTsJsObjectMethodUnits`, unchanged
behavior otherwise) and the new `right.type === 'object'` branch above. This is the "reuse rather
than duplicate" the prompt asked for, and it fixes the `pair`-value gap for the const case too as
a side effect, not a separate task.

**3. ESM `export default { ... }` case:** same `buildObjectMethodUnits` helper, called from a new
branch recognizing `declaration.type === 'object'` directly (no `expression_statement` involved).

**4. Anonymous default-export function/class** (found adjacent, smaller, separable): two narrow
additions — `declaration.type === 'function_expression'` under an `export_statement` needs a
synthesized symbol (e.g. `'default'`) since there's no name node to read; same for
`declaration.type === 'class'`. Independent of 1-3 and can ship separately.

**Collision/dedup check (`sortAndDedupeUnits`, line 1756):** dedupes purely by `unit.id`
(`filePath::symbol::type::startLine`, per `logicalUnitTypes.ts`). Traced: a given top-level node
has exactly one `node.type`, so it can only ever be routed into one branch of the dispatch
`if`-chain — no top-level node can be double-processed by both the existing branches and the new
one. Two units from genuinely different top-level nodes always differ in `startLine`, so no
identical-id collision is possible. **No dedup risk identified** for any of the four additions
above.

## Componentized time estimate

- **Core case (1) alone** — the assignment-to-function branch, `nameFromAssignmentTarget` helper,
  tests against node-retry + axios (re-parse both, confirm the 13 + 6 previously-missing matches
  now produce units, confirm zero regressions in the ~430 existing JS/TS units across those two
  repos' `logical_units.db`): **~1-1.5 days**. This alone closes 100% of node-retry's gap and all
  of axios's matches — the highest-value, narrowest slice.
- **Object-literal case (2)**, including the `buildObjectMethodUnits` extraction/refactor and
  widening to `pair` values: **~0.5 day**.
- **ESM `export default {...}` case (3)**, reusing (2)'s helper: **~0.25 day**.
- **Anonymous default-export function/class (4)**, found adjacent, independently shippable:
  **~0.25-0.5 day**.
- **Tests**: new fixtures for all five shapes (assignment-to-function, assignment-to-object with
  both child shapes, ESM default-object, anonymous default function, anonymous default class)
  plus one combined-forms regression fixture to exercise dedup: **~0.5-1 day**, following the
  extractor's existing real-snippet fixture style (`src/test/logicalUnitExtractor.test.ts`).
- **Full corpus re-validation**: re-run this same measurement script's logic against node-retry,
  axios, yarn, and medusa post-fix, confirming all previously-uncovered matches now resolve to a
  real unit and the ~2,500+ pre-existing JS/TS units across those four repos are unchanged:
  **~0.5 day**.

**Total: ~1-1.5 days for the minimal core fix (1) alone (closes node-retry entirely, closes
axios's 6 matches); ~2.5-3.5 days for the complete fix covering CommonJS, ESM, and the two
adjacent anonymous-export gaps, tested and corpus-validated.**

## Cleanup

The one-off measurement script used for the blast-radius counts was removed after this doc
captured its output; no fresh clones were made for this task (axios/yarn/medusa were already
present in `eval_repos/` from earlier work in this engagement, at the commits shown above).

## Cross-references

- `docs/ISSUE_LEDGER.md` #67 — updated with this corrected/widened scope.
- `docs/engineering-log/PHASE3_VALIDATION_2026-09-16.md` — where #67 was originally found, via
  node-retry's Phase 3 held-out measurement.
