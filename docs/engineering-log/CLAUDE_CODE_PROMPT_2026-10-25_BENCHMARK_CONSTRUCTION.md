Build and run a pre-registered, frozen evaluation benchmark for RepoGuide, then measure the current build on it. This is an evidence-building task. Change NOTHING under src/, tests, fixtures, or eslint. You may add: docs/engineering-log/ files, eval_data/benchmark/ (manifest, questions, ground truth), eval_data/runs/ (retained artifacts), and scripts/ (a runner). No gate or prompt tuning, no fixes, no "while I'm here" changes. Do not commit.

WHY
Every investigation since Oct 22 is bounded by about 30 labeled answers, most produced inside the development loop. We cannot state the real wrong-answer rate, the gate's catch rate by claim type, or whether the confidence badge separates right from wrong. Known: 6e caught 0 of 3 wrong urllib3 drafts; the badge rests on one real check (#78, no candidate rule passed); about half of wrong drafts are model misreads with all needed evidence present (state-of-product report); retrieval/packer causes are a minority (#77, #84). We need a real denominator on untouched code. Read first, do not re-derive: docs/ISSUE_LEDGER.md, STATE_OF_PRODUCT_INVESTIGATION_2026-10-25.md, 77_TRUNCATION_CONFIRMATION_2026-10-25.md, SAFE_FIXES_BUNDLE_2026-10-25.md.

PHASE A: CONSTRUCT AND FREEZE (no model runs, do not index-and-ask before this phase is finished)

