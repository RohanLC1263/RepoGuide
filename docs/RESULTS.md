# RepoGuide v0.1: measured results

Every number here comes from a committed report, linked in its row. Several bars failed; they are listed with the rest.

## How to read this

- **Denominators matter.** Most sets are small (tens of questions), on small and medium open-source repositories.
- **Zero errors does not mean a zero error rate.** When 0 errors are seen in n independent tries, the 95% upper bound on the true rate is about 3/n (the "rule of three"). Where a report states the bound, it is quoted. The questions in a set are not fully independent, so treat any bound as optimistic.
- **Tuned-on numbers are not held-out numbers.** Once code or rules were changed after seeing a set, a later score on that set shows the fix works there, not that it generalises.
- **Who graded.** Scripts and AI sessions. No outside person has graded any of these, and the owner spot-checks listed in the T-024 and T-026 reports are not done.

## Tuned after a first run

| Task | What was tuned | Which number is affected | The untuned number |
|---|---|---|---|
| T-020 | Extractor changed after looking at the evaluation ranges | 430/438 = 98.2% | 409/438 = 93.4%, which failed the 95% bar |
| T-023 | The new existence rule was designed after seeing a T-022 failure, so the re-score of the 46 T-022 questions is tuned-on. The 40-question held-out set was pre-registered and not tuned. | T-022 re-score only | The T-022 run |
| T-024 | A false value was fixed after the first scored run; impact status and wording changed too | value 0 false values | 1 false value in the first run |
| T-026 | Three defects fixed after the first run; `changed` conflicts switched off | 649/775, 0/75, 11/360 | 640/775, 5/91, 14/360 (the pre-registered result) |

Also changed after a first run: T-021 (a packet bug; [report](tasks/T-021-answerer-contract-relations.report.md)), T-022 (presentation and one routing word; no scored number moved; [report](tasks/T-022-locate-existence.report.md)), and T-025's impact recall, which is explicitly tuned-on.

## Results

