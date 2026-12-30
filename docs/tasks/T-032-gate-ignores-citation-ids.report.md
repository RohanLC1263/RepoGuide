# T-032 report: the answer gate must not read citation ids as values (ledger #176)

**Date:** 2026-12-30. **Result: 4 of 4 pre-registered bars pass.** The T-029 question is now delivered, with its unit note and a note about its wrong citation. Results are [verified-live] unless marked.

## 1. Cause

The gate already skipped numbers in `[id: ...]` when the id is in the evidence packet (#64). **Here the model had made the id up.** It wrote `lib/connection.js::close::method::13`; the packet has no entry for `close`, which starts at line 20. The id was not skipped, so `13` was compared with `CLOSE_TIMEOUT`.

Two more real formats had the same problem:

- **Ids with `]` in the name**, such as `[Symbol.iterator]` in `axios`: the bracket was cut at the first `]`.
- **`lib/connection.js:20`**, the form the prompt itself shows.

`check_claims` does not have the problem. It reads a structured value, not answer text, and a value with a marker in it stays `cannot_determine` (tested).

## 2. The rule

`docs/design/UNIT_AWARE_GATE.md` section 8; code in `src/query/citationIdSpans.ts`. Digits are skipped only inside:

1. an id that is exactly in the packet;
2. an id whose file, name and unit type are in the evidence and whose line alone is wrong. The user sees that marker, so the answer gets a note and the badge cannot be "high";
3. a file and line inside an evidence entry.

Everything else is checked as before: broken brackets, several ids in one bracket, unknown files or names, lines past the evidence. Skipping never makes a number supported.

## 3. Bars

| # | Bar | Result | |
|---|---|---|---|
| 1 | 0 new false confirmed or supported on the frozen sets and the T-031 table | `claims_S5` **0/205**; value set 27/27, 8/8, **0 false**; T-031 table unchanged (0/30 confirmed, 0/27 supported) | pass |
| 2 | 0 wrong prose numbers supported | **0/14**; also 0/21 malformed or invented markers | pass |
| 3 | At least 95% of the citation cases as expected | **25/25** (9/25 before) | pass |
| 4 | T-029 question delivered in at least 2 of 3 live runs, unit note present | **3/3**, unit note in all 3 | pass |

**Further checks:**

- **Wrong number beside a marker:** 180 generated answers (6 markers, 10 wrong values, 3 positions). All withheld.
- **Real ids:** all 4,257 unit ids from 7 indexed repositories are recognised. With the line moved past the evidence, 0 are.
- **Stored drafts:** 126 replayed, 0 changes in outcome or text. In 4 drafts, line numbers such as `index.ts:30` no longer count as supported values.
- **All 1,315 `claims_S5` verdicts and reasons are identical** before and after. This shows no regression only: the set has no answer text.

**Suite:** compile clean; lint 0 errors, 946 warnings (unchanged); mocha 16/16 and 14/14. Node lane: first run 1,278/1,279, second run 1,279/1,279 on the same code. The failure was the known flaky alias test (#169, `timingMs` 0 against 1).

## 4. Live drafts

"why does the socket wait before it is destroyed?", demo repository, MCP server, local 7B model, about 52 s each. **The three drafts are byte-identical, so this is one sample, not three.** The same draft is also case `M03`, so it is not held-out evidence.

> The socket waits before being destroyed because of the `CLOSE_TIMEOUT` constant, which is set to 30000 milliseconds (30 seconds) [id: 837b5d1ac9cd8afbe3d4004e17642478]. This timeout is used in the `close` method of the `Connection` class [id: lib/connection.js::close::method::13]:
>
> *(the `close()` code, quoted correctly)*
>
> When the `close` method is called, it sends a 'close' message to the socket and then sets a timeout using `setTimeout`. The `terminate` method, which destroys the socket, is called after the `CLOSE_TIMEOUT` period has elapsed. This ensures that the socket has enough time to properly close and clean up before being destroyed, which helps prevent data loss or other issues that could arise from abruptly closing a socket.

Delivered after "The evidence does not determine the full answer due to missing facts." and followed by:

> RepoGuide could not confirm a unit: the answer says 30 seconds, and the code sets `CLOSE_TIMEOUT` to 30000 (lib/constants.js:4) without saying the unit. They agree only if the code counts in milliseconds.

> RepoGuide could not match a citation: `[id: lib/connection.js::close::method::13]` is not in the evidence. The file and the name are, so check the line before you rely on it.

A correct answer now carries three caveats. That is honest but heavy; T-030 should look at how it reads.

## 5. Deviations and limits

- No case, expectation or bar was changed after the pre-registration.
- The "before" numbers for the frozen sets are the T-031 results. No `src/` file changed between them and this task.
- The replay runs without store facts, as in T-031.
- The cases were written by the implementer, an AI session.
- **Not fixed, by the task's rule:** prose such as "line 20" or "version 8.18.0" is still read as a value (#179).
- **Remaining risk:** a wrong value written as the line of an otherwise valid id is not compared with anything. It gets the note and is never supported.

## 6. Definition of Done

1. **Tests pass:** yes, apart from the flaky #169 in one of two runs. New: `src/test/query/citationGate.test.ts`, 7 tests; `citationIdSpans.test.ts` extended.
2. **Production entry point:** yes. `mcpServer.ts` / `extension.ts` → `QueryDispatcher` → `AnswerGate.verify` → `findCitations`; run live through the MCP server. The VS Code panel was not opened.
3. **No orphans:** yes. `findCitations` replaces `findCitationIdSpans`; checks 1 and 6a2 share it.
4. **Scratch cleaned:** yes in the repository. Probe scripts and clones are in the session's temp folder.
5. **Docs:** changelog, `ARCHITECTURE_AS_BUILT.md`, design doc section 8.
6. **Ledger:** #176 fixed, #179 added, #169 and #175 updated.

## 7. Commits

- `d8674847` design section, pre-registration, case table (before any logic change).
- `6740ee90` the logic change and tests.
- docs: this report, ledger, build log, task index.

Not pushed. Left uncommitted, not from this task: `docs/tasks/T-030-offline-chat-exploration.md`, `scripts/repro_knowledge_hotspots_hang.js`, `scripts/repro_orchestrator_state_rollback.js`, `scripts/token-spike/results/runs.jsonl`.
