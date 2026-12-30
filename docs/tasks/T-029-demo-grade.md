# T-029: Investigate the blank chat panel and make the preview demo grade

Deadline: finish by 2027-01-01 so the owner can record the demo on 2027-01-02. Time box: about 4 hours of work. Stop and report if a part runs over.

## Why

The owner launched the Extension Development Host on the CraftConnect folder. The status bar showed "RepoGuide: Ready" twice, the "RepoGuide Chat" side view was blank, and the Output channel showed only `[Info] Workspace root: ...`. The developer console showed many built-in VS Code extensions (emmet, git-base, ESLint, merge-conflict, Anthropic.claude-code) failing to activate with "EventEmitter is not a constructor" and "Cannot read properties of undefined". The host was started with `STOPPED on first line for debugging`. So it is unclear whether the blank panel is a RepoGuide bug or a broken debug host.

Goal: a recruiter or engineer who clones the repo can run the demo with no surprises, and nothing visible in the repo looks broken.

## Rules

- Read CLAUDE.md, `docs/ISSUE_LEDGER.md` and `docs/RESULTS.md` first. Follow the Definition of Done. Do not push.
- Do not change answerer, briefing or check_claims logic, and do not touch frozen benchmarks. This task is about packaging, the VS Code surface and the demo path only. If you find a logic bug, record it in the ledger and the report, do not fix it here.
- Label every claim [verified-live], [source], [ledger] or Unknown. Do not guess a root cause. Show the evidence.
- Explicit-path commits only, never `git add -A`. Check for a stale `.git/index.lock` first.

## Part A: investigate the blank chat panel

1. Reproduce in three launch modes and record the result of each: F5 (debug), Ctrl+F5 (run without debugging), and a packaged install (`npx vsce package`, then install the .vsix into a normal VS Code window; do not publish). Use a small fixture folder and also the CraftConnect folder.
2. Open the webview developer tools (`Developer: Open Webview Developer Tools`) and capture the console and network errors for the chat view. Check: the view id `repoguide-rightchat` matches `package.json`, `sidebarProvider.ts` resolves the webview, `webviews/sidebar/index.html` and `sidebar.js` load, the Content-Security-Policy and `localResourceRoots` allow them, and the `.vscodeignore` does not exclude them from the package.
3. Find why "RepoGuide: Ready" appears twice in the status bar (two status items, or the extension activating twice) and fix it if it is ours.
4. Determine whether the failing built-in extensions are caused by the debug host or by RepoGuide (for example, something in our activation that breaks the `vscode` module). Test by launching the same host with RepoGuide disabled.
5. Check what the chat view shows when Ollama is not running or the model is not pulled. A blank panel is not acceptable: it must show a clear message with the next step.

Outcome for Part A: either a root cause with a fix and a test, or a documented conclusion (for example "debug host only, works in packaged install") with the evidence. If the chat cannot be made reliable in this time box, mark it "experimental, needs Ollama" in the README and stop showing a broken empty panel.

## Part B: demo grade

1. Add `npm run demo`: one command that builds if needed, indexes a bundled small fixture repo, applies a scripted edit (the CLOSE_TIMEOUT style change from `docs/demo/DEMO_SCRIPT.md`), prints the briefing, then shows one `check_claims` example (one confirmed, one contradicted, one cannot determine). It must clean up after itself and leave the fixture unchanged. Fail with a clear message if prerequisites are missing.
2. Make the terminal output readable in a recorded video: consistent headers, no stack traces, no absolute paths from the owner's machine, no debug noise.
3. Make `docs/demo/DEMO_SCRIPT.md` match what the command prints now, with the exact commands and expected output. Remove or fix any step that no longer matches.
4. Fresh clone test on Windows: clone to a new folder, run the README quick start and `npm run demo`, record the time and any warnings. Fix README steps that are wrong or missing.
5. Add a short "Known limits" block near the top of the README that matches `docs/RESULTS.md` (what works with the measured numbers, what is experimental, what does not exist yet). Keep wording that does not overclaim.
6. Add the MCP demo path: confirm `docs/demo/MCP_TRANSCRIPT.md` still matches the real tool output, and add a copy-paste MCP config snippet for Claude Code that was tested.
7. Check that the repo front page is clean: no stray files at root, no leftover scratch files, working links in README and docs.

## Tests and verification

- Add tests for anything you change in code (status bar single item, empty-state message, demo command). `npm run compile && npm run lint && npm run test:unit` must pass.
- Report the numbers with denominators: launch modes tried and result of each, fresh-clone time, tests run.

## Report

Write `docs/tasks/T-029-demo-grade.report.md`: what was done, the root cause or the conclusion with evidence, deviations, the Definition of Done checklist item by item, commits (short SHAs), what is uncommitted. Add the ledger rows, a `docs/BUILD_LOG.md` line, and the index entry in `docs/tasks/README.md`. Commit the report and docs together. Do not push.
