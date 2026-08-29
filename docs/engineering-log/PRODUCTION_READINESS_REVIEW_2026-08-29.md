# RepoGuide Production Readiness Review — framework

Rohan asked directly: "is RepoGuide at a publishable stage, review it with production
standard in mind." This document is the rubric; the companion prompt
(`CLAUDE_CODE_PROMPT_2026-08-29d_PRODUCTION_READINESS.md`) hands the actual review to
Claude Code, since it requires running commands against the live repo and reading current
source, not something verifiable from outside.

The rubric is CLAUDE.md's own "Definition of Done" (already the standard this entire
engagement has held every task to) extended to product-level, not per-task: everything that
was true of a single change now has to be true of the whole repo at once. Eight areas, each
with what "done" concretely means and — where I could check it myself right now — what I
already found.

## 1. Documentation currency (checked myself — real finding)

CLAUDE.md tells any agent working here: "Current alignment against both is tracked in
`docs/engineering-log/REPOGUIDE_AUDIT.md` and
`docs/engineering-log/ARCHITECTURE_CONFORMANCE_REPORT.md` — read those before making
architectural claims about what exists." Both are stale: `ARCHITECTURE_CONFORMANCE_REPORT.md`'s file mtime is 2026-07-09,
`REPOGUIDE_AUDIT.md`'s is 2026-07-10 (checked via `ls -la`, not their internal "as of" text,
which Claude Code should confirm agrees) — **roughly seven weeks old**, predating the
entire P0-P2 audit remediation round, the CI/Node-22 fix, the dependency-security migration,
and all of the RAGAS evaluation work. `LIMITATIONS.md` carries its own currency disclaimer
(added 2026-08-23, itself now six days further stale) admitting the same thing.

A repo whose own documented "source of truth for what exists" is this far behind the actual
code fails "production standard" on process grounds alone, independent of whether the code
itself is fine — nobody, including a future Claude Code session, can currently trust those
two files without independently re-deriving everything in them. **This needs to be refreshed
as part of this review, not noted and left**, per Definition of Done #5.

## 2. Definition of Done compliance sweep, applied to the whole repo

CLAUDE.md documents a specific, named failure mode this project has fallen into before:
building whole subsystems (`src/intent/`, `src/evolution/`, `src/drift/`, the `src/causal/`
chain) that were fully implemented and tested but never wired into anything that runs.
Confirm nothing has re-added to that pile since the last check — in particular the two most
recent feature additions (`get_dependencies` MCP tool per CHANGELOG's `[Unreleased]`, and
the new `src/evaluation/ragasExport.ts`/`ragasExportCli.ts`) are each traced back to a real
entry point (`src/mcp/mcpServer.ts` and `queryPipelineHarness.ts`/`package.json`'s
`eval:ragas-export` script respectively — the RAGAS ones were independently verified earlier
this engagement, but worth re-confirming nothing since regressed that).

## 3. Security

`npm audit --omit=dev` was reported clean after the `@huggingface/transformers` migration
(1823f89e) — re-run against the CURRENT lockfile (nothing since should have reintroduced a
vulnerable transitive dependency, but "should have" isn't verification). Confirm no secrets
committed (the new `.env`/`.env.example` pattern from the RAGAS work — `.env` must be
gitignored and never appear in `git log -- .env` history; `.env.example` itself must contain
no real key). `git log --all -- .env` and a `git diff` scan of the `.env.example` addition
are cheap, concrete checks.

## 4. Packaging / Marketplace readiness — checked myself, real gap found

`.vscodeignore` has no rule for `eval_data/` (new this session — golden question sets, RAGAS
JSONL exports, results JSON, currently a few MB and growing as the evaluation scales to
50-100 questions per repo) or for the new root-level `.env.example`. `scripts/` is already
excluded, so `ragas_score.py` itself is fine, but a real `vsce ls`/`vsce package --no-yarn`
dry run right now would very likely bundle `eval_data/`'s contents into the shipped `.vsix` —
dev-tooling output with no business in a published package, the exact class of finding the
existing `.vscodeignore` comments already document care about (`eval_repos/`, `.repoguide/`,
etc. were excluded for precisely this reason). **Add `eval_data/**` to `.vscodeignore`,
verify with a real `vsce ls`, don't just assume the fix is sufficient.**

## 5. Testing & CI reliability

Confirm the GitHub Actions CI run on the current `main` HEAD (commit `fb6301c2` or later) is
actually green — not "was green as of an earlier commit." Report the real run URL/ID, not a
description of what CI usually does.

## 6. Operational readiness

- **Telemetry/privacy**: RepoGuide's positioning is privacy-first, local-first. Confirm
  there is no telemetry call anywhere in the codebase (`grep`-verify, don't assume from the
  README's claims), or if there is, that it's genuinely opt-in and disclosed.
- **MCP server hardening**: this was covered extensively earlier in this engagement (task
  history: MCP hardening verification, path traversal fix, evidence truncation fix) — confirm
  nothing has regressed, spot-check the current `src/mcp/mcpServer.ts` against those earlier
  fixes rather than assuming they're still in place.
- **Error surfaces**: does a real, uncaught failure (bad workspace, corrupted index, Ollama
  not running) produce an actionable message to the user, or a raw stack trace / silent
  failure? This is a "would a real first-time user be able to recover" check, best answered
  by actually trying a couple of realistic failure scenarios, not by reading code in the
  abstract.

## 7. Versioning & release process

`package.json` still reads `"version": "0.0.1"`, and `CHANGELOG.md`'s `[Unreleased]` section
is large and has been accumulating for months with no cut release. This isn't necessarily
wrong — many extensions publish their first Marketplace release at `0.0.1` or `0.1.0` — but
it means there is currently no answer to "what version would actually get published," and
CHANGELOG's own stated discipline (`[Unreleased]` gets renamed to a real version + date at
release time) has never actually been exercised. State plainly whether this project has an
actual release plan (what version number, what changelog entry) or whether that's still an
open decision Rohan needs to make.

## 8. Known-limitations disclosure accuracy

Once §1's refresh happens, confirm `LIMITATIONS.md` doesn't materially undersell what a
production user would hit. Specifically check whether any of the "product-quality" ceiling
findings flagged as "most likely still accurate" (§1.1 branch-logic ceiling, §2.3
RepositoryBrain ingestion-sources gap, §2.4 invisible verification/decomposition, §3.5
partial retrieval dedup) would, on their own, be reasonable grounds for a careful reviewer to
say "not yet" regardless of how clean the security/CI/packaging story is — a production
verdict has to weigh product-quality limitations, not just engineering hygiene.

## What this review is NOT

Not a request to re-run or wait on the RAGAS accuracy evaluation (`docs/engineering-log/
CLAUDE_CODE_PROMPT_2026-08-29c_RAGAS_JUDGE_SPLIT.md`) — that's a separate, multi-day,
still-in-progress thread on measuring answer accuracy specifically, tracked independently.
This review is about whether the product is safe, honest, and functional to publish; the
RAGAS number will sharpen "how good is it," not "is it safe to ship," and shouldn't block
this review either direction.
