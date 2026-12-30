# T-029 report: blank chat panel and demo grade

**Date:** 2026-12-30. **Result:** the blank panel was a RepoGuide bug in every launch mode, not a debug host problem. It is fixed, along with a worse one found on the way: RepoGuide stopped Git and other extensions from working in the same window. `npm run demo` shows the whole preview in one command; a fresh clone reaches the end of it in 42.2 s. Everything is [verified-live] unless marked.

## 1. Part A: root causes

The owner's state (two "Ready", blank view, only `Workspace root` in the output, "EventEmitter is not a constructor") was reproduced in full with a paused debug launch.

| # | Symptom | Cause | Evidence |
|---|---|---|---|
| 1 | Built-in extensions fail to activate (#171) | `extension.ts` imports `MiniEvalRunner`, which imports `queryPipelineHarness.ts`. That file replaced `require('vscode')` with a small stub for the whole extension host | 5 to 11 failed activations in each of 7 launches, including the packaged install. 0 in 2 launches of the same host with a stub extension instead of RepoGuide. 0 after the fix. The new test fails without the guard |
| 2 | Blank chat view (#172) | VS Code waits for `activate()` to return before it asks for a view's content [source: VS Code 1.151.1 workbench code], and ours returned only after the index was built and Ollama had answered | Registering the view earlier did not help: the panel stayed blank in a live run. Returning at once did |
| 3 | Blank for good under F5 (#173) | In a paused debug launch VS Code's `fetch` never settles and ignores its abort signal, and startup waited for it | Logpoints stop at the first `fetch` in `startupCheck`. 9 of 9 paused launches, one of them with an unrelated extension. `http.get` to the same URL took 15 ms. Why VS Code does this: Unknown |
| 4 | Two "Ready" items (#174) | Two status bar items created in `extension.ts`, not two activations | [source] and screenshots |

Also checked: the view id matches `package.json`, both scripts load with status 200, no CSP is set on the page and `localResourceRoots` covers the files, and the package contains them.

### Fixes

- The harness leaves `vscode` alone when the real API is present.
- `activate()` returns at once. The view shows "RepoGuide is starting", then "Building the index", then the chat, or the error if startup fails. Commands run meanwhile wait for startup.
- Startup requests are limited to 3 s whether or not the request can be aborted.
- With Ollama down or a model missing, the chat lists the exact commands and has a "Check again" button.
- One status bar item, starting as "Starting...".

### Launch modes after the fix

| Mode | Small fixture | CraftConnect |
|---|---|---|
| F5 (paused debugger) | pass; chat says Ollama did not answer and suggests Ctrl+F5 | pass, same notice |
| Ctrl+F5 (no debugger) | pass | pass |
| Packaged `.vsix` install | pass | pass |

6 of 6: startup text shown, chat loaded, one status item, 0 failed activations of other extensions. Before the fix, 4 of 4 combinations tried broke other extensions and showed two status items (F5, Ctrl+F5 and packaged on the fixture; Ctrl+F5 on CraftConnect). The view stayed blank for the whole run under F5 and in the packaged install, and until indexing or loading finished in the other two.

| Model state (fixture, simulated through settings) | Chat shows |
|---|---|
| Ollama unreachable | what to install and run; "who calls destroy" was still answered, without a model |
| Model not pulled | the `ollama pull` command; a question that needs it returns `Ollama chat failed: Not Found` |
| Models present | a reply after 47 s, in the 1 question tried; the answer gate withheld it as unverified (below) |

**How the launches were done:** by script, in isolated VS Code 1.151.1 profiles, reading the workbench and webview through the DevTools protocol. F5 was reproduced with `--inspect-brk-extensions` and a scripted debugger client, not by pressing F5 in VS Code.

## 2. Part B

| Item | Result |
|---|---|
| `npm run demo` | 4.4 s built, 8.2 s in a fresh clone. Uses the real indexer, briefing and MCP server on a temporary copy; 1 confirmed, 1 contradicted, 1 cannot determine; copy deleted, fixture unchanged, no local paths, no stack traces (tested) |
| Demo script | Rewritten around the command; expected output pasted from a real run. The longer `ws` version was rerun and its briefing matches line for line |
| README | "Known limits" table near the top, `npm run demo` in the quick start, timings updated |
| MCP transcript | 8 of 8 calls replayed on the fresh clone: every field shown is the same, apart from index build times |
| MCP config | The README snippet worked through Claude Code 2.1.358 (`claude -p`, sonnet): contradicted, confirmed, cannot determine |
| Front page | 24 tracked files at root, none stray. 49 local links in tracked docs, 0 broken |

**Fresh clone (local clone, because GitHub does not have these commits; warm npm cache):**

| Clone | `npm ci` | Compile | Demo | **Total** | then: clone `ws` | Index `ws` | Briefing |
|---|---|---|---|---|---|---|---|
| 7.2 s | 16.1 s | 10.7 s | 8.2 s | **42.2 s** | 3.3 s | 42.8 s | 3.5 s |

Warnings: 6 npm deprecation warnings, 25 audit findings (#168), and Node's SQLite experimental warning from `npm run index`. T-028 measured 15.6 s for the `ws` index; the reason for 42.8 s today was not investigated.

## 3. Deviations and findings

- **Not read:** auto mode blocked reading the owner's VS Code logs, CraftConnect's `.repoguide` folder and VS Code's `argv.json`. The root cause rests on the reproduction instead.
- **One warning to check:** one launch reported errors in `argv.json`, a file all VS Code builds share, when two instances started at the same moment. No later launch did. Its current state was not checked.
- **CraftConnect** was opened by the extension as the task asks, so RepoGuide may have updated files in its `.repoguide` folder.
- **Logic problem found, not fixed (#175):** that one written answer was withheld because `30` "contradicts CLOSE_TIMEOUT=30000". If the draft said 30 seconds, it was right. For the video, use `npm run demo`, not the chat.
- **The extension's export changed** from `{ queryPipeline }` to `{ started }`. Only the repository's own tests used it. `investigationUI.test.ts` was updated but not run; it needs `CRAFTCONNECT_PATH`.
- **Removed a stale note** in `docs/DETAILS.md` about a `better-sqlite3` install step that no longer exists.
- **Known, not changed:** two tracked scripts in `scripts/briefing-eval/` contain a local user path (#166, owner decision).

## 4. Definition of Done

1. **Tests pass:** yes. Compile clean, lint 0 errors, node 1261/1261, mocha 16 + 14, jest 208/208, Extension Host 9/9. 16 tests added.
2. **Real entry point:** yes. All new modules are imported from `src/extension.ts` or `sidebarProvider.ts`; `scripts/demo.js` runs the shipped programs.
3. **No orphans:** yes. The second status item and the late view registration are gone.
4. **Scratch cleaned:** yes in the repository. Test profiles, packages and clones are in the session's temp folder.
5. **Docs updated:** README, DETAILS, CONTRIBUTING, RESULTS (the stale #163 remark), ARCHITECTURE_AS_BUILT, CHANGELOG, demo script, transcript.
6. **Ledger:** #171, #172, #174 fixed; #173 and #175 open.

## 5. Commits (not pushed)

- `93ee181d` Part A
- `3ede52d7` Part B
- this report, the build log line, the index row and the README and transcript check notes

Left uncommitted, not from this task: `docs/tasks/T-030-offline-chat-exploration.md`, `scripts/repro_knowledge_hotspots_hang.js`, `scripts/repro_orchestrator_state_rollback.js`, `scripts/token-spike/results/runs.jsonl`.
