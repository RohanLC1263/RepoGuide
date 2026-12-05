# RepoGuide Known Limitations

> **Currency note (updated 2026-09-09, broad re-verification pass — supersedes the narrower
> 2026-09-09 note below, which itself superseded 2026-08-23).** The twice-deferred full-body
> re-verification finally happened. Status, precisely:
>
> - **Live re-tested, real runs, this pass**: §1.1 (branch-logic ceiling) — **still accurate,
>   reproduced live** against axios's real `buildFullPath.js` today, same inversion class as
>   originally documented. §2.3 (RepositoryBrain empty) — **confirmed, and substantially
>   refined** with real data (`AUDIT_REFRESH_2026-09-09_RESULTS.md` has the full breakdown: which
>   of 12 registered builders can even reach the queryable table, and a live orchestrator-crash
>   finding that wasn't previously known). §2.4 (UI invisibility) — **confirmed unchanged** via
>   direct code check (zero UI references to decomposition/retry/budget anywhere in `src/ui/`).
>   §3.5 (packing dedup) — **confirmed current**: this section's own body already documented a
>   real, live-verified 2026-09-06 fix; re-checked that the fix (`HIGH_SCORE_PACKING_FLOOR`) is
>   still present in source, not reverted. All four of the items the Aug 23 note named as "most
>   likely still accurate, not yet re-tested" have now actually been re-tested.
> - **Spot-checked against `ROADMAP.md`/`CHANGELOG.md` for touches since 2026-07-11, this pass**:
>   every other entry in §1-§3. Two more were found stale and corrected in place below: §2.6's
>   orphaned-module list (three of the six named modules are now partially wired — see
>   `REPOGUIDE_AUDIT.md`'s Punch List #5 correction) and §3.6/§5's "everything-is-STALE" cwd bug
>   (fixed 2026-08-23, `ea67a852`, as a side effect of the Linux CI path-handling work — was
>   never marked fixed here). Everything else re-confirmed accurate as originally written,
>   including the sections that already carried their own later dates (§2.1, §2.2, §2.5, §2.8,
>   §2.9, §3.1-§3.4, §3.7) — those were never stale, they'd already been kept current by the
>   rounds that touched them; this pass just confirmed none of them silently regressed.
> - **Not re-verified, and named precisely rather than silently skipped**: §1.2 (plausible-
>   structure padding) and §1.3 (self-contradiction check) — spot-checked against `ROADMAP.md`/
>   `CHANGELOG.md` only (no matching work found since 2026-07-11), not live-re-tested; §5's
>   "Architecture Insights appendix noise" and "tree-sitter Electron ABI" entries — still
>   exactly as unevaluated as when written, no new evidence gathered either way this pass.
>
> **The body below is now current as a whole**, not partially deferred — every section has
> either been freshly re-verified this pass or was already kept current by the round that most
> recently touched it. The next drift risk is the same as always: real fixes landing without a
> matching update here. Treat `ROADMAP.md`/`CHANGELOG.md` as authoritative if the two ever
> disagree again.
>
> **Narrower 2026-09-09 note, preserved:**
>
> The bulk of this document's body is still dated 2026-07-11 and has **not** been re-verified
> since — that part of the 2026-08-23 note is still accurate and still true today, not resolved
> by this update. What's changed is narrower: two new entries, §2.8 and §2.9, were added on
> 2026-09-07 and 2026-09-09 respectively, and **both are current, not stale** — each was
> independently live-verified against CraftConnect's real, already-indexed repo at the time
> it was written (framework-registration graph edges; query-intent-routing consolidation).
> Treat every entry from §1 through §2.7 and §3 onward as "confirmed as of 2026-07-11" per
> the original note below; treat §2.8 and §2.9 as confirmed as of their own stated dates.
>
> This update did **not** re-verify §1.1, §2.3, §2.4, or §3.5 (the four items the Aug 23 note
> already flagged as "most likely still accurate") — that assessment is carried forward
> unchanged, not re-tested, and should not be read as freshly confirmed just because this
> note was touched today.
>
> **Original 2026-08-23 note, preserved:**
>
> The body of this document is still dated 2026-07-11 and
> has NOT been re-verified since. Six weeks of fixes landed after it — the audit
> remediation rounds (P0-1 through P0-4, P1-1 through P1-6, several P2 items) and the
> CI/packaging work — and none of them are reflected below. Treat every entry as "confirmed
> as of 2026-07-11", not as of today.
>
> What that means in practice, stated rather than implied:
> - The **product-quality** limitations are the ones most likely still accurate, because
>   they are model-ceiling or architectural rather than bug-shaped: §1.1 (the local 7B
>   inverts conditional/branch logic on "often"-frequency questions — root cause (c), a
>   model ceiling), §2.4 (verification, decomposition and retries all run but are largely
>   invisible in the UI), §2.3 (RepositoryBrain's query side is wired while its ingestion
>   sources are empty on real projects), §3.5 (retrieval dedup at packing is still partial).
>   None of these were touched by the post-July work.
> - Entries describing **specific bugs** may have been fixed since without this file being
>   updated. `ROADMAP.md` and `CHANGELOG.md` are authoritative for what changed after
>   2026-07-11; where they disagree with this file, they win.
>
> A full re-verification pass is tracked in ROADMAP.md rather than done here, because
> re-confirming each failure class needs real runs against a real corpus, not a doc edit.

Last updated: 2026-07-11. This is the consolidated map of every confirmed failure class,
grouped by root cause. Sources: the 2026-07-07/09 live investigation sessions (CraftConnect
15-question eval, AnswerGate false-positive hunt, model-replay experiment, axios branch-logic
control, and three new-failure-class probes), the 2026-07-11 self-contradiction-check
investigation (§1.3), plus the per-fix detail in `ROADMAP.md` and `CHANGELOG.md`. Claims here
were verified against real runs and real source, not assumed.

**Root-cause legend:**
- **(a) architectural gap** — needs a real new capability, not a patch.
- **(b) tunable bug** — fixable with targeted engineering; several already fixed this week.
- **(c) model capability ceiling** — inherent to the local 7B default (`qwen2.5-coder:7b`);
  not fixable by RepoGuide's own code, only mitigated by it.

**Frequency legend** (would an ordinary user hit this): **often** / **occasionally** /
**adversarial-only** (surfaced only under deliberate probing).

---

## 1. Model capability ceilings (c)

### 1.1 Boolean/branch-logic tracing is unreliable — in general, not just on complex code
The default local model frequently inverts conditional logic when explaining code: which
branch fires under which condition, what a guard clause blocks vs. allows.

- **Evidence (CraftConnect, real eval):** inverted `process_answer`'s retry-index `if/else`
  (claimed the exception fires when questions match; it fires when they don't), and swapped
  the high-risk trigger vs. bypass condition in `_filter_story_against_facts`.
- **Evidence (axios control, 2026-07-09):** to test whether this was specific to
  CraftConnect's nested conditionals, 4 questions targeting *shallow* branches were run
  against the indexed axios corpus. Score: 2/4. It inverted a **single-level `if/else`**
  (`settle.js` — quoted the resolve condition correctly, then concluded the opposite for the
  no-status case) and botched a two-level OR (`buildFullPath.js` — De Morgan error on the
  `allowAbsoluteUrls === false` override). Evidence packets were verified complete and
  uncorrupted in all 4 cases, so these are pure reasoning failures.
- **Model-replay confirmation:** the two CraftConnect failures were replayed through Claude
  Sonnet on byte-identical evidence packets; it got both right (including recovering the
  truncation-corrupted packet in §3.1 from a surviving comment). The ceiling is the model,
  not (only) the evidence.
- **The sharper pattern:** across all six branch questions, the model was right exactly when
  the code matches the intuitive prior and wrong exactly when the code is counterintuitive —
  in both axios failures it quoted the correct condition and then contradicted it in prose.
  It appears to answer from plausibility, not from evaluating the boolean. Counterintuitive
  branches are precisely where users most need the answer to be right.
- **Frequency:** often — any "under what condition / what happens if" question, a core use case.
- **Status:** open; inherent to the 7B tier. Mitigations live in RepoGuide's control
  (evidence presentation §3.1, relation verification §2.1), but cannot close it.
- **Re-verified live, 2026-09-09.** Same real corpus (axios), same configured default model
  (`qwen2.5-coder:7b`, confirmed still `repoguide.inferenceModel`'s default and still pulled
  in the local Ollama), same file (`lib/core/buildFullPath.js`), same condition
  (`allowAbsoluteUrls === false`), through the real `ask_repoguide`-equivalent path
  (`QueryDispatcher.query()`, not a hand-fed prompt). **Reproduced the identical inversion
  class.** The real code:
  ```js
  function buildFullPath(baseURL, requestedURL, allowAbsoluteUrls) {
    let isRelativeUrl = !isAbsoluteURL(requestedURL);
    if (baseURL && (isRelativeUrl || allowAbsoluteUrls === false)) {
      return combineURLs(baseURL, requestedURL);
    }
    return requestedURL;
  }
  ```
  When `allowAbsoluteUrls === false` and `baseURL` is truthy, the OR short-circuits true
  regardless of `isRelativeUrl`, so the function **always combines** the URLs — the override
  forces even an already-absolute URL through `combineURLs`. The live 2026-09-09 answer stated
  the opposite: "`baseURL` truthy but `allowAbsoluteUrls` is `false`" → "returns the relative URL
  unchanged," narrating `allowAbsoluteUrls === false` as *preventing* combination when the real
  code uses it to *force* combination. Same file, same condition, same inversion shape as the
  original 2026-07-09 finding — confirms this ceiling has not narrowed with time or incidental
  model/prompt changes. **A second, distinct observation from the same live pass**: a companion
  question about `settle.js`'s branch (the file originally cited alongside `buildFullPath.js`)
  was `block`-ed by `AnswerGate` this time — a numeric inconsistency in the drafted answer was
  caught before delivery, rather than reaching the user silently wrong as in the original 2026-07
  characterization. This is a real, positive change in the surrounding safety net (consistent
  with `LIMITATIONS.md` §3.4's numeric cross-check having closed 2026-08-04, after §1.1 was
  first written) — not a narrowing of the underlying model ceiling itself, which the
  `buildFullPath.js` result confirms is unchanged. Both outcomes are worth holding at once: the
  ceiling is real and undiminished; the gate around it has gotten measurably better at catching
  at least some of its output.

### 1.2 Plausible-structure padding on broad questions
On wide "explain the architecture" questions the model pads real evidence with
plausible-but-wrong workflow structure. Confirmed twice: the 2026-07-07 decomposition test
(claimed `StoryGenerationAgent` runs in the mission pipeline; `run_mission` builds its report
with `story_text=None`) and the 2026-07-09 probe P1 (placed marketplace-readiness analysis and
listing generation inside the image-upload mission; same `run_mission` disproves both —
`marketplace_report=None`, listing generation actually happens via the interview path).
Generation-side this is a model ceiling; the fact that nothing *catches* it is §2.1.

- **Frequency:** often — broad orientation questions are a primary day-one use case.
- **Status:** open. Decomposition measurably narrows it (focused per-facet evidence) but
  doesn't verify it.

### 1.3 Self-contradiction check attempted for §1.1 — the verifier shares the generator's ceiling (2026-07-11 investigation); a scoped detection layer shipped 2026-09-16
§1.1 established that the generator answers boolean/branch questions from plausibility, not
evaluation. A mitigation was designed: `AnswerGate.checkBranchConsistency`, an isolated re-ask
that strips the original question framing and asks a *second* model call whether the answer's
own quoted condition actually supports its own stated conclusion — catching the contradiction
after generation rather than trying to prevent it. Before any pipeline wiring, the design
required a validation harness (same pattern as the axios control in §1.1) replaying real
captured cases through the drafted re-ask prompt, with an explicit go/no-go gate.

- **Step-1 gate: FAILED, 0/3 real contradictions caught.** Extraction was verified correct
  (both branch bodies present, not just the bare condition) before concluding this was a
  verifier problem, not a harness bug — an earlier extraction bug had grabbed the whole
  46 KB evidence dump instead of the containing function and was caught and fixed first.
  With correct extraction, `qwen2.5-coder:7b` — the same model tier as the generator —
  reproduced the *identical* inversions on two of the three real cases: on `settle.js` it
  reasoned "`response.status` is falsy → reject" from `if (!response.status || ...)`, the
  same `||`-short-circuit inversion as the original generator failure; on `buildFullPath.js`
  it repeated the same De Morgan error on the `allowAbsoluteUrls === false` override. (The
  third case, `_filter_story_against_facts`, was later found to have an incomplete rule
  extraction — the captured replay-prompt reconstruction truncated mid-list — so the
  verifier was reasoning over code it couldn't see; this instrumentation bug was caught in
  a follow-up pass and doesn't weaken the other two, but the case itself isn't clean
  evidence either way.) All 5 should-not-flag cases (including the two adversarial probes:
  q4's exactly-at-threshold boundary, and q3's correct answer with one internally-wrong
  middle sentence) correctly produced zero false flags — extraction and gating held; the
  verifier's own reasoning was the failure.
- **Identifier-neutralization diagnostic: 3/3 caught with neutral tokens.** The same three
  cases, re-encoded with identical logical structure but opaque symbols (`P`/`Q`/`R`,
  `ALPHA`/`BETA`) instead of `response.status`/`reject`/domain names, were all correctly
  traced with clean step-by-step boolean reasoning and no plausibility appeals. This isolates
  the verifier's ceiling to the same identifier-driven plausibility effect as §1.1 — the
  model can evaluate the boolean; real-world names trigger a prior that overrides it.
- **Deeper findings from refined-design probes, at mechanical fidelity.** The
  hand-constructed neutralization probe above pre-digested premises into direct truth
  assignments; a follow-up probe tested inputs closer to what a mechanical renamer would
  actually produce, and found two further, independent failure modes:
  - **Negation-crossing-assignment failure, even under neutral names.** `let q1 = !g1(p2)`
    combined with a premise stating `g1(p2)` is true was answered wrong (verdict flipped)
    when the negation had to be carried across the assignment; the identical logic with the
    assignment mechanically inlined into the condition (`!g1(p2)` written directly at the
    use site) was answered correctly. The ceiling is not purely identifier-driven — it also
    has a structural limit on negation-through-assignment tracing.
  - **Non-abstention on unpinned premises.** When a probe's premise deliberately left one
    referenced variable unspecified, the verifier did not report the designed-for
    `UNDETERMINED` — it picked a branch anyway. A "the model will say so if it can't tell"
    fallback cannot be delegated to the model; premise completeness has to be checked
    deterministically before the model is asked at all.
- **Tractability of the redesign, hand-verified against all 8 cases.** A refined design
  (neutralize only the deterministic code/rule side; ask which abstract branch fires;
  separately classify the conclusion's claimed outcome from a closed candidate set derived
  from the same extraction, rather than asking the model to reason about the real-world
  conclusion at all) reaches 3/3 caught, 0/5 false-flagged **on paper** for all 8 cases. But
  the outcome-label extraction needed five structurally distinct sub-patterns across the 8
  cases (callee-name matching, identifier-set discrimination between branches, enum-arm
  matching, guard-clause negation handling, and question-stated-disjunction parsing) plus a
  mechanical inliner (per the negation finding above) and a premise-completeness gate (per
  the abstention finding above) — six new mechanical components, each validated against
  exactly the one case that motivated it.
- **Deferred, not abandoned.** Six single-case-validated heuristics is the same
  overfit-to-benchmark shape this codebase has a written post-mortem about
  (`docs/engineering-log/LANGUAGE_HACK_CLEANUP_REPORT.md`) — tuning a mechanism until it clears a fixed set of
  known cases proves it fits those cases, not that it generalizes. A properly generalized,
  independently-revalidated version is honestly a 3-5 day effort (extraction fixes, a
  renamer/inliner, a premise atomizer, the five-pattern outcome labeler, a full
  revalidation pass, then pipeline wiring and tests) — not attempted against a one-day
  runway. All harness code, both diagnostic probes, and every raw verifier trace are
  preserved (outside this repo, in a scratch directory) for exact resumption without
  re-deriving any of the above.
- **Frequency:** the underlying §1.1 ceiling this was meant to catch is **often**; this
  mitigation itself is not deployed, so it has no current user-facing frequency.
- **Status (as of 2026-07-11):** open; investigation complete, redesign scoped, implementation
  deferred by explicit decision (timeline, not feasibility — the failure boundary and one rescue
  path are mapped, not unknown).

**Update, 2026-09-16 — a scoped version shipped as gate check 6e, and was measured, not assumed.**
ADR Phase 3 (`ADR_2026-09-14_REASONING_VERIFICATION_ROOT_CAUSE_AND_DESIGN.md`) built the pieces
this investigation identified as necessary — a full boolean-AST walk (`parsed_condition` facts,
TS/JS/Python), negation-through-assignment inlining (the exact `let q1 = !g1(p2)` shape above, now
handled), and a deterministic, three-valued premise-completeness gate (an unbound leaf is
`unknown` and propagates rather than defaulting to a guessed branch) — and wired it into
`AnswerGate` as check 6e, arithmetic evaluation, no model call. This is NOT the identical
self-contradiction re-ask design sketched above (no second model call at all now), but it targets
the same failure class.

**Measured against a real held-out set (13 questions, 2 unfamiliar repos, pinned commits,
`docs/engineering-log/PHASE3_VALIDATION_2026-09-16.md`): catch rate 0/4, false-flag rate 0/3.**
Every one of the 4 real conditional-logic inversions in that set traced to a cause OTHER than 6e's
own reasoning: 2 were in code never indexed at all (ledger #67), 1 was missed because the answer
never quoted the condition it reasoned about (a claim-DETECTION gap, not an evaluation one), and 1
was correctly abstained on (`skipped`) because a premise depended on an unresolvable
runtime-configured receiver — the three-valued gate working exactly as designed. The one claim 6e
could fully evaluate, it evaluated correctly. Zero false positives.

**Correction, 2026-10-21: the zero-false-positive result does not survive full JS/TS coverage.**
After ledger #67 was fixed (node-retry's `lib/` went from 2 indexed units to 15), the node-retry half
of the set was re-run once (`docs/engineering-log/LEDGER67_FIX_VALIDATION_2026-10-21.md`). 6e became
applicable on 3/6 questions (0/6 before). It correctly `supported` one correct answer and correctly
`skipped` another. On the third it **false-flagged a correct answer**: it anchored an unrelated guard
in the newly-indexed `exports.timeouts` and prepended a "got the opposite result" caveat (ledger #69).
No inversions were delivered on that run, so there was nothing to catch. The earlier zero came partly
from 6e having nothing to look at. More indexed JS/TS code gives 6e more facts to anchor, including
wrong ones.

**Update, later 2026-10-21: #69 fixed, paraphrase detection added, all 13 questions re-run once**
(`docs/engineering-log/6E_ANCHORING_AND_PARAPHRASE_DETECTION_2026-10-21.md`). Anchoring now ignores
fenced code, file paths, and words that serve as both the function name or condition and the outcome.
A third detection pass handles a condition described in words rather than quoted (the `tn_bool_5`
gap). Counting only answers 6e engaged with: **catch 1/1** (tn_bool_5, which only the new pass sees)
and **false flags 0/3**. Over all delivered answers it is 1/2 inversions caught and 0/6 correct answers
flagged. The miss (tn_bool_6, #70) is a claim about code that runs when a guard does NOT fire, which no
pass models. **These are still not clean held-out numbers**: the set has now shaped 6e three times, and
a quotable figure needs an untouched repo run once.

**Read this narrowly, per its own validation report.** 6e detects conditional-logic inversion only
when the claim is quotable (or the named function's exact consequence is closely paraphrased) and
its leaves resolve to stated or code-side values. Its current real-world catch rate is bounded
by retrieval/indexing coverage (ledger #67, fixed 2026-10-21 for JS/TS) and by claim detection
(paraphrase vs. quote, partly addressed by pass 3; fall-through claims, #70), not by
the arithmetic itself — and the held-out numbers above were produced on a set that also served as
the detector's own debugging surface during development (3 correctness bugs and 2 applicability
widenings were fixed by seeing these specific answers), which the validation report flags as a
reason not to treat 0/4 or 0/3 as clean, quotable numbers without that caveat. **The underlying
§1.1 ceiling is unchanged and remains open** — 6e is a detection layer on top of it, not a fix.

---

## 2. Architectural gaps (a)

### 2.1 AnswerGate cannot verify RELATION claims — PARTIALLY CLOSED 2026-08-04, extended 2026-09-16
"A runs after B", "X delegates to Y" — claims about a symbol *pair* contain no quote, fence,
number, or path, so no check touched them. This is the verification-side half of §1.2 and was
the gate's largest open blind spot. The VALUE half (a confident wrong number for a named
symbol) was closed 2026-07-08 via the AST-derived `numeric_threshold` cross-check.

**Closed for file-scoped USE claims** (`relationClaimVerifier.ts`, gate check 6c): a claim of
the form "`<file>` calls/uses `<symbol>`" is now verified by reading that file's real source,
stripping comments and string literals, removing definition-position occurrences, and flagging
what remains. This catches both measured fabrication classes — the symbol being absent from the
claimed file entirely, and the symbol being present only as that file's own definition
(direction inversion, where the model enumerates a method's DEFINERS and narrates them as its
CALLERS). Measured on the real recorded `adv-hot-3` answer: 10 of 10 fabricated claims flagged,
0 violations on the two recorded accurate answers.

Notably it reads files rather than querying the graph, so it inherits neither the ~38%/13%
inbound-edge precision wall (§ deadFileDetector) nor ProgramGraphStore's lowercased bare-name
collisions — and `app.add_middleware(ObservabilityMiddleware)`, the framework-wiring case that
forced the earlier symbol-scoped usage check to be withdrawn, passes cleanly because the
registering file textually contains the symbol.

**Closed for unnamed relation claims, 2026-09-16** (ledger #12, Phase 2 of
`ADR_2026-09-14_REASONING_VERIFICATION_ROOT_CAUSE_AND_DESIGN.md`; gate check 6c2,
`callGraphRelationVerifier.ts`): "`<symbolA>` calls `<symbolB>`" with no file named for either
side -- `sm_bool_3`'s exact shape ("`nextValue` calls `transform`," a call that does not exist)
-- is now checked against `CallGraphBuilderV2`'s persisted call graph instead of a file, since
there is no file to re-read. Detection extends `relationClaimVerifier.ts`'s own predicate/
negation vocabulary rather than duplicating it. Symbols are resolved by exact, case-sensitive
`functionName` equality directly against `graph.nodes` -- never through the graph's own
internal edge-resolution symbol lookup, which lowercases names for its own matching and would
reintroduce the collision class below. One-sided, same as the file-scoped check: a found edge
supports the claim, an unambiguous pair with no edge downgrades to `revise` + a caveat naming
the specific unconfirmed call, and an unresolved-or-ambiguous symbol is skipped outright --
never a block, and a missing edge is never asserted as false. Validated against the exact
`app.add_middleware(ObservabilityMiddleware)`-shaped case below (a real relationship the graph
cannot see downgrades honestly, is not silently passed and not falsely refuted) before shipping,
not just against `sm_bool_3`. Full details, including the corpus-scan honesty caveat (original
sampler/strong_migrations transcripts no longer exist to re-scan verbatim) and the exact test
counts: `docs/ISSUE_LEDGER.md` #12.

- **Still open:** anaphoric subjects ("it uses this instance") and ordering claims ("A runs
  after B") — neither the file-reading oracle nor the call-graph lookup can adjudicate these.
- **Frequency:** reduced further — the file-naming shape and the unnamed-call shape (the two
  dominant ones in measured inbound-dependency and fabricated-call-path answers) are now both
  covered; anaphoric and ordering claims are not.
- **Status:** partially closed.

### 2.2 Fabricated illustrative code can still pass the gate (new, 2026-07-09) — FLAGGED FOLLOW-UP
Probe P1's answer included a fully fabricated `ListingContentAssistant.generate_draft`
snippet (invented `DraftInput`/`DraftOutput` types and `draft_content` field — zero hits for
any of the three names anywhere in CraftConnect) and the answer passed the gate. This is a
false *negative* in the same fence-verification territory as the false positives fixed this
week (§3.3) — the check exists but did not catch this block. **Root-caused 2026-07-09 (not
yet fixed):** detection worked — the evidence-wide fence check flagged the fabricated block
into `unsupported_claims` — but blocking is policy-gated to `confidence_mode === 'exact' ||
'grounded'` (`answerGate.ts` fence branch), and broad questions classify as
`architecture_analysis` → `conceptual`, a mode in which **no check blocks at all** (fences,
quotes, misattribution, numerics, equivalence claims — all record-only; the only
conceptual-mode consequence is a low-coverage "revise" prefix). Confirmed empirically:
replaying the exact captured answer through the real compiled gate yields `pass` under the
plan's real conceptual mode and `block` ("likely fabricated illustrative code") with mode
forced to `grounded`. This is a different class from §3.3's fixed bugs (those were matcher
false positives; this is an enforcement-policy exemption that is too broad — a fenced code
block is a verbatim claim regardless of question type). **Fix is not the one-liner it looks
like:** the same replay shows a *real*-code fence in the same answer (a multi-line
`__init__` signature the model flattened onto one line) that would falsely block under
grounded rules — naively enabling enforcement in conceptual mode would reintroduce the
§3.2/§3.3 over-blocking class on broad questions. A safe fix needs signature-flattening
tolerance in `fenceLinesMatchInOrder` (or a non-blocking remediation such as
stripping/annotating the offending fence) first.

- **Frequency:** occasionally — every conceptual-mode question (architecture, onboarding,
  refactoring) where the model "illustrates" instead of quoting, which is its strong habit on
  exactly those questions.
- **Status: fixed (2026-07-09)** via the approved middle-ground remediation: a fence that
  fails verification in conceptual mode now gets an inline "could not verify" annotation
  directly after the offending block plus a pass→revise downgrade (existing tier), instead
  of either silence or a block. Matching tolerances and all exact/grounded block logic
  untouched. Verified with 7 tests (5 induced failures confirmed failing pre-fix, 2
  controls) plus a pinned-generation live replay through the real pipeline: the captured
  fabricated answer now delivers with gate=revise and the annotation adjacent to the
  fabricated fence, while the flattened-signature real fence gets the soft flag, not a
  block.

### 2.3 RepositoryBrain is wired but empty on real projects
The `repository_brain` provider runs in the real orchestrator, but `repository_brain.sqlite`
has 0 rows on the dogfood corpus — the ingestion pipelines (git history, ADRs, review,
coverage, incidents) don't populate it for a real single-developer repo. Probe P3 confirmed
the failure mode is *partially* graceful: asked about past incidents and change hotspots, the
answer correctly declined to invent incidents ("no specific information provided in the
evidence"), but the change-frequency half went wrong via §3.6 rather than degrading to an
honest "evidence does not determine".

- **Frequency:** occasionally — history/incident questions are natural but not daily.
- **Status:** open. Needs ingestion sources built/connected; query-side is done and idle.

> **Re-verified live, 2026-09-09, and substantially refined — the "query-side is done and idle"
> half of this entry is now stale; see `ARCHITECTURE_CONFORMANCE_REPORT.md` Check 5 for the full
> correction.** The frozen 10-method `RepositoryBrain` API (`observe`/`validate`/`promote`/
> `retrieve`/`query`/`explain`/`invalidate`/`refresh`/`retire`/`forget`) is fully implemented
> and has been since 2026-07-03 — not the thin `RepositoryBrainEvidenceStore.execute(plan)`
> stand-in this document previously assumed backed it. What's still true, now with real numbers
> instead of one line: live-queried directly against CraftConnect's real
> `repository_brain.sqlite` (not through the readiness reporter, which is a hardcoded stub that
> always reports `EMPTY count=0` regardless of real data — a distinct, second bug), the
> `repository_knowledge` table (the one `RepositoryBrain.query()` actually reads) has **0 real
> rows**. Of 12 registered domain builders, only 3 (`decisionOutcomes`, `causalReasoning`,
> `incidentIntelligence`) are even given a `RepositoryBrain` reference — the only way a builder
> can call `.observe()` and promote a finding into the queryable table; the other 9
> (`authorExpertise`, `logicalCoupling`, `driftEngine`, `knowledgeHotspots`,
> `knowledgeValidity`, `architecturalEvolution`, `testCoverage`, `changeImpact`,
> `predictionAccountability`) are structurally incapable of populating it regardless of what
> they compute. Some genuinely do compute real output today — `author_expertise` (22 rows) and
> real git-history ingestion (12 commits, 2735 commit-file rows) — none of which is visible to
> any query, ever, by design of the current wiring, not by an ingestion-source gap. A live
> `orchestrator_state` row shows the most recent real full-rebuild attempt against CraftConnect
> (2026-09-09) never finished: `status: "RUNNING"`, `failed_at_step: "KnowledgeHotspots"`,
> `last_full_rebuild_end: null` — crashing before ever reaching the 3 builders that could reach
> the queryable table, with no error detail recorded (`diagnostics: null`). So the honest
> current picture is three compounding gaps, not one: (1) most builders can't reach the
> queryable table architecturally, even if perfectly correct; (2) the rebuild pipeline is
> observed crashing on a real repo before reaching the ones that can; (3) the tooling meant to
> report on all this (the readiness checker) can't actually tell the difference between (1)/(2)
> and success, because it never queries the real database.

> **UPDATE 2026-09-13 — the "crash" was misdiagnosed, and it is now fixed. The rebuild
> completes on both repos for the first time.** Two corrections to the paragraph above, both
> live-verified (`docs/engineering-log/SAVEPOINT_FIX_AND_KNOWLEDGE_QUALITY_EXPERIMENT_2026-09-13.md`):
>
> 1. **It was never a crash at `KnowledgeHotspots`.** `executeStep` writes `failedAtStep` *before*
>    each step runs (a progress marker, not a failure marker) and catches builder exceptions
>    non-fatally. The real mechanism was a **savepoint leak** in `executeTransaction`
>    (`src/store/sqliteLoader.ts`): it rolled back on error but never released the savepoint, so
>    the transaction stayed open and *every subsequent write on that connection*, including the
>    final `status: COMPLETED` and `diagnostics`, was silently discarded at process exit. The
>    persisted `RUNNING`/`KnowledgeHotspots`/`null` row was simply the last write that committed
>    before the leak. `diagnostics: null` was not missing error detail — that field is only ever
>    written at successful completion, inside the transaction that got discarded. **Fixed
>    2026-09-13** (`ROLLBACK TO SAVEPOINT` now followed by `RELEASE SAVEPOINT`), pinned by 5
>    regression tests, 2 of which fail against the pre-fix code.
> 2. **The trigger was a second bug**: `KnowledgeHotspotBuilder` threw `no such table:
>    intent_aware_impacts` in ~4 ms, because that table is created only by
>    `IntentAwareBlastRadiusStore`, whose engine is constructed nowhere in `src/`. Both it and
>    `TestCoverageBuilder` now treat the table as an optional input and degrade to "no data".
>
> **Result, live on 2026-09-13:** both axios and CraftConnect now reach
> `status: COMPLETED` with real `diagnostics`, and the state **survives close/reopen** — the
> first time either repo's rebuild has completed.
>
> **What did NOT change: `repository_knowledge` is still 0 rows on both repos**, and the reason
> is upstream of everything this section describes. Fixing the rebuild revealed **four more**
> instances of the same orphaned-dependency class: `review_outcomes` and `adr_file_links` are
> created **only inside test files** — `review_outcomes` with three mutually incompatible schemas
> across three different tests — and no production code creates either. So `decisionOutcomes` and
> `causalReasoning` have no production data source at all, and `incidentIntelligence` runs
> cleanly but finds `incident_events` empty because nothing ingests incidents. The
> `requireValidated: true` filter this section's follow-ups worried about is **not** the current
> blocker: querying with `requireValidated: false` returns 0 items too [live].

### 2.4 The trust machinery is mostly invisible in the UI
Verification, decomposition, retries, prompt budgeting — all real, most still invisible: no
badge distinguishing a decomposed answer from single-shot, no retry visibility, telemetry only
in the output-channel log. The chat surface shows little beyond a "Not covered" line when a
section fails verification.

> **Partially addressed since this was written (verified 2026-08-29).** A gate-status chip now
> renders the verification OUTCOME — Verified / Verified with notes / Blocked / Unverified —
> in both the sidebar chat and the explain panel (`webviews/sidebar/gateStatusRendering.js`,
> `deriveGateChipInfo`), driven by a typed `gateStatus` token the dispatcher emits on every
> gate-bearing surface. So "users have no way to see why an answer was blocked or trust why one
> passed" is no longer accurate for the pass/revise/block verdict itself.
>
> What remains true: decomposition, retries and prompt budgeting are still not surfaced, and
> the chip reports the verdict, not the reasoning behind it. The `docReportPanel` receives the
> `gateStatus` message but does not yet render it (deliberately inert — see ROADMAP's P1-5
> entry), so the documentation report is still unbadged.

- **Frequency:** often — affects every answer's interpretability, if not its correctness.
- **Status:** open, tracked in `ROADMAP.md` so it isn't silently forgotten.

> **Re-confirmed unchanged, 2026-09-09.** Direct search across `src/ui/` and `webviews/` found
> zero references to decomposition, retry counts, or prompt-budget signals anywhere in the
> webview layer — this is a dispositive check (the absence of any such code is the answer, not
> an inference), not a re-statement of the prior assumption. `docReportPanel.ts` still only
> relays the `gateStatus` token via `postMessage` and does not render it (its old static
> `webviews/docreport/report.html` template no longer exists at all — the report is now fully
> generated through the shared `wrapHtml()` shell, see §2.9's sibling finding in
> `REPOGUIDE_AUDIT.md`'s Punch List #7 — but that's a template-mechanism change, not a
> gate-visibility one).

### 2.5 Legacy vs. evidence query-pipeline split — CLOSED 2026-08-04, and the original claim was wrong
This entry previously read: "`explainSelection` still silently falls back to the legacy
`HybridQueryPipeline` for some query types, so gate/retrieval fixes don't propagate to those
paths." **That was stale, and it is corrected here rather than deleted, because four
engineering-log documents still repeat it as current.**

There is no legacy fallback and has not been one since the Phase 1 consolidation
(`docs/engineering-log/PHASE1_CONSOLIDATION_REPORT.md` §8): `src/query/hybridQueryPipeline.ts`
does not exist, `legacyPipeline` appears 0 times in `src/`, and the `repoguide.queryArchitecture`
setting that selected between the two was removed from `package.json`. `explainSelection` runs
the canonical plan → retrieve → packet → synthesize → `AnswerGate.verify()` sequence, passing
`workspaceRoot` and the graph store, so it gets the relation-claim (6c) and evidence-sufficiency
(6d) checks — both unconditional inside `verify()` — and the shared withheld-answer rendering.

**What was actually still divergent** was one layer down: `explainSelection` never called
`emitFinalAnswer`, the canonical post-gate tail, and hand-rolled a partial copy of it. It was
therefore fully verified but emitted no `gateStatus` token (so the UI's "Unverified" fallback
chip rendered on a *verified* answer), was invisible to MCP `get_last_chat_evidence`, and got no
mentor insights or citation resolution. `explainSelectionResult()` was separately orphaned —
a full duplicate of the same sequence that no production code ever called.

Fixed by extracting `QueryDispatcher.finalizeApprovedAnswer()` as the single post-gate tail and
routing both surfaces through it, deleting `explainSelectionResult()`, and teaching the explain
panel the side-band token contract. A source-level drift guard
(`src/test/query/canonicalAnswerTail.test.ts`) now fails if a delivery path grows a second
partial tail — verified by restoring the pre-fix shape and confirming 3 of 10 assertions fail.
See `ROADMAP.md`, 2026-08-04.

- **Frequency:** was **occasionally** — any explain-selection use.
- **Status:** closed. The residual UI-side gap it touched (verification status not surfaced on
  every surface) is tracked as §2.4, not here.

### 2.6 Structural coverage gaps
- Ruby/PHP/Swift have no tree-sitter grammar → fixed-window plain-text chunking (degraded,
  not broken). **Occasionally** (repo-dependent). Open. Re-confirmed 2026-09-09, unchanged.
- ~~Orphaned modules (`src/intent`, `src/evolution`, `src/drift`, `src/causal`→MCP,
  `src/orchestrator`, `src/incident`) still need keep-or-delete.~~ **Corrected 2026-09-09, via a
  real per-module import-graph re-check (`REPOGUIDE_AUDIT.md`'s Punch List #5).** `src/orchestrator`
  is not orphaned and has not been since 2026-07-03 — `RepositoryBrainOrchestrator` is wired into
  both `extension.ts` and `mcpServer.ts`, driving 12 real domain builders. `src/intent`,
  `src/evolution`, `src/drift`, and `src/causal` are each **partially** wired: their write-side
  builders/stores are reachable via that same orchestrator, while each domain's read-side query
  engine remains orphaned (`causalReasoningQueryEngine.ts`, `evolutionQueryEngine.ts`,
  `logicalCouplingQueryEngine.ts`, `driftQueryEngine.ts`); `src/intent` additionally still has its
  graph/PR/extraction-engine subsystems fully orphaned. `src/incident` (singular) is the one
  module confirmed still 100% dead — its plural sibling `src/incidents` is now mostly wired,
  sharpening rather than resolving the near-duplicate-naming problem this bullet originally named.
  Still a maintenance hazard, now precisely characterized instead of uniformly "orphaned."
- All seven semantic providers run shadow-mode — computed but not yet authoritative for any
  language's answers. A staged rollout state, not a failure; listed so nobody mistakes the
  capability as load-bearing. **Adversarial-only** as a user-visible issue. Re-confirmed
  2026-09-09 via direct grep for shadow-mode gating logic — unchanged.
- **Call graphs: precise on the edges they keep, silent on the calls they cannot decide
  (2026-10-31, ledger #93/#94/#96).** Both graphs (the program graph and `call_graph_v1`) now pick
  a call's target from its receiver: `self`/`this`, a typed field or variable, an imported module
  or class. A call the receiver does not decide is left unresolved (the program graph records it
  in `graph.unresolvedCalls`); before, the program graph linked it to up to 3 same-name
  definitions, and `call_graph_v1` resolved `this._sender.send()` to the enclosing class's own
  `send`. Measured on pre-registered 40-edge samples: sampled precision 95-100% after the fix, vs
  24-79% before (held-out tinydb: 53% -> 95% and 79% -> 98%).

  What remains, by design or still open:
  - **Silence is not absence.** About 1 in 8 sampled true edges is now unresolved: receivers typed
    only by a parameter default or an annotation, or untyped receivers with method names that
    builtin types also have (`close`, `get`).
  - **Not modelled at all:** callbacks and option functions (`this.options.verifyClient(...)`),
    dynamic dispatch through an abstract type, and calls made inside nested functions. The
    program graph has no nodes for nested functions, so those calls are attributed to the outer
    function (#93b).
  - **Residual false targets** (#96): a local variable named like the only repo definition of
    that name; Python `@overload` stubs; a repo class named like a platform global (the browser's
    `WebSocket`).
- **Call-edge facts in the prompt do not yet make call-graph answers more accurate
  (2026-10-31, ledger #91/#92/#98-#101).** Call-graph questions ("what calls X", "what does X call",
  "where is X used") now get an explicit CALL GRAPH EDGES block naming both ends of every static
  edge with file:line, labelled by confidence, with unresolved call sites listed as such and
  never a "no callers" claim. The edges reach the model (14 of 15 benchmark call-graph edges,
  from 0), but on a pre-registered 28-question set with the 7B model, CORRECT answers rose only
  12 -> 13 (held-out tinydb 6 -> 5).

  What remains:
  - **The model still misreads the edges it is given:** it stops at the first edge, inverts a
    direction, or invents a chain and cites an unrelated edge id.
  - **Gate check 6c2 cannot verify these answers' call claims** (#98).
  - **Option callbacks leave no trace** (#99).
  - **Check 6b still adds "may be dead code"** to methods that are called (#100).

### 2.7 MCP raw-evidence items don't carry staleness flags
`retrieve_raw_evidence`/`get_dependents`/`get_facts` return `RetrievalOrchestrator` items
directly, bypassing `EvidencePacketBuilder`'s `checkStale`/redaction logic — an MCP caller gets
no index-freshness signal on raw evidence. A parity gap versus the answer path, not a hardening
hole: no answer is asserted from raw evidence, so there's nothing to falsely present as current.
**Occasionally.** Open.

### 2.8 Framework-registration invocations are invisible to the graph — PARTIALLY CLOSED (2026-09-07, extended 2026-09-07)
The program graph builder only extracted edges from literal call-expression sites, so a function
invoked only via framework dispatch (a decorated route handler; a `lifespan=`-style
keyword-argument registration) showed zero inbound edges beyond the routine file-`contains`
edge — confirmed for both `lifespan()` and, as a control, `start_mission()`, a real, definitely-
invoked FastAPI route handler (`ISSUES_1_3_5_GAP_CLOSURE_2026-09-06.md` #3;
`ISSUES_3_5_BUILD_DECISION_2026-09-07.md`).
- **Shipped this round: route-decorator edges.** `comprehensionEngine.ts` gained three new
  pipeline stages (`lexical_map`, `decorator_map`, `entry_points`) reusing structural analysis
  the `static_analysis` stage already computes; `entry_points.json` now gets produced for real
  (confirmed: it and `lexical_map.json`/`decorator_map.json` did not exist on any real indexed
  repo before this change). A new graph edge type, `invoked_by_framework_route`, is added for
  every entry point classified `type: 'http_route'` with the anchored, low-false-positive
  `detectionSource: 'decorator'` — deliberately **not** the looser `'task'`/`'event_handler'`
  classifications or the separate `'pattern'`-sourced route strategy, both named in the build-
  decision report as carrying real, unhardened false-positive risk. `getDependents()` surfaces
  these in a new `frameworkInvokers` bucket, kept distinct from `callers` (MEDIUM confidence,
  not HIGH) since this rests on a decorator-pattern classification, not a parsed call site.
  **A real, previously-uncaught bug was found and fixed while writing the first test this class
  ever had**: `EntryPointDetector.findSymbol()` compared `DecoratorMap`'s relative file-path
  keys directly against `LexicalMap`'s keys, which are absolute in real production — the lookup
  always failed, silently, so the decorator-based detection strategy this feature depends on
  had never actually worked (a separate, looser pattern-matching strategy happened to catch the
  same real routes, masking the failure). Fixed and verified live against CraftConnect's real
  index: `getDependents('start_mission')` now returns `frameworkInvokers: ['framework::
  route_dispatch']` (previously all-empty across every bucket), and 47 real `http_route` entries
  were detected repo-wide, all via the fixed decorator strategy.
- **Shipped in a follow-up round: the bare-identifier `lifespan=` case — issue #3's original
  motivating example, now closed.** After real FastAPI-pattern research
  (`ISSUES_3_FASTAPI_REGISTRATION_PATTERNS_RESEARCH_2026-09-07.md`) confirmed
  `lifespan=<bare identifier>` is the dominant, lowest-risk real shape (the ASGI lifespan
  protocol unconditionally invokes whatever `lifespan=` resolves to — no framework-side
  conditional dispatch to worry about, unlike the decorator case), `EntryPointDetector` gained an
  8th strategy, `detectLifespanRegistrations()`, scanning `FastAPI(...)`/`APIRouter(...)` call
  sites for a `lifespan=<identifier>` keyword argument and resolving the identifier to an in-file
  function definition. A new `invoked_by_framework_lifespan` graph edge type (distinct from
  `invoked_by_framework_route` — different registration mechanism — but surfaced through the
  same `frameworkInvokers` `getDependents()` bucket at the same `MEDIUM` confidence, since both
  are the same certainty class: pattern-inferred, not a parsed call site) closes the loop.
  **Live-verified against CraftConnect's real index, the actual original #3 case**:
  `getDependents('lifespan')` went from every bucket empty (`LOW` confidence) to
  `frameworkInvokers: ['framework::lifespan_dispatch']` (`MEDIUM` confidence) — see
  `CHANGELOG.md` for the full before/after.
- **Deliberately still deferred, explicitly not this change**: three other real shapes the
  research report catalogued are not built. (1) `on_startup=`/`on_shutdown=`'s list-of-callables
  form — confirmed via FastAPI's own type annotations (`Sequence[Callable]`) to be that
  parameter's normal shape, not a rare variant, needing list-literal parsing this pass doesn't
  attempt. (2) `functools.partial(...)`-wrapped and instance-variable
  (`fastapi-lifespan-manager`-style) lifespans — real, but only incidentally sampled via web
  search, not broadly enough to build against with confidence. (3) `@app.on_event(...)`
  decorator-based registration — confirmed via FastAPI's own changelog to still be functional in
  the current release via a backward-compatibility reimplementation, but this belongs
  conceptually with the *decorator* detection mechanism above, not the keyword-argument one, and
  was not built in either round. A question like "what invokes the app via `on_startup=`" or
  "what does `@app.on_event(...)` register" still returns no useful answer.
- **Also confirmed, not attempted**: `BehavioralPathSearcher` (a real, already-wired consumer of
  `entry_points.json`/`behavioral_paths.json`) does **not** start producing results from either
  round of this work — `behavioral_paths.json`'s own builder (`BehavioralPathBuilder`) was
  removed from the codebase at some earlier point and rebuilding it is out of scope for issue #3
  entirely; it remains silently degraded (`isLoaded()` false) exactly as before.
- **Frequency**: framework-registered route handlers are common in any FastAPI/Flask-style
  codebase; a single `lifespan=` registration per app is typical (CraftConnect has exactly one);
  the three still-deferred shapes are comparatively rarer but real.
- **Status**: the two most valuable, lowest-risk shapes (route decorators, bare-identifier
  `lifespan=`) are shipped, tested, and live-verified. Three real, named shapes remain open —
  see `ROADMAP.md` for each as a separate, scoped future item, not one vague "extend lifespan
  support" bucket.

### 2.9 Query-intent routing consolidated — provider selection only, not the whole planning path (2026-09-09)
Three classifiers ran per query with no coordination: `ExecutionPlanner`'s `classifyQueryType()`/
`buildLLMEvidencePlan()` alone decided which evidence providers ran (including `program_graph`);
`IntentClassifier` computed a separate, often more accurate 6-way intent (`flow`/`location`/
`debugging`/`orientation`/`architecture`/`explanation`) but only inside `hybrid_retrieval`, after
provider selection had already happened, so a correct `orientation` read on an "entry point"
question could never add `program_graph` to the request; `StrategyRouter` made a *third*,
separate model call just to set the chunk budget. A 27-question real-corpus simulation
(`QUERY_INTENT_ROUTING_CONSOLIDATION_EVIDENCE_2026-09-09.md`) measured this as a structural,
26%-scale disagreement, not noise.
- **Shipped**: `ExecutionPlanner.plan()` now runs `IntentClassifier` once, before `providerIds`
  is finalized. A new pure function, `mapIntentTypeToCategory()`, maps the resulting `IntentType`
  onto the same `QueryCategory` taxonomy `classifyQueryType()` already produces; the two
  provider-ID lists are **unioned**, never replaced — a disagreeing intent classification can
  only add providers a query didn't already reach, never remove ones it had. `StrategyRouter`'s
  separate model call (`routeWithModel()`) was deleted; it now derives `minChunks`/`maxChunks`
  from the same classification result via its existing heuristic path only.
- **What's still separate, deliberately**: `classifyQueryType()`'s regex chain and
  `buildLLMEvidencePlan()` still independently determine `queryType` and the rest of
  `EvidencePlan` (`requiredEvidence`, fact/unit-type selection, retrieval strategy, confidence
  mode) — only the provider-*selection* decision was consolidated onto the unified
  classification, per explicit scope. `selectKnowledgeTypes()` is also unaffected: it still
  keys off the original `queryType`-derived category, not the union, so a query whose category
  was widened to `investigation` by intent alone (not by `queryType`) gets
  `intelligencePlan.enabled = true` but `knowledgeTypes = []` — `RepositoryBrainProvider` runs
  enabled but is told to fetch nothing. Harmless (not a wrong answer, not a crash) but a real,
  disclosed rough edge, not silently fixed.
- **Mapping was live-validated, not shipped as the evidence report's unvalidated hypothesis.**
  Running all 27 real corpus questions through the live `IntentClassifier`/`ExecutionPlanner`
  against CraftConnect's real index showed the report's starting guess for `explanation`
  (→ `repository_exploration`, which does **not** include `program_graph`) provided zero benefit
  for 7 of 9 previously-unreached questions — `explanation` is the largest, most heterogeneous
  intent bucket (18/27 questions) and needed a richer category. Changed to `investigation` (which
  does include `program_graph` and `repository_brain`); re-validated, reachability went from
  15/27 (queryType-category alone, inferred) to 26/27. `location` → `symbol_lookup` was validated
  as a deliberate no-op, not an oversight: every real `location`-intent question in the corpus
  also independently classified via `queryType` to the same category, and a bare "where is X
  defined" question doesn't obviously need graph context the way "what calls X" does. Full
  before/after tables: `ISSUES_3_QUERY_INTENT_CONSOLIDATION_2026-09-09.md`.
- **Live re-verification surfaced a distinct, second gap, not fixed by this change**: even once
  `program_graph` becomes reachable for a question (`canHandle()` passes), the provider still
  needs resolvable symbol/file targets from `plan.retrievalPlan.targetSymbols`/`targetFiles` — a
  separate, upstream extraction step this change did not touch. For the two motivating real
  questions ("where's the entry point"; "what env vars does this need to boot"), those hint lists
  contain only generic English words (`['actual','entry','point','start','reading']`,
  `['actual','need','boot','happens','missing']` plus `targetFiles: ['Dockerfile']`), none of
  which resolve to real graph nodes — so `program_graph` is now *invoked* for both but still
  returns **zero items** for both. Routing is fixed; symbol-hint extraction for vague,
  non-symbol-bearing questions is a separate, unscoped gap.

> **This symbol-hint-extraction gap is now CLOSED, 2026-09-09 — see
> `ISSUES_3_SYMBOL_HINT_EXTRACTION_2026-09-09.md` for full evidence.** `ExecutionPlanner.plan()`
> now validates `extractSymbolHints()`'s raw regex output against the real index
> (`LogicalUnitStore.searchBySymbol`/`getUnitsByFile`, plus `ProgramGraphStore.getNodesBySymbol`
> for the graph's own file-stem-node symbol space) before it becomes `targetSymbols`/
> `targetFiles` — a pure precision filter, the opposite direction from the removed
> `queryTermsForGraph` fallback that caused the original contamination regression. For
> `orientation`-intent questions that validate to nothing (genuinely non-symbol-bearing, like
> "where's the entry point"), a narrow, additive fallback resolves directly against the
> repository's own real `entry_points.json` instead of re-attempting lexical extraction. Live
> re-verified against CraftConnect: Q2 now returns **80 real graph items** (`app/main.py`'s
> `lifespan`, its callees, and the `lifespan_dispatch` framework edge) and a correct, ungated
> synthesized answer identifying the real entry point and startup sequence; the derivative
> `lifespan()`/Gemini-key question now genuinely sources its `validate_gemini_config()` mention
> from graph evidence (previously attributable only to lexical matching, per this section's own
> prior finding). Across the full 27-question corpus, 18 of 27 now return real, non-noise graph
> items (up from an inferred near-zero for vague questions); 7 correctly return zero because no
> real symbol exists to anchor on (honest absence, not noise); 2 (`location`-intent, the
> already-validated no-op) don't reach `program_graph` at all, unchanged from before.
>
> **A real, load-bearing bug in the PRIOR query-intent-routing consolidation was found and fixed
> while live-validating this change, not part of this fix's own design**: `canHandle()` on six
> evidence providers (including `ProgramGraphProvider`) re-checked the request's *original*,
> un-widened category against their own `capabilities.queryCategories`, silently vetoing the
> union-widened provider selection for exactly the cases that widening exists to help. This is
> why the prior consolidation's own "26/27 reachable" claim, verified only via
> `providerIds.includes(...)`, was optimistic: `providerIds` correctly included the provider, but
> `canHandle()` independently rejected it anyway. Fixed by threading the widened category through
> as `retrievalPlan.intentCategory` and accepting it as an alternate in all six providers'
> `canHandle()`. See `ISSUES_3_SYMBOL_HINT_EXTRACTION_2026-09-09.md` for the full account.
>
> **What's still genuinely open, not rounded up to "fully closed"**: `program_graph` legitimately
> returns 0 items for broad conceptual questions with no real anchor (e.g. "what happens to a
> mission's data on disk") — correct behavior, not a residual bug, but worth naming so it isn't
> mistaken for one. The `location`-intent no-op (2 of 27 questions) is unchanged, by the prior
> round's own validated design. `Dockerfile`-anchored questions (Q6) get real but modest graph
> value (2 items: the file's own node plus its `contains` edge) since environment-variable
> content lives in fact-store data, not graph edges — correctly small, not a bug.

- **Non-determinism, disclosed, pre-existing**: the same real question was observed to classify
  to different `IntentType` values across separate live runs during validation (confirmed
  directly, not inferred). The union design is deliberately robust to this — a run that
  classifies differently than another simply gets whatever that classification's own mapping
  provides, never worse than not having the mapping at all — but exact reproduction of any one
  validation run's table on a re-run should not be expected.
- **A known, pre-existing category-mapping gap this change did not touch, confirmed unaffected**:
  `mapQueryTypeToCategory()` has no explicit case for `queryType: 'dependency_injection'` (falls
  to the `repository_exploration` default) — the same class of gap as an already-documented
  missing `behavior_explanation` switch case. Named here for completeness; not in this change's
  scope to fix, and the intent-consolidation union does not reliably compensate for it (whether
  it does depends on which `IntentType` the same question happens to classify as).
- **Status**: closed for what it scoped — provider selection now derives from one consolidated
  classification, the second model call is gone, and the mapping is live-validated rather than
  assumed. ~~Two real, named things remain open: the symbol-hint-extraction gap for vague
  questions, and the pre-existing `dependency_injection`/`selectKnowledgeTypes`-default rough
  edges.~~ **Updated 2026-09-09: the symbol-hint-extraction gap is now closed** (see the inline
  update above and `ISSUES_3_SYMBOL_HINT_EXTRACTION_2026-09-09.md`) — a real, previously-unknown
  `canHandle()` category-gating bug in this same consolidation was found and fixed alongside it.
  The `dependency_injection`/`selectKnowledgeTypes`-default rough edges remain open, unchanged.

---

## 3. Tunable bugs (b)

### 3.1 Evidence-packet truncation silently strips control-flow keywords (found 2026-07-09)
The oversized-item truncation ("head + question-matching lines") deleted the `if not
is_retry:` / `else:` lines from `process_answer` while keeping both branches' bodies as
flattened, unconditional-looking sequential lines — no indication in the item header that the
controlling keywords are gone. This directly aggravates §1.1: the 7B model reproduced the
inversion; Sonnet recovered only via a surviving comment. A fix (e.g., always retaining
control-flow keyword lines that dominate kept lines) is targeted engineering, not new
capability.

- **Frequency:** occasionally — needs a large method + a branch question about it, but that
  combination is natural (long methods are where branch questions arise).
- **Status: fixed (2026-07-09).** `truncateItemContent` now walks each kept tail line's
  indentation ancestors and retains its governing control-flow lines (`if`/`else`/`try`/...,
  bounded to 4 ancestors, stopping at a shallower non-control-flow line or already-kept
  structure). Verified with a regression test reproducing the exact `process_answer` shape
  (confirmed failing pre-fix) plus a control confirming unrelated shallower lines aren't
  dragged in.

### 3.2 Numeric-contradiction check: proximity-collision family
One mechanism (symbol-word proximity matching), several manifestations:
- *(fixed)* one shared word ("confidence") collided unrelated symbols → require ALL
  distinctive word tokens.
- *(fixed)* generic short symbol (`base`) as proximity anchor → `MIN_STANDALONE_SYMBOL_CHARS`.
- *(fixed)* useState-collision v2 → `factExtractor` skips `numeric_threshold` for
  React-hook/setter-argument literals (fixed at the fact source, not the matcher).
- *(fixed)* markdown list markers ("1. ", "2. ") read as numeric claims — the dominant
  over-blocking driver in the 4/14 eval regression → `isListMarkerContext()`.
- *(fixed)* compound symbols degenerating to one generic token (`min_words` → "words") →
  `MIN_WORD_TOKEN_CHARS = 3` + generic-word stoplist.
- *(fixed 2026-09-15, ledger #64)* **a citation's own `[id: ...]` bracket read as a claim by TWO
  separate checks.** `evidencePrompt.ts` instructs the model to cite evidence as
  `[id: <item.id>]`, and a real item id is a compound string
  (`data/sampler.go::sample::function::57`) or a bare hash, not the short decimal number the
  prompt's own illustrative example shows. Its trailing line number was checked here as a numeric
  claim; separately, `citationVerifier.ts`'s symbol-vs-file check (6a2) paired a bracket's own
  kind/role segment (`whole_file_fallback`, snake_case-shaped) against the bracket's own file
  path and reported it as a missing symbol. Found live on two unfamiliar repos
  (`docs/engineering-log/REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §7.2): a correct 5-step Go
  flow answer blocked with "Unsupported numeric claim: 57, 81, 157, 195, 290" — exactly the five
  citation brackets' own line numbers — and a correct Ruby answer downgraded to revise with
  `"whole_file_fallback" does not appear anywhere in lib/strong_migrations.rb`. Fixed once, in one
  shared module (`citationIdSpans.ts`), consumed by both checks: an occurrence is excluded only
  when it falls inside a bracket whose id resolves to a REAL item or fact in the packet being
  verified — the same class of positional exemption as `isListMarkerContext()` and the
  abstention-region exclusion above, and narrow for the same reason: a fabricated
  `[id: ...]`-shaped string does not resolve to a real id, so it gets no exemption, and a genuine
  claim outside any bracket is unaffected.
- *(deliberately deferred, open)* **shared-constant-cluster collision**: `TIMEOUT_RAG` (30)
  and `TIMEOUT_CLASSIFICATION` (60), real adjacent constants sharing the word "timeout" — a
  correct claim about the 60s timeout with "RAG" mentioned nearby falsely blocks. Verified
  pre-existing, same root family (proximity AND-matching cannot disambiguate two real symbols
  sharing a generic word); deferred by explicit agreement rather than patched reactively.
- *(fixed 2026-10-22, ledger #72 type C)* **a number tied to one symbol compared with another symbol's
  fact because the second is merely named within 150 chars.** Found on the Phase 3 set:
  `max_delay=10`, `exp_base=2` and `stop_after_delay(60)` flagged "contradicts `attempt_number=1`".
  `findNearbyNumericFacts` now pairs a number only within its own fenced block, only with a fact
  compatible with the identifier it is syntactically attached to, and only within its own paragraph when
  that paragraph names code identifiers; an ambiguous pairing keeps the old window. Not an exemption.
  Residual: a number in a paragraph with its own code identifiers no longer pairs with a symbol named only
  in an earlier paragraph. See `docs/engineering-log/CHECK1_TYPE_C_NEAREST_BINDING_2026-10-22.md`.
- *(fixed 2026-10-25, ledger #74 type D)* **a fact's name matched as a substring.** The single-word
  fact `redirect = 0` (urllib3) matched inside `redirects`/`REDIRECT_STATUSES`, and the word `res` of
  `res.statusCode` matched inside "corresponds" (axios `ax_loc_11`), so unrelated status codes were
  "contradicted". `findNearbyNumericFacts` now needs a whole identifier for a full symbol name, and a
  single-word symbol never matches inside a longer word or identifier (so `redirects` is not `redirect`).
  Each word of a compound symbol must match a whole word or the start of one: identifier segments
  count (`backoff` inside `backoff_max`), and the pinned `min_words` true positive keeps `min` matching
  "minimum"; a word in the middle of another word (`res` in "corresponds") no longer counts.
  Residual: a compound fact named only in an unsplittable spelling (`maxdelay` for `max_delay`) pairs only
  if each word begins a window word. See `docs/engineering-log/SAFE_FIXES_BUNDLE_2026-10-25.md`.
- *(open, investigated 2026-10-22, ledger #72 types P and U)* **hypothetical-value questions.** When the
  *question* states the numbers ("if `attempt_number == 3` ..."), check 1 also withholds an unsupported
  hypothetical with no compared fact (U) and a hypothetical compared with the INITIAL value of mutable
  state, `self.attempt_number: int = 1` (P). These are not proximity bugs and are not fixed. A blanket
  "question numbers are exempt" fix lets question-echo fabrications through; see
  `docs/engineering-log/CHECK1_OVERBLOCKING_INVESTIGATION_2026-10-22.md`.
- **Frequency:** the fixed classes were **often** (list markers hit most walkthrough answers);
  the deferred cluster case is **occasionally** (needs sibling same-word constants + prose
  mentioning both topics).
- **Status:** seven fixed with induced-failure regression tests; one deferred; two hypothetical-value classes (P, U) open.

### 3.3 Fence/quote attribution false positives — fixed, one residual disclosed
Three live false-positive classes fixed 2026-07-08/09 (commit `863011bb`): resolved f-string
placeholders now accepted by per-file attribution (`matchesTemplateInContent` in both quote
and fence branches); real-but-non-contiguous fence reproductions accepted via
`fenceLinesMatchInOrder` (ordered line-cursor match with a distinctive-line requirement).
A fourth blocked answer was verified as a genuine catch and stays blocked. **Disclosed
residual:** a fence made entirely of short generic lines is still refused — nothing left to
distinguish boilerplate from reproduction; accepted trade-off.

**A fourth false-positive class fixed 2026-09-12: trailing-comment annotation.** A fence whose
lines were verbatim evidence *except* for an appended `// ...` / `# ...` comment was blocked as
"likely fabricated illustrative code", because `fenceLinesMatchInOrder` required byte-identical
lines. This was found by measurement, not by inspection: swapping only the generator model (same
retrieval, byte-identical evidence packets, SHA256-verified) produced **correct** answers to two
of §1.1's documented branch-logic cases and the gate **withheld both** —
`docs/engineering-log/MODEL_CEILING_ABLATION_2026-09-12.md` has the full run. The gate was
penalising an output *style* the incumbent local model happens not to use, not a fabrication.
Fixed by retrying a failed line with its trailing comment stripped (`stripTrailingLineComment`,
quote-aware; `://` is not a comment). The stripped remainder must still appear verbatim in
evidence, a line that is *only* a comment must still match verbatim, and distinctiveness is
judged on the stripped line — so the short-generic-lines residual above is unchanged. Pinned by
5 tests (2 acceptance, 3 blocked-controls); all 78 tests in the suite pass.

**A fifth class fixed 2026-10-25 (ledger #76): backtick markup in quoted docstrings.** Check 3 rejected
a correct quote of an RST docstring because the source writes ``` ``0`` ``` and the model wrote `` `0` ``
(urllib3 `n5`). Check 3 alone now treats a run of one or two backticks as the same mark on both sides of
the comparison; wording, punctuation and whitespace handling are unchanged, and checks 3b and 4 are
untouched. No stored answer was affected (856-answer replay); the evidence is the recorded n5 quote.
See `docs/engineering-log/SAFE_FIXES_BUNDLE_2026-10-25.md`.

**A second, still-open class named by the same measurement: elision placeholders.** The other
blocked case failed for a different reason — the model wrote `reject(...)` as shorthand for real
multi-line code. `fenceLinesMatchInOrder` already tolerates *omitted* lines (ordered cursor), but
not a line that is present in the fence and absent from the evidence. Tolerating `...`
placeholders is a materially riskier change, since a placeholder can conceal fabricated content,
and was deliberately left out of the 2026-09-12 fix rather than bundled into it.

**A fifth false-positive class fixed 2026-09-15, ledger #65: multi-line statement reflow.** A
generator can join a real multi-line statement onto one fence line by deleting the line break,
with no replacement space inserted at the join — measured live on an unfamiliar Go repo
(`docs/engineering-log/REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §7.2): the real
`renderRate := time.Duration(\n\tint(float64(minRateMs)*refreshRateToRenderRateRatio)) *
time.Millisecond` (wrapped at the opening paren) was written by the model as one line and blocked
as "likely fabricated illustrative code" although every token was real. Neither the verbatim
match nor the 2026-09-12 comment-strip retry can find it: there is no newline in the model's line
for either to line up against. Fixed by a third retry, tried only after both of those fail:
`findWhitespaceAgnosticMatch` strips ALL whitespace from both the fence line and the evidence
(from the current cursor) and requires the remaining characters to match exactly and
contiguously — so a fabricated token, or two genuinely unrelated real fragments spliced together,
still fails, since either would leave a non-whitespace character unaccounted for. **Deliberately
bounded to bridging at most one real line break** (`MAX_BRIDGED_NEWLINES = 1`): without that
bound, the same mechanism also matches this section's own `FLATTENED_FENCE` regression fixture (a
real 6-line `__init__` signature joined onto one line, from the 2026-07-09 P1 incident below),
whose tests require it to keep failing this check — hard-blocking in exact/grounded mode,
softly annotated in conceptual mode, never a silent pass. A short line-wrap bridges exactly one
real newline; collapsing a whole parameter list is a much larger reconstruction and is
unaffected. Pinned by 6 tests (the real reproduction, three fabrication/splice controls, the
existing-verbatim-fence control, and the multi-line-signature boundary re-asserted against the
byte-identical `FLATTENED_FENCE` fixture); all 139 tests in the answerGate/citation suites pass.
- **Frequency:** was **often** (quoting code with f-strings or elided lines is normal model
  behavior); the short-generic-lines residual is **adversarial-only**; the elision-placeholder
  class is **occasionally**, and rises with generator models that summarise rather than quote;
  the reflow class is **occasionally**, more likely on languages whose formatting convention
  wraps long argument/parameter lists across lines (observed on Go).
- **Status:** five classes fixed; one residual deliberate; one (elision placeholders) open and
  scoped, not yet attempted.

### 3.4 Numeric cross-check is packet-bound — CLOSED 2026-08-04
The VALUE check previously compared a claimed number only against `numeric_threshold` facts
already in the evidence packet. If retrieval didn't surface the relevant fact (confirmed on the
audit-03/04 questions: 32 such facts in the packet, none for the symbol at issue), the check
silently didn't fire and a wrong number passed unexamined — the *safety net* having holes.

**Fixed.** `QueryDispatcher` now extracts the symbols an answer names near a number
(`numericClaimSymbols.ts`, using the gate's own `CLAIM_SYMBOL_WINDOW_CHARS` proximity window)
and looks those symbols' `numeric_threshold` facts up directly in `FactStore`, passing them into
`AnswerGate.verify()` as `supplementalNumericFacts`. Wired at all three production gate call
sites in the dispatcher, so Chat and MCP `ask_repoguide` both get it.

The gate stays synchronous and store-free: the async lookup lives in the caller, so no gate call
site had to change shape. The parameter is optional and defaulted, and facts arriving from both
the packet and the lookup are deduplicated on symbol+value+file+line.

Pinned by test: the same wrong claim `pass`es with no supplemental fact available and is caught
once the fact is supplied — the hole, closing. Lookup failures fail soft (log + empty array): a
verification aid must never break answer delivery.
- **Frequency:** was occasional but insidious; now covered for any symbol the answer names near
  the number.
- **Status:** closed.

### 3.5 Retrieval precision/thinness on ordinary questions — partially fixed
Ordinary "how does X work" questions have produced thin or off-target packets (the rc-01/04/10
findings from the earlier session threads). Confirmed contributing causes fixed: BM25 searched
with raw question text, letting filler words bury topically-precise files (fixed via the
additive keyword-only supplemental pass, with measured before/after and no displacement of
existing hits); infra files were structurally unindexable (fixed). Still real: token budgeting
packs a small fraction of what retrieval surfaces (live runs this week: 12 of 59 items,
4 of 615 facts packed), so single-copy decisive evidence competes with duplicates of
already-covered evidence — the same packets that exhibited §3.1 carried 4 redundant copies of
one guard clause while the increment-decision logic existed only in the corrupted item.

**The "open remainder" this section used to name — duplicate-suppression / dedup-at-packing —
is closed, but not by deduplication.** `docs/engineering-log/ALL_8_ISSUES_EVIDENCE_2026-09-06.md`
#2 found the real mechanism wasn't near-duplicate crowding as such: a decisive item with an
already-excellent retrieval/rerank score (e.g. 0.982, the second-highest of 186 real
candidates) was still losing the packing cut to several *distinct*, lower-score siblings that
merely repeated more of the question's literal words — `lexicalRelevance`'s term-density term
outweighing a score that was already correct. The fix (`evidencePrompt.ts`'s
`HIGH_SCORE_PACKING_FLOOR`) guarantees a packing slot to any item whose score exceeds 0.95 and
has at least some real question-term overlap, ahead of the normal blended sort, rather than
suppressing duplicates. Validated against 22 real questions across two repositories (offline
re-sort of logged scores) and confirmed live end-to-end against the exact cases that motivated
this section (`llm_router.py`'s fallback-chain logic, the `/api/mission` handler, a voice-
interview endpoint) — all three now survive packing where they previously didn't, with the
existing regression suite (including the fc-08 case this same file's `blendedScore` was
originally built to fix) still green.
- **Frequency:** often (it's the default question shape).
- **Status:** closed for the "near-certain match crowded out" shape. Not a general fix for
  packet thinness — a question whose decisive evidence never reaches a high retrieval/rerank
  score in the first place was, at the time this section was written, unaffected by this change,
  by design. One real cause of that (the reranker's code-vs-prose bias) is now separately
  mitigated — see §3.7.
- **Re-confirmed 2026-09-09.** `evidencePrompt.ts`'s `HIGH_SCORE_PACKING_FLOOR` is still present
  in source, not reverted or superseded — this section's own 2026-09-06 fix is current, and this
  was the one entry among the "big four" that already carried its own recent live-verification;
  this pass only confirmed the fix hadn't silently regressed since.

### 3.6 Internal staleness markers leak into content-level claims (new, 2026-07-09)
Every evidence item carries a `[STALE]` tag and the prompt mandates mentioning staleness.
Probe P3 showed the model reinterpreting these internal index-freshness markers as facts
about the *repository*: "several files have not been updated recently" — meaning-inverted
(STALE means the index entry may lag the file, i.e. the file changed *after* indexing) and
presented as an answer about change frequency. Evidence presentation handing the model
pipeline metadata it predictably misuses is a prompt/packet-format bug, not a model ceiling.
- **Root cause found (2026-07-09):** the markers themselves are false positives — see the
  everything-is-STALE entry in §5. The leak has two layers: (i) the flag fires on 100% of
  items due to a cwd-vs-workspaceRoot path bug, and (ii) even a *correct* STALE flag is
  presented in a way the model reinterprets as repository change history.
- **Frequency:** often (upgraded from occasionally once the flag was confirmed always-on) —
  the mandated staleness warning is demanded on every answer, followed inconsistently by the
  7B model, and false whenever the index is actually fresh.
- **Status:** ~~open (root-caused, not yet fixed).~~ **Corrected 2026-09-09: the root cause (i)
  named in §5's "Everything-is-STALE" entry — `checkStale()` resolving paths against
  `process.cwd()` instead of `workspaceRoot` — was fixed 2026-08-23 (`ea67a852`, "Make CI
  actually runnable on Linux: Node 22 + OS-independent paths"), as a side effect of that
  commit's OS-independent path handling, not a dedicated fix for this entry, which is why it was
  never marked here until now.** Confirmed via direct read: `checkStale()` now resolves against
  `this.workspaceRoot` (an injected constructor field), with an inline comment about the
  cross-platform `isAbsolutePathAnyOs` fix specifically. Root cause (i) — 100% false-positive
  staleness on a fresh index — is closed. Root cause (ii) — even a genuinely correct STALE flag
  being reinterpreted by the model as repository change history — was never claimed fixed and
  is unaffected by this correction; that half of this entry stays open.

### 3.7 Reranker code-vs-prose bias — mitigated (2026-09-07)
`ALL_8_ISSUES_EVIDENCE_2026-09-06.md` #1 confirmed both cross-encoder backends this project can
run (`bge-reranker-base`, `ms-marco-MiniLM-L-6-v2`) systematically score code-shaped passages
below prose/docstring-shaped ones for the same question — 8 of 8 tested pairs across both
backends, including a synthetic pair unrelated to any real codebase, ruling out "this repo's
docstrings are just well-written" as the explanation. No reranker-side parameter fix exists
(both offered backends show the identical bias).
- **Fix**: a bounded corrective floor in `crossEncoderReranker.ts`
  (`applyShapeRankCorrection`). When a candidate is code-shaped
  (`passageShapeClassifier.ts`, itself validated at 6.6% false-positive rate / 97% precision /
  99.5% recall against 1,374 real prose and 18,124 real code candidates from CraftConnect,
  axios, and RepoGuide's own source — see `ISSUES_1_3_5_GAP_CLOSURE_2026-09-06.md` #1 Gap A) AND
  has a strong pre-rerank retrieval rank (BM25 or vector rank ≤ 5 — calibrated against real
  reranked output across 21 real golden queries, not guessed: at that cutoff 63 code-shaped
  candidates qualified and 49% of them already scored below 0.5 despite the strong retrieval
  signal), its score is raised to 0.5 via `Math.max` — never lowered, and never applied to
  prose. This mirrors `evidencePrompt.ts`'s `HIGH_SCORE_PACKING_FLOOR` (§3.5/issue #2) — the
  same "restore confidence without displacing anything" contract, applied to shape+rank instead
  of raw score.
- **Verified live, real pipeline, both motivating cases**: `get_backend()`
  (`app/llm_backends/llm_router.py`) — real BM25 rank 66, real vector rank 4 — scored 0.4250
  pre-fix, 0.5000 post-fix; two sibling backend files in the same query corrected similarly
  (0.4862→0.5, 0.3000→0.5). The synthetic rate-limiting control pair (prose vs.
  `check_rate_limit()`) reproduced the original bias exactly against the real model (prose 1.0,
  code 0.3 pre-fix) and corrected to 0.5 post-fix. Regression check across all 195 real
  candidates from the 21 golden queries (id-keyed, not path/line-keyed — an earlier draft of
  this check used file+startLine as the join key and produced 3 spurious "changes" traced to
  multiple distinct chunks legitimately sharing that key, not a real difference): **0 prose
  scores changed, 0 code scores lowered, 34 code scores raised** — the floor's
  never-lowers/never-touches-prose guarantee held on every real candidate observed, not just in
  unit tests.
- **Disclosed residual limits**: (1) vocabulary-free docstring BODY content (no `#`/`//`/`*`
  markers, e.g. a terse parameter list) has no signal this classifier can see and can still
  misclassify as code — a known, accepted miss. (2) The rank signal only exists for items
  sourced from the `hybrid_retrieval` provider (`HybridRetrievalFusion` → `assemblyToEvidenceItems`
  in `hybridRetrievalProvider.ts`); items reaching the reranker through other providers
  (`LogicalUnitBm25Store`-sourced, graph-expansion, symbol-hint) carry no rank metadata and are
  never eligible for this correction — see ROADMAP.md for extending coverage.
- **Frequency:** the correction fired on 34 of 195 real reranked candidates (17%) across a
  21-question real sample — not a rare edge case.
- **Status:** mitigated for the `hybrid_retrieval` provider path. Not a complete fix for every
  provider that can feed the reranker.

---

## 4. New-failure-class probes (2026-07-09, scope-capped at three)

| Probe | Question shape | Result |
|---|---|---|
| P1 | Broad "explain the overall architecture" | **Partial fail.** Sound high-level component map, but: workflow padded with wrong pipeline structure (§1.2, reconfirmed against `run_mission`); a fabricated code snippet passed the gate (§2.2, new); one snippet heading mislabeled (`CraftClassifierAgent` over `ImageQualityAgent` code). |
| P2 | Two-turn follow-up, anaphoric second turn ("What happens if **it** times out?") | **Pass.** History verified actually threaded (2 history messages in the captured turn-2 prompt), "it" resolved to the classification step, answer matches source. Multi-turn is not a failure class on this evidence. |
| P3 | RepositoryBrain-dependent (change hotspots, past incidents) | **Partial fail.** Gracefully declined to invent incidents (the feared silent-wrong mode did not occur), but answered the change-frequency half wrongly from misread `[STALE]` markers (§3.6) instead of an honest "evidence does not determine". |

## 5. Flagged follow-ups (observed, deliberately not chased)

- **Evidence-vs-evidence contradiction detection (docstring/comment ordered claim vs. same-file
  `.append`/`.extend` construction order) — investigated and declined, closed (2026-09-07).**
  Never shipped as real code (every version existed only as an investigation-round prototype
  script). Full recall/false-positive picture across 7 real cases (6 from CraftConnect, 0 found
  in axios) came back 0-for-2 on genuinely-agreeing real cases even before considering a fix;
  all three candidate fixes (embedding similarity, a curated synonym table, stricter confidence-
  gating) were reasoned through and rejected — see `docs/engineering-log/
  ISSUES_3_5_BUILD_DECISION_2026-09-07.md` for the full reasoning, including why embedding
  similarity was judged to carry a risk structurally related to §1.3's already-documented dead
  end. Recorded here so a future audit doesn't re-discover and re-investigate this from scratch.
- **§2.2 root cause** — why the fence check passed a fabricated block on a broad question.
- **"Architecture Insights" appendix noise** — an orientation-module footer appended to
  answers with low-value content (declared "Schema Management" the major component of
  CraftConnect; on an axios question, suggested five documentation files as the reading
  order). Not evaluated this session; reads as boilerplate that dilutes real answers.
- **Everything-is-STALE on a live index** — root-caused 2026-07-09 (investigation only, not
  yet fixed at the time): `evidencePacketBuilder.checkStale()` is a genuine mtime/size comparison
  against the index manifest, but it resolved paths against `process.cwd()` instead of the
  `workspaceRoot` the class already holds, and its `catch`/missing-entry paths both default
  to "stale" — so whenever cwd ≠ workspace root (all harness runs; the Extension Host's cwd
  is VS Code's, not the workspace's), `statSync` threw ENOENT for every workspace-relative
  file and 100% of items were marked STALE. Verified against the real CraftConnect manifest:
  401/401 files are genuinely FRESH under the correct root, 0 mismatches — the flag was pure
  false positive on fresh data. **Fixed 2026-08-23 (`ea67a852`), confirmed via direct code
  read 2026-09-09 — see §3.6.** This closes the false-positive-rate half of §3.6's noise; the
  model's misinterpretation of a genuinely-correct STALE flag as repository change history
  (the other half of §3.6) was never part of this fix and remains open.
- **tree-sitter Electron ABI** — the bundled prebuild is confirmed loadable under
  plain Node; whether it loads in VS Code's actual Electron runtime is unverified (needs a
  real F5/`.vsix` smoke test; no pass has had an interactive session to do it).
  **Update 2026-12-05 (T-017):** verified on Windows x64. The parser is now the official
  `tree-sitter@0.21.1` (npm alias `tree-sitter-runtime`), whose `win32-x64` prebuild is the same
  file as before (sha256 `5c77719e…`). `npm run test:edh` activates the extension in VS Code
  1.149.0's Electron, and activation loads the binding (`extension.js` → `indexManager` →
  `astChunker` → `treeSitter`, all top-level requires): 8 of 8 tests pass. macOS and Linux
  are still unverified in Electron (no machine).
- **Jest suite flakiness** — pre-existing worker contention plus `process.exit()`-on-failure
  test files keep the full suite out of CI (CI runs compile/lint/`test:unit` only).
