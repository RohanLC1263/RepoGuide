# T-028 pre-registration: changed values inside exported JS/TS object literals

Committed before the fix (ledger #163). Runner: `scripts/briefing-eval/object_literal_cases.js`, which drives the real CLI (`out/changes/changesCli.js <clone> --base HEAD --json`). None of the 10 new cases had been run on any build when this file was committed.

## 1. Reproduction (case R)

`ws` at `3a8b9b9eda836eeaf96149b123d6fae52eec4bb0`, `lib/constants.js:10`, `CLOSE_TIMEOUT: 30000` to `10000`, uncommitted. Before the fix the CLI prints `0 areas changed · 0 functions or classes · 0 values` and `No changes.`

Cause, read in the code: `src/changes/unitModel.ts:358-365` names the property `module.exports.CLOSE_TIMEOUT`, then drops it through `owner(line)?.values.push`, because no briefing unit covers the line. `extractTopLevelDeclarations` (`src/indexing/logicalUnitExtractor.ts:190`) makes units for `exports.X = ...` but not for a bare `module.exports = {...}`. `src/changes/briefingBuilder.ts:353-357` compares facts only inside changed units. For `export default {...}`, `ownerPath` (`unitModel.ts:263`) also returns no name.

## 2. The 10 new cases

A case passes only if the list of `value_changed` facts is exactly the expected one: name, before, after, line, file, marked uncommitted. Bases: `ws` as above; `axios` at `e9c14fc86c19d0ae803f6b4f0cb318e6c94b1787`. "Seeded" means the file is written and committed in the throwaway clone first.

| # | Repo, file | Shape | Edit | Expected `value_changed` |
|---|---|---|---|---|
| C1 | ws `lib/constants.js` | `module.exports = {}`, string | `GUID` first character | `module.exports.GUID`, line 12 |
| C2 | axios `lib/defaults/transitional.js` | `export default {}`, boolean | `clarifyTimeoutError` false to true | `default.clarifyTimeoutError`, line 6 |
| C3 | axios `lib/helpers/HttpStatusCode.js` | `const X = {}`, number | `Ok` 200 to 299 | `HttpStatusCode.Ok`, line 6 |
| C4 | ws `lib/codec.js` (seeded) | nested object after a multi-line method | `maxPayload` 1048576 to 65536 | `module.exports.limits.maxPayload`, line 9 |
| C5 | axios `lib/retry.ts` (seeded) | TypeScript, nested, `export default {} as const` | `baseMs` 250 to 500 | `default.backoff.baseMs`, line 4 |
| C6 | ws `lib/constants.js` | control: property moved, comment added | no value changes | none |
| C7 | axios `lib/defaults/transitional.js` | control: spacing and a trailing comment | no value changes | none |
| C8 | axios `lib/platform/node/index.js` | control: a function in the same file changes | exported literals unchanged | none |
| C9 | ws `lib/constants.js` | non-literal | `Buffer.alloc(0)` to `Buffer.alloc(1)` | none |
| C10 | axios `lib/defaults/transitional.js` | literal becomes an expression | `true` to `process.env...` | none |

C3 is expected to pass before the fix as well: a named `const` object already has a unit. The count before the fix is reported for that reason.

**Bar:** R passes and 10 of 10 pass. A failure is reported; the cases are not edited to fit.

## 3. Regression bars

- T-020 S4 set, same ranges, ground truth and scorer: units mapped **430 of 438 or better**.
- 5 simulated terminal-agent sessions, same script: **69 of 69** edits found, **0** false edits, 0 wrong uncommitted marks.
- T-026 S5 `changed` claims and the T-025 envelope tests: nothing moves.
- Old and new numbers are both reported, including any new `value_changed` facts on the S4 ranges.

## 4. Limits of the fix, fixed in advance

JS/TS only. No change to Python, other languages, existing fact kinds, or the unit definition: no new unit is created for `module.exports` (#135 stays open). A literal is what the briefing already treats as one for other values. Added or removed properties, and non-literal values, are not reported.
