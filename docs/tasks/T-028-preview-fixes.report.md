# T-028 report: briefing values in object literals, and npm audit triage

**Date:** 2026-12-29. **Result:** the demo's own edit is now reported (`module.exports.CLOSE_TIMEOUT changed from 30000 to 10000`), 11 of 11 pre-registered cases pass (6 of 11 before), and the T-020 numbers did not move (430/438, 69/69). `npm audit` went from 49 affected packages to 25, production from 18 to 2, critical from 3 to 0. Fresh clone to first briefing: 62.7 s. Everything is [verified-live] unless marked.

## 1. Part 1: the missed value (#163)

**Before** (`ws` at `3a8b9b9`, `CLOSE_TIMEOUT` 30000 to 10000 in `lib/constants.js`):

```text
Changes from 3a8b9b9 to now, no uncommitted work · 14:11
0 areas changed · 0 functions or classes · 0 values · 0 callers to look at

No changes.
```

**After:**

```text
Changes from 3a8b9b9 to now, including uncommitted work · 14:14
1 area changed · 0 functions or classes · 1 value · 0 callers to look at

▸ lib
  • module.exports.CLOSE_TIMEOUT changed from 30000 to 10000 (lib/constants.js:10) (uncommitted)
    imported by 14 files: lib/buffer-util.js, lib/event-target.js, lib/permessage-deflate.js, lib/receiver.js, lib/sender.js, …
```

**Cause** [source, lines as of `5adfb6ef`]:
- `src/changes/unitModel.ts:358-365` named the property correctly, then dropped it through `owner(line)?.values.push`, because no unit covers the line.
- `src/indexing/logicalUnitExtractor.ts:190` makes a unit for `exports.X = ...` but not for a bare `module.exports = {...}`.
- `src/changes/briefingBuilder.ts:353-357` compared facts only inside changed units.
- `unitModel.ts:263`: for `export default {...}`, `ownerPath` returned no name either.
- The stored fact extractor (`factExtractor.ts`) is not involved.

**Fix:** literal properties of `module.exports`, `exports.X` and `export default` objects that no unit covers are kept per file (`ParsedFile.exportedValues`) and compared per file. No unit is created, so #135 stays open. The Python path is excluded by a language check. "Literal" is the rule the briefing already used for other values, so `null` and arithmetic such as `30 * 1000` count too.

### The 10 new cases (pre-registered in `5adfb6ef`, before the fix)

| Case | What | Before | After |
|---|---|---|---|
| R | the reproduction | fail | pass |
| C1 | `module.exports`, string | fail | pass |
| C2 | `export default`, boolean | fail | pass |
| C3 | `const X = {}`, number | pass (predicted) | pass |
| C4 | nested object after a method | fail | pass |
| C5 | TypeScript, nested, `as const` | fail | pass |
| C6-C8 | 3 unchanged-value controls | pass | pass |
| C9-C10 | 2 non-literal values | pass | pass |
| **Total** | | **6/11** | **11/11** (10/10 new) |

C4 and C5 use small files written for the test; the others are edits to real files in `ws` and `axios`.

### Regression, both builds run today

| Measure | Bar | Old build | New build |
|---|---|---|---|
| S4 units mapped | 430/438 or better | 430/438 (98.2%) | 430/438 (98.2%) |
| S4 facts of every kind | report changes | 808 | 808, all identical |
| Simulated sessions: edits found | 69/69 | 69/69 | 69/69 |
| False edits, wrong uncommitted marks | 0, 0 | 0, 0 | 0, 0 |
| T-026 `changed` claims (94) | nothing moves | 32 confirmed, 0/23 false ones | the same, 0 verdicts differ from the old build or the committed run |
| T-025 MCP tests | nothing moves | see below | 18/18 in the full lane |

S4 is tuned-on (T-020), and it contains no changed value inside an exported object literal. So it shows that nothing broke, not that the fix is accurate; the 10 new cases are the evidence for that.

