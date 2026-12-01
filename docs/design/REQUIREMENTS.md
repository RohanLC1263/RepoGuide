# RepoGuide requirements

**Status:** APPROVED by the owner, 2026-11-29 (drafted 2026-11-01), and REVISED the same day: the product aim moved from "local only" to "understands a project best and explains it so anyone can follow it", with a choice of local or cloud models (see section 9). Phase 1 of the architecture redesign (task T-003). Every design decision (ADR) and every build task is judged against this page. Changes need the owner's approval and a dated note in section 9.

**Inputs:** `VISION.md` (mission and principles), `docs/ARCHITECTURE_AS_BUILT.md` (what exists), `STATUS.md` (last measurements), `docs/ISSUE_LEDGER.md`.

---

## 1. Goal

RepoGuide is **the tool that best understands a project's code and gives the user clarity about it**: it explains in the simplest human language **without losing the technical terms that matter**. Important terms (the name of the function, the concept such as "retry with backoff", the component) stay in the answer and are explained in everyday words, while needless jargon is left out, because the moments people need answers (a meeting, an incident, a review of code they did not write) are the moments they need clarity. Its answers are **accurate and verifiable**, it works on repositories of **any size**, and it says clearly what it **cannot determine** instead of guessing. Customers choose where the model runs: **on their machine** (private by default) or **in the cloud** (stronger models, explicit opt-in).

What this means in practice:
- Every answer starts with one or two plain sentences that a non-specialist can understand and repeat, then offers the detail and the exact code locations for those who want them.
- Important technical terms are kept, not replaced by vague words: the first time one appears it gets a short everyday explanation (for example "the retry delay doubles each time, which is called exponential backoff"). Only terms that add nothing are dropped.
- Simplifying never changes the facts: the plain version says nothing the verified facts contradict.
- When RepoGuide states a fact about the code (a caller, a definition, a default value, a condition), it is right, and it shows where in the code that comes from.
- When it explains or summarises (why something exists, how a subsystem works), it marks which parts were checked against the code and which were not.
- When the code cannot tell (dynamic dispatch, callbacks, runtime configuration), it says so and why.

Not the goal: being an "engineer in a box" that answers everything, or a code generator.

## 2. Success targets (measured on a frozen benchmark)

Targets for the end of the redesign migration. All are measured on pre-registered question sets with a held-out (sealed) part, and reported separately for the local model (7B class) and the cloud model in use. T1 to T6 and T8 to T9 must hold on both; T7 is reported for both.

