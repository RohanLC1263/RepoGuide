# T-017 report: replace `node-tree-sitter@0.0.1` with the official tree-sitter binding

**Date:** 2026-12-05. **Result:** done. The parser is the official `tree-sitter@0.21.1`, installed under the npm alias `tree-sitter-runtime`. On 10 repositories (4,815 files) the index is identical before and after: zero differences per file. Commit `e71fac08` (code and docs), plus this report's docs commit.

Labels: [verified-live] = measured in this session. [source] = read in code or package files. [ledger] = prior claim, not re-measured. Unknown = not established.

## 1. Investigation (before any change)

### What `node-tree-sitter@0.0.1` is

- **Registry** [verified-live, `npm view node-tree-sitter`]:
  - The only version ever published is 0.0.1, on 2024-06-16.
  - The single maintainer is `arashrun <arashrun@qq.com>`.
  - The repository is `git+http://gitee.com/arashrun/node-tree-sitter.git`.
  - npm marks it "Package no longer supported. Contact Support".
  - Install script `node-gyp-build`; dependencies `node-addon-api`, `node-gyp-build`.
- **Tarball contents** [verified-live]:
  - I downloaded it with `npm pack` (sha512 matches the lockfile's `9S/Y7JEHG8…`) and diffed it against the official `tree-sitter` 0.21.0, 0.21.1 and 0.22.1 tarballs.
  - Ignoring line endings, it is **identical to official `tree-sitter@0.21.1`**: `index.js`, `binding.gyp`, all of `src/*.cc`, the vendored tree-sitter core (`TREE_SITTER_LANGUAGE_VERSION 14`) and `tree-sitter.d.ts`.
  - Only `package.json` (name, version, repository, contributor) and `README.md` differ.
  - The README (in Chinese) says the upstream prebuilds would not load on Ubuntu 20, so the author compiled their own and swapped it in.
- **Native binaries** [verified-live, byte comparison against official 0.21.1]:
  - `win32-x64`, `darwin-x64` and `darwin-arm64` are identical to upstream.
  - `linux-x64` **differs**: it was rebuilt by the republisher, and its provenance cannot be checked.
- **Not verified:** who `arashrun` is; why npm deprecated the package (the wording is npm's standard takedown text, [ledger] #115); what the replaced linux-x64 binary contains.

### Where it was imported [verified-live, `git grep`]

- 94 files under `src/` mentioned it:
  - **90** with `import Parser = require('node-tree-sitter');`
  - the type shim `src/types/node-tree-sitter.d.ts`
  - comments in `conditionAstTypes.ts` and `languageDetector.ts`
  - `src/indexing/pageRankGraphBuilder.js`, a stale tracked compiled file (§4)
- **Runtime versus type-only use** [verified-live, the compiled `out/*.js` keeps a `require` only for value uses]:
  - **12** files use `Parser` at runtime (`new Parser()`, `setLanguage`): `logicalUnitExtractor`, `factExtractor`, `astChunker`, `pageRankGraphBuilder`, `symbolExtractor`, `comprehension/staticAnalyzer`, and the six semantic providers (cpp, csharp, go, java, python, rust).
  - The other **78** use only types (`Parser.SyntaxNode`, `Parser.Tree` and similar), and TypeScript drops those imports from the compiled JavaScript.
- **Entry points:** `src/indexing/treeSitterParse.ts` (`parseSourceSafely`) is the shared parse helper.

### Grammar peer dependencies [verified-live, installed `package.json` files and `npm view`]

| Grammar (installed) | peerDependencies `tree-sitter` | Optional |
|---|---|---|
| c-sharp 0.23.1, cpp 0.23.4, go 0.23.4, java 0.23.5, javascript 0.23.1 | `^0.21.1` | yes |
| typescript 0.23.2 | `^0.21.0` | yes |
| python 0.23.6, rust 0.23.3, c 0.23.6 (pulled in by cpp) | `^0.22.1` | yes |

- **No version satisfies all of them**: `^0.21.x` and `^0.22.1` do not overlap.
- I tried it in a scratch project with the pinned grammars:
  - with `tree-sitter@0.21.1`, npm fails with ERESOLVE, citing python;
  - with `tree-sitter@0.22.4`, npm fails with ERESOLVE, citing c-sharp.
- The latest grammar versions do not help (cpp, java and typescript are still `^0.21.x`; c `^0.22.4`; python, go, javascript and c-sharp `^0.25.0`).
- The old setup only installed because the package's different name meant npm never saw a `tree-sitter` to check.

### Prebuilt binaries [verified-live, official tarballs; registry https://www.npmjs.com/package/tree-sitter, repository https://github.com/tree-sitter/node-tree-sitter]

- **0.21.1** ships N-API prebuilds (`prebuildify --napi`) for darwin-arm64, darwin-x64, linux-x64 and win32-x64.
- **0.22.1 and 0.22.4** add linux-arm64 and win32-arm64.
- **0.25.0** ships **no** prebuilds, so it would need a compiler on install. 0.25.1 has six.
- N-API binaries are ABI-stable across Node and Electron versions, so no rebuild is needed for VS Code's Electron.
- No compiler is needed for any of the three required platforms on 0.21.1.

### Shape differences [source]

- None between the old package and 0.21.1, since they are the same source.
- **C# grammar:** `require('tree-sitter-c-sharp')` returns the module object itself, and `languageDetector.ts` already passes the whole module. Unchanged.
- **`?? require(...)` fallbacks** in `getTreeSitterLanguage` (python, java, go, rust, cpp): unchanged, and still needed for the same reason.
- **32 KB string-buffer limit:** the old binding's string-input parse path has one, and `parseSourceSafely` passes `bufferSize`. Same binding, so the limit and the workaround still apply.

## 2. Decision gate

- **Strict reading of the gate:** the grammar packages cannot all resolve to one `tree-sitter` version, which points to (b), WebAssembly.
- **Prebuilds:** they cover all three platforms with no compiler, which points to (a), native.
- **Your choice:** asked during the session, you picked **(a), the official native package at 0.21.1 under an npm alias** (`"tree-sitter-runtime": "npm:tree-sitter@0.21.1"`).
- **Why:**
  - It is the official publisher and tarball, with integrity `sha512-7dxoA6kY…` in the lockfile.
  - It is exactly the code that already ran, so zero index differences were expected.
  - It changes only the one dependency line in `package.json`.
- **Trade-off:** it keeps the peer-check bypass that the old name gave by accident, now with an auditable source. Moving to 0.22+ is recorded as ledger #121.

## 3. Implementation

- **`package.json`:** only change is removing `"node-tree-sitter": "^0.0.1"` and adding `"tree-sitter-runtime": "npm:tree-sitter@0.21.1"`. Nothing else in `package.json` changed.
- **`package-lock.json`:**
  - The `node-tree-sitter` entry is removed and `node_modules/tree-sitter-runtime` (name `tree-sitter`, 0.21.1, registry tarball) is added.
  - npm also synced the lockfile's root `version` from the stale `0.0.1` to `0.1.0`, which is what `package.json` already says.
- **`src/indexing/treeSitter.ts` (new):** the single import point (`import Parser = require('tree-sitter-runtime'); export = Parser;`). Its comment explains the alias.
- **`src/types/tree-sitter-runtime.d.ts`:** replaces `src/types/node-tree-sitter.d.ts`. It maps the alias onto the package's own `declare module "tree-sitter"` declarations.
- **90 files:** each import line now requires the wrapper by relative path. No other line in those files changed.
- **Comments:** updated in `treeSitterParse.ts`, `languageDetector.ts` and `conditionAstTypes.ts`.
- **Removed:**
  - `src/indexing/pageRankGraphBuilder.js`, a tracked compiled file from the 2026-05 baseline that required the old package. It is never compiled (no `allowJs`) and never loaded (jest resolves `.ts` first), and it carried 36 of the lint warnings.
  - Untracked `out/query/branchBypass/` and `out/test/query/branchBypass/`, stale build output of deleted sources that required the old package and would have been packaged.
- **`.vscodeignore`:** only mentions "native tree-sitter addons" generically, so no change was needed.
- **`git grep node-tree-sitter` over `src/`, `scripts/`, `package.json`, `package-lock.json`, `tsconfig*.json`, `jest.config.js` and `.vscodeignore`:** nothing. Remaining matches are history: CHANGELOG entry, ledger, design review, task files and reports, build log, STATUS and the engineering log (see Deviations).

## 4. Verification

### Tests, before and after [verified-live]

| Suite | Before | After |
|---|---|---|
| `npm run compile` | pass | pass |
| `npm run lint` | 0 errors, 986 warnings | 0 errors, 950 warnings (the 36 removed were all in the deleted stale `.js`) |
| `test:node` (136 files) | 1130/1130 | 1130/1130 |
| `test:mocha-tdd` (6 files) | 16/16 | 16/16 |
| `test:mocha-bdd` (5 files) | 14/14 | 14/14 |
| `test:jest` (38 suites: 32 batched, 6 isolated, including every semantic provider) | 203/203 | 203/203 |
| `test:edh` (real VS Code 1.149.0, Electron) | not run before | run 1: 7/8, run 2: 8/8 |

- **`test:edh` failure on run 1:** a 20 s timeout on a real Ollama embeddings request while the model was cold. The test is not parser-related, and it passed on the immediate re-run (14.4 s). Recorded as ledger #123.
- **`test:edh` overall:** "contributed RepoGuide commands activate and execute" passed in both runs.

### Equality check: the pass bar [verified-live]

- **Script:** `scripts/compare_parser_equality.js` (committed) records, per git-tracked file with a detected language:
  - the logical-unit count (`extractLogicalUnitsFromFile`, the indexManager path);
  - fact counts per fact type (`extractFacts`);
  - sha256 of the sorted unit ids;
  - sha256 of the full units and of the full facts;
  - sha256 of the raw tree-sitter S-expression, which covers the semantic providers, graphs and chunker.
- **Repos:**
  - The three frozen benchmark repos, cloned at the pinned SHAs: diskcache `ebfa37cd`, ws `b54ca101`, agenda `c5e89738`.
  - This repo, frozen as a local clone at `1e068115`, so the import edits themselves could not show up as differences.
  - Six test corpora covering the other grammars: gin (Go), ripgrep (Rust), cpp-httplib and leveldb (C/C++), Newtonsoft.Json (C#), junit5 (Java).
- **Run 1, the true before/after:**
  - Before: the old package and the pre-change code. A second before snapshot was identical, so the measurement is deterministic.
  - After: the new package through the wrapper.
  - **Zero differences.**
  - In both runs, 139 large files could not be tree-hashed: the script first called `parse()` without production's `bufferSize`, and both builds failed identically on those files.
- **Run 2, after fixing the script's `bufferSize`:**
  - The same compiled extractors, with `tree-sitter-runtime` resolved to the old package (the registry tarball, through a `node -r` resolve hook) and then to the new one.
  - **Zero differences**, with **0 parse errors on all 4,225 grammar files**.

| Repo | Files | With grammar | Units | Facts | Differing files |
|---|---|---|---|---|---|
| python-diskcache | 39 | 36 | 715 | 10,077 | 0 |
| ws | 47 | 39 | 235 | 5,233 | 0 |
| agenda | 180 | 143 | 847 | 22,160 | 0 |
| RepoGuide @ 1e068115 | 1,159 | 917 | 7,230 | 152,970 | 0 |
| gin | 120 | 99 | 1,648 | 10,138 | 0 |
| ripgrep | 132 | 103 | 3,110 | 17,860 | 0 |
| cpp-httplib | 211 | 35 | 963 | 7,053 | 0 |
| leveldb | 65 | 57 | 221 | 706 | 0 |
| Newtonsoft.Json | 952 | 945 | 2,076 | 1,654 | 0 |
| junit5 | 1,910 | 1,851 | 5,168 | 3,524 | 0 |
| **Total** | **4,815** | **4,225** | **22,213** | **231,375** | **0** |

Files with a grammar, by language: TypeScript 980, JavaScript 91, Python 68, Java 1,849, C# 945, Go 100, Rust 103, C/C++ 89. Every grammar loads; none had to be gated.

### Entry points [verified-live]

- **Static trace over compiled `require()` calls** (runtime edges only):
  - `out/extension.js → indexing/indexManager.js → indexing/astChunker.js → indexing/treeSitter.js`
  - `out/mcp/mcpServer.js → comprehension/comprehensionEngine.js → comprehension/staticAnalyzer.js → indexing/treeSitter.js`
  - All of these are top-level requires.
- **Live `mcpServer` start:** with a load hook, starting `node out/mcp/mcpServer.js` logged `loaded tree-sitter-runtime from out/indexing/treeSitter.js`.
- **Electron load:** the EDH activation test above loads the binding inside VS Code's Electron. The loaded binary is `prebuilds/win32-x64/tree-sitter.node` (sha256 `5c77719e…`), the same file the old package shipped.
- **Still Unknown:** Electron load on macOS and Linux (no machine).

### Clean install [verified-live]

- `npm ci` from the new `package.json` and lockfile in an empty directory: **exit 0 in 32 s**, 710 packages.
- No ERESOLVE, **0 node-gyp/MSBuild lines** (no compiler step), no `node-tree-sitter` installed.
- A smoke parse with tree-sitter-python worked.
- The npm cache was warm, so a cold-cache time is Unknown.

## 5. Deviations from the task

1. **npm alias instead of the plain `tree-sitter` name.** No version can be installed as `tree-sitter` (§1). You approved this at the decision gate.
2. **`git grep node-tree-sitter` is not empty repo-wide.** Code and config are clean. Historical records still name the old package: CHANGELOG (this entry), the ledger, the T-016 design review and report, task files, `STATUS.md`, `docs/tasks/README.md` and the engineering log. Rewriting them would falsify history. Live docs (LIMITATIONS, ROADMAP, LANGUAGE-ARCHITECTURE, ARCHITECTURE_AS_BUILT) were reworded.
3. **Ledger:** the task said "mark #118 or the matching T-016 row". The matching row is **#115** (#118 is the planning-model licence), and that is the one marked Fixed.
4. **Extra repos:** six test corpora were added to the equality check to exercise the non-priority grammars.
5. **Cleanup beyond import changes:** I deleted the stale `src/indexing/pageRankGraphBuilder.js` and two stale `out/` directories, because each still required the old package. The other 11 stale tracked `src/*.js` files were left alone (ledger #122).
6. **Lockfile root `version` 0.0.1 → 0.1.0:** npm synced it to `package.json`. `package.json` itself is unchanged apart from the dependency line.

## 6. Observations outside scope (no change made)

- **`vectordb` 0.21.2:** npm marks it deprecated ("Use @lancedb/lancedb instead") [verified-live, `npm view vectordb@0.21.2 deprecated`]. Same supply-chain class as #115; worth a task.
- **`fast-bm25` 0.0.5:** latest is 0.0.7, published 2026-11-15.
- **`wink-bm25-text-search`** (2022) and **`node-fetch`** 3.3.2 (2023): unmaintained but not deprecated.
- **`pdf-parse` 2.4.5:** current.
- **`@electron/rebuild` and `electron`:** still devDependencies with no install script using them ([ledger] ROADMAP 2026-07-08).
- **Ledger rows added:** #121 (grammar peer-range conflict, so upgrading needs grammar alignment and a re-run of the equality script), #122 (stale compiled files under `src/` and in `out/`, which `vsce` ships), #123 (EDH test that depends on Ollama's cold-start time).

## 7. Definition of Done (CLAUDE.md)

1. **Tests pass.** Yes [verified-live]: compile and lint (0 errors) pass, and every headless lane has the same pass/fail as before (§4). `test:edh` is 8/8 on the second run. The new coverage is the equality script; it adds no unit test, because the behaviour is unchanged and the existing 38 jest suites and node tests parse with every grammar.
2. **Reached from production entry points.** Yes [verified-live]: both `src/extension.ts` and `src/mcp/mcpServer.ts` reach `src/indexing/treeSitter.ts` (static chain, plus a live load in the MCP server and in VS Code's Electron).
3. **No orphaned imports.** Yes: there is no remaining import of the old package, and the old type shim is deleted. The wrapper is the only importer of `tree-sitter-runtime`.
4. **Scratch artifacts cleaned.** Yes: the comparison script is committed under `scripts/`, with a clear name. Clones, snapshots, tarballs and hooks live only in the session scratchpad, outside the repo. The `node_modules/.node-tree-sitter-*` leftover from a locked file was removed.
5. **Docs updated.** Yes: CHANGELOG (Security), `docs/ARCHITECTURE_AS_BUILT.md`, `LANGUAGE-ARCHITECTURE.md`, and the Electron ABI items in `LIMITATIONS.md` §5 and `ROADMAP.md`.
6. **Ledger reflects reality.** Yes: #115 moved to Fixed; #121, #122 and #123 added.

## 8. Commits and uncommitted state

- `e71fac08` fix: replace node-tree-sitter with official tree-sitter (T-017): code, package files, script, docs and ledger.
- Docs commit: this report, the task file, the `docs/BUILD_LOG.md` line and the `docs/tasks/README.md` row. The README commit also carries the owner's earlier uncommitted T-016/T-017 row edits in that file.
- **Left uncommitted, not mine:**
  - `STATUS.md` (the owner's pending edit; its "Next" line still names this task as next);
  - `scripts/repro_knowledge_hotspots_hang.js` and `scripts/repro_orchestrator_state_rollback.js` (untracked before this task started).
- Not pushed.
