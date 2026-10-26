# Cursor — Deep Architecture Analysis

**Hackathon research, Day 2 of the competitive pass** (Nebius × NVIDIA Global AI Hackathon 2026,
Coding & Agentic Engineering track). Companion to
`CLAUDE_CODE_ARCHITECTURE_ANALYSIS_2026-09-14.md`, structured the same way for direct
comparability. As with that report, this does not decide RepoGuide's direction — but unlike that
report, **this one materially damages two of the three working hypotheses**, and that is the most
important thing in it.

**Evidence labels.** `[primary]` = Cursor's own engineering blog and docs (cursor.com/blog,
cursor.com/docs) — Cursor publishes unusually detailed, numbers-bearing engineering posts, so the
primary-source coverage here is *better* than it was for Claude Code. `[community]` = third-party
analysis, reviews, security write-ups. `[RepoGuide]` = comparison to RepoGuide's own verified
architecture per `docs/ISSUE_LEDGER.md`. `Unknown / not publicly established` marks undisclosed
internals.

---

## Executive summary — read this part even if you skip the rest

Three findings, in order of how much they should change the plan:

**1. Persistent repository intelligence is not a differentiator. Cursor shipped it, trained a
custom model for it, and published the numbers.** Cursor maintains a persistent semantic index of
every codebase: AST-aware chunking, a **custom-trained code embedding model**, Merkle-tree
incremental sync, vectors in a remote store (Turbopuffer, reportedly >1T vectors across 80M
namespaces `[community]`), plus cryptographic index-sharing between teammates. They published a
controlled evaluation: semantic search improved agent **response accuracy by 12.5% on average
(6.5%–23.5% depending on model)**, increased the share of changes retained in the codebase, and
raised request satisfaction; disabling it raised dissatisfied follow-ups 2.2% `[primary]`. H1 — "a
deterministic/structured repository representation reduces LLM exploration and improves task
success" — is therefore **already validated and already commoditized by a competitor with better
data than RepoGuide could gather in 36 days.**

**2. Risk/complexity-based model routing is not a differentiator either. Cursor Router is in
production with published economics.** A trained complexity predictor ("Compass") scores every turn
0–1 from real traffic signals, routing cheap turns to a price-efficient model and expensive ones to
a taxonomy router that picks the best frontier model per (domain × task × modifier) category,
subject to a cost budget and a 75%-confidence uplift threshold. Published result: **above-Fable
satisfaction at 68% lower cost** `[primary]`. This is strictly more sophisticated than the "route by
complexity/blast radius" idea in the original brief. H2 should be marked **DO NOT BUILD** as a
differentiator.

**3. The verification gap survives contact with Cursor — it is now 2 for 2.** Cursor's verification
story is: run tests, use a native browser tool to check UI behavior, and BugBot — a PR reviewer
built from "a combination of frontier and in-house models" whose own marketing emphasizes *keeping
the false-positive rate low*, which is an admission of the failure mode `[primary]`. Nothing in
Cursor deterministically checks whether a factual claim the agent made about the code is true.
Cursor's index answers *"what code is relevant to this query"*; it does not establish *"is this
statement about the code true."* Those are different problems, and only the first one is solved.

The strategic consequence: RepoGuide's remaining defensible ground is narrower than it looked two
days ago, but it is also sharper. It is **not** "we have repository intelligence" (Cursor has
better). It is **not** "we route models by risk" (Cursor does, with numbers). It is the combination
of *structural* facts (not semantic similarity) with *deterministic claim verification* — the
`AnswerGate` pattern — applied to an autonomous editing loop. That's one hypothesis, not four, and
it now has to carry the whole pitch.

---

## 1. Product thesis

Cursor's thesis is the direct opposite of Claude Code's "unopinionated harness." Cursor is an
**opinionated, vertically integrated agent workspace**: a VS Code fork whose UI was rebuilt around
agents rather than files (Cursor 2.0, Oct 2025), with its own frontier-class coding model
(Composer), its own embedding model, its own complexity predictor and router, its own code-review
product, and its own cloud execution environment `[primary]`. Where Anthropic bets on model quality
plus a thin harness, Cursor bets on **owning every layer that touches retrieval, routing, and
latency** — and it measures each layer against live developer traffic.

