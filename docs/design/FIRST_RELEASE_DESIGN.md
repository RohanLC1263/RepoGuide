# First-release solution design

**Status:** Proposed (2026-12-03), task T-011, for the owner's approval. **Builds on:** ADR-001 to ADR-012 (`docs/adr/`), `docs/design/REQUIREMENTS.md` (positioning section 0, targets T1-T9, constraints C1-C7, P1-P6, Q1-Q11, U2/U4 first release, 5b). **Describes changes against:** `docs/ARCHITECTURE_AS_BUILT.md` (AB). Labels as in `docs/adr/README.md`: [verified-live], [source], [ledger], [research], Unknown.

**Headline:** Know what your AI changed, in plain words, with every claim checked against your code.
**Promise:** RepoGuide keeps you understanding your code, even when AI wrote it.

---

## 1. Summary for the owner

The first release does three things well, on your laptop, for TypeScript/JavaScript and Python projects up to about 200,000 lines:

1. **Tells you what changed**, committed or not, in plain words, with every sentence checked against the change (U2).
2. **Answers precise questions instantly from the index** (where is X, who calls X, what is the default, what happens if, does the code do X at all, what breaks if I change X), for you and for other AI assistants through MCP, including **checking the claims those assistants make** (U4).
3. **Explains open questions** ("how does the export work?") in plain words, marking which sentences were checked and which were not.

It runs on the local model by default; a cloud model is an opt-in per workspace. It publishes its measured accuracy before making any accuracy claim. The screens below are illustrations: every file name, line number and count in them is invented to show the layout, not the result of a real lookup.

### Walkthrough 1: after Claude Code edits your repo

You let an agent work for an hour, then run **RepoGuide: Brief me on changes** and choose "since this branch started".

```
┌ RepoGuide · Changes ───────────────────────────────────────────────┐
│ From main@4f2a91c to now · includes uncommitted work · 10:42        │
│ 3 areas changed · 11 functions · 2 values · 14 callers to look at   │
├────────────────────────────────────────────────────────────────────┤
│ ▸ Payments  ✓ Checked against your code                              │
│   Retries now stop after 3 tries instead of 5, and the wait between  │
│   tries doubles each time (this is called exponential backoff).      │
│   • value changed  MAX_RETRIES 5 → 3        payments/retry.ts:12     │
│   • function added backoffDelay()           payments/retry.ts:40     │
│   • body changed   chargeCard()  (uncommitted) payments/charge.ts:88 │
│   Could be affected: 4 callers of chargeCard()  [show]               │
│   Why (from the commit message, 9e1d2aa, 2 Dec): "reduce duplicate   │
│   charges on gateway timeouts"   — the author's words, not checked   │
│ ▸ Auth  ✓ Checked  · 1 function removed: legacySessionToken()       │
│ ▸ Tests  4 files changed                                             │
│ [Mark as read]   [Copy as text]                                      │
└────────────────────────────────────────────────────────────────────┘
```

### Walkthrough 2: Cursor asks RepoGuide who calls X

Cursor's agent is about to say "`notifyUser` is only called from signup". It calls RepoGuide's MCP tool:

```
→ check_claims({ claims: ["notifyUser is only called from signup"] })
← { "schema_version": "2.0.0", "snapshot": "idx-17@a1b2c3d+wt:5e0f",
    "results": [{ "claim": "notifyUser is only called from signup",
      "verdict": "contradicted",
      "evidence": [ {"symbol":"signup","file":"src/auth/signup.ts","line":51},
                    {"symbol":"resetPassword","file":"src/auth/reset.ts","line":33},
                    {"symbol":"inviteMember","file":"src/team/invite.ts","line":77} ],
      "correction": "notifyUser has 3 callers: signup, resetPassword and inviteMember." }] }
```

The agent corrects itself before you read it. No model ran on RepoGuide's side.

### Walkthrough 3: you ask how the export works

