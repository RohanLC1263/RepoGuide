# Claude Code prompt — 2026-08-23: pre-publish audit findings

Paste everything below into Claude Code.

---

Independent audit from Claude Desktop, done on a clean `git archive HEAD` export (not the working tree) with a real `npm ci`/`npm install` and a real `vsce package` run — not assumed. Findings below, roughly in priority order.

## 1. CRITICAL: the shipped .vsix bundles known-vulnerable production dependencies

There is no bundler (no webpack/esbuild config, no `vscode:prepublish` bundling step) and `.vscodeignore` does not exclude `node_modules`, so the entire dependency tree ships raw inside the package — confirmed via a real `vsce package`: **8624 files, 143.52 MB**, of which `node_modules/` alone is 592.92 MB uncompressed / 8002 files.

`npm audit` on a clean install: **22 vulnerabilities — 2 critical, 14 high, 3 moderate, 3 low.** The ones that actually matter are the ones reachable from `dependencies` (ship to every user), not `devDependencies` (never ship):

- **`protobufjs@6.11.6` — CRITICAL, arbitrary code execution.** Chain: `@xenova/transformers` (a real `dependencies` entry) → `onnxruntime-web@1.14.0` → `onnx-proto` → `protobufjs@6.11.6`.
- **`sharp@0.32.6` — HIGH, libvips CVEs (CVE-2026-33327/33328/35590/35591).** Direct dependency of `@xenova/transformers`.
- **`onnxruntime-web@1.14.0` — HIGH**, direct dependency of `@xenova/transformers`.
- **`axios@1.15.0` — HIGH**, a large family of CVEs (prototype pollution, SSRF via NO_PROXY bypass, header injection). Chain: `vectordb` (a real `dependencies` entry) → `axios`.

Root cause for the `@xenova/transformers` chain: **`@xenova/transformers@2.17.2` is already the newest version published, and it hard-pins the vulnerable `onnxruntime-web@1.14.0`.** This is not a `npm audit fix`-away problem — there is no newer release of `@xenova/transformers` to bump to. The package looks effectively unmaintained; its actual continuation is `@huggingface/transformers` (the same author moved to Hugging Face; currently at v4.2.0), which pulls a current `onnxruntime-web`.

**What to do:**
1. Investigate migrating `@xenova/transformers` → `@huggingface/transformers`. Check the import surface first (`grep -rn "@xenova/transformers" src/`) — confirm the API is compatible or find the equivalent calls before swapping. This directly touches the embedding/reranker pipeline that was carefully tuned earlier in this project (the bge cross-encoder work), so re-run whatever eval harness validated that pipeline after the swap, not just the unit tests.
2. For `axios`: add an `overrides` entry in `package.json` pinning `axios` to a patched `1.19.x`, then confirm `vectordb` still works (`npm ls axios` should show the overridden version, and the LanceDB store tests should still pass). This one should be low-risk — a minor-version bump, not a rewrite.
3. For the devDependency-only findings (`tar`/`undici` via `@electron/rebuild`, `js-yaml` via `eslint`/`mocha`, `extract-zip`/`electron` itself) — these never ship in the .vsix, so they're not a publish blocker, but run `npm audit fix` (non-forcing) for hygiene and confirm nothing breaks.
4. Re-run `npm audit` after and get the critical/high count to 0 for anything reachable from `dependencies`.

## 2. Package bloat and no bundler

`vsce package` itself printed: `WARNING: This extension consists of 8624 files... For performance reasons, you should bundle your extension.` I could not find a clearly documented current hard size limit for the Marketplace — even Microsoft's own open tracking issue asking this question (microsoft/vsmarketplace#1541) has no answer as of Nov 2025 — so don't take a specific number as gospel, but 143 MB with almost the entire footprint being an unbundled `node_modules` is worth fixing regardless of where the exact ceiling is, both for install/activation time and for the actual audit finding above (a bundler step would be a natural place to also drop dev-only transitive deps from the shipped output).

This is real work (webpack/esbuild config for a mixed TS + native-addon extension, keeping `.node` files unbundled while bundling pure-JS deps) — don't rush it into this same pass. Scope it as a follow-up and log it in ROADMAP.md rather than attempting a rushed bundler migration alongside the security fix above.

## 3. Internal engineering-log docs ship inside the public package

`.vscodeignore`'s root-level rule (`*.md` / `!README.md` / `!CHANGELOG.md`) only touches root-level markdown. It does **not** exclude `docs/engineering-log/` — confirmed in the real `vsce package` output: `docs/ (38 files) [582.98 KB]` shipped. That directory is internal development history (audit reports, investigation write-ups, past security findings) with no reason to be in a public package. Add `docs/engineering-log/**` (and any other internal-only subdirectory under `docs/`) to `.vscodeignore`, following the same pattern and reasoning style already used for the `eval_repos`/`venv`/`.claude` exclusions there.

## 4. No marketplace icon

`package.json` has no `icon` field. Not a hard blocker, but the listing will show a generic default icon. Add a `128x128` (or larger, square) PNG and set `"icon": "path/to/icon.png"`.

## 5. Confirm the Marketplace publisher exists

`package.json`'s `"publisher": "RohanLC1263"` needs a matching, verified publisher registered on the Marketplace (via `vsce create-publisher` or the Marketplace management portal) before `vsce publish` will succeed. I can't check this from a sandbox — Rohan should confirm this exists before the actual publish attempt.

## Not new, but still open — restate rather than re-litigate

These were already known and don't need re-investigation, just don't let them get lost:

- **P2-4 (webview CSP hardening)** — confirmed still not implemented (`sidebarProvider.ts` still has no `wrapHtml`/CSP reference). Real gap, no demonstrated live exploit, but should land before or shortly after a wider release push.
- **LIMITATIONS.md is stale** — last updated 2026-07-11, predates the CI fix and everything since. It's presented as "the consolidated map of every confirmed failure class" — worth a pass to fold in what's changed (or at minimum, a note at the top disclaiming what's out of date) before pointing users at it.
- The product-quality limitations LIMITATIONS.md already documents are real and user-facing, not hygiene: §1.1 (the local 7B model gets conditional/branch logic backwards on "often"-frequency questions — a model ceiling, not fixable by more engineering), §2.4 (verification/decomposition/retries are real but invisible in the UI), §2.3 (RepositoryBrain query-side is wired but its ingestion sources are empty on real projects), §3.5 (retrieval dedup-at-packing is still partial). None of these are things to silently fix in this pass — they're disclosed, scoped, and a legitimate call for Rohan on whether they're acceptable for a first release or need to gate it.

## What "done" means here

Same standard as every prior round: don't report the dependency fix as complete without a fresh `npm audit` showing 0 critical/high in the `dependencies` (not `devDependencies`) tree, and don't report packaging as done without a real `vsce package` run (on a clean `git archive` export, the same way this audit did it, since the working tree carries multi-GB of gitignored eval/venv junk that will make the vsce walk take a very long time and is not representative of what actually ships) confirming the file count and size actually dropped and `docs/engineering-log` is gone from the listing.
