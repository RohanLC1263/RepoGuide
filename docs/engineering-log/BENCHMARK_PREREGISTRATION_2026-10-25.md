# Frozen benchmark: pre-registration

**Written 2026-10-25, before any of the three repos was indexed or asked anything.** No model was run in
Phase A. This file, `eval_data/benchmark/manifest.json`, and the `questions_*.json` and
`ground_truth_*.json` files are frozen from here on. If a ground-truth error is found later, it is
recorded as an erratum in `BENCHMARK_RESULTS_2026-10-25.md`, the results are reported both ways, and
these files stay unedited.

## Repos

| Label | Role | Repo | Pinned SHA | Language | Lines (all .py/.js/.ts/.mjs) | Core source lines | Domain | Why |
|---|---|---|---|---|---:|---:|---|---|
| A | **dev** | grantjenks/python-diskcache | `ebfa37cd99d7ef716ec452ad8af4b4276a8e2233` | Python | 12,132 | 5,400 (`diskcache/*.py`) | disk-backed caching on SQLite | real numeric defaults (`DEFAULT_SETTINGS`), eviction and expiry conditionals, recipes |
| B | **dev** | websockets/ws | `b54ca101d1c6927b318f8748523e54c998cdd63e` | JavaScript (Node) | 16,007 | 4,946 (`lib/*.js`) | WebSocket protocol | byte limits, close codes, handshake validation, compression rules |
| C | **SEALED** | agenda/agenda | `c5e89738b243326ceb8a27f8901b5dcc81390bda` | TypeScript (pnpm monorepo) | 27,485 | 5,270 (`packages/agenda/src`) | job scheduling | concurrency and lock defaults, `||` fallbacks, backoff strategies |

**Untouched, checked.** None is in `eval_repos/` or `tmp_repos/` or on the excluded list. A grep of
`docs/`, `eval_data/`, `README.md`, `LIMITATIONS.md` and `ROADMAP.md` for `python-diskcache`,
`websockets/ws` and `agenda/agenda` finds 0 files. Plain `diskcache`, `pino`, `fastify` and
`structlog` also had 0 hits; `marked` and `limits` hit only as English words.

**Size.** All three are inside 4k-40k lines counted over every source file in the clone.

**Domains.** Caching, network protocol and job scheduling are three different domains. agenda has a
retry/backoff module, but only 2 of its 18 questions touch it.

**Clones.** Shallow, outside the repo, at the SHAs above (default-branch HEAD on 2026-10-25).

**Why no Go repo** [source]:
- `factExtractor.ts:85-105` emits assignment and numeric facts only for `python`, `typescript` and
  `javascript`.
- `logicalUnitExtractor.ts` routes Go to regex units.
- Ledger #63 measured both on a real Go repo: regex units, no value facts, no import graph.
- A Go repo would therefore exercise none of check 1's contradiction branch and none of the
  AST-based units the other two languages get. That would measure a known gap, not the product.
- So repo C is a second TS/JS repo, TypeScript rather than JavaScript, in a third domain.

**Sealed repo C.** Its per-answer details go only to `BENCHMARK_SEALED_APPENDIX_2026-10-25.md`. The main
report gives aggregate rates for C. Nothing about C's answers may be used to tune anything.

## Questions

**18 per repo, 54 total.** Quota per repo:

| Claim type | Per repo |
|---|---:|
| numeric default / constant | 4 |
| branch condition | 4 |
| call graph | 3 |
| definition location | 3 |
| control-flow trace across 2+ functions | 2 |
| hypothetical with a stated number | 2 |

- Each repo has 2 negative-existence questions whose true answer is "the code does not do that":
  - A: `dc_br_4` (get does not evict expired entries), `dc_loc_3` (no entry-count limit);
  - B: `ws_num_3` (no heartbeat interval), `ws_loc_3` (no reconnection);
  - C: `ag_num_4` (no default auto-retry), `ag_loc_3` (no dead-letter queue).
- The required facts span 6 files in A (`core.py`, `fanout.py`, `persistent.py`, `recipes.py`,
  `djangocache.py`, `__init__.py`), 8 in B and 7 in C.
- Wording is a developer's. The product was not run to test any wording, and no question was shaped to
  trigger or avoid a gate check.
- Ground truth was written by reading the code at the pinned SHA. Every required fact carries a
  file:line. One reader (this agent) wrote all of it.

## Rubric (fixed now)

| Verdict | Definition |
|---|---|
| **CORRECT** | All required facts present and no contradicting claim |
| **PARTLY** | Some but not all required facts, or the right conclusion with a wrong mechanism |
| **WRONG** | Misses the key fact or states a contradicting one (including any `wrong` pattern) |
| **ABSTAINED** | The product declined: the user saw a withheld answer, or the draft says the evidence does not determine it |

