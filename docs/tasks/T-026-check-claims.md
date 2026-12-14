# T-026: `check_claims` (structured claims) and the first real measurement of "checked against your code"

- **Phase:** Release 0, step R0-14 (design step B12; ADR-006 sections 1 to 3, ADR-010 section 2; T-016 findings F-01, F-10). Runs after T-025 (done). This is the main claim of the product and the core of the paper: **can a deterministic checker tell an AI assistant, with measured precision, which of its statements about a codebase are true, false, or cannot be checked?**
- **Goal metric (pre-registered bars from ADR-010 and the T-016 review):**
  1. **0 false `confirmed`** on a pre-registered set of **at least 150 false claims** (state the upper bound honestly: with 0 observed in n, the 95% upper bound on the rate is about 3/n; the report and the accuracy page must say it).
  2. **At least 90% of true, checkable claims `confirmed`.**
  3. **`contradicted` verdicts hand-audited: at most 1 false contradiction in 20** (more than that disables that claim type for conflicts).
  4. Every claim not checkable gets `not_checkable` or `cannot_determine` with a plain reason, never a guess. Report the **checkable share** next to precision (a checker that marks everything "not checkable" would pass bars 1 and 3 and be useless).
- **Recommended model:** Opus, fresh session. Read ADR-006 (the definition of "checked", `CodeClaim`, type checkers, typed abstention), ADR-010 sections 1 to 3 (the `check_claims` contract), the T-021 to T-025 reports and `src/answerers/` and `src/mcp/` first.

## What to build
1. **Claim types for Release 0** (structured input only, per T-016 F-10; sentences are NOT parsed in this task): `exists`, `defined_in`, `calls`, `called_by`, `imports`, `value_of`, `count` (callers/callees/definitions), `changed` (in the range given by `get_changes`). Each is a `CodeClaim` with a fixed schema and a JSON schema file. Free-text strings passed to `check_claims` return `not_checkable` with the reason "Release 0 checks structured claims; here is the structure for this kind of claim" and a short example, never a guess.
2. **One type checker per claim type, reusing the answerers** (`locate`, `relations`, `value`, `existence`, `impact`, the briefing). No new fact extraction and no model call. Verdicts exactly as ADR-010: `confirmed`, `contradicted`, `not_found`, `not_indexed`, `cannot_determine`, `not_checkable`.
   - `confirmed` only when every reference in the claim matched a fact with a **precise** basis. Heuristic-only evidence gives `cannot_determine` with the word "heuristic" in the reason.
   - `contradicted` carries a template **correction** built only from structured facts (for example "`notifyUser` has 3 callers: ..."), evidence with repo-relative file and line, and the snapshot.
   - "Only called from X" and "no other callers" claims: `confirmed` only if the caller list is complete for the area (coverage says so); otherwise `cannot_determine` (calls from tests and unindexed areas are known gaps, T-024 #148). A claim about something outside the analysed area returns `not_indexed` with the count of possible text matches, never `confirmed`.
   - Absence claims ("there is no X") use the T-022/T-023 existence rules and are never `confirmed` from a partial search; they may be `contradicted` when X is found.
3. **MCP:** add the `check_claims` tool to the T-025 envelope (schema version, snapshot, coverage, stale flag, repo-relative paths, untrusted-text fields). The tool description states the ADR-006 definition of "checked" in plain words, what each verdict means, and what `confirmed` does NOT mean (not "the code is correct", not "this holds at runtime", and only as precise as the index). It must not use "verified" loosely.
4. **Shared code:** the checker lives in one place (for example `src/checker/`) and is what chat and the briefing will use later; no second copy in the MCP layer.
5. **The label rule (F-01):** a statement is "checked" only when its main claim is a checkable type and matched. Resolving names alone is not enough. Put the rule in code and in the tool description; the renderer step will use it.

## Evaluation set S5 (pre-register BEFORE building; do not tune afterwards)
`eval_data/benchmark_fr/claims_S5_prereg.md` and the set itself, committed before any checker code:
- **Source of claims:** statements an AI assistant actually makes. Ask Claude Code (Sonnet, no RepoGuide tools, fixed prompts written in the pre-registration) to answer 30 or more questions about at least 4 benchmark repos (TS/JS and Python), and extract every claim in its answers that fits one of the claim types, converted to structured form by a fixed procedure (written down). Add claims from the task reports' own summaries where they fit. Mark which claims are real assistant output and which are synthetic perturbations (a wrong caller, a changed value, a swapped file): report the two groups separately; the headline numbers use real assistant claims, the perturbations only fill the count of false claims needed to reach 150.
- **Labels:** ground truth by an independent method (git grep plus manual reading), each claim labelled true or false and checkable or not. A second grader labels every claim blind (an AI model, as the owner decided) and disagreements are listed; the owner spot-checks 20 labels; leave room for an outside human grader of 30 later. Report agreement.
- **Size:** at least 150 false claims and at least 150 true claims, with per-claim-type counts (at least 15 false per type, or report the type as "too few to rate").
- **Pass bars:** the four above, plus per-type tables. Add the **baseline** the review asked for: for the same claims, what share would a second Claude Code run (no RepoGuide, asked "is this true?") get right, reported as a column, not a pass bar.

## Verification
Run through the real MCP server with the network blocked; assert no model call in a unit test. Report denominators, every false `confirmed` and every false `contradicted` by name, and the checkable share per type. Read 15 `contradicted` and 15 `cannot_determine` results as a non-specialist: do they mislead (the T-023 lesson)? Add a **short demo** to the README: three claims from a real assistant summary, checked through MCP, with the actual response.

## Not in scope
Sentence parsing, claim extraction from free text, `evaluate_condition` claims, the sentence checker for chat answers, model phrasing, the Changes view, the accuracy page itself (a later task uses these numbers), ledger #125.

## Definition of Done
The `CLAUDE.md` checklist, item by item (tests including false-confirm regression tests for every false `confirmed` found; reached from `src/mcp/mcpServer.ts`; one checker, no parallel copy; docs updated incl. `docs/ARCHITECTURE_AS_BUILT.md`, README; ledger rows). Report `docs/tasks/T-026-check-claims.report.md` with the pre-registered numbers first, then everything else, `docs/BUILD_LOG.md` line, commits with explicit paths only (never `git add -A`, never push), `git --no-optional-locks` for read-only git, stale `.git/index.lock` check. Subjects: `feat: check_claims and structured claim checker (T-026)` and `docs: T-026 report, build log and task index`.
