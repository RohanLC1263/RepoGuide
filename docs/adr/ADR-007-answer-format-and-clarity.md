# ADR-007 Answer format and clarity: layered answers, essential terms, faithfulness check

**Status:** Proposed (2026-12-03). **Task:** T-011. **Requirements:** goal (section 1), T8, T9, U1 (later), U2; principle 0; risk R5. **Decision D10.** Method details conditional on T-014.

## Summary for the owner

Every answer and briefing item has the same shape: **one or two plain sentences first** that a non-specialist can understand and repeat, then the details, then the exact code locations, then any caveats, in that order and in everyday words. The plain opening keeps the one to three technical terms a person actually needs (the function's name, the concept such as "exponential backoff", the component) and explains each in a short clause the first time; other jargon is left out. Because simplifying is exactly where meaning gets lost ("never" becomes "rarely", a condition disappears), the opening is checked against the verified facts before it is shown. Today's answers do the opposite: warnings in internal words come first, refusals say nothing usable, and unchecked text is appended. T-014 measures whether the local model can write faithful plain openings or whether RepoGuide should use fixed templates in local mode.

## Context

- **Today** [source, GAP A3]: one clarity sentence in the prompt (`evidencePrompt.ts:150`); caveats prepended before the answer; withheld answers in gate language (`withheldAnswer.ts:70`); "the evidence does not determine" where the answer is "it does not exist" (#89); unexplained terms ("permessage-deflate", "blast radius"); private paths in an opening (#88); appended unchecked blocks (#111). Five retained examples in GAP A3.
- **Research** [research, RQ-10]: readability formulas correlate poorly with human judgments (arXiv 2508.19221; ISO 24495-1 practice moved to "find, understand, use"); simpler text loses facts (FactPICO, ACL 2024; FaReBio, Findings of EMNLP 2024); defining jargon does not reduce perceived difficulty, jargon itself lowers engagement (OSU reader study), on-demand definitions help but are rarely opened (ScholarPhi); a symbolic check of every symbol, number, file and condition is stricter and cheaper than NLI for code facts.
- **Measures:** T8 (restatement by a reader who does not know the code, from the opening alone, ≥ 80%; essential terms kept and explained), T9 (0 contradictions on structured questions, ≤ 2% overall). Neither measured yet.

## Options considered

| | Option | Verdict |
|---|---|---|
| A | Layered answer; templated opening for structured classes | Deterministic, fast, faithful by construction; may read stiffly |
| B | Model-written opening from verified facts + faithfulness check | Better wording; checkable; Unknown on the 7B (T-014) |
| C | Prompt-only plain language over raw evidence | Unchecked; R5 is the measured failure elsewhere; rejected |
| D | Term lexicon: short definitions for the essential terms | Helps only if few terms; definitions are claims, so only from trusted sources |

## Decision

**A as the base for every answer, B where T-014 allows, plus a small D.**

### 1. Layers (one renderer for computed, open and change answers)

```ts
interface RenderedAnswer {
  opening: string;                   // 1-2 sentences, <= 45 words, plain; names the thing in words first, symbol second
  label: CheckReport['label'];       // ADR-006, shown with the opening
  snapshot: string;                  // "as of commit a1b2c3d + uncommitted changes"
  terms: EssentialTerm[];            // 1-3, each explained once, in the opening or its first sentence of details
  details: string[];                 // steps, conditions, unresolved parts, per-sentence check marks
  locations: { file: string; line: number; label: string }[];   // repo-relative, clickable
  caveats: string[];                 // after the details, in user words; never gate or index jargon
  removed?: { text: string; reason: string }[];                  // contradicted sentences (ADR-006)
}
interface EssentialTerm {
  term: string;                      // e.g. 'Retry.sleep', 'exponential backoff', 'Sender'
  kind: 'symbol' | 'concept' | 'component';
  explanation: string;               // short everyday clause
  source: 'docstring' | 'concept_lexicon' | 'template' | 'model_checked';
}
```

Example shape (an invented illustration, not a real lookup):
> **The retry timer waits twice as long after each failed try, a pattern called exponential backoff, and never waits more than 120 seconds** (`DEFAULT_BACKOFF_MAX`). ✓ Checked against your code · as of commit `a1b2c3d`
> Details: … · Where in the code: `retry.py:216`, `retry.py:470` · Caveat: a caller can change the limit when it creates `Retry`.

### 2. Essential terms (1-3)

- Selection, deterministic: (1) the resolved subject symbol; (2) at most one concept term, matched from a small **curated concept lexicon** (proposed first list of about 50: backoff, debounce, idempotent, middleware, callback, race condition, cache eviction, …) to code patterns or names; (3) the component or file only if the question is about location.
- Explanations come only from: the symbol's own docstring (attributed), the curated lexicon (reviewed text shipped with RepoGuide), or a template ("`X` is the function that …" built from facts). A model-written explanation is allowed only as `model_checked` after the faithfulness check, and never for a concept term.
- Any other technical term in the opening counts as needless jargon (T-014 measure) and is moved to details.

### 3. Openings by answer kind

| Kind | Opening produced by | Fallback |
|---|---|---|
| Computed (Q1-Q4, Q8, Q9) | Template from `AnswererResult`; `phrase_facts` may rephrase if enabled (ADR-005) | Template |
| Flow (Q5), open (Q6, Q7) | Model, first sentences of its answer, then checked | "RepoGuide found the code for this but could not check a short summary; see the details" plus locations |
| Change briefing (U2) | Per group: template from `ChangeFact`s; `summarise_change` if enabled | Template |
| Abstention | Typed abstention text (ADR-006 §3) | — |

### 4. Faithfulness check (T9)

Applied to every opening that is not a pure template:
1. **Symbolic (always):** every symbol, file, number, and condition in the opening must match a fact in the `AnswererResult`, `ChangeFact`s or checked claims; quantifiers and polarity words (`never`, `always`, `only`, `all`, `no`, `not`, `before`, `after`, `instead of`) must agree with the facts' polarity and scope (for example, a guard with an early exit is "only when"); no condition present in the facts may be dropped if the opening states the outcome.
2. **Essential terms present:** each selected term appears in the opening or its first details sentence, with its explanation.
3. **NLI fallback (conditional, T-014):** for paraphrased behaviour sentences the symbolic check cannot parse.
A failing opening is replaced by the template (never by a withheld message).

### 5. Wording rules

- Caveats after the details; never internal words ("evidence", "packet", "gate", "program graph", evidence ids). Paths repo-relative (#88/#108).
- Say "the code does not do this" when `not_in_code` holds; never "the evidence does not determine".
- A one-sentence "say it aloud" variant (U1) is the opening truncated at the first sentence; built later, same check.

## Consequences

**Good.** Fixes most of GAP A3's five failures without any model change; T9 by construction for templates; one renderer for chat, briefing and MCP `ask_repoguide`.
**Bad.** Template openings may feel mechanical; the curated lexicon needs upkeep and review; the faithfulness check may reject good paraphrases (its false-reject rate counts against clarity, not accuracy).

## Conditions and measurements

- **T-014, generation method:** model openings (`phrase_facts`, model-written open openings) are enabled per provider only if T-014 shows **0 contradictions** on structured questions, **at most 2%** overall, and essential-term retention **at least 90%** for that provider; otherwise templates (structured) and the "found the code, see details" opening (open) in that mode.
- **T-014, faithfulness method:** if the symbolic check alone catches **every** meaning change the human review finds in T-014's sample, ship symbolic only. If it misses paraphrased-behaviour changes, add an NLI-style checker for behaviour sentences only if it runs within C2 (CPU, under 500 MB RAM) and P2; else restrict model openings to sentences the symbolic check can parse.
- **T-014, clarity:** T8 is measured by reader restatement (primary), readability formula secondary. If restatement is **below 80%** for templates, the template wording is revised and re-tested before the first release.
- **Owner question:** who is the reader for the opening (product manager, new developer, support engineer)? The concept lexicon and T-014's reader sheet depend on it.

## Migration notes

- **Changed:** the webview answer rendering (`webviews/sidebar/*`, `gateStatusRendering.js`) from one string plus chip to the layered structure; `queryDispatcher.ts:816-868` (`emitFinalAnswer`) emits `RenderedAnswer`.
- **New:** `src/render/` (renderer, templates per answerer, faithfulness check) and `resources/concept-lexicon.json`. Why new: no answer format component exists; prose is shown as returned.
- **Removed:** prepended caveats and the withheld-answer text (`withheldAnswer.ts`) after the typed abstention replaces them.