This matters for RepoGuide's positioning: Cursor is the competitor whose thesis most overlaps with
RepoGuide's original one ("build real infrastructure around the model, don't just prompt it"). And
Cursor has ~2 years of engineering, a custom-trained retrieval model, and hundreds of thousands of
sampled production turns behind that bet.

## 2. Agent harness

Cursor describes "our agent harness, the instructions and tools we provide the model" as
**optimized individually for every frontier model it supports** `[primary,
dynamic-context-discovery]` — a per-model harness, not one generic loop. The harness owns
retrieval (semantic search + regex indexing), context assembly and summarization, tool definitions,
terminal/browser integration, multi-agent orchestration (worktrees, cloud VMs), and model routing.
**Unknown / not publicly established:** the actual system prompts and tool schemas (Cursor's client
is closed-source; community prompt-extraction exists but wasn't treated as reliable here).

## 3. Agent loop

Two surfaces `[primary + community]`: Composer (tight multi-file edits with diff review) and Agent
Mode (a longer autonomous loop that reads, edits, runs terminal commands, watches output, and
iterates until done or blocked). Composer-the-model was **trained with the agent's tools in the
loop**, including codebase-wide semantic search — i.e. the retrieval tool is not just available to
the model, the model was RL-trained to use it `[primary, 2-0 + composer]`. That's a structurally
different integration than Claude Code's (tools described to a general model via prompt).

Composer targets **most turns under 30 seconds at ~250 tokens/sec** `[primary]` — latency is
treated as a first-class product property, not an afterthought.

## 4. Repository understanding — the headline difference

**Cursor builds and maintains a persistent index. This is the single biggest architectural
divergence from Claude Code**, and the most consequential finding for RepoGuide.

Mechanism, from Cursor's own engineering post `[primary, secure-codebase-indexing, Jan 2026]`:

- **Merkle tree over the workspace.** SHA-256 per file, directory hashes derived from children.
  Client and server compare roots and walk only divergent branches. In a 50k-file workspace, naive
  sync would move ~3.2 MB of filenames+hashes per update; the tree avoids nearly all of it.
- **AST-aware chunking.** Changed files are split into *syntactic* chunks, not fixed windows.
- **Custom-trained embedding model.** Chunks are embedded server-side; the raw chunk text is
  discarded after embedding; vectors + obfuscated paths + line numbers go to a remote vector store
  `[primary for the pipeline; [community] for the specific vendor (Turbopuffer) and scale figures]`.
- **Content-addressed embedding cache.** Unchanged chunks hit cache, so most edits cost almost
  nothing to re-index.
- **Cross-user index reuse with cryptographic access proofs.** A new teammate computes a *simhash*
  of their Merkle tree, the server finds a sufficiently similar existing index (clones within an org
  average **92% similarity**), and copies it. To prevent leaking files the new user doesn't have,
  the server stores the client's Merkle nodes as **content proofs** and filters every search result
  the client can't prove possession of. Measured effect on time-to-first-query: median **7.87s →
  525ms**; p90 **2.82 min → 1.87s**; p99 **4.03 hours → 21s**.

**Critical nuance for RepoGuide, and the one piece of good news in this report:** Cursor's index is
**semantic-lexical, not structural.** It is embeddings over syntactic chunks, plus (separately) a
fast regex/trigram text index `[primary, fast-regex-search, Mar 2026]`. It retrieves *relevant
text*. It does **not**, as far as anything published shows, maintain a resolved call graph, typed
symbol relationships, or a queryable fact store of the form "X calls Y," "Z is the only
implementation of I." **Unknown / not publicly established:** whether any structural graph exists
internally and simply isn't documented. But every published description of the retrieval stack is
similarity-based.

That distinction — *similarity retrieval* vs *structural fact* — is the last remaining piece of
RepoGuide's original thesis that Cursor has not visibly taken. It matters precisely because you
cannot deterministically verify a claim against an embedding; you can only verify it against a
structural fact.

## 5. Retrieval

Cursor published a controlled evaluation of semantic search `[primary, semsearch, Nov 2025]`:

- **+12.5% response accuracy on average (range 6.5%–23.5%)**, across *all* frontier models tested —
  i.e. the gain is harness-level, not model-specific.
- Code changes produced with semantic search were **more likely to be retained** in the codebase
  (a stronger signal than accuracy: it measures whether humans kept the change).
- Removing semantic search produced a **2.2% increase in dissatisfied follow-up requests.**
- Evaluated against an internal benchmark, **Cursor Context Bench**, built on codebase-retrieval
  questions with known correct answers.

**How the embedding model was trained is the most instructive part for RepoGuide's own eval
thinking** `[primary]`: they mined real agent sessions, where an agent searches repeatedly and opens
several files before finding the right code. Those trajectories reveal *what should have been
retrieved earlier*. An LLM ranked the most-helpful content at each step, and the embedding model was
trained to align its similarity scores with those rankings. In other words: **the agent's own
failure-to-find-quickly was turned into supervised retrieval training data.** That's a
self-improving retrieval loop, and it's the kind of compounding advantage that's very hard to catch
from a standing start.

## 6. Context lifecycle — "dynamic context discovery"

Cursor's explicit, published context philosophy `[primary, dynamic-context-discovery, Jan 2026]`,
and it runs *against* the intuition that a good agent should be handed rich structured context up
front:

> "As models have become better as agents, we've found success by providing **fewer details up
> front**, making it easier for the agent to pull relevant context on its own."

They call the pattern **dynamic context discovery** (vs *static context* that's always included),
and the universal primitive is **files**:

1. **Long tool outputs become files**, not truncated blobs — the agent `tail`s and reads more if
   needed. Result: fewer forced summarizations.
2. **Chat history becomes a file the agent can search after summarization** — so when lossy
   compression drops something, the agent can recover it rather than hallucinate around the hole.
   This is a genuinely clever fix for the exact "compaction loses state" failure documented in the
   Claude Code report.
3. **Agent Skills** (the open standard) are supported: names/descriptions static, bodies pulled on
   demand.
4. **MCP tool descriptions are synced to a folder** instead of loaded upfront. A/B tested:
   **46.9% fewer total agent tokens** in runs that called an MCP tool.
5. **Terminal sessions are synced to files**, so the agent can grep its own shell history.

Their closing note is worth quoting for strategic purposes: files are "a safer choice than yet
another abstraction that can't fully account for the future." **This is a direct argument against
inventing a bespoke structured-context format** — from the company with the most production data
about what works.

## 7. Memory

Two tiers, structurally parallel to Claude Code's `[primary + community]`:

- **Rules** (`.cursor/rules/*.mdc`): static, human-authored, version-controlled in the repo, scoped
  by glob/description, injected at the start of model context. The team-shared tier.
- **Memories**: short auto-generated facts the agent extracts during chats (or that you tell it to
  remember), stored **per project, per user**, not versioned, not shared with teammates unless
  manually promoted into a rules file.

Same fundamental shape as CLAUDE.md + auto-memory: flat text, no structured query, no verification
that a remembered "fact" is still true. Nobody in this category has solved memory *correctness*.

## 8. Task state

**Unknown / not publicly established** in the detail available for Claude Code's task tools. Cursor
has to-do/plan surfacing in Agent Mode and a Plan Mode artifact (§9), and its multi-agent research
describes explicit planner/worker task decomposition (§13), but there's no published equivalent of a
first-class `TaskCreate/TaskUpdate` API with dependency edges. Treat as: task state exists as a
product feature; its architecture isn't publicly specified.

## 9. Planning

**Plan Mode** shipped Oct 2025 `[primary, blog/plan-mode]`: the agent researches and produces a
written plan artifact the user reviews/edits before execution. Same explore-then-execute separation
as Claude Code's plan mode, same rationale. In the long-running/autonomous research direction,
planning becomes a **recursive planner → subplanner → worker hierarchy** (§13) rather than a single
plan document.

## 10. Tools

File ops, semantic search, fast regex/grep search, terminal, **a native browser tool** (added in
2.0 explicitly so the agent can test its own work and iterate), MCP, Skills, and the editor-native
surfaces (Tab completion, multi-cursor, diff review) `[primary]`. The browser tool is notable: it
closes the verification loop for UI work in a way tests alone don't, and it's a *deterministic
observation* channel (what the page actually does), even though what the model concludes from it
isn't verified.

## 11. Permissions and security posture

Weaker and more contested than Claude Code's, per independent security analysis `[community]`:
allowlist/denylist command controls and a `.cursorignore` file, but **`.cursorignore` is reportedly
not a hard secrets boundary for agent terminal/MCP tools**; several RCE CVEs were filed against
Cursor in 2025 (CVE-2025-54135, -54136, -59944) and require patch diligence; cross-project context
contamination via a poisoned repo is a named risk. Privacy Mode exists but the "zero retention"
claim is criticized as not independently verifiable, and code is used for model training by default
when Privacy Mode is off `[community]`. For a privacy-first product like RepoGuide, this is the
clearest *positioning* contrast available — Cursor's architecture requires shipping your code to
their servers to build the index at all.

## 12. Execution

Local (your machine), **cloud agents** (Cursor-managed sandboxed VMs that open a PR when done), and
parallel local isolation via **git worktrees** — up to ~8 simultaneous agents in the 2.x UI
`[primary + community]`. They published a dedicated post on their cloud agent environment setup
(Jul 2026) `[primary]`. Multi-agent isolation is by *filesystem/repo copy*, not by any shared state
substrate — the same architectural choice Claude Code made with worktrees.

## 13. Multi-agent and long-running autonomy

This is where Cursor is furthest ahead of everyone and worth understanding before proposing
anything "autonomous" for the hackathon `[primary, self-driving-codebases (Feb 2026),
scaling-agents, long-running-agents, agent-swarm-model-economics (Jul 2026)]`:

- A harness orchestrating **thousands of agents** in a **recursive planner / subplanner / worker**
  structure.
- **Isolated repo copies, one-way handoffs, low global synchronization** — deliberately avoiding
  coordination bottlenecks.
- Ran **continuously for a week**, producing the majority of commits to a real research project (a
  web browser), at a reported **~1,000 commits/hour** `[community summarizing the primary post]`.
- Stated design principles: **anti-fragility** (survive individual agent failure), **empirical over
  assumption-driven**, and **design for throughput — accept a small stable error rate** rather than
  demanding 100% correctness, followed by a **green-branch reconciliation pass**.

That last principle is the interesting one, and it's the opposite of RepoGuide's instinct. Cursor's
answer to "agents make mistakes" at scale is *tolerate a bounded error rate and reconcile later*.
RepoGuide's instinct is *gate the mistake before it lands*. Those are genuinely different bets, and
the second one is unclaimed.

## 14. Model strategy — Cursor Router (this is the H2 finding)

Published in detail `[primary, how-cursor-router-works, Aug 2026]`. Two-stage:

**Stage 1 — Compass, a trained complexity predictor.** Compass predicts, per turn, whether the user
will be satisfied with the response, trained on an implicit performance signal mined from live
traffic: *moving on to the next task = positive; correcting the agent = negative*. It emits a
continuous 0–1 score used as a complexity proxy. Validated online: turns Compass scored highest got
a positive signal **96%** of the time; lowest-scored turns, **71%**. A tunable threshold τ decides
price-efficient model vs. escalation.

**Stage 2 — taxonomy router.** Turns are classified across **domains** (backend, DB schema,
frontend), **tasks** (fix bugs, run commands, write tests), and **modifiers** (bounded edits,
product questions, visual-heavy changes). Per-category model performance is learned from traffic;
Cursor reports no model dominates everywhere (Grok cheap/routine, Sol planning + codebase
comprehension, Opus execution-heavy/devops, Fable debugging + visual). A candidate model becomes
eligible only if its measured uplift clears a **one-sided 75% confidence threshold**, then an
optimizer picks the traffic-weighted mix maximizing gain within a cost budget.

**Published outcome:** Auto Intelligence at **above-Fable satisfaction, 68% lower cost**; Auto
Balance beats Opus 4.8 at **41% lower cost** with +3% satisfaction.

For the hackathon brief's H2, this is decisive. The proposed differentiator ("route by complexity,
risk, blast radius") exists in production, is trained on data RepoGuide cannot obtain, is validated
online, and is improving continuously. **Mark H2: DO NOT BUILD as a differentiator.** (Routing as an
*internal cost optimization* for RepoGuide's own inference budget is still fine — just not a pitch.)

## 15. Verification — the gap that survived

Cursor's verification stack `[primary]`:

- **Tests**, written and run by the agent.
- **Native browser tool** — the agent drives a real browser to check UI states/flows and iterates.
- **BugBot** — automated PR review that reads the diff *plus surrounding codebase context*, flags
  logic errors (null derefs, race conditions, missing error handling), security issues, and proposes
  fixes. Built from "a combination of frontier and in-house models," explicitly tuned to **keep the
  false-positive rate low** `[primary]`.

All three are valuable. None is deterministic claim verification. Tests and the browser verify
**behavior of the artifact**; BugBot is **a model's opinion about a diff** — the same structural
pattern as Claude Code's adversarial-review subagent and auto-mode classifier, just productized and
better-tuned. The published emphasis on false-positive control is itself the tell: an opinion-based
reviewer's central engineering problem is that it flags things that aren't wrong, which is exactly
the failure mode Anthropic documents too.

**Nothing in Cursor re-reads source to adjudicate whether a specific statement the agent made about
the code is true.** With Claude Code, that gap could be attributed to a thin-harness philosophy.
Cursor has no such excuse — it has the deepest retrieval infrastructure in the category and still
doesn't do it. Two independent, well-resourced teams, both stopping at "tests + a second model's
opinion," is meaningfully stronger evidence that this is an unfilled gap rather than an obvious
thing everyone already does.

**Caveat, stated honestly:** it's possible both teams have concluded that deterministic claim
verification isn't worth the precision/recall cost — RepoGuide's own gate has a documented
over-blocking history (ledger #14's "reverted twice" note, #10's unreproduced trigger) and
`deadFileDetector` failed at ~38%/~13% precision on the adjacent relevance problem. Absence from two
competitors is evidence of an opportunity, not proof of one. The honest framing for the hackathon is
"here is a measured precision/recall number for a verifier nobody else ships," not "everyone else
forgot to do this."

## 16. Failure recovery and context degradation

Cursor's mitigations are more architectural than Claude Code's, which relies on user discipline
(`/clear`, `/rewind`). Specifically: **searchable chat history after summarization** (recover what
compaction dropped), **tool output as files** (avoid truncation-driven data loss), and **Composer
trained for self-summarization over longer horizons** `[primary, self-summarization, Mar 2026]` —
i.e. they're training the model itself to manage its own state compression rather than only
post-processing it in the harness. `[community]` reports the familiar issues anyway: slowdown on
200k+ line repos, indexing lag, and the usual agentic failure modes.

## 17. Interface

VS Code fork, rebuilt in 2.0 around an agent-centric layout with the classic IDE still available;
plus CLI, mobile, web/cloud agents, and a marketplace `[primary]`. Same conclusion as the Claude
Code report: the interface is not the differentiator, and Cursor's answer to "IDE vs CLI" is
"both, over one core." Note for RepoGuide's CLI-vs-VS-Code question: Cursor's editor-grade UX is
explicitly called out by reviewers as its edge over chat-grade tools — competing with Cursor *on
IDE UX* is a losing proposition for a solo project, which is an argument for RepoGuide being
CLI/MCP-first for the hackathon, not for UX reasons but for scope reasons.

## 18. Systemic weaknesses (evidence-based)

- **Privacy/architecture coupling:** the index requires uploading code to Cursor's servers.
  Enterprise/regulated users can't opt out of that and keep the feature. Independent reviewers
  dispute how verifiable the retention guarantees are `[community]`.
- **Similarity ≠ truth:** the entire retrieval stack optimizes for *relevance*, with no published
  mechanism establishing structural facts or verifying claims.
- **Opinion-based review as the last line of defense**, with false positives as the acknowledged
  engineering problem `[primary]`.
- **Error-tolerant autonomy philosophy:** "accept a small stable error rate, reconcile later"
  `[primary]` is efficient at swarm scale but is explicitly *not* a correctness guarantee — which is
  the exact surface a verification-first product would attack.
- **Scale friction** on very large repos `[community]`.

## 19. Impact on the working hypotheses — updated board

| Hypothesis | Status after Cursor research | Basis |
|---|---|---|
| **H1** — persistent/structured repo intelligence improves agent task success | **Validated, but commoditized. DO NOT pitch as novel.** | Cursor ships it, trained a custom embedding model, published +12.5% accuracy `[primary]` |
| **H2** — risk/complexity-aware model routing | **DO NOT BUILD as a differentiator.** | Cursor Router + Compass in production, 68% cost reduction at higher satisfaction `[primary]` |
| **H3** — explicit machine-readable task/evidence state beats conversational state | **Partially pre-empted, narrowed.** Task state: commoditized (Claude Code task tools; Cursor planners). Evidence/decision state: still unclaimed. | Claude Code §8; Cursor §8/§13 |
| **D** — deterministic, source-verified claim checking for an autonomous loop | **Survives. Now the only hypothesis with no shipped competitor.** | Neither Claude Code (§15 of that report) nor Cursor (§15 here) does it; both stop at tests + model opinion |
| **New: structural facts vs. semantic similarity** | **Open, and complementary to D.** | Cursor's index is embeddings over chunks; no published structural graph or fact store (§4) |

The honest reading: the hypothesis space collapsed from four candidates to roughly **one and a
half** — deterministic claim verification (D), powered by structural facts rather than similarity
retrieval. That's a much narrower pitch than "a repository-intelligence-first coding agent," and
narrower is what the 36-day constraint and the original brief's own instructions both asked for.

## 20. What RepoGuide should learn from Cursor

- **Publish numbers or don't claim the capability.** Cursor's blog is a masterclass: every claim
  (12.5% accuracy, 46.9% token reduction, 68% cost, p99 4h→21s) is a measured delta with a stated
  method. RepoGuide's hackathon submission should be built the same way — one capability, one
  honest number, one reproducible method. This is also RepoGuide's existing strength (the
  ledger/evidence discipline) applied outward.
- **Mine your own agent traces for training/eval data.** Cursor turned "the agent searched five
  times before finding the right file" into supervised retrieval training data. RepoGuide has
  equivalent raw material in its eval harness runs and could at minimum build an eval set the same
  way (which is essentially what Cursor Context Bench is).
- **Files are a safer primitive than a bespoke format.** Before inventing a structured
  fact/evidence artifact format, note that the most data-rich team in the category deliberately
  chose plain files for extensibility, and A/B-measured the win.
- **Latency is a product feature.** Composer's sub-30-second turns are a deliberate bet that
  iteration speed beats marginal quality. A verification gate that adds 20 seconds per edit will
  lose on this axis unless the correctness win is demonstrable.
- **Error-tolerance vs. gating is a real fork.** Cursor chose throughput with reconciliation.
  Choosing the opposite (gate before landing) is defensible — but it should be an explicit,
  argued choice in the pitch, not an unexamined default.

## 21. What RepoGuide should explicitly avoid copying

- **Don't build a semantic index to compete with Cursor's.** They have a custom-trained model,
  content-addressed caching, cross-org index reuse with cryptographic proofs, and production
  traffic. A 36-day embedding pipeline is not a differentiator; it's a worse version of a shipped
  product. RepoGuide's structural facts are the part that isn't duplicated.
- **Don't build a model router as a headline feature.** See §14.
- **Don't compete on IDE UX.** A VS Code fork with a rebuilt agent-native interface is not
  catchable in 36 days.
- **Don't adopt "accept a stable error rate" as a correctness story** if the pitch is
  verification — the two are in direct tension, and a judge will notice.
- **Don't require uploading the user's code to a server** — that's Cursor's structural weakness and
  RepoGuide's existing local-first stance is the natural contrast. (Note the tension with the
  hackathon's Nebius/NVIDIA hosted-inference requirement: the *inference* can be remote while the
  *index and verification* stay local. Worth designing deliberately rather than accidentally.)

## 22. Open questions carried forward

- Does Qoder (still unresearched, and the system most likely to overlap RepoGuide's original
  thesis) maintain a **structural** repo representation rather than a semantic one? This is now the
  single most important remaining research question — it's the last place the structural-facts
  angle could also turn out to be taken.
- Does Codex/OpenAI do anything deterministic in verification, or is it tests + model opinion there
  too (making it 3 for 3)?
- Is there any published precision/recall number anywhere in the category for an
  automated-code-claim verifier? If not, RepoGuide producing one is itself a contribution,
  independent of the product.
- Cursor's `[primary]` claim that "fewer details up front" beats rich static context deserves a
  direct test against RepoGuide's evidence-packet approach — if dynamic pull genuinely dominates,
  that's an argument for exposing RepoGuide's facts *as a tool the agent calls* (MCP-shaped) rather
  than as injected context. RepoGuide already has the MCP server to do exactly this, which may be
  the most under-appreciated asset in the current codebase.

---

**Next step:** Qoder (highest priority, per §22), then Codex. After that, Day 4 synthesis — which
now has a much narrower and better-evidenced starting point than it would have had two days ago.
