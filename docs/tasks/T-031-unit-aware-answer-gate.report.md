# T-031 report: unit-aware number checks (ledger #175)

**Date:** 2026-12-30. **Result: 4 of 4 pre-registered bars pass.** A correct "30 seconds" for `CLOSE_TIMEOUT = 30000` is no longer withheld for its number. **The exact T-029 question is still withheld**, because the gate reads a line number in a citation id as a value (#176). Results are [verified-live] unless marked.

## 1. Design

Full text: `docs/design/UNIT_AWARE_GATE.md`. It combines options A and C:

- **Both units explicit, conversion exact:** confirmed / supported. The code's unit comes only from the last word of the name (`TIMEOUT_MS`).
- **Both explicit, not equal:** contradicted / withheld.
- **Equal only if the code uses a unit it does not state:** `cannot_determine` in `check_claims`. In chat, the answer is delivered with a note and the badge cannot be "high".
- **Anything else:** as before.

`Timeout` is not accepted as a unit, although the task lists it as an example: it says "time", not whether the code counts milliseconds or seconds. Option B (a new verdict) was not needed. Option D (ask the model) puts a model in the safety path.

Both callers use one new module, `src/checker/quantity.ts`.

## 2. Bars

| # | Bar | Result | |
|---|---|---|---|
| 1 | 0 new false `confirmed` on the frozen sets | `claims_S5` **0/205**; value set 27/27, 8/8, **0 false values** | pass |
| 2 | No adversarial case confirmed or supported | `check_claims` **0/30**; gate **0/27** (26 withheld, 1 not read by the gate; 3 cases cannot run there) | pass |
| 3 | At least 90% of right-or-open cases as expected | `check_claims` **35/37 = 94.6%**; gate **31/31** (3 of these expect "not read by the gate") | pass |
| 4 | #175 no longer withheld, not confirmed | delivered with the note | pass |

The two misses are "thirty seconds" and "five minutes" (A23, A24). They were predicted: number words are not read.

**What these numbers do not show:**

- **Bar 1 is a regression check only.** None of the 137 `value_of` claims in `claims_S5` has a unit, so the new rule never ran on that set. All 1,315 verdicts and reasons are identical before and after.
- The case table was written by the implementer, an AI session. It tests the stated rule, not how often real answers use units.
- A separate sweep test compares 14,801 combinations of number, unit and name against amounts computed separately. All agree.

**Stored chat drafts:** 126 drafts replayed without store facts, 0 outcomes changed. One is a useful negative: "10 seconds" for `processEvery = 5000` is still withheld.

**Suite:** compile clean; lint 0 errors, 946 warnings (unchanged); node 1,271/1,271; mocha 16/16 and 14/14.

## 3. Live chat answers

Real MCP server and local 7B model.

- **The draft T-029 did not save.** On the demo repository the same question gave "`CLOSE_TIMEOUT` ..., which is set to 30000 milliseconds (30 seconds)": correct, unit included. That is a new run, so the T-029 draft itself stays Unknown.
- **That question:** 2 of 2 runs withheld, now only because `13` in `[id: lib/connection.js::close::method::13]` "contradicts" `CLOSE_TIMEOUT` (#176).
- **"How long does the socket wait for the close handshake, in seconds?":** answered "30 seconds" and delivered with the note.
- **A bug the tests missed:** a later check rebuilt the answer from the draft and dropped the note when evidence was missing. Fixed before the commit, with a regression test taken from the live draft.
- **On `ws`** the gate has no number for `CLOSE_TIMEOUT` at all (#178), so chat cannot check it there.

## 4. Deviations

1. `scripts/unit_gate/value_set.js` was written for this task, because the T-024 harness was never committed. Its first version counted C06's listed branch value as a false value. That was fixed before the pre-registration commit.
2. Before the first run of the case table, a review narrowed one rule: a unit under a name that states none can create a conflict only for percentages. Otherwise "5 minutes" for `timeout = 5` would have been withheld.
3. After the case table passed, two gate defects were fixed: the dropped note, and "30,000 seconds" being supported through a second name with no unit. All checks were re-run on the final code.
4. One existing test expectation changed on purpose: the reason text for "1 GB" against `2 ** 30`. The verdict is the same.

## 5. Remaining risks

- A name that lies about its unit is believed.
- Rounded claims ("24.9 days") are contradicted when the name states a unit.
- "30 minutes" for `timeout = 30` is still supported in chat, and `300ms` is not read there (#177).

## 6. Definition of Done

1. **Tests pass:** yes, section 2. New: `src/test/checker/unitGate.test.ts`.
2. **Production entry point:** yes. `extension.ts` / `mcpServer.ts` → `QueryDispatcher` → `AnswerGate.verify` → `quantity.ts`, and `mcpServer.ts` → `computeClaims` → `checkValueOf` → `valueCompare.ts` → `quantity.ts`. Both were exercised through the MCP server; the VS Code panel was not opened.
3. **No orphans:** yes. One implementation, nothing left in parallel.
4. **Scratch cleaned:** yes in the repository. Clones and probe scripts are in the session's temp folder.
5. **Docs:** changelog, `ARCHITECTURE_AS_BUILT.md`, claims schema description, design doc.
6. **Ledger:** #175 fixed for units; #176, #177 and #178 added.

## 7. Commits

- `59acde1f` design, pre-registration, case table, value-set runner (before any logic change).
- `47cbeed9` the logic change and tests.
- docs: this report, ledger, build log, task index.

Not pushed. Left uncommitted, not from this task: `docs/tasks/T-030-offline-chat-exploration.md`, `scripts/repro_knowledge_hotspots_hang.js`, `scripts/repro_orchestrator_state_rollback.js`, `scripts/token-spike/results/runs.jsonl`.
