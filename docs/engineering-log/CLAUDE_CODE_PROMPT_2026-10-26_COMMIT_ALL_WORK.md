Commit the accumulated uncommitted work in RepoGuide as a small series of logical commits. The last commit is from Aug 30, 2026; since then there are about two months of changes (Phase 3 / 6e, ledger #67 indexer fix, 6e anchoring, check 1 type C / type D, #76, many docs, benchmark artifacts). Do NOT push, do NOT amend or rewrite history, do NOT force anything, do NOT change any file content except where a step below says so. Goal: a clean tree, with each commit understandable and the benchmark build exactly recoverable.

STEP 0: READ-ONLY SURVEY (change nothing yet)
1. Run git status --short, git log -5 --oneline, git branch --show-current, git stash list. Report the branch and whether the branch is checked out normally (not detached).
2. List every modified, deleted and untracked path, grouped by directory. Count them.
3. Identify anything that must NOT be committed, and stop to ask me if you find any: secrets or tokens (check .env.example, any .env, package.json scripts, *.json under eval_data/ for keys), absolute local paths or my username embedded in content (ledger #88 says internal evidence ids embed <LOCAL_PATH> paths; check eval_data/runs/ and docs for that), large files (list anything over 1 MB), virtual environments or node_modules or out/ or venv/ or tmp_repos/ that are not already ignored, editor/OS junk, lock files that changed unexpectedly (package-lock.json), and the stray root-level scratch files (adversarial-suite-results.json, tmp/). For each, say whether it is already gitignored.
4. For modified files I have not mentioned (.env.example, package.json, jest.config.js, scripts/ragas_score.py, scripts/run-tests.js, webviews/, src/accountability, src/cache, src/causal, eslint.config.mjs, docs/mcp-app-preview, eval_data/axios_*), show git diff --stat and skim the diffs. For each one, say in a sentence what the change is and which earlier task most likely produced it. If a change looks unrelated, unexplained, or risky (secrets, destructive edits, mass reformatting, CRLF/LF noise), do not commit it; list it for me.
5. Show me the proposed commit plan (groups, file lists, messages) BEFORE running any git add or git commit, then proceed unless step 3 or 4 found a blocker, in which case stop and ask.

STEP 1: VERIFY THE TREE IS GOOD
Run npm run compile && npm run lint && npm run test:unit. All must pass (lint warnings that existed before are fine, errors are not). If anything fails, stop and report; do not commit a broken build. Also compute and record SHA-256 of src/query/answerGate.ts and src/prompts/evidencePrompt.ts, and compare with the build hashes recorded in docs/engineering-log/BENCHMARK_RESULTS_2026-10-25.md. State whether they match (they must, because the benchmark ran on this exact tree).

STEP 2: COMMIT IN LOGICAL GROUPS
Use git add with explicit paths (never git add -A or git add .). After each commit run git show --stat HEAD and confirm only the intended paths are in it. Suggested groups, adjust to what the survey shows, and keep tests/fixtures with the source they cover:
1. Indexer: ledger #67 assignment-style and anonymous-export definitions (src/indexing/logicalUnitExtractor.ts and its tests/fixtures).
2. Gate check 6e (boolean evaluator, parsed_condition facts, anchoring, paraphrase detection) and its tests/fixtures (src/query/branchConsistencyVerifier.ts, related indexing/fact extraction, eslint ignore for fixtures if required).
3. Gate check 1 fixes: type C nearest binding, type D whole-token matching, #76 backtick normalization (src/query/answerGate.ts and numericNearestBinding / numericWholeTokenMatching / quoteBacktickNormalization tests and fixtures).
4. Any other source changes the survey found (src/accountability, src/cache, src/causal, etc.): one commit each by subsystem, only if they are real, tested, and explained. If they are not, leave them uncommitted and list them.
5. Scripts: replay_prompt_from_run.js, replay_gate_on_stored_runs.js, run_benchmark.js, analyze_benchmark.js, and the other new scripts the survey found that are legitimately used (scripts/eval_generator_ablation.js and the repro_* scripts only if they are documented or referenced; otherwise list them for me).
6. Benchmark data and frozen files: eval_data/benchmark/ (manifest, questions, ground truth). Commit separately from run artifacts.
7. Retained run artifacts: eval_data/runs/ only if total size is reasonable (under about 25 MB) and contains no absolute-path or username leaks beyond what ledger #88 already records; if larger or leaky, add an entry to .gitignore (only that line) and tell me; the gzipped full copies already live in <RUNS_DIR>\.
8. Docs: docs/ISSUE_LEDGER.md, LIMITATIONS.md, CHANGELOG.md, README.md, ROADMAP.md, CLAUDE.md, CraftConnect_* docs, and all docs/engineering-log/ reports and prompt files, as one or two commits ("docs: ..."). Mention in the message that the ledger now runs to #90.
Commit message style: short imperative subject, then a body of 2-4 lines saying what and why and naming the ledger rows. No marketing language. No em dashes.

STEP 3: TAG AND CONFIRM
1. Create a lightweight tag benchmark-2026-10-25-build on the commit whose tree contains the gate and prompt files with the hashes verified in step 1 (that is the last commit after all source groups). Do not push the tag.
2. Run git status --short. The tree must be clean except for anything I told you to leave uncommitted; list those explicitly with the reason. Run git log --oneline for the new commits and report them with their short SHAs.
3. Run npm run compile && npm run test:unit once more on the committed HEAD to confirm nothing depended on an uncommitted file (git stash is not needed; the tree is clean).

RULES
- Never run git add -A, git add ., git reset --hard, git checkout --, git clean, git push, git commit --amend, or git rebase.
- If a pre-commit hook fails, fix nothing silently: report the failure, and do not use --no-verify unless I say so.
- No content changes except possibly one added .gitignore line for step 2.7.
- Report at the end: commits made (SHAs and subjects), files deliberately left uncommitted and why, the hash comparison result, and the tag.