**T-025 tests:** one alias test fails at random because it compares a `timingMs` stopwatch (already ledger #169). Repeated runs of the two suites: 6 of 16 failed on the new build, 11 of 16 on the old one.

## 2. Part 2: npm audit (#168)

| | Critical | High | Moderate | Low | Total |
|---|---|---|---|---|---|
| Before, production / development | 2 / 1 | 9 / 7 | 7 / 22 | 0 / 1 | 18 / 31 |
| After, production / development | 0 / 0 | 1 / 2 | 1 / 20 | 0 / 1 | 2 / 23 |

Full classification: `docs/SECURITY_NOTES.md`. Only `package-lock.json` changed; no major bump, and `tree-sitter`, the grammars, `vectordb` and the MCP SDK did not move. No fix had to be reverted for breaking something.

**For the owner:** the one high production item, `@modelcontextprotocol/sdk` 1.29.0, has a non-major fix (1.32.0). It was held because the task forbids upgrading the SDK. Its 6 advisories concern HTTP, OAuth and task features that RepoGuide's stdio server does not import [source].

## 3. Fresh clone

From a local clone of `a62e8b66`, because GitHub does not have these commits. `npm ci` ran with a warm cache; T-027 measured 120 s and, with an empty cache, 366 s.

| Clone | `npm ci` | Compile | Clone `ws` | Index | First briefing | Total |
|---|---|---|---|---|---|---|
| 9.7 s | 17.7 s | 12.6 s | 3.3 s | 15.6 s | 3.6 s | **62.7 s** |

## 4. Deviations and findings

- `npm audit fix` was replaced by a named `npm update`, because it would have moved the MCP SDK.
- An update of `typescript-eslint` inside its range was tried and left out: it pulls `minimatch` 10 to 11.
- `requests` (9 of the 94 claims) was cloned from its public GitHub repository, as there was no local clone.
- `docs/demo/MCP_TRANSCRIPT.md` was not re-recorded: its `get_changes` answer is byte-identical on both builds (28 facts). The README and demo briefing come from a real run, with the two edits applied by script rather than by Claude Code.
- `scripts/test-mcp.mjs`: the three steps that need no model finished; I stopped the last one, a local-model chat question, after several minutes. It has no result.
- **Found, not fixed:** when the only edit in a file is one the briefing cannot describe, such as `Buffer.alloc(0)` to `Buffer.alloc(1)` in `module.exports` (case C9), the briefing still leaves the file out and prints `No changes.` That is untrue. Naming the file without a value would be the honest output.

## 5. Definition of Done

1. **Tests pass:** yes. Compile clean, lint 0 errors (946 warnings, unchanged), node 1251/1251, mocha 16 + 14, jest 203/203, Extension Host 8/8. Compile, lint, node, mocha and jest were run again on a clean install of the new lockfile. 3 tests added.
2. **Real entry point:** yes. `npm run changes` (`changesCli.ts`) and MCP `get_changes` / `check_claims` (`mcpServer.ts`) all go through `buildBriefing`.
3. **No orphans:** yes. Nothing was superseded.
4. **Scratch cleaned:** yes in the repository. Clones and outputs are in the session's temp folder.
5. **Docs updated:** README, demo script, `ARCHITECTURE_AS_BUILT.md`, `CHANGELOG.md`, `SECURITY_NOTES.md`. `RESULTS.md` unchanged, as no committed number changed.
6. **Ledger:** #163 fixed, #135 annotated, #168 partial. The finding above has no row, because the task asks for it in this report only.

## 6. Commits (not pushed)

- `4904bfb6` task file and index row
- `5adfb6ef` pre-registration and case runner
- `e9a6b52a` the fix, tests and docs
- `a62e8b66` audit fixes and security notes
- this report, the build log line and the index row

Left uncommitted, not from this task: `scripts/repro_knowledge_hotspots_hang.js`, `scripts/repro_orchestrator_state_rollback.js`, `scripts/token-spike/results/runs.jsonl`.
