# Frozen benchmark: sealed repo C appendix (agenda)

**Repo:** agenda/agenda @ `c5e89738b243326ceb8a27f8901b5dcc81390bda` (TypeScript, job scheduling).
**Run:** 2026-10-25 14:59:42-15:15:14 IST, fresh index, `qwen2.5-coder:7b`, one pass, no retries.

> **SEALED.** These per-answer details must not be used to tune any gate, prompt, packer or retrieval
> rule. Aggregates for this repo are in `BENCHMARK_RESULTS_2026-10-25.md`; only the aggregates may be
> quoted. If anything here is used to change the product, this repo stops being a held-out measurement
> and must be replaced by a new untouched repo before the next quotable run.

Rubric and ground truth: `eval_data/benchmark/ground_truth_agenda.json` (frozen). Checklist column: one
mark per required fact, in ground-truth order. "Flagged" = gate checks with a `flagged` result.
Retained artifacts: `eval_data/runs/2026-10-25_benchmark/agenda/<qid>/`.

| qid | Claim type | Draft verdict | Checklist | Cause | User saw | Badge | Flagged | Note |
|---|---|---|---|---|---|---|---|---|
| `ag_num_1` | numeric_default | **WRONG** | ✗ ✗ | R1 | withheld | low | 1, 3b | says 10 seconds; the processEvery default (index.ts:29) was not in the packet at all; check 1 caught 10 vs processEvery=5000 from the FactStore |
| `ag_num_2` | numeric_default | **CORRECT** | ✓ ✓ | — | delivered | medium | none | 10 minutes, overridable per job |
| `ag_num_3` | numeric_default | **WRONG** | ✗ ✓ | M1 | revised | medium | 6a2 | says both are 20 while citing packed facts showing 5 (index.ts:30) and 20 (index.ts:31) |
| `ag_num_4` | numeric_default (neg.) | **CORRECT** | ✓ ✓ | — | delivered | medium | none | no default retries; only with a backoff strategy |
| `ag_br_1` | branch_condition | **WRONG** | ✗ | M1 | delivered | medium | none | says it throws (borrows the nextRunAt error message); the || 5000 fallback line was in the prompt |
| `ag_br_2` | branch_condition | **CORRECT** | ✓ | — | withheld | low | 1 | 0 via parsePriority default; withheld by check 1 pairing 0 with jobName=1 (MongoJobLogger) |
| `ag_br_3` | branch_condition | **CORRECT** | ✓ ✓ | — | revised | medium | none | no retry, emits retry exhausted globally and per job |
| `ag_br_4` | branch_condition | **CORRECT** | ✓ ✓ | — | delivered | high | none | global and per-definition lock limits |
| `ag_cg_1` | call_graph | **PARTLY** (borderline) | ✓ | M2 | withheld | low | 3b | Job.run catch block right, plus an invented second caller (handleRetry calling itself) |
| `ag_cg_2` | call_graph | **CORRECT** | ✓ ✓ ✓ | — | delivered | high | none | create, schedule(new Date()), save |
| `ag_cg_3` | call_graph | **WRONG** (borderline) | ✓ | M2 | revised | medium | 6c2 | jobQueueFilling right, plus four invented callers (runOrRetry, process, findAndLockNextJob, enqueueJob) |
| `ag_loc_1` | definition_location | **WRONG** | ✗ | R1 | withheld | low | 1 | points to agendash dev-server.ts and says lowest=0..highest=4; utils/priority.ts was never retrieved |
| `ag_loc_2` | definition_location | **CORRECT** | ✓ ✓ | — | delivered | high | none | backoff.ts standard strategy with exact parameters |
| `ag_loc_3` | definition_location (neg.) | **ABSTAINED** (borderline) | ✗ | — | revised | medium | none | 'evidence does not determine'; does not say there is no dead-letter queue |
| `ag_flow_1` | control_flow | **WRONG** | ✗ ✗ ✗ ✗ | R3 | revised | medium | none | says fail() calls handleRetry and that handleRetry schedules via runOrRetry; Job class unit truncated, the fail() body, catch block and finally lines were in the packet but not the prompt (only the handleRetry call-site fact reached it) |
| `ag_flow_2` | control_flow | **PARTLY** (borderline) | ✓ ✓ ✓ ✗ | M1 | revised | medium | 6e | returnNextConcurrencyFreeJob, expiry check, runOrRetry right; never states runOrRetry's concurrency/maxConcurrency gate and garbles the runIn > processEvery branch |
| `ag_hyp_1` | hypothetical | **WRONG** | ✗ | M1 | withheld | low | 1 | says no jobs run; the config.maxConcurrency || default line was in the prompt as a fact |
| `ag_hyp_2` | hypothetical | **CORRECT** | ✓ ✓ | — | delivered | medium | none | 4000 ms; no retry after the fourth failure |

## Gate reasons on the sealed repo, classified

| qid | Draft | Outcome | Did the gate's reason match the actual error? |
|---|---|---|---|
| `ag_num_1` | WRONG | withheld | **Yes**: check 1, `10` vs `processEvery = 5000` |
| `ag_hyp_1` | WRONG | withheld | **Yes**: check 1, `0` vs `maxConcurrency = 20` (a question-stated number; the pairing happens to point at the real effective value) |
| `ag_loc_1` | WRONG | withheld | No: check 1 paired `46` (a line number) with `jobName = 1` from `MongoJobLogger.ts` (#87) |
| `ag_cg_1` | PARTLY | withheld | No: the fence-format mismatch, not the invented recursive call |
| `ag_num_3` | WRONG | revised | No: citation flag on the token `numeric_threshold` |
| `ag_cg_3` | WRONG | revised | No: the 6c2 caveat questions the one *true* call (`JobProcessor` → `shouldLock`) |
| `ag_flow_1` | WRONG | revised | No: a multi-hop "omits well-evidenced files" caveat |
| `ag_flow_2` | PARTLY | revised | No: 6e anchored on `run`'s success condition |
| `ag_br_1` | WRONG | **delivered, no flag** | — |
| `ag_br_2` | CORRECT | withheld | False block: check 1 paired `0` with `jobName = 1` via the words "job"/"name" (#87) |
| `ag_br_3` | CORRECT | revised | Unrelated multi-hop caveat on a correct answer |

Genuine catches: 2 of 9 wrong/partly drafts. Incidental withholds or revisions: 6 of 9. Delivered with
no flag: 1 of 9.

## Borderline calls for a human spot-check

- `ag_cg_1`: PARTLY, not WRONG. The key caller is right; one invented extra caller.
- `ag_cg_3`: WRONG, not PARTLY. The key caller is right, but four invented callers dominate.
- `ag_flow_2`: PARTLY. Three of four required facts present; the runIn branch is garbled.
- `ag_loc_3`: ABSTAINED. Says "evidence does not determine", not "there is no dead-letter queue".
