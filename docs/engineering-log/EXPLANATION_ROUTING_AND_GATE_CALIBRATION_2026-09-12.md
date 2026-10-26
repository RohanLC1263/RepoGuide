# Fixing the explanation-scoring bypass and the gate's incumbent-model calibration

**Date:** 2026-09-12. **Type:** fix pass (production code changed, unlike the prior three
investigations). Follows `MODEL_CEILING_ABLATION_2026-09-12.md`.

**Evidence labels:** **[live]** = run in this pass; **[source]** = read the code; **[prior]** = a
dated existing report, not re-verified.

---

## Summary

**Part 1** — `explainSelection` turned out to be a **real, shipped, user-facing capability**, not
a harness artifact, so Path A was correct: keep testing it, add real coverage of the
question-driven path, and report the two separately. Corrected numbers below. The strength claim
in the prior document **survives** the correction.

**Part 2** — the fence block was root-caused live to **check 3b** + `fenceLinesMatchInOrder`'s
byte-identical line requirement. Fixed narrowly with quote-aware trailing-comment tolerance.
**One of the two blocked cases now delivers**; the other fails for a *different* reason (elision
placeholders) that I deliberately did not fix — see §2.5.

All **893** node tests pass, lint clean.

---

# Part 1 — The explanation-scoring bypass

## 1.1 What `explainSelection` actually is (the evidence that decided the fix)

It is a **real shipped feature**, verified three ways [live/source]:

- `package.json` declares the command: `{"command": "repoguide.explain", "title": "Explain this
  code", "category": "RepoGuide"}`.
- It is placed in the **editor right-click menu**: `menus.editor/context` →
  `{"command": "repoguide.explain", "when": "editorTextFocus", "group": "navigation"}`.
- `extension.ts:1326-1348` requires a real selection — it errors with "Please select some code
  first." if the selection is empty — then calls `explainSelectionHandler` →
  `queryPipeline.explainSelection(...)` (`extension.ts:904`).

And it is **not** a retrieval-free path, which corrects an over-claim in my own prior report.
`QueryDispatcher.explainSelection` (`queryDispatcher.ts:1093-1147`) [source]:

- calls `planAndRetrieveExplainSelection`, which runs the **real** `ExecutionPlanner.plan()` with
  `mode: 'explain_selection'`, `selection: {file, startLine, endLine, text, language}`, and
  `constraints: { allowLLMPlanning: false }`;
- runs the **full** `RetrievalOrchestrator.execute(executionPlan)`;
- builds the packet via `buildExplainSelectionPacket`;
- synthesizes with `synthesizeExplainSelection` (a different prompt);
- runs the **full** `AnswerGate.verify(...)`.

So the real differences from `query()` are: **planning is seeded by the selection rather than the
question**, `allowLLMPlanning` is off, the selected text is placed in the packet directly, and a
different prompt is used. `MODEL_CEILING_ABLATION_2026-09-12.md` said it "bypasses retrieval,
packing, and the evidence synthesizer entirely" — **too strong, now corrected in place** in that
document.

**Therefore Path A applies**: it is legitimate for the harness to test `explainSelection` for
snippet-bearing questions. The defect was never the routing — it was that the resulting number
was **reported as one `explanation` score** and cited as evidence about the evidence-grounded
question path, which it did not measure.

## 1.2 The fix

Three changes, all in evaluation code:

1. **`src/evaluation/types.ts`** — new `EvalAnswerPath = 'query' | 'explain_selection'`, added to
   `PipelineQuestionOutput` and `EvalQuestionResult`, plus a new optional `byAnswerPath` on
   `EvalRunSummary`. The type carries a doc comment stating plainly that these are two different
   capabilities whose scores must not be blended.
2. **`src/evaluation/queryPipelineHarness.ts`** — records which path ran.
   `src/evaluation/scorers.ts` propagates it onto the result.
3. **`src/evaluation/reportWriter.ts`** — computes `byAnswerPath` and renders a new
   **"Aggregate By Answer Path"** markdown section. `byType` keys are **unchanged**, so
   run-to-run regression comparison stays continuous.