```
You: how does the CSV export work?

RepoGuide · Partly checked: 4 of 5 statements · as of a1b2c3d
The export reads the selected rows, turns each one into a line of text
with commas between the values, and streams the file to the browser so
large exports do not have to fit in memory (this is called streaming).
  Details
  ✓ exportCsv() is the entry point (src/export/csv.ts:14)
  ✓ It calls toRow() for each record (src/export/csv.ts:31)
  ✓ Values containing commas are wrapped in quotes (src/export/escape.ts:8)
  ✓ The response is written in chunks of 500 rows (BATCH_SIZE, csv.ts:5)
  ○ Not checked: "this keeps memory use low for large exports"
  Where in the code: csv.ts:14 · csv.ts:31 · escape.ts:8
```

### Walkthrough 4: a quick precise question, with an honest "no"

```
You: where does the cache enforce a maximum number of entries?

RepoGuide · ✓ Checked against your code
The code does not limit the number of entries. It limits the cache by
total size in bytes instead (size_limit, core.py:412). RepoGuide
searched all 1,284 indexed files.
```

---

## 2. Scope

### In the first release

| Area | In | Notes |
|---|---|---|
| Use cases | **U2** change briefing; **U4** MCP facts and claim checker | REQUIREMENTS 5a |
| Question classes | Q1, Q2, Q3, Q8 (direct impact), Q9 computed; Q4 computed where the condition resolves, listed otherwise; Q5 computed skeleton phrased by the model; Q6, Q7 open with sentence labels; Q10 via the briefing and chat; Q11 as quoted, labelled sources | ADR-001, ADR-009 |
| Deterministic answers U1 will reuse | All answerers, `RenderedAnswer` opening, P1 timing | U1's meeting UI and "say it aloud" are not built (on hold) |
| Languages | **Tier 1: TypeScript/JavaScript, Python.** Tier 2 (search, units, file-level briefings, no "checked" relations): Java, Go, Rust, C/C++, Kotlin | ADR-002 |
| Repository size | **Up to about 200,000 lines** at full quality; larger repos work with explicit coverage messages but no accuracy claim | ADR-003 |
| Models | Local Ollama 7B class (default); any OpenAI-compatible cloud endpoint as an opt-in, bring your own key | ADR-008 |
| Surfaces | VS Code extension (chat, Changes view, commands); MCP server | C6 |
| Published accuracy | Accuracy page with S0-S5 results, local and any named cloud setup | ADR-012 |

### Explicitly out

Voice (U3) and the meeting mode (U1 UI); Java at tier 1; claims about monorepos above 200k lines; pull-request text from GitHub or other hosts (no network calls besides the opted-in model); a headless index builder for terminal-only assistants (owner question); hover and CodeLens; team or server features; code generation or editing; a RepoGuide-hosted service; the Q&A cache, unread brain builders, community summaries and the mentor appendix (cut, ADR-011); investigation and plan-analysis panels are untouched and not promoted.

### Why these limits (against the accepted risks)

| Risk | Limit and why |
|---|---|
| R1 monorepo on 16 GB | Nothing measured above ~40k lines (STATUS). 200k is T-007's first size; the first release claims only what T-007 shows works (ADR-003 thresholds). Larger repos still get the coverage message, never a silent gap |
| R2 80% overall on a 7B | The first release leans on classes the index answers (measured GO: 19 of 28 vs 13 for the 7B) and on honest abstention; T-008 gives the ceiling; the page reports T7 as measured, with no promise beyond it |
| R3 Java tier 1 | No Java measurement exists; T-006 decides tree-sitter vs SCIP; until then Java is tier 2 |
| R4 cloud providers | Cloud is optional, bring-your-own-endpoint, verification stays local; no free endpoint is the default; local mode is complete |
| R5 simple vs accurate | Template openings in local mode unless T-014 shows the model is faithful; every non-template opening is checked symbolically (ADR-007) |

---

## 3. Architecture

### 3.1 Data flow

