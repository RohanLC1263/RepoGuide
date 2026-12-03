# ADR-006 Verification and trust: sentence-level claim checking, typed abstention, the label

**Status:** Proposed (2026-12-03). **Task:** T-011. **Requirements:** positioning (section 0), T2, T3, T4, T5, T6, T9, Q9, U2, U4; principles 3 and 4; ledger #78, #88, #89, #98, #103, #111. **Decision D6.** Details conditional on T-009 and T-006.

## Summary for the owner

The headline promises "every claim checked against your code". This ADR defines exactly what that means and how the product earns it. Every sentence of an answer or briefing that names code (a function, a file, a value, a "calls", a condition) is compared with RepoGuide's index of your repository before you see it. Sentences that match get a check mark; sentences RepoGuide cannot check get "not checked"; sentences that contradict the code are removed and replaced by what the code actually says, with a note. One wrong sentence no longer hides the whole answer. When the honest answer is "no", RepoGuide says which kind of no: **"not in the code"** (it searched everything it indexed), **"not analysed yet"** (that part of the project is not indexed), or **"cannot be determined from the code alone"** (it depends on what happens at runtime), with the reason. The label at the top describes what was checked ("Checked against your code", "Partly checked: 3 of 4 statements", "Not checked: explanation"), not how many internal tests ran. The unchecked "Change Impact Analysis" text appended to answers today is removed.

## Context