A1. Pick 3 public repos. Hard rules:
- Untouched: not axios, yarn, medusa, node-retry, tenacity, urllib3, CraftConnect, sampler, commander.js, date-fns, redux, zod, nor anything in eval_repos/ or tmp_repos/ or mentioned in docs/ (search to confirm).
- Languages: one Python, one TypeScript/JavaScript, one Go (only if RepoGuide's Go support is real; check src/ for the Go extractor and state what you verified; if Go is not supported, use a second Python or TS/JS repo from a different domain and say why).
- 4k to 40k lines each, different domains (not all retry/backoff/HTTP clients), with real numeric defaults and non-trivial conditionals.
- Clone outside the repo, shallow, pin each commit SHA. Record repo, SHA, line counts, and the reason for the choice.
- Label them: repo A and repo B are DEVELOPMENT repos. Repo C is SEALED: its per-answer details are written to a separate appendix file and must not be used to tune anything; only its aggregate rates are reported in the main report.

A2. Write 18 questions per repo (54 total). Natural developer wording; NOT shaped to trigger or avoid any gate; do not run the product to test wording. Quotas per repo:
- numeric default or constant (what is X's default / what value is used when Y): 4
- branch condition (what happens when X is falsy, missing, or exceeds Y): 4
- call graph (what calls X, what does X call): 3
- definition location (where is X defined / implemented): 3
- control-flow trace across 2 or more functions: 2
- hypothetical with a stated number ("what if the limit is set to 7?"): 2
Spread them across at least 6 distinct files per repo. Include at least 2 questions per repo whose true answer is "the code does not do that / not supported" (negative-existence questions), since pillar four is about knowing limits.

A3. For every question write ground truth from reading the code yourself, with file:line at the pinned SHA:
- REQUIRED facts: a short checklist of atomic facts a correct answer must contain (each with file:line).
- WRONG patterns: concrete wrong answers a model would plausibly give (so adjudication is mechanical).
- Claim type tag from the quota list above.
Scoring rubric, fixed now: CORRECT = all required facts present and no contradicting claim; PARTLY = some but not all required facts, or the right conclusion with a wrong mechanism; WRONG = misses the key fact or states a contradicting one; ABSTAINED = the product declined.

A4. Freeze: write eval_data/benchmark/manifest.json (repos, SHAs, question ids, claim types, dev/sealed flag, rubric) and docs/engineering-log/BENCHMARK_PREREGISTRATION_2026-10-25.md; compute and record a SHA-256 of the questions and ground-truth files. State the mtimes. Do not edit any of these after Phase B starts. If you find a ground-truth error later, do not edit: record it as an erratum in the results doc and report results both ways.

PHASE B: RUN ONCE AND RETAIN EVERYTHING

B1. Index each repo fresh with the CURRENT build. Use qwen2.5-coder:7b. One run of all 54 questions, no retries, no re-asking, no prompt changes. Record the git state of the working tree (git rev-parse HEAD, git status --short summary) because it is dirty, so the exact build must be identifiable; also record the hash of src/query/answerGate.ts and src/prompts/evidencePrompt.ts.
B2. Write scripts/run_benchmark.js (no changes under src/) so this exact benchmark can be re-run on a future build and diffed against this run. It must read manifest.json, take the model name as a parameter, and write artifacts in the layout below. Reuse scripts/replay_prompt_from_run.js and existing harness code where possible.
B3. Retain, per question, under eval_data/runs/2026-10-25_benchmark/<repo>/<qid>/: the full prompt sent to the model (capture it directly, do not rebuild it), the evidence packet, which units and facts were packed (with scores and truncation), the full draft, every CheckOutcome with diagnostics, the confidence badge, and the final delivered/revised/withheld text. If the harness does not save the prompt, capture it with the runner script. Keep the repo copy small (compress); also copy a gzipped full set to <RUNS_DIR>\2026-10-25_benchmark\ and record both paths. This closes ledger #83 for this benchmark only.

PHASE C: ADJUDICATE AND MEASURE (this is the deliverable)

C1. Adjudicate each DRAFT against the frozen rubric, and separately what the USER saw (delivered, revised with caveat, withheld). Show the checklist result per question (which required facts were present). Because one reader scores, mark every PARTLY or borderline call and list the 10 most borderline for the human to spot-check.
C2. Headline numbers, each with a denominator and a 95% Wilson interval, split overall / dev repos / sealed repo:
- draft accuracy: CORRECT / PARTLY / WRONG
- user-visible accuracy
- by claim type (flag cells under 5 explicitly)
- Gate: of WRONG or PARTLY drafts, how many withheld or revised (catch rate); of CORRECT drafts, how many withheld or revised (false-block rate); by check id and by claim type; how many WRONG drafts were delivered unflagged.
- Badge: confidence distribution among CORRECT vs WRONG/PARTLY; what fraction of delivered wrong drafts carried high.
- 6e: engaged on how many, catches, false flags, misses.
- Abstention/limits: on the negative-existence questions, did the product say the code does not do it, or invent it?
C3. Error taxonomy of every WRONG or PARTLY draft, traced from the RETAINED prompts: R1 retrieval miss (needed code not in evidence), R2 retrieval partial, R3 packed-away (in packet, not in prompt), M1 model misread (all needed facts in prompt), M2 fabrication, I1 index gap (code exists, no unit), Q ambiguous question or disputed truth. One primary cause each with the evidence. Counts with denominators. This says where the next investment belongs.
C4. Compare with prior claims: for each prior finding (6e 0 of 3 catch, about half misreads, retrieval a minority, badge not discriminating, type D rate), say whether this benchmark supports, contradicts, or cannot say. Name any ledger row whose estimate should change.
C5. Plain limits: 54 questions, one model, three repos, one adjudicator, a dirty build, questions written by the same agent that adjudicates. Do not extrapolate beyond the denominators. If a number is too small to read, say so.
C6. Recommendation, evidence only: rank the next candidate investments (retrieval/index, packer #84-86, prompt, model choice, new gate detection for the dominant uncovered claim types, badge signal) using C2 to C4 only, state the single biggest remaining unknown and the smallest measurement that resolves it.

OUTPUT FILES
- docs/engineering-log/BENCHMARK_PREREGISTRATION_2026-10-25.md (frozen in Phase A)
- docs/engineering-log/BENCHMARK_RESULTS_2026-10-25.md (main report: aggregates for the sealed repo only)
- docs/engineering-log/BENCHMARK_SEALED_APPENDIX_2026-10-25.md (per-answer details for repo C)
- eval_data/benchmark/manifest.json, questions and ground-truth files, scripts/run_benchmark.js, eval_data/runs/2026-10-25_benchmark/
Label every claim [verified-live], [source], [ledger], or Unknown / not measured.

DEFINITION OF DONE (CLAUDE.md, adapted)
1. Phase A files frozen and unedited after Phase B started; mtimes and SHA-256 stated; any erratum handled as specified.
2. Exactly one run; the full artifacts for all 54 questions exist, including the captured prompt.
3. Every rate has a denominator and interval; no cell under 5 is read as a rate.
4. No changes under src/, tests, fixtures, or eslint. State the build identity (HEAD, dirty summary, gate/prompt file hashes).
5. Ledger: update rows whose estimates changed (#1, #49/#78, #68, #72, #77, #83 at least), add rows for any new issue found, fixed or not. Update CLAUDE.md-required docs only if they claim numbers this benchmark changes.
6. Clones deleted after retained artifacts are saved; no scratch files outside test/, scripts/, eval_data/. Do not commit.