```mermaid
flowchart TB
  subgraph Clients
    CHAT[VS Code chat]
    CHG[Changes view and commands]
    MCPC[MCP clients: Claude Code, Cursor, Copilot]
  end
  CHAT --> QD[QueryDispatcher]
  MCPC --> MCP[MCP server facade]
  MCP --> QD
  MCP --> ANS
  MCP --> CHK
  MCP --> BRF
  CHG --> BRF[Change briefing pipeline]
  QD --> PL[ExecutionPlanner: class + slots + AnswerRoute]
  PL -->|Q1-Q4, Q8, Q9, Q5 skeleton| ANS[Typed answerers]
  PL -->|Q6, Q7, Q5 context| RL[One retrieval layer: channels]
  PL -->|Q10, Q11| BRF
  RL --> PB[EvidencePacketBuilder: merge, rerank, gaps]
  ANS --> PB
  PB --> MT[Model tasks via ModelQueue]
  BRF --> MT
  MT --> PROV{Provider}
  PROV --> OL[Ollama local, default]
  PROV --> CL[OpenAI-compatible cloud, opt-in]
  MT --> CHK[Claim checker: sentences, faithfulness, typed abstention]
  ANS --> CHK
  BRF --> CHK
  CHK --> RND[Renderer: opening, label, details, locations, caveats]
  RND --> CHAT
  RND --> CHG
  subgraph Index[Index on disk, local]
    LT[Whole-repo lexical/symbol tier]
    UF[Units and facts]
    PG[One program graph, edge provenance]
    EMB[Embeddings and chunk BM25]
    HIST[Commits and repo docs]
  end
  ANS --> Index
  RL --> Index
  BRF --> Index
  CHK --> Index
```

```
VS Code chat ─┐                      ┌─> Typed answerers ──────────────┐
MCP clients ──┼─> QueryDispatcher ─> Planner (class, slots, route) ─┼─> Retrieval channels -> PacketBuilder ┼─> ModelQueue -> Ollama (default) | cloud (opt-in)
Changes view ─┴─> Briefing pipeline (diff -> units -> change facts) ┘                              │
                                                                                                   v
          Index on disk: lexical tier (whole repo) | units+facts | one program graph | embeddings | history
                                                                                                   │
                      Claim checker (sentence verdicts, faithfulness, typed abstention) <──────────┘
                                                   │
                      Renderer: plain opening + label -> details (✓/○) -> code locations -> caveats
```

### 3.2 Components: kept, changed, new, removed (relative to AB)

