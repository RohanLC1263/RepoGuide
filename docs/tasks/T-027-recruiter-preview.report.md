# T-027 report: recruiter-ready preview (v0.1)

**Date:** 2026-12-25. **Result:** README, results page, demo kit and hygiene scan done. From a fresh clone of the committed code with `npm run index`, clone to first briefing took **120 s** (366 s in the first run, before that command existed), and the five MCP tools answered through Claude Code. Three things need the owner before this can be shown (section 1). All numbers are [verified-live] unless marked.

## 1. Before showing this to anyone

1. **GitHub has the old code.** `origin/main` is `d68a3cbf` (2026-08-30), 68 commits behind local `main` at the start of this task. The README's quick start does not work from GitHub until the owner pushes.
2. **The repository is already public** (unauthenticated API request: HTTP 200). Read section 4 before pushing.
3. **A briefing miss, found while making the demo** (ledger #163): a changed value inside `module.exports = {…}` is left out, and the briefing says `0 values`. It is in the README, the results page and the demo script.

## 2. What was done

- `README.md` rewritten. The earlier README is `docs/DETAILS.md`, body kept, links adjusted, with a note on what in it is out of date.
- `docs/RESULTS.md`, `docs/demo/MCP_TRANSCRIPT.md`, `DEMO_SCRIPT.md`, `PROFILE_SNIPPETS.md`.
- Moved from the repo root to `docs/engineering-log/`: `CraftConnect_Demo_Guide.md`, `CraftConnect_RepoGuide_TestQueries.md`, `vsc-extension-quickstart.md` (one path updated in `ROADMAP.md`).
- `.gitignore`: added `.claude/`; removed the re-include of the moved quickstart file.
- `npm run index -- <repo>` (`src/preparation/indexCli.ts`, 2 tests), added after the owner approved it; README, demo script, transcript and `docs/DETAILS.md` use it.
- Ledger #163 to #170.

## 3. First fresh clone and MCP check (before `npm run index`)

Empty folder in the session scratchpad; clone of the local repository at `7b68d403` (GitHub is behind, so it could not be the source); empty npm cache. Windows 11, Node 24.14.1, npm 11.12.1.

| Step | Command | Time | Result |
|---|---|---|---|
| Clone | `git clone <local repo> RepoGuide` | 4 s | ok |
| Install | `npm ci --cache <empty>` | 313 s | exit 0; 710 packages; 49 vulnerabilities reported |
| Compile | `npm run compile` | 14 s | exit 0 |
| Target | `git clone https://github.com/websockets/ws`, checkout `3a8b9b9` | 3 s | ok |
| Index | `npm run eval:mini -- --repo ../ws --questions ../index-question.json --prepare` with `REPOGUIDE_EMBEDDINGS=off` | 27 s | 1,877 chunks, 0 vectors; prints `FAIL`, exit 1 (#165) |
| Briefing | `npm run changes -- ../ws --base HEAD~5` | 5 s | exit 0 |
| **Total** | | **366 s** | |

An earlier run of clone, `npm ci`, compile: 4 s, 66 s, 11 s. The README's exact index command (`--questions docs/demo/index-question.json --embeddings off`) was run afterwards in the same clone: 25 s, index built, exit 1. That question file is committed in `fc95f2b0`, after the clone, and was copied in.

**MCP** (Claude Code 2.1.358, `-p --model sonnet --mcp-config .mcp.json --strict-mcp-config`): `get_changes` `ok` (28 changed facts), `get_callers` `complete` (2), `get_value` `complete` and `cannot_determine`, `check_existence` `not_found`, `check_claims` 1 `confirmed`, 1 `contradicted`, 1 `cannot_determine`. After a real Claude Code edit of the clone, `value_of` contradicted the old timeout and confirmed the new one. The README's interactive `claude --mcp-config .mcp.json` was not run by hand; only the headless form was.

VS Code is not needed for the briefing or the MCP tools.

## 3b. Fresh clone again, with `npm run index` (current README)

New empty folder, clone of the local repository at `e527ab75`, empty npm cache, same laptop.

| Step | Command | Time | Result |
|---|---|---|---|
| Clone | `git clone <local repo> RepoGuide` | 8 s | ok |
| Install | `npm ci --cache <empty>` | 72 s | exit 0; 49 vulnerabilities reported |
| Compile | `npm run compile` | 14 s | exit 0 |
| Target | clone `websockets/ws`, checkout `3a8b9b9` | 4 s | ok |
| Index | `npm run index -- ../ws` | 16 s (indexing 9.7 s) | exit 0; 239 units, 5,486 facts; model-free |
| Briefing | `npm run changes -- ../ws --base HEAD~5` | 5 s | exit 0 |
| **Total** | | **120 s** | |

The 366 s run differs mostly in `npm ci` (313 s against 72 s), not in the index command. A run at `e5d5a90d` took 121 s and showed the warning flood fixed in `e527ab75` (#170).

The index used `auto`: Ollama was running on this laptop, but the embedding model did not answer the 3 s probe (seen in a `--verbose` run), so no vectors were written. A run where it answers would also embed; not timed.

**MCP against this index:** the same calls gave the same statuses and verdicts (`ok`, `complete`, `complete`, `cannot_determine`, `not_found`; 1 `confirmed`, 1 `contradicted`, 1 `cannot_determine`). After applying the earlier demo edit as a patch, the briefing output was the same, including the missed timeout change, and `value_of` again contradicted 30000 and confirmed 10000. `docs/demo/MCP_TRANSCRIPT.md` is from this run. No number in `docs/RESULTS.md` changed.

## 4. Secrets and personal data (nothing rewritten)

Method: regular expressions for common key formats, private keys, tokens, connection strings, user-folder and project paths and email addresses over all 2,796 blobs reachable from any local ref; the four values in the local `.env` searched for in every blob; file names in history checked for `.env`, key and credential files; no archive or database files were ever committed. A pattern scan can miss secrets of other shapes.

| Finding | Where | Public now? |
|---|---|---|
| **No real credential found.** `.env` was never committed (only `.env.example`); 0 blobs contain a current `.env` value | — | — |
| Key-shaped strings, all test fixtures for the redactor | `src/test/indexing/dotenvRedactor.test.ts`, `dotenvRedactionIntegration.test.ts` | yes; harmless |
| Personal email address as author and committer on every commit (250 at scan time) | git metadata | yes, for pushed commits |
| Local user-folder paths (they contain the account name) | more than 40 files in history reachable from `origin/main`, none at its tip; at local `HEAD`: `scripts/briefing-eval/select_ranges.py` and `sessions.py` | history yes; the two scripts not yet |
| Local project paths | 21 files at `HEAD`, many in history | partly |
| **Content named for a private project** (`.gitignore` calls that source private): 2 demo documents, evaluation scripts, a question set, and 8 Python files (900 lines) under `src/test/fixtures/craftconnect-*` | listed by `git ls-files \| grep -i craftconnect` | yes, at `origin/main`'s tip |
| Further reports about that project, and two "sealed" benchmark appendices (their repository is open source; publishing them ends the seal) | `docs/engineering-log/` | not yet; a push publishes them |

**For the owner:** whether those fixtures are copies of private code (Unknown to me), and whether the private-project content, the two scripts and the email address are acceptable to publish.

**Licence.** `LICENSE` already exists (MIT, "RepoGuide contributors") and matches `package.json`, so none was added. Production dependencies are mostly MIT, Apache-2.0, BSD and ISC; `sharp` pulls prebuilt LGPL-3.0 `libvips` binaries at install (not in the repo); `flatbuffers` and `json-bignum` have non-standard licence fields (not checked). `qwen2.5-coder:3b`, the default planning model, is **non-commercial** (Qwen Research License, from its model card) [source]. Licences of the reranker models (`bge-reranker-base`, `ms-marco-MiniLM-L-6-v2`, `all-MiniLM-L6-v2`): not checked.

**Working tree.** The many `M` files the task mentions were not there: 0 modified tracked files at the start. Untracked and left alone: two `scripts/repro_*.js` and `scripts/token-spike/results/runs.jsonl`. The last is not ignored: other files in that folder are tracked, and whether it should be public is the owner's call.

## 5. Ledger rows that affect first impressions

#163 (briefing misses object values), #168 (49 vulnerabilities on install), #145 (absent features shown as "partly found"), #148 (test calls missing), #159 (low recall on true claims), #103, #135, #136, #137, #142, #149, #161, #164.

## 6. Deviations and limits

1. **One new command.** `npm run index` adds a way to build the index; it changes no existing behaviour. Auto mode first blocked a command that bundled its commit with a scratch-folder delete and a test run; it was left uncommitted until the owner approved it. A second commit hides internal warnings in its output.
2. **Tuned-on list.** The task names T-020, T-023, T-024 and T-026. In T-023 the 40-question held-out set was not tuned; the tuned-on part is its re-score of the T-022 set. The page also says that T-021's set is not held-out and that T-022 and T-025 changed after a first run.
3. **"17 of 36"** is 17 correct of 36 delivered answers; the page also gives 17 of 54 (31%), because 18 were withheld or abstained.
4. The fresh clone used the local repository, not GitHub.

## 7. Statements not traceable to a committed report

- README "about 10 minutes": a target. The measured figures are 120 s and 366 s to the first briefing (sections 3 and 3b), without the MCP setup.
- The Qwen licence: the Hugging Face model card (web), not a repo file.
- README "the extension downloads public model files on first use", "no automatic re-index while the server runs", "How it works": read from `docs/DETAILS.md` and source.
- README "Tried on Windows only": no other platform was run in any report read for this task.
- `DEMO_SCRIPT.md` scene 4: the typed prompt was not run; the same claims were sent as structured calls.
- `PROFILE_SNIPPETS.md` verbs ("Built", "Pre-registered"): authorship wording for the owner to confirm.

## 8. Definition of Done

1. **Tests pass.** Compile ok; lint 0 errors, 946 warnings. Full run: node 1,247 / 1,248, one failure in an alias test comparing `timingMs` (#169); the node lane rerun gave 1,248 / 1,248; mocha 16 and 14. The counts include the 2 new tests. After the last code change: compile ok, lint 0 errors and 946 warnings, the 2 index tests pass; the full suite was not run again.
2. **Production entry point.** `package.json` `index` → `out/preparation/indexCli.js` → `prepareRepository` → `IndexManager.forceFullReindex` [source; run from a fresh clone].
3. **No orphans.** Nothing superseded.
4. **Scratch.** Clones, indexes, npm caches and scripts are in the session scratchpad, outside the repo, and were not deleted.
5. **Docs.** This task.
6. **Ledger.** #163 to #170 added; #165 fixed.

## 9. Commits

- `7b68d403` docs: add T-027 task (the diff of `docs/tasks/README.md` was only the T-027 row; the task file was new).
- `fc95f2b0` docs: recruiter preview README, results page and demo kit (T-027).
- `c10fbe3a` docs: T-027 report, build log and task index (first version).
- `e5d5a90d` feat: npm run index builds the index without VS Code.
- `e527ab75` fix: npm run index prints only its result, not internal warnings (T-027).
- Two docs commits after this text was written: the move to `npm run index`, and this report with the build log and task index.

Not pushed. Uncommitted: the three untracked files in section 4.