| # | Target | Today (last measured) | Proposed target |
|---|---|---|---|
| T1 | Structured questions (definition, callers/callees, usages, defaults/constants, condition outcomes for given inputs): answer correct | call graph 1 of 9 (model), 19 of 28 graph-only (not in product) | **at least 80% correct** |
| T2 | False factual claims in delivered answers (a stated caller, location, value or condition that is wrong) | 19 of 36 delivered answers wrong or partly wrong | **0 on structured questions; at most 5% of delivered answers overall** |
| T3 | "Cannot determine" honesty: questions whose true answer depends on dynamic behaviour, or where the code does not do the thing asked | product invented behaviour on 1 of 6, abstained vaguely on 3 of 6 | **at least 80% say clearly that it cannot be determined, or that the code does not do it, with the reason** |
| T4 | Open questions (explain, why, how): every claim that names code is either verified or marked unverified | not measured | **100% of code-naming claims labelled** |
| T5 | Correct answers wrongly withheld or caveated | 7 of 22 correct drafts | **at most 5%** |
| T6 | Confidence label separates right from wrong | does not (ledger #78) | **"verified" answers at least 95% correct** |
| T7 | Overall user-visible accuracy on the full benchmark | 17 of 54 correct (31%) | **at least 80%**, reported with intervals. Interim checkpoint: at least 65% at the midpoint of the migration. Stretch target, see risk R2 |
| T8 | Clarity: the opening of each answer is understandable by a non-specialist and keeps the important technical terms | not measured | **at least 80% of sampled answers: a reader without knowledge of the code restates the answer correctly from the opening alone** (human check, pre-registered rubric); **every important term the answer needs is present and explained in everyday words** (no essential term dropped, no term left unexplained); a readability level suited to a general reader (measures defined in T-014) |
| T9 | Simplification is faithful: the plain opening contradicts no verified fact | not measured | **0 contradictions on structured questions; at most 2% overall** |

## 3. Hard constraints

| # | Constraint | Value |
|---|---|---|
| C1 | Privacy and choice | **Local is the default**: with the local model, no repository content, question or answer leaves the machine. **Cloud is an explicit opt-in** per workspace: before anything is sent, the user is told which provider receives code and questions, and can see what is sent. The user brings their own API key. No telemetry in either mode. Downloads of model weights are allowed and disclosed. The index, graph and facts always stay local. |
| C2 | Hardware floor | Runs on the owner's laptop class: 8 GB GPU VRAM, 16 GB RAM, with other apps open (about 2 to 4 GB RAM free). In cloud mode the laptop still builds and holds the index. |
| C3 | Model providers | **Pluggable**: a local provider (Ollama; 7B class, currently qwen2.5-coder:7b) and cloud providers through an OpenAI-compatible API (for example NVIDIA's API catalog free endpoints, or any other the customer chooses). Deterministic answers and verification work the same with either; a stronger cloud model may raise accuracy but the design must not depend on any one provider staying available or free. Small helpers (embedder, reranker) stay local. |
| C4 | Repository size | **Monorepo scale: 5,000,000+ lines.** Full quality up to 1M lines; above that, RepoGuide must still work on the hardware floor by indexing on demand and by area (the parts the developer works in first), keep stores on disk with bounded memory, and say clearly what is not yet indexed. Today: a default cap of 2,000 files (setting `repoguide.maxIndexedFiles`); when hit, it is logged and every answer carries an "index covers N of M files" note, but the files kept are chosen by entry points and recency, not by the area the developer works in (corrected 2026-12-01, ledger #109). See risk R1 |
| C5 | Languages | **Tier 1 (full facts, graph and deterministic answers): TypeScript/JavaScript, Python, Java.** Tier 2 (index and search, partial facts): Go, Rust, C/C++, Kotlin. Recognised today: TS/JS, Python, Java/Kotlin, Go, Rust, C/C++, Markdown. Java at tier 1 is new work (all measurements so far are TS/JS and Python). |
| C6 | Surfaces | VS Code extension and MCP server, sharing one answer pipeline. |
| C7 | Determinism | The same question on the same index and build gives the same answer (temperature 0, fixed seed), so measurements are reproducible. |

## 4. Performance targets

| # | Target | Proposed value |
|---|---|---|
| P1 | Structured question answered deterministically | **under 2 seconds** after the index is ready |
| P2 | Question that needs the model | **under 30 seconds** typical on the hardware floor; first useful output shown sooner if streaming is added |
| P3 | Initial index | **A 50k-line repo in under 5 minutes; a 1M-line repo usable (search and structured answers) within 30 minutes, with background enrichment after. Monorepo (5M+): the area being worked on usable within 30 minutes, the rest indexed progressively** |
| P4 | Incremental update after a save | under 5 seconds for the changed file |
| P5 | Memory while answering | stays within C2 (no other app needs closing) |
| P6 | Answers never wait on background work | background summaries/annotations must not run on the model while a question is being answered |

## 5. Question taxonomy (what RepoGuide must handle)

| Class | Examples | Expected answer source |
|---|---|---|
| Q1 Locate | where is X defined, which file handles Y | index (deterministic) |
| Q2 Relations | what calls X, what does X call, where is X used, what imports this module | graph (deterministic), with unresolved sites shown |
| Q3 Values | what is the default of X, what limit/timeout is used | facts (deterministic) |
| Q4 Conditions | when does X happen, what happens if Y is 7 | facts plus condition evaluator (deterministic where the condition is resolvable) |
| Q5 Flow | what happens step by step when a request arrives | graph plus conditions assembled; model may phrase; claims verified |
| Q6 Explain | how does this module work, what is this file for | model over evidence; claims verified or marked |
| Q7 Why / design | why is it built this way | model plus history (commits, ADRs) if available; marked as interpretation |
| Q8 Impact | what breaks if I change X | graph (deterministic) for direct impact; model for explanation |
| Q9 Existence | does the code do X at all | index search plus honest "not found in the indexed code" |
| Q10 Changes | what changed in X this week, what did this commit/PR do, which recent changes touch the payment flow | git history plus the index (deterministic list of changed symbols and files); model may summarise; claims verified |

Candidate classes, not yet confirmed (to be checked against real developer-question data in research, T-010): ownership ("who knows this area"), tests and coverage ("which tests cover X"), configuration and environment ("which settings or flags change this behaviour").

## 5a. Use cases (confirmed 2026-11-29; order U2, then U1, then U3)

| # | Use case | What it needs | When |
|---|---|---|---|
| U1 | **Quick answer in a meeting (typed).** Someone asks about code you have not prepared; you type the question and get a short, correct answer in plain words you can repeat, with the file and line within seconds. | Q1 to Q4 and Q8 answered deterministically in under 2 s (P1); a compact "say-it-aloud" plain-language answer format (T8); an honest "not sure, here is where to look" when it cannot verify. A wrong answer said aloud is worse than none, so this depends on T1, T2, T6. | After the redesign meets T1/T2 on structured questions |
| U2 | **Keep track of AI-generated code.** Before a meeting or each morning, a plain-language digest of what changed (files, symbols, behaviour) since a date or commit, so you are not surprised by code you did not write. | Q10; diff-to-symbol mapping; verified summaries. `src/brief/dailyBriefService.ts` exists and is a starting point (to be assessed in phase 2). | Early: largely deterministic, high value |
| U3 | **Voice question in a meeting.** Speak (or capture) the question and get the U1 answer. | Local speech-to-text (for example whisper.cpp class models) so nothing leaves the machine; push-to-talk first, not always-listening; fits within C2 alongside the 7B. Capturing other people's voices needs their consent and the employer's policy; the product must not record by default. | Later, only after U1 is reliable |

## 6. Non-goals (for this redesign)
- Writing or editing code for the user.
- Sending code to a cloud provider without the user's explicit opt-in.
- Running RepoGuide's own hosted service (customers use their own provider account).
- Team or multi-user features, server deployment.
- Runtime tracing or production telemetry ingestion.
- Supporting every language at tier 1.

## 7. Principles the design must follow (from VISION.md and our measurements)
0. **Clarity first.** Plain answer first, detail and code locations on demand. Keep the technical terms that matter and explain each in everyday words the first time it appears; drop only jargon that adds nothing. Simple, but never vague or wrong.
1. **Compute what can be computed.** If the index can answer, the model does not; the model may still phrase the answer in plain words, and that phrasing is checked against the facts.
2. **The model has narrow, checkable jobs:** phrasing verified facts, open explanation, mapping question words to symbols (checked against the index).
3. **Every factual claim is checked against facts, or labelled unverified.**
4. **Unresolved means unresolved.** Never claim absence ("no callers") without proof.
5. **One implementation per capability** (one retrieval layer, one call graph).
6. **Scale by design:** incremental, bounded memory, navigation that narrows before reading.
7. **Measure every change** on the frozen benchmark; the old path is removed only when the new one is measured better.

## 8. Risks the owner accepted
- **R1 Monorepo scale on a 16 GB laptop.** 5M+ lines will not fit a full in-memory graph or a full upfront index. It forces on-demand, area-first indexing and disk-backed stores, which changes indexing, the graph and retrieval. Phase 2 (T-007) measures how far the current approach goes; the scale ADR decides the design.
- **R2 80% overall accuracy on a local 7B.** Reaching it needs most benchmark questions to be answered deterministically or honestly abstained. The coverage study (T-008) gives the measured ceiling; if the ceiling is below 80%, the target is reviewed with the owner rather than quietly missed.
- **R3 Java at tier 1.** No Java measurement exists yet; extraction and resolution quality must be measured before it is claimed.
- **R4 Cloud providers.** Free cloud endpoints (for example NVIDIA's) are described by third parties as intended for prototyping, rate-limited (about 40 requests per minute reported), and their free model list changes; production terms are unconfirmed. Many employers forbid sending code to third parties. The product must work fully in local mode, disclose clearly in cloud mode, and never assume a free provider will stay free.
- **R5 Simple vs accurate.** Plain wording can quietly change meaning ("never" vs "rarely", dropping a condition) or lose the term a developer needs to search for. T9 measures faithfulness and T8 checks that essential terms are kept; the plain opening is checked against the verified facts like any other claim.

## 9. Decision record
- 2026-11-29 (refinement), owner: explain in the simplest human language without losing important technical terms; the aim is clarity for the user. Goal, T8, principle 0 and R5 updated accordingly.
- 2026-11-29 (later the same day), owner: the main aim is now to make RepoGuide the tool that best understands a project's code and explains it in plain language anyone can follow, with simplicity in critical moments; customers get a choice of local or cloud models. Changes: goal rewritten; C1 local default plus explicit cloud opt-in; C3 pluggable providers (local Ollama, OpenAI-compatible cloud such as NVIDIA free endpoints); non-goal "no cloud models" removed; new targets T8 (plain-language clarity) and T9 (faithful simplification); principle 0 "simple first"; risks R4, R5.
- 2026-11-29, owner: C4 monorepo scale (5M+ lines); C5 tier 1 TS/JS, Python, Java; T7 at least 80% (interim 65%); P3 as proposed, plus a monorepo clause; use cases U1 to U3 confirmed in the order U2, U1, U3; taxonomy kept at 10 classes with three candidates to check in research.
