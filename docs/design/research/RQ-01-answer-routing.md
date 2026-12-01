# RQ-01 Answer routing: planner strategies and typed deterministic answerers

**Task:** T-010 Part B. **Date:** 2026-12-01. **Feeds:** decision D1 (routing). **Requirements:** T1, T2, T3, T7, P1, Q1-Q5, Q8, Q9, U1; principle 1 ("compute what can be computed").

**Evidence-strength labels:** **[peer]** peer-reviewed or benchmark with code; **[docs]** official docs or a maintained project; **[pract]** practitioner write-up; **[mkt]** marketing or SEO, unverified. Code claims use [source]/[verified-live]/[ledger] as in `REQUIREMENTS_GAP_MATRIX.md`.

## Problem

Every answer in the product today is written by the 7B, including questions the index can answer exactly (`queryDispatcher.ts:1085` is the only answer producer [source]). On the stage-2 call-graph set the 7B was correct on 13 of 28 with the right edges in every prompt, while a fixed template over the same graph was correct on 19 of 28 with no false claims (S2, GO). T1 (≥ 80% on structured questions with zero false claims), P1 (< 2 s) and U1 (a meeting answer you can repeat) cannot be reached while the model is the only route. The question is how the planner should decide which questions are answered by computation, which by the model, and how the two are combined.

## Options

**A. Typed deterministic answerers behind the existing regex planner ("compute first").** The planner classifies the question into a typed intent with slots (locate X; callers of X; callees of X; value of X; condition for X; impact of X; does the code do X). Each intent has a deterministic answerer that queries the index (symbol table, facts, program graph) and returns a structured result: found facts, unresolved sites, and a status (complete, partial, cannot determine, not found). The model is called only to phrase the result in plain words (D10) or when no answerer applies. Slot filling (which symbol does "the retry delay" mean?) uses the index: exact symbol match first, then BM25 over unit names, then the 3B/7B to pick among index candidates, never to invent a name.

**B. Staged localisation, then model (Agentless pattern).** Keep the model as the writer, but replace "retrieve then pack 46k chars" with fixed stages: file-level localisation, then class/function, then lines, each narrowing the next. No agent loop; the pipeline decides the steps.

**C. Graph-navigating agent (LocAgent / CodexGraph pattern).** Give the model tools over a code graph (search entity, traverse edges, fetch code), or let it write graph queries (Cypher), and let it decide how to navigate.

**D. Hybrid: A for typed questions, B for open questions, and a "facts packet" handed to the model for mixed ones.** The planner routes by class: Q1-Q4, Q8, Q9 go to answerers; Q5 assembles answerer outputs (calls plus conditions) into an ordered skeleton the model phrases; Q6/Q7 go to staged retrieval plus the model with claim checks (D5).

## Published evidence