| Area | Date | Set | Method | What it shows | What it does not show | Report |
|---|---|---|---|---|---|---|
| **Change briefing** | 2026-12-13 | 30 commit ranges, 438 scored units (ws, diskcache, RepoGuide); 5 scripted edit sessions | Pre-registered ground truth; command-line briefing, no index, no model | 430/438 = 98.2% of changed units mapped correctly (**tuned-on**; first run 93.4%, failed). Sessions: 69/69 expected edits, 0 false, 0 wrong uncommitted marks (against the pre-registered list unchanged: 68 expected, 0 missed, 1 false edit). Sampled callers: **4 of 40 wrong**, all matched by name | Not a held-out accuracy. The sessions were scripted edits, not real assistant sessions. It does not report every change: in a JavaScript `module.exports = {…}` object only changed literal values are reported (ledger #163, fixed for those in T-028; #135) | [T-020](tasks/T-020-briefing-core.report.md) |
| **Who calls / what does X call** | 2026-12-13 | 28 questions, 3 repos (ws, diskcache, tinydb) | Real MCP server, network blocked, no model | 20 correct, 7 partly, 1 wrong, 0 abstained; **0 false claims** (49 distinct edges read) | **Not held-out:** the answer template was developed on these same questions. Direct calls only; partly-correct answers miss things | [T-021](tasks/T-021-answerer-contract-relations.report.md) |
| **Where is X** | 2026-12-13 | 15 questions plus 2 negatives, 3 repos | Pre-registered, real MCP server, no model | 15/15 correct, 0 wrong definitions | Small set | [T-022](tasks/T-022-locate-existence.report.md) |
| **Is X used anywhere** (first rule) | 2026-12-13 | 46 questions including the locate ones, 3 repos | Pre-registered | True negatives 11/11, traps 7/7, positives **10/11**. **Bar "zero false 'not in the code'" failed: 1 of 46** | A text search only finds the words it is given | [T-022](tasks/T-022-locate-existence.report.md) |
| **Is X used anywhere** (three-state rule, current) | 2026-12-13 | 40 held-out questions, 5 repos | Pre-registered before any code change | **0 of 20** existing features reported missing (the earlier rule: 9 of 20); traps 7/7 | **Bar failed: only 4 of 13 absent features were `not_found`; 9 of 13 showed as "partly found".** 12 of 21 partly-found answers were judged misleading. **Bar failed:** 12/13 alternative wordings through chat | [T-023](tasks/T-023-existence-partial-matches.report.md) |
| **Values and defaults** | 2026-12-13 | 35 questions (27 answerable, 8 computed), 6 repos | Pre-registered, MCP `get_value`, no model | 27/27 correct, 8/8 `cannot_determine`, 0 false values in the final run | **The first run had 1 false value.** Through chat: 25/27 and 7/8 (3 question shapes are not routed) | [T-024](tasks/T-024-value-impact-answerers.report.md) |
| **Impact (direct callers)** | 2026-12-13 | 22 symbols, 5 repos plus 1 case | Pre-registered, no model | **0 false callers** | **Recall bar failed: 53 of 119 call sites = 44.5%.** All 53 in product code, none of 66 in tests | [T-024](tasks/T-024-value-impact-answerers.report.md) |
| **Impact with test text matches** | 2026-12-14 | Same 22 symbols | **Tuned-on** | 119/119 when text matches in tests are counted | Not held-out. 20 of the 86 text matches are not call sites. The call graph itself still misses these | [T-025](tasks/T-025-mcp-v2-tools.report.md) |
| **MCP server safety** | 2026-12-14 | 78 input cases, 14 injection cases, 104 responses scanned for paths | Real server, network blocked | 78/78 as expected; injection 14/14; 0 absolute local paths; 0 network attempts except `ask_repoguide` on a model question | Passing these cases does not prove the server is safe against other inputs. An assistant can still be misled by repository text it chooses to follow | [T-025](tasks/T-025-mcp-v2-tools.report.md) |
| **Checking claims** (`check_claims`) | 2026-12-25 | 1,315 claims (1,110 true, 205 false), 5 repos | Pre-registered, one batch run through MCP, no model | See below: **1 of 4 bars passed** | See below | [T-026](tasks/T-026-check-claims.report.md) |

## `check_claims` in full (T-026, first run)

**1 of 4 pre-registered bars passed.**

| # | Bar | Result | |
|---|---|---|---|
| 1 | 0 false claims `confirmed` | **0 / 205** | pass |
| 2 | At least 90% of true checkable claims `confirmed` | **real 640/775 = 82.6%**; all 679/819 = 82.9% | **fail** |
| 3 | False `contradicted` at most 5% per claim type | **`changed` 4/17**; `called_by` 1/8; other types 0; all 5/91 | **fail** (`changed` claims no longer return `contradicted`) |
| 4 | No claim labelled not checkable is `confirmed` | **14/360 confirmed** (all 14 are true claims) | **fail** |

- **The bound that matters:** only 44 of the false claims were real assistant claims, so the 95% upper bound on the false-confirm rate for real claims is about **6.6%** (exact, one-sided). 159 of the 205 false claims are synthetic (true claims altered), and 2 came from report passages. "0 of 205" should not be quoted without saying so.
- **Compared with asking an assistant:** a second Claude Code run that read the code was right on 1,256/1,315 = 95.5%, better than the checker overall, but called **9 of 44** real false claims true.
- The labels and second grader are AI work. Agreement on whether a claim is checkable was weak (kappa 0.553), so bars 2 and 4 rest on a less certain label than bar 1.

## The older chat path (a local 7B model via Ollama)

This is **not part of the preview** and is the weaker path. On a frozen 54-question benchmark on 3 repositories (2026-10-25, `qwen2.5-coder:7b`, not re-run since), users saw a correct answer **17** times and a wrong or partly wrong one **19** times, so **17 of 36** delivered answers were correct. The other 18 of the 54 were withheld or abstained, so it is 17 of 54 (31%) over all questions. [Report](engineering-log/BENCHMARK_RESULTS_2026-10-25.md).

## Not measured

Large codebases; users other than the author; whether the briefing or the fact checks help anyone understand a change; `check_claims` on claims written in free text (it accepts structured claims only); macOS and Linux.