| Component | State | What changes | ADR |
|---|---|---|---|
| `QueryDispatcher` | Changed | Executes `AnswerRoute`; emits `RenderedAnswer` + `CheckReport`; mentor append removed (`queryDispatcher.ts:906-911`) | 001, 006, 007 |
| `ExecutionPlanner` | Changed | Class Q1-Q11, index-backed slots, `AnswerRoute`; categories map to channels | 001 |
| Typed answerers (`src/answerers/`) | New | `locate`, `relations` (from `callEdgeFacts.ts`), `value`, `condition` (uses `evaluateCondition`), `flow`, `impact`, `existence` | 001 |
| `RetrievalOrchestrator` + channels | Changed | Runs the builder's targeted steps and hybrid fusion as channels; duplicate providers removed | 004 |
| `EvidencePacketBuilder` | Changed | Merge, rerank, gaps only; carries computed items | 004 |
| Packer / prompts | Changed | Profiles (local small budget), per-fact cap, decisive-first ordering; typed model-task prompts | 004, 005 |
| `AnswerGate` → claim checker | Changed | Sentence-level verdicts, type checkers from today's checks, removal instead of whole-answer block, typed abstention | 006 |
| Badge (`confidenceFromGate`) | Removed | Replaced by the claim-coverage label | 006 |
| Renderer (`src/render/`) + concept lexicon | New | Layered answer, essential terms, faithfulness check | 007 |
| Change briefing (`src/changes/`) | New | Range, diff → units → change facts, callers, checked summaries, why-notes | 009 |
| `DailyBriefService` | Removed | Replaced by the briefing; command kept as alias | 009 |
| Model provider interface + OpenAI-compatible client | New | `ModelProvider`; consent, SecretStorage key, sent-payload view, pre-send guard | 008 |
| `ollama/inferencer.ts` | Changed | Becomes the local provider; reset only for foreground synthesis | 008, 011 |
| `ModelQueue` | New | Foreground-first, abortable background, never cloud for background by default | 011 |
| Program graph | Changed | Only graph; edge provenance; nested units; callback unresolved sites | 002 |
| `call_graph_v1`, `FlowContextProvider` | Removed | After replay shows no loss | 002 |
| Lexical/symbol tier | New (conditional on T-007 and the spike) | Whole-repo locate/existence | 003 |
| Stores | Kept for the first release unless T-007 fails at 200k; then per-file tables for the failing stores | 003 |
| Commit ingestion | Changed | Streamed, paged, bounded first run (#110) | 003 |
| MCP server | Changed | Typed fact tools, `check_claims`, `get_changes`, `get_coverage`, envelope with `schema_version`, real version | 010 |
| Q&A cache, 10 brain builders, community summaries, mentor | Removed (archived) | Background model time and unread output cut | 011 |
| Annotations | Changed | Lazy, queued; kept or cut by the retrieval ablation | 011 |
| Evidence ids | Changed | Repo-relative (T-005, #88/#108) | 008 |

### 3.3 Contracts between components

| From → to | Contract | Error and abstention cases |
|---|---|---|
| Planner → dispatcher | `ExecutionPlan` + `AnswerRoute` (ADR-001 §3) | Unmatched question → class Q6 (open); ambiguous subject → `ambiguous_subject` route with candidates |
| Answerer → packet / checker / MCP | `AnswererResult` (ADR-001 §3) | `partial`, `ambiguous_subject`, `not_found`, `not_indexed`, `cannot_determine`, `not_applicable` (→ re-route once to open) |
| Retrieval → builder | `EvidenceItem[]`, gaps, diagnostics (freeze rule 5) | Channel failure → a gap item, never an exception to the user |
| Builder → model task | `EvidencePacket` (with computed item) packed by `PackingProfile` (ADR-004) | Over budget → drop by profile order, record drops |
| Model task → provider | `ModelRequest` / `ModelResponse` via `ModelQueue` (ADR-008, ADR-011) | Timeout or provider error → computed template answer if one exists, else "RepoGuide could not reach the model" with the locations found; never a silent cloud fallback |
| Briefing → checker / renderer / MCP | `Briefing`, `ChangeFact[]`, `WhyNote[]` (ADR-009) | Range too large → `omitted` groups with reason; git missing → plain message |
| Checker → renderer | `CheckReport` (ADR-006 §2) | Opening contradicted with no computed replacement → typed abstention |
| Renderer → UI / MCP | `RenderedAnswer` (ADR-007 §1) | — |
| Index → everything | `CoverageNote`, snapshot id (ADR-003) | `scopeCovered: false` → coverage message; never `not_in_code` |

---

## 4. User experience

### 4.1 VS Code

| Feature | Where | Details |
|---|---|---|
| Chat answers | RepoGuide sidebar, Chat tab (existing webview) | Layered answer: opening in bold with the label and snapshot; "Details" expanded by default for open answers, collapsed for computed ones; each detail sentence marked ✓ checked (click opens file:line), ○ not checked, ✎ corrected; "Where in the code" list; caveats last; "1 statement removed" link when it applies; footer: model used (local / cloud provider) and "view what was sent" for cloud answers |
| Change briefing | RepoGuide sidebar, new **Changes** tab | Base picker (last briefing, commit, date, branch point), "include uncommitted" (on by default), groups as in walkthrough 1, "Mark as read" moves the marker, "Copy as text" for a stand-up or PR description |
| Commands (palette) | `RepoGuide: Brief me on changes…`, `RepoGuide: Brief me since last briefing`, `RepoGuide: Ask about this symbol` (editor context menu, opens chat with the subject pre-resolved), `RepoGuide: Show coverage`, `RepoGuide: Set cloud API key`, `RepoGuide: Turn cloud model on/off for this workspace`, `RepoGuide: Delete what was sent to the cloud` | Existing `repoguide.showDailyBrief` opens the briefing (since last briefing) |
| Coverage | Status bar item `RepoGuide: indexed 38k of 41k files · local` | Click → coverage view (areas analysed, search tier state, "Analyse this folder") |
| Hover | Not in the first release | Listed as a later task |

### 4.2 Cloud opt-in and disclosure

First time the user turns cloud on for a workspace:

```
┌ Use a cloud model for this workspace? ─────────────────────────────┐
│ Provider: api.example-provider.com  ·  Model: <name>                 │
│ What is sent for each answer or briefing summary:                    │
│   • your question                                                    │
│   • short code excerpts RepoGuide selected (paths relative to the    │
│     project, e.g. src/export/csv.ts)                                 │
│   • the facts RepoGuide computed from your code                      │
│ Never sent: your index, other files, git history, API keys, local    │
│ folder paths. Checking always happens on this machine.               │
│ Background work stays local.                                         │
│ The provider's terms decide how it may use what you send: [terms]   │
│ Your employer may not allow sending code to third parties.          │
│              [Cancel]   [Use cloud for this workspace]               │
└────────────────────────────────────────────────────────────────────┘
```

After opt-in: the status bar says `RepoGuide: cloud (<provider>)`; every cloud answer's footer says "Sent to <provider>: 3 code excerpts, 4.1 KB · view"; "view" opens the exact request body.

### 4.3 MCP

Tools as in ADR-010 §1, each with a description that states its abstention states and the meaning of "confirmed". Configuration stays as today (`node out/mcp/mcpServer.js --workspaceRoot … --repoguideDir …`); the extension's MCP setup command prints the config snippet for Claude Code, Cursor and Copilot.

---

## 5. Acceptance criteria per feature

Thresholds are the requirement targets unless stated; every number is measured on pre-registered sets (ADR-012) and reported separately for the local 7B and any named cloud setup.

| Feature | Criterion | Target | Measured on |
|---|---|---|---|
| Typed answerers (Q1-Q4, Q8, Q9) | Correct | T1 ≥ 80% | S2, S0 structured subset, S1 |
| | False claims in delivered computed answers | T2 = 0 | S2, S1 |
| | Latency after index ready | P1 < 2 s (p95) | S2 timing |
| | Honest "cannot determine / does not do it" with reason | T3 ≥ 80% of such questions | S2 Q9 and dynamic subset, S0 negative-existence |
| | `complete` answers correct | T6 ≥ 95% | S2 |
| Claim checker and label | Code-naming sentences labelled | T4 = 100% | S3 |
| | "Checked against your code" answers correct | T6 ≥ 95% | S2, S3 |
| | Correct answers withheld or sentences wrongly removed | T5 ≤ 5% | S0, S3 |
| | False conflicts | ≤ 1 in 20 audited | all sets |
| Open answers (Q5-Q7) | Overall user-visible accuracy | T7 interim ≥ 65%, target ≥ 80% (reported as measured) | S0, S3 |
| | False claims overall | T2 ≤ 5% of delivered answers | S0, S3 |
| | Latency | P2 < 30 s typical on the hardware floor | S3 timing |
| Answer format | Reader restates from the opening | T8 ≥ 80% | T-014 reader sheet on S2/S3 sample |
| | Essential terms present and explained | 100% of selected terms | S2, S3 |
| | Opening contradicts a verified fact | T9: 0 structured, ≤ 2% overall | S2, S3 |
| Change briefing (U2) | Changed units mapped correctly | ≥ 95% | S4 |
| | Summary sentences contradicted by the diff | 0 (T9) | S4 |
| | Reader states what changed from the summary | ≥ 80% of groups (T8) | S4 |
| | Briefing latency for a 50-file change, 200k-line repo | < 30 s (P2-class) | S4 timing |
| MCP (U4) | False claims `confirmed` by `check_claims` | 0 | S5 |
| | True checkable claims `confirmed` | ≥ 90% | S5 |
| | Fact tools latency | P1 < 2 s | S2 via MCP |
| Background work | Question latency with background active vs idle | within 10% (P6) | stage-2 questions, P6 script |
| | Memory while answering | P5: within C2, no other app closed | P6 script, T-007 |
| Indexing | 200k-line repo usable | P3-class: ≤ 30 min | T-007 |
| | Save to updated answer | P4 < 5 s | T-007 / P4 script |
| Cloud opt-in | Absolute paths or user name in any sent payload | 0 (pre-send guard + T-005) | all stored cloud payloads |
| Determinism | Same question, same index, local model → same answer | 100% on a 20-question rerun | S2/S3 subset (C7) |
| Published accuracy | Page exists with all numbers above, intervals, setups | before any accuracy claim (5b) | ADR-012 |

---

## 6. What the pending measurements could change

| Measurement | Could change |
|---|---|
| **T-008** coverage | Whether answerers are the main path for Q1-Q4/Q8/Q9 or extraction work comes first (≥ 60% / 30-60% / < 30% FULL share), whether classification needs a constrained model step (< 90% rule accuracy), and whether T7 goes back to the owner (ADR-001) |
| **T-006** SCIP/LSP | Whether an optional SCIP layer is added per language (≥ 5 points precision or ≥ 2 more ground-truth edges, ≤ 2 GB RSS), and whether Java reaches tier 1 on tree-sitter, needs SCIP, or stays tier 2 (ADR-002) |
| **T-007** scale | Whether the 200k-line limit holds with today's stores or per-file tables must land first, the order of store conversions, and whether history import is urgent (ADR-003) |
| **T-009** claims-first | The output form for open answers (claims-first, prose-then-convert, or prose with rule extraction) per provider (ADR-005, ADR-006) |
| **T-013** cloud replay | Whether cloud mode is described as "stronger explanations" (≥ 15 points) and the cloud packing budget (ADR-004, ADR-008) |
| **T-014** plain language | Whether the model may phrase openings per provider or templates are used, whether an NLI check is needed, and the template wording if restatement is below 80% (ADR-005, ADR-007) |

---

## 7. Build plan

Ordered list of implementation tasks, each sized for one Claude Code task. Task files are **not** created here; T-012 turns this list into the migration plan. The first block is independent of every pending measurement; later items name the measurement they wait for. "Proves it" is the measurement that closes the task (principle 7: the old path goes only when the new one measures better).

| # | Task | Goal metric | Scope | Depends on | Proves it |
|---|---|---|---|---|---|
| B1 | **T-002 cleanup** (existing task file) | Orphaned files 187 → near 0, large files split, byte-identical behaviour | As written in `T-002-cleanup.md` | — | T-002's equality checks |
| B2 | Repo-relative evidence ids (T-005, #88/#108) | 0 absolute paths in packet ids and prompts | `symbolIndexProvider.ts:124`, `chunkHasher.ts:13`, `hybridRetrievalProvider.ts:147` | B1 | Replay all stored packets: 0 matches of a path pattern |
| B3 | Answerer contract + `relations` answerer in the product (Q2) | Stage-2 set ≥ 19 of 28 correct, 0 false claims, P1 | `src/answerers/`, `AnswerRoute`, dispatcher route, template opening | B1 | S1 rerun through the product path equals or beats GO |
| B4 | `locate` and `existence` answerers + typed abstention (Q1, Q9) | T3 on negative-existence questions; Q1 accuracy | answerers, abstention states, existence search over indexed files | B3 | S0 Q1/Q9 subset + new S2 items |
| B5 | `value` answerer (Q3) | Q3 accuracy, 0 false values | value facts, class-body constants (#77) | B3 | S0 numeric subset + S2 |
| B6 | `condition` answerer (Q4) | Q4 accuracy where resolvable; honest otherwise | `parsed_condition`, `evaluateCondition` | B3 | S0 branch subset + S2 |
| B7 | `impact` answerer (Q8, direct) | Direct callers/importers correct | program graph | B3 | S2 Q8 items |
| B8 | Layered renderer, label, concept lexicon v1, symbolic faithfulness check | T4 on computed answers; T9 = 0 on templates | `src/render/`, webview layout | B3 | S2 rendered answers audited |
| B9 | Sentence-level claim checker v1 on model prose; sentence removal replaces whole-answer block; remove badge and mentor append (#111) | T5 ≤ 5%; T2 on S0 | `AnswerGate` split (from B1), `queryDispatcher.ts:906-911`, `:271-302` | B8 | S0 rerun: withheld-correct and false-claim counts vs BENCH |
| B10 | Cut unread background generators; `ModelQueue` (P6) | P6 within 10%; background model-seconds ↓ | Q&A cache, 10 builders, community summaries, notes param, lazy annotations | B1, owner approval of ADR-011 | P6 script before/after |
| B11 | MCP v2: typed fact tools, envelope, version fix (#114), staleness (#7) | P1 via MCP; schema stable | `mcpServer.ts` | B4-B7 | S2 via MCP equals chat results |
| B12 | `check_claims` tool | 0 false `confirmed`, ≥ 90% true confirmed | checker as a tool | B9, B11 | S5 claim set (write S5 first) |
| B13 | Briefing A: range picker, working tree, diff → units, classification, callers, Changes view | Mapping ≥ 95% | `src/changes/`, Changes tab, command alias | B1, B7 | S4 (briefing spike set) |
| B14 | Briefing B: fact diff (values, conditions, calls), checked summaries (template), why-notes (Q11); retire daily brief (#112) | 0 contradicted summary sentences | change-fact checker, `WhyNote` | B8, B9, B13 | S4 |
| B15 | Bounded, streamed history import (#110) | First run completes on the longest-history test repo | `localGitCommitProvider.ts` | B1 (T-007 informs urgency) | T-007 repo rerun |
| B16 | Retire `call_graph_v1` and `FlowContextProvider`; `flow` answerer (Q5 skeleton) | No stored verdict lost; Q5 skeleton correct | gate 6c2 re-point, flow answerer | B3, B9 | Gate and flow replay on stored runs |
| B17 | Graph gaps: nested-function units (#93b), callback unresolved sites (#99), zero-callee guard (#103) | Q2 PARTLY → CORRECT on callback questions; honest cannot-determine | extractor, resolver | B3 | S1 callback questions |
| B18 | One retrieval layer and small packing profile | Decisive item packed ≥ today; 0 lost by provider removal | channels, builder, packer (#84-#86) | B1; **packer replay** (proposed micro-task) | Packer replay, then S0/S3 model run |
| B19 | Provider interface, OpenAI-compatible client, consent, SecretStorage, sent-payload view, pre-send guard | 0 paths in payloads; local unchanged | `src/model/` | B2, B10; **T-013** for wording; owner decision on recommendation | Stored-prompt replay through both providers |
| B20 | Model phrasing for computed answers and change summaries, per provider | T9 = 0, terms ≥ 90% | `phrase_facts`, `summarise_change` | B8, B14, B19; **T-014** | S2/S4 rerun with phrasing on |
| B21 | Open-answer output form (claims-first / prose-then-convert / rule extraction) | T4, T6 on S3 | `explain_open` | B9, B18; **T-009** | S3 |
| B22 | Java units and facts (tier 1 path) or SCIP layer | Per ADR-002 thresholds | extractor or `src/graph/scip/` | B17; **T-006** | T-006 samples rerun in product |
| B23 | Scale: per-file tables for the stores T-007 names, area-first order, lexical tier | P3/P4/P5 at 200k (and 1M after) | stores, walker, save path | **T-007**; lexical spike | T-007 repos rerun |
| B24 | Evaluation sets S2-S5, second adjudicator, accuracy page | Page published | `eval_data/benchmark_fr/`, page | B3-B14 for results | ADR-012 checklist |
| B25 | Docs realignment and freeze amendment applied | Docs match the shipped design | VISION, README, CLAUDE.md project line, `ARCHITECTURE_FREEZE.md` | Owner approval of the amendment; B9, B19 | Doc review against this design |

**Order notes.** B1 first because it removes dead code and splits `answerGate.ts` and `extension.ts`, which B3, B9 and B10 then edit. B2 early because it is a privacy defect today and blocks cloud mode and MCP outputs. B3-B9 are independent of all pending measurements (T-008 changes their priority, not their design). B23 is not needed for the first release if T-007 shows 200k lines work with today's stores (ADR-003).
