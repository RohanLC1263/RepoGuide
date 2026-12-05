# T-017: Replace the unsupported `node-tree-sitter@0.0.1` with the official tree-sitter binding

- **Phase:** Release 0, step R0-1 (T-016 finding F-05, a Blocker). Independent of the Release 0 scope decision: needed in every version of the plan.
- **Goal metric:** zero dependency on `node-tree-sitter`; every existing extraction test still passes; unit counts and extracted facts on the benchmark repos are unchanged. Answers the question: can the parser layer be moved to a maintained package without changing what the index contains?
- **Why:** `package.json` pins `node-tree-sitter ^0.0.1`; `package-lock.json` marks it `deprecated: "Package no longer supported"` with an install script and native code. The whole index depends on it (90 files in `src/` import it; `src/indexing/treeSitterParse.ts` is the main entry). Everything the product claims rests on this parser.
- **Recommended model:** Opus or Sonnet in a fresh session.

## Scope
1. **Investigate first (read-only), and report before changing anything:**
   - What `node-tree-sitter@0.0.1` actually is (registry metadata, tarball contents, repository, publisher, install script, native code). Say what you verified and what you could not.
   - Every place it is imported (`git grep`), and which imports are type-only (`Parser.SyntaxNode` and similar) versus runtime (`new Parser()`, `setLanguage`, `parse`).
   - How the grammar packages (`tree-sitter-typescript`, `-python`, `-java`, `-go`, `-rust`, `-cpp`, `-c-sharp`, versions in `package.json`) declare their peer dependency on `tree-sitter`, and which official `tree-sitter` version range satisfies all of them.
   - Whether the official `tree-sitter` package ships prebuilt binaries for Windows x64, macOS (arm64, x64) and Linux x64 for the Node and Electron versions VS Code uses, or needs a compiler on the user's machine. Check the official repository and registry page, cite links.
   - The shape differences you must handle (for example the C# grammar export, the `?? require(...)` fallbacks in `src/indexing/languageDetector.ts`).
2. **Decision gate.** Choose between (a) the official native `tree-sitter` package and (b) `web-tree-sitter` (WebAssembly, no native build, grammars as `.wasm`). Prefer (a) if prebuilt binaries cover the three platforms above with no compiler; choose (b) if they do not, or if the grammar packages cannot all resolve to one version. State the decision and the evidence in the report. If (b), note the cost (async initialisation, `.wasm` grammar files in the extension package) and stop to ask the owner before doing the larger change.
3. **Implement (a)** (or (b) if the owner approves): replace the dependency in `package.json` and the lockfile, change imports in the 90 files (keep a thin local wrapper if it reduces churn), keep behaviour identical. Remove `node-tree-sitter` completely (`git grep node-tree-sitter` must return nothing outside archived docs and the ledger). Update `.vscodeignore`/packaging notes if they mention the old package.
4. **Languages:** TS/JS and Python are the Release 0 priority; Java is tier 1 later. The C, C++, C#, Go and Rust providers must still compile and their existing tests must not get worse; if one grammar cannot load, record it and gate it, do not delete it.

## Not in scope
Anything else in `package.json` (`vectordb`, the BM25 libraries, `node-fetch`, `pdf-parse`): note observations in the report only. No behaviour changes, no refactors beyond import changes, no new features, no model runs.

## Verification (the point of the task)
Before changing code, record a baseline; after, compare:
- `npm run compile && npm run lint` pass; `npm run test:unit` and every `test:*` suite that loads a grammar (`scripts/run-tests.js` runs these in separate processes) give the same pass/fail as before. List each suite with before and after counts.
- **Equality check:** index the three frozen benchmark repos (and this repo) with the old and the new parser and compare per file: number of logical units, number of facts per fact type, and a hash of the sorted unit identifiers. Report the denominators and any difference, with the exact files that differ. Zero differences is the pass bar; any difference must be explained (parser version behaviour) and approved by the owner before it is accepted.
- Install from a clean clone (`npm ci`) on this machine and confirm no compiler step fails; record the install time.

## Definition of Done
The `CLAUDE.md` checklist, stated item by item: tests pass; the code path is reached from `src/extension.ts` and `src/mcp/mcpServer.ts` (show that both load the new parser); no orphaned imports; no scratch artifacts left (put comparison scripts under `scripts/` with a clear name or delete them); docs updated (`docs/ARCHITECTURE_AS_BUILT.md` mentions of the parser, `CHANGELOG.md`); `docs/ISSUE_LEDGER.md` updated (add the row for this issue and mark #118 or the matching T-016 row as fixed if applicable). Report at `docs/tasks/T-017-replace-tree-sitter-package.report.md` with commits, results with denominators, deviations, and what is uncommitted. Append one line to `docs/BUILD_LOG.md`. Commit with explicit paths only, never `git add -A`, never push; use `git --no-optional-locks` for read-only git and check for a stale `.git/index.lock`. Subject: `fix: replace node-tree-sitter with official tree-sitter (T-017)`.