- **Badge does not separate right from wrong** [source, ledger #78]: `high` when ≥ 3 checks applied and none flagged (`queryDispatcher.ts:224, 271-302`); checks 6d and 5 almost always apply and never flag; `high` right 10 of 16 (63%); wrong answers carried `high` 6 of 19 vs correct 10 of 17, overlapping intervals (BENCH). No re-weighting met the pre-set bar.
- **Gate behaviour** [source, AB 4.1 step 7]: 16 numbered checks over free prose by pattern; block replaces the whole answer (`withheldAnswer.ts:70`); 15 of 54 benchmark answers were withheld messages; 7 of 22 correct drafts withheld or caveated (T5 32%); check 6c2 cannot parse the call claims stage-2 answers make (#98); caveats are prepended in internal words (GAP A3).
- **Abstention** [ledger #89, #103]: negative-existence questions: 2 of 6 said absent, 3 abstained vaguely, 1 invented; the graph-only template lacked a cannot-determine line.
- **Appended unchecked text** [source, ledger #111]: mentor insights appended after the gate (`queryDispatcher.ts:906-911`); 8 of 28 stage-2 after-run answers carried a "Change Impact Analysis" or "Architecture Insights" block, one self-contradictory (GAP A1, A3 example 5).
- **Research** [research, RQ-06]: verbalised confidence is overconfident (Xiong et al., ICLR 2024); conformal abstention needs calibration sets and sampling (breaks C7 at our data size); claim-coverage labels plus typed abstention recommended. FActScore-style atomic checking against a source (RQ-05).
- **Precision bound:** graph precision 95-100% sampled (GP) is the ceiling of "checked" for relation claims; T6 asks ≥ 95%.

## Options considered

| | Option | Verdict |
|---|---|---|
| A | Label from verified-claim coverage, per sentence | Directly what T4/T6 measure; deterministic; needs claim extraction |
| B | Model-reported confidence or self-consistency | Overconfident; breaks C7; rejected |
| C | Calibrated / conformal abstention | Needs per-repo calibration data we do not have; rejected for the product label |
| D | Typed abstention states | Cheap; supports T3 and Q9 |
| E | Keep the gate's whole-answer pass/revise/block and re-weight the badge | Measured not to work (#78); whole-answer blocking drives T5 |

## Decision

**A + D, at sentence level, replacing the whole-answer badge.**

### 1. What "checked against your code" means (the definition shipped in the product and on the accuracy page)

> A statement is **checked** when every reference it makes to your code (a name, a file and line, a value, a call or import relation, a condition and its outcome) was compared with RepoGuide's index of your repository at the snapshot shown, and each one matched a fact the index holds with a **precise** basis. "Checked" does not mean the explanation around those references is the only reading, that the code behaves this way at runtime, or that the index is perfect: relation facts are measured at 95-100% precision on sampled repositories (published on the accuracy page, ADR-012).

### 2. The checker (evolves `AnswerGate`)

```ts
type SentenceVerdict =
  | 'checked'          // >= 1 code reference, all matched precise facts
  | 'partly_checked'   // some references matched, others not checkable (listed)
  | 'not_checked'      // names code, but no reference is of a checkable type, or only heuristic facts
  | 'contradicted'     // a reference conflicts with a fact (wrong caller, value, file, condition outcome)
  | 'no_code_claim';   // connective or plain sentence with no code reference

interface CodeClaim {
  type: 'exists' | 'defined_in' | 'calls' | 'called_by' | 'imports' | 'value_of' | 'condition_outcome' | 'changed' | 'count';
  subject: string; object?: string; file?: string; line?: number; value?: string;
  span: [number, number];                          // character span in the sentence
  verdict: 'match' | 'conflict' | 'unknown' | 'heuristic_only';
  evidence?: ComputedFact;                          // the fact it matched or conflicted with
  correction?: ComputedFact;                        // for conflicts: what the code says
}
interface CheckedSentence { text: string; verdict: SentenceVerdict; claims: CodeClaim[]; layer: 'opening'|'details'|'caveat'; }
interface CheckReport {
  sentences: CheckedSentence[];
  label: 'checked' | 'partly_checked' | 'not_checked';
  counts: { codeSentences: number; checked: number; notChecked: number; removed: number };
  snapshot: string;                                 // index generation + HEAD sha (+ working-tree hash)
}
```
- **Claim extraction** is rule-based by default (identifiers that resolve to index symbols, repo-relative paths, numbers adjacent to resolved symbols with the #72-C nearest-binding rule, "X calls/is called by/imports Y" and their common paraphrases, "when/if … then …" over a resolved condition). If T-009 adopts claims-first or prose-then-convert output, those claims are checked directly by the same type checkers.
- **Type checkers** reuse what exists: symbol and file existence (gate check 4), quotes and fences against real files (checks 3, 3b), numeric facts (check 1), relations against the one program graph (checks 6b, 6c, 6c2 re-pointed; ADR-002), conditions with `evaluateCondition` (check 6e). Checks that cannot fail (6d evidence volume, 5 fallback chain) no longer contribute to any label (#78).
- **Computed answers** (ADR-001) are checked by construction for their facts; their opening still goes through the faithfulness check (ADR-007), because rephrasing can change meaning.
- **Contradicted sentences** are removed from the delivered answer. If the conflicting fact gives the right value, the sentence is replaced by a template sentence stating it, marked "corrected". The answer shows "1 statement was removed because it did not match the code" with a link to see it. A whole answer is withheld only if its **opening** is contradicted and no computed result can replace it; the replacement is a typed abstention, never gate wording.
- **Nothing is added after checking.** The mentor append (`queryDispatcher.ts:906-911`) is removed (#111); impact content comes only from the `impact` answerer and is checked like everything else.

### 3. Typed abstention

| State | When | User text (proposed; counts, files and line numbers are illustrative, not real lookups) |
|---|---|---|
| `not_in_code` | Whole-repo search tier is complete for the scope and found no match (ADR-003) | "The code does not do this. RepoGuide searched all 1,284 files and found no … . The closest thing is `size_limit` (`core.py:412`), which limits the cache by size, not by count." |
| `not_indexed_yet` | The scope lies outside the analysed area | "RepoGuide has not analysed `packages/billing` yet, so it cannot say. [Analyse it now]" |
| `cannot_determine_statically` | Answer depends on runtime: dynamic dispatch, callbacks/option functions, runtime configuration, reflection, external input | "This cannot be determined from the code alone: `verifyClient` is a function the caller passes in (`websocket-server.js:285`), so which code runs depends on the application." |
| `found_not_checked` | Relevant code found, no checkable claim | Shown as an answer labelled "Not checked", with code locations |

`not_in_code` is never used when the search tier is partial (principle 4).

### 4. The label shown to users

- Top of every answer and briefing item: **"Checked against your code"** (every code sentence checked, opening faithful), **"Partly checked: 3 of 4 statements"**, or **"Not checked: explanation"**; plus the snapshot ("as of commit `a1b2c3d` + uncommitted changes").
- Per sentence, in the details view: ✓ checked, ○ not checked, ✎ corrected; each ✓ links to the fact's file and line.
- No high/medium/low badge.

## Consequences

**Good.** The label measures what T4/T6 ask; correct answers are no longer withheld for one bad sentence (T5); honest "no" answers become useful (T3, Q9); the same checker serves U2 and U4's `check_claims` (ADR-010).
**Bad.** Rule-based extraction misses paraphrased claims: such sentences are "not checked", so open answers may show many ○ marks; removing sentences can leave an answer thin; the definition depends on index precision and must be republished when it changes.

## Conditions and measurements

- **T-009:** decides whether claims come from the model (claims-first or prose-then-convert) or only from rules (ADR-005 thresholds).
- **T6:** on every benchmark run, the share of "Checked against your code" answers that are correct must be **at least 95%**; if a run shows less, the label for the failing claim type falls back to "not checked" until fixed.
- **T-006:** if SCIP is adopted (ADR-002), SCIP-basis edges count as precise; heuristic bases never do.
- **T5:** removed-sentence rate on correct drafts must be **at most 5%** on the benchmark; above that, the claim type responsible is downgraded from "conflict" to "unknown".
- **Checker false-conflict audit:** every "contradicted" verdict on the benchmark is hand-checked; a type checker with more than 1 false conflict in 20 is disabled for conflicts (it may still mark matches).

## Migration notes

- **Changed:** `query/answerGate.ts` becomes the sentence checker's home (after T-002 splits it per check); `confidenceFromGate` (`queryDispatcher.ts:271-302`) replaced by `CheckReport.label`; `withheldAnswer.ts` replaced by typed abstention rendering; `flagRetrievalGapAbstention` (`queryDispatcher.ts:1093`) becomes the `not_indexed_yet`/`not_in_code` decision.
- **Removed:** the mentor append (`queryDispatcher.ts:906-911`) and, unless a measured reader appears, `src/mentor/` (archived); the badge constants (`:224`).
- **Kept:** the numbered checks as type checkers; the "every answer surface is gated" rule (freeze).
- **New:** sentence splitter and claim extractor (`query/claims/`). Why new: the gate checks whole answers by pattern; no component splits an answer into sentences and attributes claims to them.

## Addendum 2026-12-03 (Cowork): a small local checker for sentences code facts cannot settle
- MiniCheck (EMNLP 2024) is a 770M-parameter sentence-level fact-checker against grounding documents, reported at GPT-4-level accuracy on the LLM-AggreFact benchmark at far lower cost (https://arxiv.org/abs/2404.10774). Proposal: evaluate it (or a similar small grounding checker) in T-014 for the sentences the symbolic checker cannot decide, such as plain-language paraphrases of behaviour, run locally on CPU; adopt only if it meets T9 on our data. Not measured on code explanations yet.
