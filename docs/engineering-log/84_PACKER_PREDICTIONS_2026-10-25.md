# Ledger #84: packer-rule predictions (written before any replay)

**Written 2026-10-25, after reading the packer (`src/prompts/evidencePrompt.ts:408-552`) and the
baseline ordering (Part 2 of `84_PACKER_SCOPING_2026-10-25.md`), before running either candidate rule.**
Not edited after the replay; mtime is stated in the scoping doc. The replay re-runs only the packer over
the six stored urllib3 baseline packets (`<RUNS_DIR>\2026-10-25_urllib3_77\baseline_run.json.gz`),
from a patched copy of the compiled packer outside the repo. No model.

## Rule A: cut-constant fact reserve (folds #77 into #84)

After the normal pack, for every packed item whose content was truncated, find packet facts of type
`constant` or `numeric_threshold` whose line lies inside that item's range and whose line text is not
in the truncated excerpt. Add them in retrieval-score order into a reserve of at most **1,200 chars**,
taken from the item budget (the last packed items are dropped until the reserve fits).

| Q | Predicted additions | Predicted displacement |
|---|---|---|
| n1 | `DEFAULT_BACKOFF_MAX` 120 (`:216`) facts; also `:220` 21600 if in packet | 1 tail item (rank ~47 small item) |
| n2 | `:216` 120 (`:220` already packed) | 0-1 tail items |
| n4 | `:216`, `:220` facts (irrelevant to n4) | 1 tail item |
| b1 | `:216`, `:220` facts only (irrelevant); **not** `DEFAULT_ALLOWED_METHODS` (its value fact is not in the packet) | 1 tail item |
| b4 | same as b1 | 1 tail item |
| f3 | same as b1; the `:202` `call_site` fact is not `constant`/`numeric_threshold`, so not added | 1 tail item |

Expected effect on the decisive gap: fixes n1's missing 120; does nothing for the method set (b1, b4, f3).

## Rule B: lower the high-score packing floor from 0.95 to 0.90

`HIGH_SCORE_PACKING_FLOOR` (`evidencePrompt.ts:250`) decides which items jump the blended sort.

| Q | Predicted new floor-tier items | Predicted change |
|---|---|---|
| n1 | unknown count of 0.90-0.95 items with lexRel > 0 | 0-2 swaps |
| n2 | `sleep_for_retry` (0.937, already packed); `parse_retry_after` (0.870) **not** promoted | no gain on the decisive unit |
| n4 | 0-2 | none on decisive lines (already present) |
| b1 | **`is_retry` (0.928) promoted and packed**; `_is_method_retryable` (0.199) not | displaces the last large container (`BaseHTTPResponse` or `RequestMethods`) |
| b4 | `_is_method_retryable` (0.199) not promoted | no gain |
| f3 | 0-2 | none on the decisive set |

## What would falsify these predictions

- Rule A adds `DEFAULT_ALLOWED_METHODS`'s value for any of b1/b4/f3 (would mean the fact is in the packet after all).
- Rule B fails to pack `is_retry` for b1, or packs `parse_retry_after` for n2.
- Either rule changes the packed set on n4 beyond the tail.
