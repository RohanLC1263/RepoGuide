# Claude Code prompt: second-round investigation — what the first pass didn't cover

The first production-readiness pass (`CLAUDE_CODE_PROMPT_2026-08-29d_PRODUCTION_READINESS.md`,
commit `621b840b`, independently re-verified) covered doc currency, orphaned-code risk,
security, packaging, CI, telemetry/error-handling, versioning, and limitations accuracy. This
is a genuinely new pass, not a repeat — go looking for what that rubric didn't ask about.
Same discipline as every round before: real commands, real output, real evidence — not a
description of what should be true. If a section turns up nothing, say so plainly rather than
padding it.

## 1. First-run experience, specifically

Everything verified so far has been on a machine with prior `.repoguide` state, cached
models, a working Ollama setup. The highest-stakes moment for an actual Marketplace user is
the very first activation on a machine with none of that. Actually simulate it: a genuinely
empty workspace (or a fresh clone of a small public repo), no `.repoguide/` directory, no
cached `@huggingface/transformers` model weights, and walk through what a first-time user
sees — install, activate, first index, first question. Does every step either work or fail
with an actionable message? Time how long first activation + first index takes on something
realistic (axios-sized), since that number belongs in the README if it's more than a minute
or two and isn't already disclosed.

## 2. Marketplace listing completeness

Things that block or degrade a real Marketplace listing, not code quality: `LICENSE` file
present and referenced correctly in `package.json`; `publisher` field is a real, intended
value (not a placeholder); `categories`/`keywords` in `package.json` are accurate and would
actually help discovery; the icon renders correctly at the sizes the Marketplace actually
uses (not just "the file exists," per the earlier packaging work); `repository`/`bugs`/
`homepage` URLs in `package.json` resolve to the real GitHub repo, not a stale or placeholder
one.

## 3. Resource usage under realistic scale

Index a repo meaningfully larger than axios (CraftConnect, or another sizeable public repo
already available) and report real memory/CPU/disk numbers during indexing and during a
chat session afterward — not estimates. Does anything degrade ungracefully (VS Code UI
freezing, unbounded memory growth, disk usage that surprises a user) rather than just being
slow? If `ROADMAP.md` or `LIMITATIONS.md` already disclose a scale ceiling, confirm the
disclosed number still matches what you actually measure now.

## 4. Cross-platform reality check beyond CI

CI runs on `ubuntu-latest` (and confirm what the second job actually targets — re-read
`.github/workflows/ci.yml` rather than assuming). Most real users are on Windows or macOS.
Is there anything in the current codebase that's only ever been exercised on Linux CI and
never actually run on Windows/macOS by a human in this engagement's history? Flag it
honestly if you can't personally verify a platform rather than asserting it's fine because
CI is green on the one platform that IS covered.

## 5. Orphan-code re-check, extended

The first pass's §2 reused the P2-7 baseline (120/531) and confirmed the two most recent
features are wired. Broaden it: any file under `src/` with zero non-test importers, full
stop, regardless of when it was added — not just the newest additions. Cross-reference
against the historical pattern this repo has fallen into before (`src/intent/`,
`src/evolution/`, `src/drift/`, `src/causal/`) to make sure nothing in that shape has crept
back in since the last full census.

## 6. Adversarial/regression suite, if it hasn't run recently

If `npm run eval:adversarial` (or whatever the current command is) hasn't been run against
current HEAD in this engagement's recent history, run it now and report real pass/fail
counts per the hand-curated regression cases. If it requires `CRAFTCONNECT_PATH` and a
resident Ollama model neither of which are available, say so plainly rather than skipping
silently.

## 7. Anything genuinely new you notice

Everything above is scoped from outside the live environment. You have something I don't:
actual hands-on time in this codebase across many rounds. If something's been nagging at you
across this whole engagement that never got its own audit item — architecture debt, a
recurring category of bug, a UX rough edge — say so here, with evidence, even if it wasn't
explicitly asked for.

## Deliverable

Findings per section (or "nothing found" if genuinely clean), each with real evidence.
End with an updated verdict: does anything found here change the "publishable, with §7
closed" conclusion from the first pass, or does it stand? Definition of Done checklist
applied to any fixes made along the way.
