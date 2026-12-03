# ADR-001 Answer routing: planner strategy and typed deterministic answerers

**Status:** Proposed (2026-12-03). **Task:** T-011. **Requirements:** T1, T2, T3, T5, T7, P1, C6, C7, Q1-Q11, U1 (later), U2, U4; principles 1, 2, 4, 5, 7. **Decision D1** in `docs/design/README.md`.

## Summary for the owner

Today every answer, even "what calls X?", is written by the small local model, and that model misreads facts it is handed (13 of 28 right with the right call edges in every prompt). A fixed template over the same index got 19 of 28 with no false statements. This ADR makes the planner decide, for every question, whether the index can answer it. If it can (where is X, what calls X, what is the default of X, what happens if Y, does the code do X at all, what breaks if I change X), a small dedicated "answerer" computes the answer from the index in under 2 seconds, with no model. The model only puts that result into plain words (ADR-005, ADR-007). Questions the index cannot answer (explain, why) still go to the model, with every sentence checked (ADR-006). Each answer names the thing it resolved ("Callers of `Table.insert` in `tinydb/table.py`"), so if RepoGuide misunderstood the question you see it immediately. How much of the benchmark this covers is measured by T-008; the routing design does not depend on the number, but the 80% overall target might (risk R2).

## Context

- **One answer producer.** The only synthesis call in the dispatcher is `queryDispatcher.ts:1085` [source]; the planner's `deterministic` strategy name means "regex planning", not "answer without the model" (`executionPlanner.ts:65, 458, 528, 578`) [source, GAP A1]. Every plan reaches synthesis (AB 4.1 step 6, AB 6.4 risk 2).
- **Measured gap.** 7B with explicit call edges in 28 of 28 prompts: 12 → 13 of 28 correct (S2). Deterministic graph-only answers over the same builder: 19 of 28 correct (symbol-only scorer), 0 false edges in 100 audited sites (GO) [verified-live, ledger #90]. Frozen benchmark: call graph 1 of 9, control flow 0 of 6, location 4 of 9, numeric defaults 8 of 12 (BENCH).
- **Existing parts to build on** [source]: the regex planner's 23 query types and 11 categories (`evidencePlanTypes.ts`; `executionPlanner.ts:13-24, 711-761`); `isCallGraphQuestion` (`callEdgeFacts.ts:64`), `resolveSubjects` (`:145`, resolves subjects against defined symbols, labels every definition of an ambiguous name), `describeSubject` (`:312`); the evaluation script `scripts/graph_only_answers.js` (GO); the three-valued condition evaluator `evaluateCondition` (`branchConsistencyVerifier.ts:251`) and `parsed_condition` facts (ledger #68); 21 fact types (`indexing/factTypes.ts`); the MCP data tools that already answer without a model (`mcpServer.ts:483-528`).
- **Research** [research, RQ-01]: Agentless-style fixed pipelines beat free agents of their time (arXiv 2407.01489); graph-navigating agents need 32B+ fine-tuned or frontier models (LocAgent, ACL 2025); small models writing graph queries are unreliable (Text2Cypher work, arXiv 2412.10064). Recommended option D (typed answerers for structured classes, staged retrieval plus checked model output for open classes).
- **Known answerer gaps** [ledger]: callbacks and nested subjects misdirect (#102, #93b), option callbacks leave no trace (#99), the "no callees" template lacks a cannot-determine line (#103), raw question words used as hints (#92).

## Options considered

| | Option | For | Against |
|---|---|---|---|
| A | Keep the model as the only writer; improve prompts and packing | Smallest change | Measured not to work for structured classes (S2: +1 of 28 with the right edges); cannot meet P1 |
| B | Typed deterministic answerers behind the existing planner, model only phrases or explains (RQ-01 option A/D) | Measured better on Q2 (GO); meets P1; T2 by construction; deterministic (C7); the same answerers serve MCP (ADR-010) | New intent/slot layer; misrouting risk; coverage ceiling unknown (T-008) |
| C | Staged localisation then model for everything (Agentless pattern) | Good for open questions and scale | Several model calls per question; still model-written facts; no P1 |
| D | Graph-navigating agent or model-written graph queries | Strong with large models | Conflicts with C2/C3 local default; small models write wrong queries that still parse (RQ-01) |

## Decision

**Option B, as the routing half of Architecture 1** (SYN): `ExecutionPlanner` classifies each question into one class Q1-Q11, fills slots from the index, and attaches an **answer route** to the plan. The dispatcher executes the route. The planner still never retrieves or answers (freeze Part 1 invariant kept); answerers are separate components that read stores.

### 1. Routes per class

| Class | Route | Answerer / path | Model's job |
|---|---|---|---|
| Q1 Locate | answerer | `locate`: symbol table, units, whole-repo lexical tier (ADR-003) | optional phrasing |
| Q2 Relations | answerer | `relations`: callers, callees, usages, importers from the one program graph (ADR-002), via `resolveSubjects`/`describeSubject` | optional phrasing |
| Q3 Values | answerer | `value`: `constant`, `numeric_threshold`, `config_value`, `environment_variable`, `assignment` facts | optional phrasing |
| Q4 Conditions | answerer | `condition`: `parsed_condition`/`guard_clause` facts + `evaluateCondition` when the question gives inputs; else lists the conditions | optional phrasing |
| Q5 Flow | answerer then model | `flow`: ordered call skeleton plus conditions from `relations` and `condition` | phrases the skeleton; checked (ADR-006) |
| Q6 Explain | open | one retrieval layer (ADR-004) | explains; sentences checked or labelled |
| Q7 Why / design | open | retrieval plus history sources (ADR-009 §5) | explains; always labelled interpretation |
| Q8 Impact | answerer | `impact`: direct callers/importers of the subject (graph), grouped by file | optional phrasing; explanation checked |
| Q9 Existence | answerer | `existence`: index-wide symbol and lexical search, then typed abstention | optional phrasing |
| Q10 Changes | change | change briefing pipeline (ADR-009) | summarises; checked |
| Q11 Why changed | change | commit messages and repo docs linked to the changed code (ADR-009 §5) | summarises; labelled interpretation |

### 2. Classification

1. **Rules first, deterministic.** The existing regex planner keeps classifying query types; a new mapping turns query type plus a small set of new patterns into a class. Existing mappings: `symbol_location` → Q1; `exact_constant`, `threshold`, `list_count`, `config_surface`, `fallback_chain` → Q3; `impact_analysis`, `change_impact_prediction` → Q8; `isCallGraphQuestion` true → Q2; `behavior_explanation`, `architecture_analysis`, `onboarding_analysis` → Q6; `decision_outcome_analysis`, `causal_analysis` → Q7. New patterns: Q4 ("what happens if/when", "under what condition", a question that assigns values), Q5 ("step by step", "what happens when … arrives/is called", "flow"), Q9 ("does … at all", "is there any", "do we ever"), Q10 ("what changed", "since", "uncommitted", "this commit/branch"), Q11 ("why was … changed/added/removed"). Unmatched → Q6 (open), which is the safe default because open answers are labelled.
2. **Slots from the index, never invented.** Subject resolution order: exact defined symbol (`resolveSubjects`), `Class.method` and file qualifiers, then BM25 over unit names; the 3B model may only **choose among index candidates** when more than one fits and the rules cannot decide, and its choice must be one of the candidates (checked). Question words are never used as symbol hints (fixes the #92 shape for routed classes).
3. **Determinism (C7).** Same question, same index → same class, same slots, same route. The 3B choice runs at temperature 0, seed fixed, over a sorted candidate list.

### 3. Answerer contract (TypeScript, for the engineer)

```ts
type QuestionClass = 'Q1'|'Q2'|'Q3'|'Q4'|'Q5'|'Q6'|'Q7'|'Q8'|'Q9'|'Q10'|'Q11';
type AnswererId = 'locate'|'relations'|'value'|'condition'|'flow'|'impact'|'existence';

interface AnswerRoute {            // new field on ExecutionPlan
  questionClass: QuestionClass;
  kind: 'answerer' | 'open' | 'change';
  answerer?: AnswererId;
  slots: { subjectText: string; inputs?: Record<string, string | number | boolean>; scopePaths?: string[] };
  classifiedBy: 'rules' | 'rules+candidate_choice';
}

type AnswerStatus =
  | 'complete'          // every fact the question needs was found; no unresolved site in scope
  | 'partial'           // facts found, plus unresolved sites or heuristic edges (listed)
  | 'ambiguous_subject' // several index candidates; result per candidate
  | 'not_found'         // searched the covered scope, nothing matches (see ADR-006 for wording)
  | 'not_indexed'       // the scope the question needs is outside the coverage (ADR-003)
  | 'cannot_determine'  // resolution depends on runtime behaviour; reasons listed
  | 'not_applicable';   // the answerer cannot answer this question shape -> fall back to 'open'

interface AnswererResult {
  schemaVersion: 1;
  answerer: AnswererId;
  status: AnswerStatus;
  subject: ResolvedSubject | null;        // what was actually answered about; always rendered
  candidates: ResolvedSubject[];          // for ambiguous_subject
  facts: ComputedFact[];                  // each with repo-relative file, line, basis
  unresolved: UnresolvedSite[];           // call sites the graph could not resolve, with reason
  abstention?: { kind: 'not_in_code' | 'not_indexed_yet' | 'cannot_determine_statically'; reasons: string[] };
  coverage: { indexedFiles: number; totalFiles: number; scopeCovered: boolean; note?: string };
  indexSnapshot: string;                  // index generation id + HEAD sha (+ working-tree hash)
  timingMs: number;
}

interface ComputedFact {
  kind: 'definition'|'call_edge'|'usage'|'import'|'value'|'condition'|'condition_outcome'|'impact'|'existence_hit';
  symbol: string; file: string; line: number; endLine?: number;
  value?: string;                          // for values and condition outcomes
  basis: string;                           // e.g. 'ast', 'graph:receiver_type', 'graph:unique_name', 'scip', 'lexical'
  precision: 'precise' | 'heuristic';      // heuristic bases (#96) are shown as "likely", never counted as checked
  sourceId: string;                        // repo-relative store id (no absolute paths, #88/#108)
}
```

Answerers are pure functions of (slots, index snapshot); they make no model call and no network call. A result is wrapped into the evidence packet as a **computed item** (one item type, `computed_answer`), so the freeze rule "EvidencePacket is the only synthesis input" still holds (see the freeze amendment draft).

### 4. Misrouting

| Failure | What happens |
|---|---|
| Open question routed to an answerer | The answerer returns `not_applicable` when its slots do not fit (no resolvable subject, inputs missing for an evaluation); the dispatcher re-routes to `open` once, and records `rerouted: true` |
| Wrong subject resolved | The opening always names the resolved subject and its file; the "Details" layer lists other candidates. The user sees the mismatch; nothing is hidden |
| Several candidates | `ambiguous_subject`: answer per candidate (at most 3, others listed), as `resolveSubjects` already labels every definition |
| Answerer finds the facts incomplete | `partial` with unresolved sites listed; the model is **never** asked to fill missing facts, only to explain what is listed (principle 4) |
| Structured question routed to `open` | Still answered by the model with sentence checking (ADR-006); counted in routing accuracy |

Every route decision is logged in the query telemetry (class, rule id, candidates, final status) so routing accuracy can be measured on every benchmark run.

## Consequences

**Good.** T1/T2 rest on index precision (95-100% sampled, GP) instead of model reading; P1 becomes reachable (no model on the fact path); answers are deterministic (C7); the same answerers are the MCP tools (ADR-010) and the U2 caller lists (ADR-009); gate false blocks (#72, #73, #87) cannot hit computed answers, which helps T5.
**Bad.** A new classification layer with its own errors; the template wording can feel stiff (ADR-007 handles it); answerers expose index gaps directly (callbacks #102, nested functions #93b, option callbacks #99) as `partial` answers, which is honest but visible; two answer shapes (computed and open) must share one renderer (ADR-007).

## Conditions and measurements

- **T-008 (coverage and routing accuracy).**
  - *Answerers as the main path for Q1-Q4, Q8, Q9:* decision holds if T-008 shows the FULL share on those classes is **at least 60%** on the dev repos. If it is **between 30% and 60%**, the answerers still ship, but the extraction work T-008 names as closing most of the gap is scheduled before the open-question work. If it is **below 30% because the questions need runtime knowledge**, T1/T7 go back to the owner (risk R2) before more answerer work.
  - *Rules-only classification:* holds if the regex planner's mapping puts **at least 90%** of the T-008 questions in their pre-registered class (Q1-Q4, Q8, Q9 counted separately from Q5-Q7). If below 90%, add the constrained candidate-choice step to classification too (the 3B chooses among at most three rule-proposed classes, output checked to be one of them), and re-measure.
- **T7 (80% overall) review.** If T-008's "FULL plus honest abstention" share plus the open-class accuracy T-013 reports cannot reach 80%, the owner reviews the target (R2); this ADR does not lower it.
- **Every benchmark run** reports routing accuracy and, per answerer, the share of `complete` answers that are correct (expected near graph precision; T6).

## Migration notes

- **Changed:** `ExecutionPlanner.plan` gains the `AnswerRoute` field and the class mapping (`executionPlanner.ts:312-500`); `QueryDispatcher` executes routes before synthesis (`queryDispatcher.ts:698-771`, `:1085`).
- **New:** `src/answerers/` (one module per answerer, `AnswererResult` types). Why new: no existing component computes answers; `callEdgeFacts.ts` becomes the core of `relations` (moved, not copied) and `scripts/graph_only_answers.js` is retired once the product path reproduces its 19 of 28.
- **Kept:** the regex planner, query types and categories (categories still select retrieval channels for the open route); the 3B intent call only where candidate choice needs it (today it runs on every chat question, `queryDispatcher.ts:722`).
- **Removed (after measured replacement, principle 7):** the LLM planner's role in choosing answer paths; the `deterministic` strategy name is renamed to avoid confusion with deterministic answers.
- **Order:** `relations` first (measured), then `locate` + `existence`, `value`, `condition`, `impact`, `flow` (see the build plan in `docs/design/FIRST_RELEASE_DESIGN.md` section 7).
