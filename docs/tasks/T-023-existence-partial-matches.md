# T-023: Existence answers must not say "not found" when some of the question's terms are in the code

- **Phase:** Release 0 follow-up to T-022 (ledger #142; the one failed pre-registered bar: 1 of 46 false "not in the code"). Runs after T-022 (done). Small task.
- **Goal metric:** on a NEW held-out set, **zero false "not in the code" statements**, achieved by changing the decision rule, not by tuning words to the old questions. Answers: when only part of a question's wording appears in the code, does the answerer say so honestly instead of claiming absence?
- **Cause (verified by reading `src/answerers/existence/existenceAnswerer.ts`, line ~239):** `const found = perTerm.every(p => p.code.length > 0)`. The answer is `found` only if EVERY term has a code match. For "Is there any code that culls expired entries?" the terms were `cull`, `expir`, `entr`; `cull` and `expir` matched real code (`Cache.cull`), `entr` did not (diskcache says "items"), so the whole answer became `not_found`. That is an AND rule applied to a question where the terms are alternatives for describing one thing. A text search can never prove a concept is absent, so "not found" must only be said when NO distinctive term matches in product code.

## What to change (decision rule only, plus wording)
1. Replace the all-terms rule with three states, decided before looking at any results:
   - `found`: every term has a product-code match (as today).
   - `partly_found`: at least one distinctive term has a product-code match and at least one does not. Show the matches per term, say plainly which terms had no match, and say that the code may use other words for the missing ones. Never say "not in the code" and never "unused" in this state.
   - `not_found`: no term has a product-code match. Keep the "what was searched / what was not / possible matches outside" structure from T-022 exactly.
   Define "distinctive term" with a fixed rule (for example not a stop word, not a one-letter or generic word such as `code`, `function`, `entries`... list the generic words explicitly in code and in the pre-registration). Stems (word-start matches) keep their lower-confidence label.
2. Update the plain wording and the MCP `check_existence` output to carry the three states and per-term results. Keep the answer free of any model call.
3. Do not change locate, relations, routing or the gate beyond what the wording needs.

## Pre-registration (write and commit BEFORE changing any code)
`eval_data/benchmark_fr/existence_T023_prereg.md`:
- **A NEW held-out set** of at least 30 existence questions on at least 3 repos (include at least one repo not used in T-022), written before the change and not looked at after: at least 10 "alternative words" questions (the code uses different words from the question), at least 10 true negatives (verified absent by an independent method), at least 5 traps (comment-only, test-only, docs-only, vendored), at least 5 plain positives. Ground truth method written down; the owner will spot-check 10.
- **Pass bars:** zero false "not in the code" (a feature that exists reported as `not_found`); every true negative still `not_found` with the search description; every trap handled as in T-022; every "alternative words" question is `found` or `partly_found`, never `not_found`. Also report how many true negatives were wrongly turned into `partly_found` (the cost of the new rule: a generic matched word makes a real absence look like a partial match); report it, do not hide it.
- **Also re-score the 46 T-022 questions** with the new rule and report old versus new (marked as tuned-on, not a fresh result).
- **Regression bar:** the 20 non-existence benchmark questions keep their route and prompt.

## Verification
Run through the real MCP path with network blocked and assert no model call (as in T-022). Report denominators and every miss one by one, including any case where a partial match was misleading to a reader (read at least 10 `partly_found` answers aloud: does a non-specialist understand what is and is not known?).

## Not in scope
Embedding or meaning-based search (Release 1), the lexical tier, `value`, `impact`, conditions, ledger #125, #143.

## Definition of Done
The `CLAUDE.md` checklist, item by item (tests; reached from `src/extension.ts` and `src/mcp/mcpServer.ts`; no parallel old rule left running; docs updated; ledger #142 updated and new rows added). Report `docs/tasks/T-023-existence-partial-matches.report.md`, `docs/BUILD_LOG.md` line, commits with explicit paths only (never `git add -A`, never push), `git --no-optional-locks` for read-only git, stale `.git/index.lock` check. Subjects: `fix: existence reports partly found instead of not found (T-023)` and `docs: T-023 report, build log and task index`.
