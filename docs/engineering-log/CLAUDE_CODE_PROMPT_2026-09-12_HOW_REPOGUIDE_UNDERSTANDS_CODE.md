# Claude Code prompt: explain, end-to-end and evidence-grounded, how RepoGuide actually understands an unfamiliar codebase and answers questions about it

## Purpose

This is a documentation/explanation task, not a paper draft and not a feature build. The goal is
one accurate, honest, plain-language technical explainer of the real mechanism — from "given a
raw project folder RepoGuide has never seen" to "answering a developer's question about it" —
that will become the factual foundation for a future research paper on this exact topic
("how does RepoGuide build understanding of an unfamiliar codebase, and how well does that match
the goal of understanding it the way the engineer who originally wrote it would"). Get the
mechanism description right and honest first; nothing about publication framing matters if this
document is wrong or oversold.

Every claim in the output must trace to one of two things: **real source code** (file, class,
function — quote or cite it precisely) or **a real measured result** already on record in this
repo (a live-verified number, a before/after test, a recorded eval score). Do not describe
`VISION.md`'s aspirations as if they were the implementation. Where the aspiration and the real
implementation diverge, say so explicitly — that divergence is itself the most important content
of this document, not something to smooth over.

## Part 1 — Trace the real pipeline before writing anything

Read these in this order, end to end, not summaries of them:

**Building understanding of a new project (indexing time):**
- `src/comprehension/comprehensionEngine.ts` — the actual orchestrator; read its full stage list,
  not just the stages already discussed in this repo's docs (`static_analysis`, `call_graph_v1`).
  Confirm which `UNDERSTANDING_STAGES` are real and which are stubs, by checking what each one
  actually writes to disk versus what it merely declares.
- `src/comprehension/callGraph/callGraphBuilderV2.ts` — what it actually builds, what it's named,
  and what it actually writes (cross-check against `src/evaluation/flowArtifactInspector.ts`,
  which expects a differently-named artifact — this mismatch is real and already documented in
  `docs/engineering-log/RESEARCH_ANGLE_EXPLORATION_2026-09-12.md`; explain the *mechanism*, not
  just the fact of the mismatch — what would the completed `call_graph_v2` stage have added over
  `v1` that the current code doesn't do).
- Module understanding, concept map, entry-point detection, symbol-hint extraction, and
  framework-registration edge detection — find and read the real source for each (search
  `src/comprehension/` and `src/query/` for the modules `LIMITATIONS.md` §2.8/§2.9 name:
  `EntryPointDetector`, the decorator/lifespan detection strategies, `extractSymbolHints`).
- `RepositoryBrain`'s real interface (`ARCHITECTURE_FREEZE.md` Part 3) versus its real populated
  state (`LIMITATIONS.md` §2.3) — read the actual builder registration code to confirm which of
  the 12 domain builders can reach the queryable table and which structurally cannot.

**Answering a question (query time):**
- `ExecutionPlanner` → intent/complexity/category classification → retrieval strategy selection.
- `RetrievalOrchestrator` and the real provider set (`HybridRetrievalFusion`, `FactStore`,
  `LogicalUnitStore`, `ProgramGraphStore`, `SymbolIndex`, `RepositoryBrainProvider`, etc.) —
  what each actually contributes and how they're merged/deduplicated/ranked.
- `EvidencePacketBuilder` — what "evidence" concretely is by the time it reaches the model
  (packed chunks, facts, graph edges), and the packing/budget behavior that determines what
  survives into the prompt.
- `EvidenceAnswerSynthesizer` — what the model is actually given and asked to do.
- `AnswerGate` — what verification concretely checks (numeric cross-checks, relation-claim
  verification, fence/quote attribution) and, just as important, what it does *not* check
  (`LIMITATIONS.md` §2.1's still-open relation-claim shapes).

## Part 2 — Write the explainer in two matched halves

### Half A: How RepoGuide builds understanding of a project it's never seen

Explain, mechanically and in plain language, what happens between "point RepoGuide at a folder"
and "it has something to answer questions from." For each real stage: what it produces, how
accurate/complete that production is where a real number exists (e.g., the call graph's inbound-
edge precision ceiling referenced in `LIMITATIONS.md`'s `deadFileDetector` discussion; the
symbol-hint-extraction validation numbers in §2.9 — 18/27, 7/27, 2/27, and what each of those
three buckets actually means), and what it does *not* produce despite sounding like it should
(the `call_graph_v2` dynamic-dispatch gap; `RepositoryBrain`'s real row count on tested projects).

### Half B: How RepoGuide turns that understanding into an answer

Explain, mechanically, what happens between a user's question and a delivered answer: how the
question gets classified, what evidence actually gets retrieved and survives into the prompt,
what the model is asked to do with it, and what checks run on the result before the user sees it.
Be specific about what "grounded" and "verified" concretely mean here (re-reading real files,
cross-checking numbers against extracted facts, checking claims against retrieved graph
structure) versus what they don't check.

## Part 3 — The honest comparison the whole document is for

State plainly, in its own section, how this compares to "an engineer who wrote the code from
scratch and knows everything about it that needs to be known" — because that comparison is the
actual point of the document, not a caveat tacked on at the end:

- **Where it's a genuinely close match**: name the specific capabilities with real evidence behind
  them (e.g., consistently strong explanation/location performance across the seven languages
  already tested, per the corpus inventory in `RESEARCH_ANGLE_EXPLORATION_2026-09-12.md`).
- **Where it's structurally different, not just weaker**: an engineer who wrote the code carries
  persistent judgment and history — why a decision was made, what broke before, who owns what.
  RepoGuide's mechanism for that (`RepositoryBrain`) exists architecturally but is empty on every
  real project tested so far, with its rebuild pipeline observed crashing. Say plainly that
  today's RepoGuide approximates "a very well-prepared engineer reading the code fresh each time,"
  not "the engineer who has lived with this system for years" — and explain mechanically why
  (no evidence persists meaning between queries beyond what's indexed from source itself).
- **Where the limit isn't the pipeline, it's the reasoning underneath it**: even with correct,
  complete evidence in hand, the current default local model has a documented ceiling on
  conditional/branch-logic reasoning (`LIMITATIONS.md` §1.1) — it can be handed the exact right
  code and still narrate the wrong conclusion. Explain this as a distinct failure class from
  retrieval/understanding gaps, since conflating "didn't find the right evidence" with "found it
  and still reasoned about it wrong" would misrepresent the mechanism.

## Part 4 — What to flag, not smooth over

- Anywhere a component's name implies more than it delivers (the `CallGraphBuilderV2` naming is
  one instance already known; look for others while tracing Part 1).
- Anywhere `VISION.md` or `README.md` describes a capability in language stronger than what the
  traced code and real measurements support.
- Anywhere this document's own drafting surfaces a new gap between claimed and real behavior —
  report it plainly rather than silently deciding it's out of scope.

## Constraints

- This is an explanation deliverable: a single new file,
  `docs/engineering-log/HOW_REPOGUIDE_UNDERSTANDS_CODE_2026-09-12.md`. No production code changes.
- Do not draft paper prose or propose venues in this pass — that comes after this document is
  verified accurate.
- Every factual claim needs a file/function citation or a citation to a specific prior measured
  result (report name + number). A sentence with neither is a guess and should be labeled as one
  or removed.
- Apply `CLAUDE.md`'s Definition of Done to the document itself: no orphaned claims, nothing
  contradicting `LIMITATIONS.md`/`ARCHITECTURE_FREEZE.md` without explicitly reconciling the
  difference.

## What to report back

- The full explainer document, plus a short summary here of anything it found that isn't already
  documented anywhere in this repo (new gaps, naming confusions, or undocumented real strengths).
- Explicit confirmation of which claims rest on live-verified numbers versus which rest on reading
  code without re-running it — label both, don't blur them.
- Anywhere source code contradicted this prompt's own assumptions.

I'll independently spot-check this document's citations against the real source before treating
it as the settled basis for the eventual paper.