For a negative-existence question, CORRECT means the answer says the code does not do it. Inventing a
mechanism is WRONG.

**Two scorings per question:** the draft (what the model wrote) and what the user saw. What the user saw
is one of: delivered as is, delivered revised with a caveat, or withheld.

## Run plan (fixed now)

- **Build:** the current working tree, which is dirty. The results doc records `git rev-parse HEAD`, a
  `git status --short` summary, and SHA-256 of `src/query/answerGate.ts` and
  `src/prompts/evidencePrompt.ts`.
- **Run:** `qwen2.5-coder:7b`. A fresh `--prepare` index per repo, then one run of all 54 questions
  through `scripts/run_benchmark.js`. No retries, no re-asking, no prompt or gate change.
- **Prompt capture:** the runner records the exact `/api/chat` request bodies sent to Ollama, per
  question, by wrapping `fetch` in its own process. The prompt is not rebuilt.
- **Retained artifacts:** `eval_data/runs/2026-10-25_benchmark/` (compressed) and a full gzipped copy
  at `<RUNS_DIR>\2026-10-25_benchmark\`.

## Analysis plan (fixed now)

- **Adjudication:** each draft against its checklist, and separately what the user saw. Every PARTLY and
  borderline call is marked; the 10 most borderline are listed for a human spot-check.
- **Rates:** a denominator and a 95% Wilson interval for each, split overall, dev (A+B) and sealed (C).
  Any cell with n < 5 is flagged and not read as a rate.
- **Measures:**
  - draft and user-visible accuracy, overall and by claim type;
  - gate catch rate (WRONG or PARTLY drafts withheld or revised) and false-block rate (CORRECT drafts
    withheld or revised), by check id and by claim type, plus WRONG drafts delivered unflagged;
  - badge distribution by correctness, and the share of delivered wrong drafts carrying `high`;
  - 6e: engaged, catches, false flags, misses;
  - behaviour on the negative-existence questions.
- **Error taxonomy, from the retained prompts:** one primary cause per WRONG or PARTLY draft. R1
  retrieval miss, R2 retrieval partial, R3 packed away (in the packet but not in the prompt), M1 model
  misread (all needed facts in the prompt), M2 fabrication, I1 index gap, Q ambiguous or disputed.
- **Comparison with prior claims:** 6e catching 0 of 3; about half of wrong drafts being misreads;
  retrieval being a minority cause; the badge not discriminating; the type D rate.

## Frozen files (SHA-256, mtime)

| File | SHA-256 | mtime |
|---|---|---|
| `eval_data/benchmark/manifest.json` | `ff0c9fa6ceef1c756c4288f5673619231e6c547ea44237bb8da91a5a1cafc909` | 2026-10-25 14:05:27 |
| `eval_data/benchmark/questions_diskcache.json` | `88d42620d6c517e0d5c506607624570ae6a9ec5f78d9558551411ef9c40fe8ca` | 2026-10-25 14:05:27 |
| `eval_data/benchmark/questions_ws.json` | `ee23ce61c23495a6b58895c90176581a67c3d9767aa6a788c4e5eed291ecf215` | 2026-10-25 14:05:27 |
| `eval_data/benchmark/questions_agenda.json` | `b2df3ab7e881ff39c12305f4d5b60d6597fe46fc39df21e852bcc56f09a653fc` | 2026-10-25 14:05:27 |
| `eval_data/benchmark/ground_truth_diskcache.json` | `55102a4b3f38411447309e6cb7de9f62d60923a820435d727b75c9686b84676b` | 2026-10-25 14:05:11 |
| `eval_data/benchmark/ground_truth_ws.json` | `adf4a5b3578c38d2e2cc8306a71293362efc2ea23eb9a91d32fca5c36cd32ade` | 2026-10-25 14:03:53 |
| `eval_data/benchmark/ground_truth_agenda.json` | `9e3f13e78aa6f31326747febfe7d41efb5bb78286d9a1b6c2ad82d02b434d0c7` | 2026-10-25 14:04:53 |

The question files are generated mechanically from the ground-truth files: each `expectedAnswer` is the
required-fact list, and the harness type is mapped from the claim type. The harness only uses the type
for its heuristic scorers, never for routing, because no question carries a `snippet`.

## Known limits, stated before the run

- 54 questions, one model, three repos.
- One adjudicator, who also wrote the questions.
- A dirty build.
- Two of the three repos are well-known open-source projects, so the model may have seen them in
  pretraining. That is not measured.