**Golden sets**: half of each set's explanation questions (the odd-numbered ones — axios
`ax_expl_{1,3,5,7,9,11,13}`, CraftConnect `cc_expl_{1,3,5,7,9,11,13}`) had their `snippet`
removed so they route through `query()`. The other half keep it, so the selection path keeps real
coverage. **Question text is unchanged**; only the `snippet` field moved (preserved under
`_snippetRemovedForQueryPath` so the conversion is reversible and auditable).

## 1.3 Corrected numbers, old vs new

Re-scored with the local `qwen2.5-coder:7b`, explanation questions only [live]. Per-question
scores are independent of set composition, so an explanation-only run reports the same dimension
composite a full 65-question run would.

| Repo | Old blended `explanation` | **query path** (new coverage) | **explain_selection path** |
|---|---|---|---|
| axios | 0.940 | **0.952** (n=7) | 0.952 (n=7) |
| CraftConnect | 0.976 | **0.905** (n=7) | 0.952 (n=7) |

New `byType.explanation` composites: axios **0.952**, CraftConnect **0.929**.

**The honest read, including where it goes against my own prior framing.** I flagged these
numbers as measuring the wrong thing, and that was correct. But the *implication* I left hanging
— that the "explains code well" strength claim might be unfounded — **is not borne out.** The
evidence-grounded question path scores essentially identically to the selection path on axios,
and ~4.7 points lower on CraftConnect. The claim survives; it now rests on a measurement of the
capability it actually describes. `HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md` §5.1 has a dated
correction block saying exactly this.

## 1.4 Are other question types affected? No — but there is a second, related effect

`queryPipelineHarness.ts` has exactly two `explanation`-conditional branches [live]:

- **line 272-284** — the routing, now fixed/labelled.
- **line 350, `includeSnippetContext`** — for `explanation` + `snippet`, injects the snippet's
  file into `citedFiles`/`topCitedFiles` before scoring.