- **Agentless** (Xia et al., 2024, arXiv 2407.01489): a fixed localise → repair → validate pipeline with hierarchical localisation (files, then classes/functions, then edit locations), combining model and classic IR. It beat the open-source agents of its time on SWE-bench Lite (32%, at about $0.70 per issue). [peer] https://arxiv.org/abs/2407.01489. Follow-up work finds function-level granularity gives the best downstream repair rate (arXiv 2604.00167). [peer, preprint]
- **LocAgent** (Chen et al., ACL 2025): a heterogeneous graph (files, classes, functions; imports, calls, inheritance) plus graph tools for an agent; a fine-tuned Qwen2.5-Coder-32B reached up to 92.7% file-level localisation on their Loc-Bench. [peer] https://aclanthology.org/2025.acl-long.426. Note the model size: 32B fine-tuned, not a stock 7B.
- **RepoGraph** (Ouyang et al., ICLR 2025): a line-level repository graph as a plug-in to existing SWE-bench methods; gains for all four methods it was added to. [peer] https://arxiv.org/abs/2410.14684
- **CodexGraph** (Liu et al., NAACL 2025): static analysis builds a code graph database; the agent writes graph queries (Cypher). Evaluated on CrossCodeEval, SWE-bench, EvoCodeBench with strong models. [peer] https://aclanthology.org/2025.naacl-long.7/
- **Text-to-Cypher with small models.** Neo4j's Text2Cypher work (arXiv 2412.10064) found large foundation models best and fine-tuned smaller models promising but not production-ready by Neo4j's own description. [peer, preprint] In an enterprise benchmark (PIPE-Cypher, arXiv 2606.08481) several public 8B Text2Cypher fine-tunes scored 0 execution accuracy. [peer, preprint; numbers from search snippets, not checked against the paper's tables] Synthetic-data fine-tuning lifts 4B-8B models a lot on their own benchmarks (Auto-Cypher, arXiv 2412.12612). [peer, preprint] **Reading:** a stock 7B writing graph queries against our schema is high-risk; a query that parses can still answer a different question, and nothing checks that.
- **Our own:** graph-only 19 of 28 vs 7B 12-13 of 28; better on 13, worse on 4 paired (symbol-only view) (GO). The graph-only misses were callbacks and nested subjects (#102, #103), i.e. answerer gaps that show up as "partial" rather than false claims. [verified-live, ledger]

## Fit with our constraints

| | C2 laptop | C3 7B/cloud | C4 scale | C5 languages | P1 < 2 s |
|---|---|---|---|---|---|
| A answerers | Good: index queries, no model for the facts | Same answers with either; model only phrases | Needs per-symbol queries on disk stores, not whole-graph JSON (RQ-03) | As good as the facts per language; Java needs extraction (RQ-02) | Yes for the fact part; phrasing adds model time unless a template is shown first |
| B staged localisation | Several model calls per question | Works better with strong models | Narrowing is the right shape for scale | Language-neutral | No |
| C graph agent | Many model calls; long contexts | Evidence is with 32B+ fine-tuned or frontier models | Good in principle | Neutral | No |
| D hybrid | Good | Good | Good | Good | Yes for typed classes |

## Effort

A: medium. The resolution and description code exists (`callEdgeFacts.ts` `resolveSubjects`, `describeSubject`; `scripts/graph_only_answers.js`), the fact store has the value and condition facts; new work is the intent/slot layer, answerers for Q1, Q3, Q4, Q8, Q9, the "cannot determine" logic, and the gate accepting a deterministic result as verified (AB 6.4). B: medium-high (replaces packing). C: high, and it conflicts with C2/C3. D: A plus B for the open classes.

## Risks

- **Misrouting.** A question routed to an answerer that cannot answer it gets a confident partial answer. Mitigation: every answerer returns an explicit status and the unresolved sites; route to the model when the status is "cannot determine" only for explanation, never to fill the facts.
- **Slot filling errors.** The wrong subject (#92: raw question words as hints) gives a correct answer to the wrong question. Mitigation: show the resolved subject in the answer ("Callers of `Table.insert` in `tinydb/table.py`").
- **Coverage ceiling.** If the facts are not in the index, routing does not help. T-008 measures that ceiling.

## What to measure to decide

- **T-008** (coverage study): the FULL share per class is the deterministic ceiling. If Q1-Q4 FULL share is ≥ 80%, option A/D can reach T1.
- **Routing accuracy:** on the 82 classified questions, does the regex/intent classifier put each question in the right class? Not in any phase-2 task; it can be computed in T-008 from the classification it already produces (proposed addition, see synthesis).
- **GO re-run on all structured classes**, not just call-graph: answerer correctness for Q1/Q3/Q4 with the same scorer.

## Tentative recommendation

**Option D (typed deterministic answerers for structured classes, staged retrieval plus checked model output for open classes).** The model never writes Cypher or other queries; its routing role is limited to choosing among index candidates. **Confidence: high** that typed answerers beat the 7B on Q2 (measured), **medium** for Q1/Q3/Q4 (plausible from the fact types, not measured), **low-medium** for Q5 (needs ordered assembly, #90).
