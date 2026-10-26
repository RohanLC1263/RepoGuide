# Claude Code prompt — 2026-08-06: CI has never gone green on ubuntu-latest

Paste everything below into Claude Code.

---

Independent verification from Claude Desktop just found something the consolidated-prompt round didn't catch: **every CI run on `main` since P0-4 wired up `test:unit` (36 runs, including your last commit `572983a5`) has failed the "Unit tests (node:test and mocha)" step on the real `ubuntu-latest` runner.** The jest lane has literally never run in CI — the job stops at `test:unit` before it gets there. This was checked directly against the GitHub Actions run history and job-level API, not inferred.

Root cause is confirmed, not guessed, for part of it. Do NOT just re-run the suite and declare it fine because it's clean on your machine — you develop on Windows, and this defect only manifests on POSIX.

## Confirmed root cause 1: OS-dependent path normalization (fix this first)

`src/query/evidencePacketBuilder.ts` (lines 119 and 798) and `src/ui/workspacePathResolver.ts` (lines 24, 28-29) use Node's OS-native `path.relative()` / `path.isAbsolute()` to detect and strip Windows-style absolute paths like `C:\workspace\src\widget.ts`. That only works correctly when the Node process itself is running on Windows (`path` aliases to `path.win32`). On Linux/Mac, `path` aliases to `path.posix`, which does not recognize `C:\...` as absolute — the string is treated as an ordinary relative path, so normalization silently no-ops or produces corrupted joins.

Reproduction (verified locally with genuine Linux native bindings, not the sandbox's stale Windows-mirrored `node_modules`):

```
npm run test:unit
```

fails with, among others:

```
not ok 97 - Evidence Packet Builder normalizes absolute and relative file paths to the same form
  expected: 'src/widget.ts'
  actual:   'C:/workspace/src/widget.ts'

not ok 98 - Evidence Packet Builder normalizes retrievalResult-sourced items too (RetrievalOrchestrator bypass)
  expected: 'src/gadget.ts'
  actual:   'C:/workspace/src/gadget.ts'
```

and `npm run test:jest` fails:

```
FAIL src/test/ui/workspacePathResolver.test.ts
  ● refuses an absolute path outside the workspace entirely
    Received: ".../C:/workspace/project/C:/Users/victim/.ssh/id_rsa"   (expected null)
  ● refuses a sibling directory that merely shares a name prefix with the workspace
    Received: ".../C:/workspace/project/C:/workspace/project-evil/secret.ts"   (expected null)
```

`workspacePathResolver.ts` is a security boundary check — its own doc comment states the threat model explicitly: a malicious repository embeds a path in content that flows through an LLM answer into a webview citation, trying to get RepoGuide to open something like `~/.ssh/id_rsa` when clicked. The adversarial path string is not guaranteed to match whatever OS RepoGuide happens to be running on — a crafted payload could contain a Windows-style path regardless of host platform. On Linux/Mac, `path.isAbsolute('C:\\Users\\victim\\.ssh\\id_rsa')` returns `false`, so the function's absolute-path branch is skipped, the string is joined onto the workspace root as if relative, and the boundary check passes it through — silently violating the function's own documented contract ("returns null when the path escapes the workspace, rather than silently clamping it to something plausible-looking").

**Fix:**

1. Add a small OS-independent helper (e.g. in `src/store/pathNormalization.ts`, next to the existing `normalizeFilePathForLookup`) that detects both POSIX-absolute (`/...`) and Windows-absolute (`X:\...` or `X:/...`, and UNC `\\...`) paths regardless of which OS the code is currently running on, and strips/relativizes accordingly — do not delegate this detection to `path.isAbsolute()`/`path.relative()` from the OS-native `path` module, since that is exactly the defect.
2. Apply it to the two confirmed CI-blocking call sites in `evidencePacketBuilder.ts` (lines 119, 798) and to `workspacePathResolver.ts` (lines 24, 28-29), since that one is security-relevant.
3. There are ~74 other call sites in `src/` using the same `path.relative(`/`path.isAbsolute(` pattern with a `workspaceRoot`-shaped argument (get the current list with `grep -rn "path\.relative(\|path\.isAbsolute(" src --include="*.ts" | grep -v "/test/"`). Do not attempt to fix all of them in this pass — that's real, separate work. Instead: triage which of them could plausibly receive a path string that didn't originate from the same OS process that's evaluating it (i.e., anything touching LLM-generated content, persisted/cross-session index artifacts, or webview-supplied citations — the same threat class `workspacePathResolver.ts` already documents). Fix those. Log the rest as a tracked ROADMAP.md follow-up with the full list, per this repo's Definition of Done #5 — don't leave it as an implicit "someone should check this someday."

## Found, not yet root-caused: 5 semantic-provider jest suites fail on Linux

`npm run test:jest` also fails these suites: `csharpSemanticProvider.test.ts`, `javaSemanticProvider.test.ts`, `goSemanticProvider.test.ts`, `pythonSemanticProvider.test.ts`, `rustSemanticProvider.test.ts`. (`cppSemanticProvider.test.ts` and `typescript` pass.)

I ruled out the obvious explanations before handing this to you, so don't re-tread this ground:
- It is not a missing native tree-sitter binding — `require('tree-sitter-c-sharp')` and a standalone `Parser.setLanguage()` + `.parse()` both succeed on Linux.
- It is not the same OS-path-string bug as above — the failing golden-fixture tests use `os.tmpdir()` + `path.join()` for real on-disk temp files, which are genuinely POSIX paths on a POSIX host, not hardcoded Windows strings.

Example failure (C#):

```
● CSharpSemanticProvider › golden fixture: real multi-file namespace on disk › extracts structural entities with correct kinds, nesting, and XML doc
  expected: 'SUCCESS'
  received: 'FAILED'
```

with `result.relationships` coming back empty (0 IMPORTS, 0 EXTENDS) where the fixture expects 1 each. Investigate `result.diagnostics` on the `FAILED` status for each language — that will tell you what the extractor actually choked on. Given it's 5 of 6 non-TypeScript language providers failing identically-shaped assertions, look for something structural shared across all of them (a shared base class, a shared query-file loading path, a shared post-parse normalization step) rather than debugging each language separately.

## What "done" means here

Per this repo's own Definition of Done, this is not closed by "tests pass in the sandbox you're given." Confirm the fix against the actual target: after fixing and pushing,
1. Run `npm run compile && npm run lint && npm run test:unit && npm run test:jest` and confirm 0 failures on a genuinely fresh `npm ci` (not a machine with leftover Windows-only native bindings, which is exactly what let this regression through unnoticed for 36 runs).
2. Push, then check the resulting GitHub Actions run at `https://github.com/RohanLC1263/RepoGuide/actions/workflows/ci.yml` and confirm **both** `headless` and `extension-host` jobs show `conclusion: success` — not just that the job you were watching didn't error before you stopped watching. If you can't view the run logs yourself (they're gated behind sign-in for this repo), report the run ID and I'll verify it via the public job-status API.
3. Update ROADMAP.md with what was fixed, the leftover ~70-call-site list from item 3 above as a tracked follow-up, and — if any of the 5 semantic-provider failures turn out to be pre-existing/unrelated to this investigation rather than caused by it — say so plainly rather than silently fixing scope creep without disclosure.

Do not report this as done if the semantic-provider failures aren't resolved or aren't clearly disclosed as a separate, explicitly still-open item.
