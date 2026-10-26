# Prompt for Claude Code: scope ledger #67 (CommonJS assignment-style definitions missing from the index)

Copy-paste this into Claude Code inside the RepoGuide repo. This is a scoping investigation, not a
fix — the priority order says fix #67 only after its blast radius is measured. A likely root cause
has already been located by reading source directly; this task is to confirm it, measure how far it
reaches across real repos, and propose (not implement) a fix design with an honest cost estimate.

## The located mechanism — confirm this first, don't re-derive it from scratch

`src/indexing/logicalUnitExtractor.ts`, `extractTsJsTreeUnits` (lines 553-600). The top-level dispatch
loop (lines 571-594) only produces a function/method/class unit for four node shapes: `export_statement`,
`function_declaration`, `class_declaration`, and `lexical_declaration`/`variable_declaration`. A
top-level `expression_statement` — which is what `exports.operation = function(...) {...}` and
`RetryOperation.prototype.retry = function(...) {...}` parse to (`expression_statement` →
`assignment_expression`, left a `member_expression`, right a `function_expression`) — matches none of
those four branches and produces nothing. It is also not caught by `extractTsJsConstantBlocks` (line
644), which only collects `lexical_declaration`/`variable_declaration` nodes, never `expression_statement`.

**Confirm this by direct inspection**, not by re-reading the ledger row: trace what happens to a
top-level `expression_statement` node in `extractTsJsTreeUnits`'s loop and confirm it is genuinely
unhandled by every branch, not routed anywhere else in the file.

## A second pattern this predicts but ledger #67 doesn't yet name — check it

`extractTsJsObjectMethodUnits` (line 814) extracts method-shorthand functions from an object literal,
but only when that object is the initializer of a `variable_declarator` (i.e. `const foo = { bar() {}
}`). It does not look inside the right-hand side of an assignment. That means `module.exports = {
foo() {...}, bar() {...} }` — a single object-literal export with method shorthand, arguably more
common in real CommonJS code than the two forms ledger #67 already documents — should be equally
invisible to the index, by the same missing-`expression_statement`-handling root cause. **Test this
directly** against a real file using this pattern (write a small fixture if none of the existing
corpus has one) — confirm or refute it before assuming it's real.

## Part 1: confirm scope precisely

Test against files actually containing these patterns, not synthetic examples alone:

1. Re-index `eval_repos` copies (or fresh clones) of **axios**, **yarn**, and **medusa** — already used
   elsewhere in this engagement. For each, count: (a) how many top-level `expression_statement` nodes
   exist whose expression is an assignment (`member_expression = function_expression`, `identifier =
   function_expression`, or `member_expression = object` with method shorthand), and (b) of those, how
   many actually produced a logical unit in the built index. Report the ratio per repo, not just a
   yes/no.
2. If axios and medusa come back mostly unaffected (as ledger #67 hypothesized, since they're more
   ESM/class-heavy), say so plainly with the actual counts — don't assume the hypothesis was right
   just because it's not node-retry. If they turn out to have real assignment-style definitions too
   (a CommonJS interop shim, a `module.exports =` block, a vendored dependency), report that as a
   correction to the ledger's working assumption.
3. Confirm whether this is CommonJS-specific or also reachable in ESM syntax (e.g., can a
   `export default { foo() {} }` object literal hit the same gap via a different node shape? Check,
   don't assume it's JS-only just because the discovering case was CommonJS).

## Part 2: propose a fix design (do not implement it in this pass)

Sketch what handling top-level `expression_statement` nodes in `extractTsJsTreeUnits`'s dispatch loop
would need to cover:
- `member_expression = function_expression` / `identifier = function_expression` (the `exports.x =
  function` / `Foo.prototype.y = function` forms) → should produce a `function`/`method` unit the
  same way `function_declaration` does today.
- `member_expression = object` where the object has method-shorthand or function-valued properties
  (the `module.exports = { ... }` form) → should produce `method` units the same way
  `extractTsJsObjectMethodUnits` does for a `const`-declared object today, reusing that function's
  logic rather than duplicating it if the shapes are close enough.
- Confirm this doesn't collide with `extractTsJsConstantBlocks` or create duplicate units for the same
  source range — trace how `sortAndDedupeUnits` (line 1756) would interact with a new branch here.
- Give a componentized time estimate the way `PHASE3_SCOPING_2026-09-16_BOOLEAN_EVALUATOR_PREREQS.md`
  did for Phase 3 — don't just say "small" or "large."

## Part 3: report format

A new dated doc in `docs/engineering-log/` (e.g. `LEDGER67_SCOPING_2026-09-16.md`) with: the confirmed
mechanism (citing exact lines), the `module.exports = {...}` finding confirmed or refuted, per-repo
blast-radius counts for axios/yarn/medusa, the ESM-reachability question answered, the fix design
sketch, and the componentized estimate. Update ledger #67 itself with the corrected/widened scope and
a link to the new doc — but do not write or wire any fix code in this pass.

## Definition of Done (per `CLAUDE.md`)

1. The root-cause mechanism is confirmed against current source (not assumed from this prompt).
2. Blast radius is measured with real counts on axios, yarn, and medusa — not estimated or assumed.
3. The `module.exports = {...}` object-literal gap is explicitly tested and reported either way.
4. A fix design and componentized estimate exist, but no evaluator/extractor code is modified.
5. `docs/ISSUE_LEDGER.md` #67 is updated with the corrected scope and a link to the new scoping doc.
6. No scratch files outside `test/`/`scripts/`; any fresh clones used for measurement are cleaned up.
