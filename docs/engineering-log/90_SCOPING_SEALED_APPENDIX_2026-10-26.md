# Ledger #90 scoping: sealed repo C appendix (agenda)

> **SEALED.** Per-question detail for agenda only. Nothing here may be used to choose or justify a design;
> the main report (`90_CALLGRAPH_CONTROLFLOW_SCOPING_2026-10-26.md`) uses agenda's aggregate counts only.

## Part 0: predictions (written 2026-10-26 at the same moment as `90_SCOPING_PREDICTIONS_2026-10-26.md`)

Same inputs (question text and frozen ground truth only), the same caveat (I adjudicated these drafts on
2026-10-25), and the same codes. This section is not edited after the analysis; the analysis is appended below it.

| qid | Truth (edges) | Dominant failure | Graph-only answer | Reasoning |
|---|---|---|---|---|
| `ag_cg_1` | `Job.run` (catch block) → `this.handleRetry` | G3 | CORRECT | unique method name, `this.` call in the same class |
| `ag_cg_2` | `Agenda.now` → `this.create`, `job.schedule`, `job.save` | G3 | PARTLY | `create` is a `this.` call; `schedule` and `save` are calls on another object (`job`), and `save` is defined in several backends |
| `ag_cg_3` | `JobProcessor.jobQueueFilling` → `this.shouldLock` | G3 | CORRECT | unique method name, `this.` call |
| `ag_flow_1` | `Job.run` catch → `fail()` → events → `handleRetry` → backoff → `nextRunAt`; finally unlock and save | G4 | n/a | ordering across methods plus the no-backoff condition |
| `ag_flow_2` | `jobProcessing` → `returnNextConcurrencyFreeJob` → expiry check → `runOrRetry` concurrency gate | G4 | n/a | conditions across functions |

## Analysis (appended 2026-10-26, after the dev analysis; retained artifacts only)

- **Basis.** Retained artifacts only (`eval_data/runs/2026-10-25_benchmark/agenda/`, `adjudication.json`). Agenda was not re-cloned or indexed, so it has no Part 3 graph check and no graph-only answers (Unknown / not measured).
- **Sealed.** Nothing here was used to choose or justify a design.
- **Frozen section.** The predictions section above is unchanged. This file's SHA-256 before this append was `fa36acf120b12b05f046ae2d3e337a3585446f79fa6cdabdd3dd7a1ab29f6d6b`.

| qid | Graph/flow items in packet | In prompt | Call facts packet / prompt | Delivered (2026-10-25) | Actual code | Predicted |
|---|---|---|---|---|---|---|
| `ag_cg_1` | 30 | 2 | 266 / 21 | PARTLY (M2, invented a second caller) | G3 | G3 |
| `ag_cg_2` | 70 | 0 | 9 / 8 | CORRECT | none (no failure) | G3 |
| `ag_cg_3` | 49 | 10 | 369 / 12 | WRONG (M2, four invented callers) | G3 | G3 |
| `ag_flow_1` | 66 | 0 | 34 / 21 | WRONG (R3, the Job class unit was truncated; the `fail()` body, catch and finally were in the packet, not the prompt) | G4 + G2 | G4 |
| `ag_flow_2` | 66 | 1 | 373 / 2 | PARTLY (M1, omits the concurrency gate) | G4 | G4 |
| **Total** | **281** | **13** | | | | |

- Provider targets were raw question words here too, e.g. `["Trace","happens","when","job","processor"]` for `ag_flow_1`.
- Most graph items were neighbours of `Job` or `Agenda`.
- The `ag_cg_2` prediction named a dominant failure for a question the product answered correctly. That is a miss in the prediction's framing, not a failure.