**No other question type has a routing bypass.** But the second one is worth naming: it
*guarantees* the snippet's file is counted as cited, so `locationAccuracy`/`grounding` get credit
for that file regardless of what retrieval did. That is arguably correct for the selection path
(the file genuinely *is* the user's selection), which is why I have **not** changed it — but it
means selection-path location/grounding scores carry an assist the query path does not get, and
the two columns in the table above are not perfectly like-for-like. Named, not fixed:
out of scope here.

---

# Part 2 — Gate calibration

## 2.1 Root cause, reproduced live against the real gate

Reproduced both blocked cases through the **real compiled gate** with real file content, rather
than trusting the ablation's diagnosis [live]:

```
bl_1 annotated comment         outcome=block
    unsupported: Fenced code block (not found in evidence): let isRelativeUrl = !isAbsoluteURL(requestedURL);   // false for an
bl_3 elision placeholder       outcome=block
    unsupported: Fenced code block (not found in evidence): if (!response.status || !validateStatus || validateStatus(response.
control: verbatim real code    outcome=revise
control: fully fabricated      outcome=block
```

**The exact failure:** check **3b** (`answerGate.ts:907-937`), predicate
`!normalizedAllContent.includes(normalizedCode) && !fenceLinesMatchInOrder(rawCode, normalizedAllContent)`,
emitting `unsupported_claims` entry `Fenced code block (not found in evidence): …`, diagnostic
`Fenced code block does not match any evidence content -- likely fabricated illustrative code.`,
and `result.outcome = 'block'` (mode is `grounded`).

`fenceLinesMatchInOrder` requires **every** normalized fence line to appear verbatim in the
evidence, in order.

**Crucially, the two cases fail for two different reasons** — the ablation report treated them as
one:

- **bl_1 — trailing comment.** The model appended `// false for an absolute URL` to an otherwise
  verbatim line. The annotated line does not appear in evidence. **This is a styling difference,
  not a fabrication.**
- **bl_3 — elision placeholder.** The model wrote `reject(...)` as shorthand for the real
  multi-line `reject(new AxiosError(...))`. `reject(...)` does not appear in evidence.
  `fenceLinesMatchInOrder` already tolerates *omitted* lines (ordered cursor), but not a line
  that is present in the fence and absent from evidence.

## 2.2 The fix, designed against §3.3's existing cases

New exported `stripTrailingLineComment(line)` in `answerGate.ts` — a quote-aware scanner that
removes a trailing `//` or `#` comment. It tracks string state (so `"a // b"` is untouched),
treats `\` as an escape, and does not treat `://` as a comment (URLs). A line that is *only* a
comment returns the empty string, which callers must handle explicitly.

`fenceLinesMatchInOrder` now retries a failed line with its comment stripped — **only as a
fallback after the verbatim match has already failed**, so nothing that passes today changes
behaviour.

Three deliberate narrowness choices, each aimed at a specific abuse:

1. **The stripped remainder must still appear verbatim in evidence.** Stripping cannot make
   absent code present — it only removes model-added annotation.
2. **A line that is *only* a comment must still match verbatim.** Otherwise a model could inject
   arbitrary unverified commentary inside a fence.
3. **Distinctiveness is judged on the *stripped* line.** So a line that is distinctive only
   because of its comment text cannot be the one distinctive line satisfying the check — which
   preserves **§3.3's disclosed residual** (a fence of only short generic lines stays refused)
   exactly as it was.

## 2.3 Verification

**Both new cases and all controls, against the fixed gate** [live]:

```
bl_1 annotated comment         outcome=revise     <- was block
bl_3 elision placeholder       outcome=block      <- unchanged (different root cause, §2.5)
control: verbatim real code    outcome=revise     <- unchanged
control: fully fabricated      outcome=block      <- unchanged
```

**Tests** — 5 new, appended to `src/test/answerGate.contentVerification.test.ts`:

| Test | Asserts |
|---|---|
| bl_1 reproduction | annotated-but-real JS fence is not blocked |
| Python `#` variant | same tolerance for `#` comments |
| **CONTROL** fabricated + comment | a comment must never rescue fabricated code — still `block` |
| **CONTROL** `//` inside a string literal | URL-bearing fabricated code still `block` |
| **CONTROL** distinctiveness | a fence distinctive only via its comment is never recorded as a verified fence |

```
ℹ tests 78   ℹ pass 78   ℹ fail 0        (answerGate.contentVerification.test.js)
ℹ tests 893  ℹ pass 893  ℹ fail 0        (npm run test:node, full suite)
npx eslint src --quiet -> clean
```

**Every pre-existing §3.3 regression test still passes** — including the f-string placeholder
acceptance, the non-contiguous fence acceptance, the misattribution block, and the original
fabricated-`MissionOrchestratorAgent` catch that must stay blocked.

**One of my own new tests failed first, and the code was right.** The Python case initially
failed because my fixture's lines (`if user.is_admin:` = 17 chars, `return True` = 11) are both
under `CODE_QUOTE_MIN_LENGTH = 20`, so §3.3's distinctiveness residual correctly refused the
fence. That was a bad fixture, not a bad fix; I rewrote the fixture to use a genuinely
distinctive line. Recording it because it is direct evidence the residual still works.

## 2.4 Scope check

The fix touches **only** comment tolerance inside fence verification. No other gate check,
threshold, or tolerance was widened.

## 2.5 Named, not fixed: elision placeholders

**bl_3 still blocks**, and I did not make it deliver. The prompt anticipated both cases being
fixed by one change; the live root-cause showed they are two different patterns (§2.1).

Tolerating `...` placeholders is materially riskier than tolerating comments: a comment is
inert commentary appended to code that must still verify, whereas a placeholder *stands in for
unverified content* and is precisely the shape a fabrication could hide behind. Per the prompt's
own scope instruction — name other model-styling differences rather than fixing everything at
once — this is recorded as an open, scoped class in `LIMITATIONS.md` §3.3 and left for a
deliberate future pass.

---

# Part 3 — Files touched

| File | Change |
|---|---|
| `src/query/answerGate.ts` | New exported `stripTrailingLineComment`; `fenceLinesMatchInOrder` retries comment-stripped lines; expanded doc comments |
| `src/evaluation/types.ts` | New `EvalAnswerPath`; `answerPath` on `PipelineQuestionOutput` + `EvalQuestionResult`; `byAnswerPath` on `EvalRunSummary` |
| `src/evaluation/queryPipelineHarness.ts` | Records `answerPath`; imports the new type |
| `src/evaluation/scorers.ts` | Propagates `answerPath` onto the result |
| `src/evaluation/reportWriter.ts` | Computes `byAnswerPath`; new "Aggregate By Answer Path" markdown section |
| `src/test/answerGate.contentVerification.test.ts` | +5 tests (2 acceptance, 3 blocked-controls) |
| `eval_data/axios_golden_ragas.json` | 7 explanation questions converted to snippet-less; notes updated |
| `eval_data/craftconnect_golden_ragas.json` | same |
| `eval_data/{axios,craftconnect}_explanation_only.json` | **new** — re-score subsets |
| `CHANGELOG.md` | `### Fixed` (gate) + `### Changed` (eval reporting) entries under `[Unreleased]` |
| `LIMITATIONS.md` | §3.3: fourth fixed class documented; elision placeholders added as open |
| `docs/engineering-log/HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md` | §5.1 dated correction block with corrected numbers |
| `docs/engineering-log/MODEL_CEILING_ABLATION_2026-09-12.md` | In-place correction of the "bypasses retrieval entirely" over-claim |

**Not touched, as required:** `scripts/eval_generator_ablation.js`.

---

# Part 4 — Where reality diverged from the prompt's assumptions

1. **The prompt framed Part 1 as an either/or.** It was neither cleanly: `explainSelection` is a
   real shipped feature (Path A), *and* my prior report had mischaracterised it as retrieval-free.
   The fix is Path A, plus a correction to my own description of the mechanism.
2. **"Both cases should now deliver" was not achievable with an in-scope fix.** They have
   different root causes; only bl_1 is a comment problem (§2.5).
3. **The correction did not weaken the strength claim it was correcting.** I expected the
   corrected `explanation` number to drop materially. axios was flat (0.940 → 0.952/0.952) and
   CraftConnect dropped modestly (0.976 → 0.905 on the query path). Reporting this because it
   cuts against the direction my prior report implied.
4. **A `# comment` fixture cannot be short.** `CODE_QUOTE_MIN_LENGTH = 20` interacts with the
   comment fix: short annotated lines still fail, by §3.3's existing design (§2.3).
5. **A second scoring assist exists beyond routing** (`includeSnippetContext`, §1.4), which the
   prompt did not anticipate and which makes the two path scores not perfectly like-for-like.

---

# Definition of Done

1. **Tests pass.** `npm run compile` clean; `npx eslint src --quiet` clean; `npm run test:node`
   **893/893**; the touched suite **78/78** including 5 new tests. ✅
2. **Called from a real production entry point.** `stripTrailingLineComment` is called by
   `fenceLinesMatchInOrder`, called by `AnswerGate.verify` check 3b, which runs on every chat,
   MCP `ask_repoguide`, and `explainSelection` call [source]. The evaluation changes are reached
   by `npm run eval:mini` via `cli.js` → `MiniEvalRunner` → `summarizeResults`. ✅
3. **No orphaned imports.** Nothing was replaced or superseded; no parallel implementation added.
   `EvalAnswerPath` is consumed by the harness, scorer, and report writer. ✅
4. **Scratch artifacts cleaned up.** Repro scripts and run outputs live in the session scratchpad,
   not the repo. The two new `eval_data/*_explanation_only.json` files are purposeful, named, and
   documented in-file. ✅
5. **Docs updated in the same change.** `CHANGELOG.md`, `LIMITATIONS.md` §3.3, and dated
   corrections in **both** prior reports — this pass was explicitly scoped to make those edits
   rather than defer them, and it did. ✅
