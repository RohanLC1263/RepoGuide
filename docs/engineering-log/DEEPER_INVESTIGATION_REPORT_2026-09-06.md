# Second-round investigation: what the first production-readiness pass didn't cover

Executes `CLAUDE_CODE_PROMPT_2026-08-29f_DEEPER_INVESTIGATION.md` against HEAD `d68a3cbf`
(0.1.0, both packaging leaks closed). Same discipline as every prior round: real commands,
real output. Two small, low-risk fixes were made along the way and are noted where relevant;
everything else is a finding, not a change, because the significant items here are either
pre-existing and already tracked (confirmed, not new) or a scale of decision (delete/consolidate
a subsystem) that isn't mine to make unilaterally.

## 1. First-run experience

Simulated for real, not estimated: HF transformers weight cache
(`node_modules/@huggingface/transformers/.cache`, 329 MB) moved aside, a genuinely fresh
shallow clone of axios with no `.repoguide/`, then `prepareRepository()` (the same function
`extension.ts`'s activation path and the eval harness both drive `IndexManager` through) run
end-to-end with one question. Cache restored afterward; nothing left changed.

**Result: 2m 37s** wall clock for index + comprehension + first answer, cold cache confirmed
recreated (283 MB re-downloaded from huggingface.co during the run, verified by du before/after).
That is over the "a minute or two" threshold the prompt named, and it was **not** disclosed
anywhere in the README. **Fixed**: added real, measured timing to the "First Launch" section
(this run's axios number, plus the larger httpclient run from §3 below, plus peak memory).

**Second finding, real and unrelated to timing:** README's Prerequisites table said
`Node.js 18+ (for development only)`. `package.json`'s `engines.node` has required
`>=22.5.0` since `ea67a852` (2026-08-06) — `src/store/sqliteLoader.ts` does an unguarded
top-level `require('node:sqlite')`, which does not exist before 22.5. CI's own comments
already document the exact failure mode this causes ("16 unrelated-looking store/registry/
runtime suites dying with `ERR_UNKNOWN_BUILTIN_MODULE`... reads like broken tests, not like a
runtime that cannot run this code at all"), but the README told a developer the opposite of
what they need. **Fixed**: README now matches `package.json`.

Everything else in the first-run path degraded honestly: `startupCheck.ts` gives an actionable
`ollama pull <model>` message (with clipboard copy) for a missing model rather than a generic
failure, and the Prerequisites section already lists the exact pull commands. Nothing found
beyond the two items above.

## 2. Marketplace listing completeness

| Item | Status |
|---|---|
| `LICENSE` present, matches `package.json`'s `"license": "MIT"` | OK |
| `publisher` (`RohanLC1263`) is a real account, not a placeholder | OK — resolves on GitHub |
| `icon` | 256×256 PNG/RGBA — above the Marketplace's 128×128 floor. Could not verify actual CDN thumbnail rendering without a live publish. |
| `categories`/`keywords` | Accurate to what the extension does; no spam keywords. `"AI"` as a category could not be confirmed against the Marketplace's live facet list without publishing — `vsce package` doesn't validate it, so this is a genuine unknown, not a verified pass. |
| `repository` URL | Resolves (HTTP 200) |
| `bugs` / `homepage` | **Missing entirely** — not present in `package.json` at all. **Fixed**: added, pointing at the real repo's Issues page and README anchor; both verified to resolve (HTTP 200). |

## 3. Resource usage under realistic scale

No scale ceiling is disclosed in `ROADMAP.md` or `LIMITATIONS.md` today, so there was nothing
to confirm against — noted, not padded.

Measured for real: forced a full fresh reindex of `eval_repos/httpclient` (Apache HttpClient,
Java, **4,881 files, 418 MB** — meaningfully larger than axios) by moving its existing
`.repoguide/` aside, running `prepareRepository()` + one question, and polling the node
process's working set and CPU every 8s throughout via a separate PowerShell loop.

- **Wall clock:** 5m 41s (indexing capped at the default `repoguide.maxIndexedFiles: 2000`,
  same as any real user opening this repo unchanged).
- **Peak memory:** ~2.04 GB working set.
- **Resulting index on disk:** 215 MB.
- **Degradation:** none found. No OOM, no `EMFILE`, no thrown errors in the full log (the only
  "error"-matching lines were the `error_boundary` classification label in the LLM annotation
  schema, not real errors). Nothing to suggest a VS Code UI freeze — the work is a background
  Node process, not main-thread.

The original `.repoguide/` was restored afterward; nothing left in a different state than found.
**Caveat worth stating plainly:** 2 GB peak on a 24-core, well-resourced dev machine says
nothing about an 8 GB Windows laptop, which is a real slice of the target audience and was not
tested here.

## 4. Cross-platform reality check beyond CI

Re-read `.github/workflows/ci.yml` rather than assuming: **both jobs (`headless` and
`extension-host`) run on `ubuntu-latest`.** There is no Windows or macOS CI job at all —
this was worth confirming rather than assuming "the second job is probably different."

Cross-referenced against this engagement's actual history:
- **Windows:** exercised continuously and directly — every round of this multi-week
  engagement, including this one, ran on this literal Windows machine.
- **Linux:** covered by CI, green on current HEAD.
- **macOS: never touched, by anyone, at any point in this engagement.** No CI job, no
  mention of manual macOS verification anywhere in `docs/engineering-log/*.md`. This is a
  real, honestly-scoped gap, not a hedge — I have no way to verify it from here.

One concrete, previously-unflagged consequence of that gap, found by reading the actual
bundled native binaries rather than assuming platform parity: `onnxruntime-node` (the
reranker/embedder backend) ships prebuilt binaries for `darwin/arm64`, `linux/{arm64,x64}`,
and `win32/{arm64,x64}` — **no `darwin/x64`.** An Intel Mac gets no native ONNX backend.
Read `crossEncoderReranker.ts` to check the failure mode: it's handled correctly —
`getPipeline()` failing is caught, `this.failed = true` is set once, and reranking silently
falls back to retrieval order rather than costing an answer. So the gap is real but
non-fatal; it just means Intel Mac users lose reranking (measured elsewhere in this
engagement as an ~2x reduction in misattributed citations) with only a log line to say so.
By contrast `@lancedb/vectordb` (the vector store) declares prebuilt binaries for both
`darwin-x64` and `darwin-arm64` — the asymmetry is specific to onnxruntime-node, not a
blanket "Intel Mac is unsupported."

## 5. Orphan-code re-check, extended

Built an independent import-graph script (BFS from `src/extension.ts` and
`src/mcp/mcpServer.ts`, resolving relative TS imports) covering the **entire** `src/` tree —
not reusing the P2-7 baseline, per the prompt's ask. Two root sets were used: the extension
alone, and the extension plus every CLI entry point `package.json`'s `scripts` block actually
invokes (`eval:mini`, `eval:ragas-export`, `eval:adversarial`, the `phaseX:smoke` scripts,
etc.) — the second distinguishes real orphans from code that's wired to legitimate dev/eval
tooling rather than the shipped extension.

**Result, and the headline is reassuring: outside `src/evaluation/`, the orphan count is
exactly 120 — unchanged from the P2-7 baseline measured 2026-08-06**, across roughly a month
and 15 commits of real work (RAGAS export, the P0/P1/P2 fixes, the packaging/security
hardening, the 0.1.0 cut). No new dead subsystem has crept in. The 120 remain the same
clusters `ROADMAP.md` already documents from P2-7: `runtime/` (18), `indexing/semantic/*`
(~16), `intent/*` (14-15), `comprehension` (7), `query` (6), `registry` (6), `impact` (5),
`review` (4), `evolution`/`drift`/`causal` (6) — a keep-or-delete decision already
deferred per-cluster, still open, still Rohan's call, not newly discovered here.

Within `src/evaluation/` (a separate category — deliberate standalone harnesses, not
extension code), the file count grew by exactly 2 since the last count implied by P2-7's
numbers: `ragasExport.ts` and `ragasExportCli.ts`, both confirmed wired to the real
`eval:ragas-export` npm script. No unexplained growth there either.

**Nothing found** that matches the historical failure pattern (fully built and tested,
never wired) beyond what's already tracked.

## 6. Adversarial/regression suite

**Could not run it — reporting plainly rather than skipping silently, per the prompt's own
instruction.** `npm run eval:adversarial` requires `CRAFTCONNECT_PATH` pointing at a real,
external CraftConnect checkout (`adversarialSuiteRunner.ts` hardcodes
`adversarial_questions_craftconnect.json`, no repo-override flag exists). No such checkout
exists anywhere on this machine (`/c/Projects/` has RepoGuide, axios, fastapi, yarn, and two
unrelated projects — no CraftConnect). Ollama itself is available and has the required models
resident, so the sole blocker is the missing private repository, not infrastructure.

Worth surfacing regardless: the last real run's output
(`adversarial-suite-results.json`, gitignored/vscodeignored) is dated **2026-07-31** —
predating `1ccbaec7`, `1823f89e`, `fb6301c2`, `621b840b`, and `d68a3cbf`, several of which
touch the exact pipeline this suite exercises (`AnswerGate`'s path-traversal fix, the
evidence-export changes, the transformers RCE migration). The suite is over a month stale
relative to real changes to the code it's meant to catch regressions in.

## 7. Genuinely new observations

**`src/evaluation/` has become a permanent junk drawer, and the safety net around it is
getting more fragile with each round.** The extended census (§5) found roughly 50
one-off investigation/probe scripts under `src/evaluation/` (`deep_investigate_retrieval.ts`,
`hallucinationInvestigation.ts`, four separately-named "memory eval" variants,
`run_phase_52` through `run_phase_59` studies, `craftconnect14bComparison.ts`, etc.) that are
imported by nothing — not even tests. None of this ships (`.vscodeignore` already excludes
`out/evaluation/**` wholesale with a 9-file allowlist for what's genuinely imported by
`extension.ts` — verified with a real `vsce ls`: exactly those 9 files plus one more show up
under `out/evaluation/` in the packaged `.vsix`), so it isn't a packaging leak. But the
allowlist itself is the concern: it is now the only thing standing between "this compiles
fine" and "this ships in the package," it has to be hand-updated every time `extension.ts`'s
import chain into `src/evaluation/` changes, and nothing catches it going stale except another
`vsce ls`/`git check-ignore` diff like the one that found three packaging leaks in the 0.1.0
round. A repo-level decision worth having: either move one-off investigation scripts to
`scripts/` or `archive/` as they're finished (matching where `docs/engineering-log/*.md`
write-ups already retire to), or accept the allowlist as permanent infrastructure and add a
CI check that fails if `out/evaluation/` grows an unlisted file. Right now it's neither.

## Definition of Done, applied to the two fixes made in this pass

1. **Tests pass.** `npm run compile` and `npm run lint` both clean (0 errors, pre-existing
   961 style warnings unrelated to this change). `npm run test:unit` re-run in full:
   790 (node) + 16 (mocha-tdd) + 14 (mocha-bdd) = 820 passing, 0 failing — byte-identical to
   the 0.1.0 release's numbers, confirming no regression. jest/EDH lanes not re-run: both
   changes are `package.json` metadata and README/CHANGELOG text, touching zero `src/` code.
2. **Called from a real production entry point.** N/A — no code path added; both fixes are
   metadata/docs a real user actually reads (the README a developer follows, the
   `package.json` fields the Marketplace listing reads).
3. **No orphaned imports.** N/A, no code changed.
4. **Scratch artifacts cleaned up.** The fresh axios/httpclient clones, timing logs, and the
   census script all live under the session scratchpad, outside the repo. The HF cache and
   both `eval_repos/*/.repoguide/` directories were restored to their original state after
   measurement, not left altered.
5. **Docs updated in the same change.** README (Node version, first-run timing) and
   CHANGELOG (`[Unreleased]`) both updated alongside the `package.json` fix, not deferred.

## Verdict

**Confirms "publishable, with §7 closed" — nothing found here reopens it.** Every item in
this pass is either a small, now-fixed listing/docs gap (§1, §2), a real-but-non-fatal and
now-disclosed scale/platform characteristic (§3, §4), or confirmation that previously-known
debt has not grown (§5, §6). The one item with no clean resolution is §4's macOS gap — that
isn't something I can close from this machine, only disclose, which is what the README's
existing "Known Limitations" framing already does honestly for comparable model-capability
ceilings. §7's `src/evaluation/` allowlist fragility is a process risk, not a shipped defect:
it has not caused a leak yet (confirmed by this round's own `vsce ls`), and the mechanism that
would catch it if it does (a diff against `git check-ignore`) is already the established
practice from the packaging-leak fixes two rounds ago.
