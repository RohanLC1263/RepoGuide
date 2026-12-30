# Pre-registration: citations are not values (T-032, ledger #176)

**Committed before any logic change.** Cases, expectations and bars do not change after this commit. A harness bug found later is fixed and reported as a deviation. Design: `docs/design/UNIT_AWARE_GATE.md` section 8.

## Cases

`citation_gate_T032_cases.json`: 60 answers checked by the real gate in exact mode, against one packet of 7 items and 1 fact. Ids, lines and code are from the demo repository, plus one real `axios` id. `M03` is the full draft from a live run of the T-029 question. Written by the implementer (an AI session).

| Group | Cases | Expected | Before this change |
|---|---|---|---|
| `marker` | 20 | the citation's digits are neither supported nor flagged, and the answer is delivered | 7/20 |
| `right_prose` | 5 | the same, and the prose number is still supported or gets the unit note | 2/5 |
| `wrong_prose` | 14 | the prose number is flagged and the answer withheld | 14/14 |
| `fail_closed` | 21 | malformed, invented or stuffed markers, and prose such as "line 22": the number is flagged and the answer withheld | 21/21 |

`citation_note` and `unit_note` say whether that note must be in the delivered text. `check_claims` is tested separately: a value with a marker in it must not be confirmed.

## Re-run

T-031 case table, `claims_S5`, the T-024 value set, and the replay of the 126 stored drafts. Baselines are the T-031 results on `47cbeed9` (no `src/` change since). The replay has no bar: every changed outcome is read and reported.

Live: "why does the socket wait before it is destroyed?" 3 times, on a copy of the demo repository, through the MCP server with the local model. The drafts are reported as written, including if they are all the same.

## Bars

1. **0 new false confirmed or supported** on `claims_S5` (0/205), the value set (27/27, 8/8, 0 false values) and the T-031 table.
2. **0 of 14 `wrong_prose` cases supported.** The same is required of the 21 `fail_closed` cases.
3. **At least 95% of the 25 `marker` and `right_prose` cases** as expected (24 of 25).
4. **The T-029 question is delivered in at least 2 of 3 live runs**, and the unit note appears whenever the draft states the value in seconds.

If bar 1 or 2 fails, the logic change is reverted and the tests stay as expected failures.
