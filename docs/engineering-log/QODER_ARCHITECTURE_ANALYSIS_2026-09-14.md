# Qoder — Deep Architecture Analysis

**Hackathon research, Day 4 of the competitive pass — the last competitive unknown.** Companion to
the Claude Code, Cursor, and Codex reports, same structure.

This was flagged from the start as the system most likely to overlap RepoGuide's original thesis.
**It does — more than any other system researched, and more than I expected.** Qoder ships a code
graph (call graph, inheritance, cross-language links), an auto-generated repository wiki, and a
team-level knowledge engine. Read §4 and §5 before anything else.

The honest summary up front: Qoder has built, and shipped commercially, a substantial portion of
what RepoGuide set out to build. But the way it *uses* that structure is materially different from
what RepoGuide's verification thesis requires, and that difference is now the entire remaining
argument. §19 states it precisely, including where the argument is weaker than I'd like it to be.

**Evidence labels.** `[primary]` = Qoder's own docs (docs.qoder.com) and engineering blog
(qoder.com/blog), read directly. `[community]` = third-party reviews. `[RepoGuide]` = comparison to
RepoGuide per `docs/ISSUE_LEDGER.md`. `Unknown / not publicly established` marks undisclosed
internals.

---

## Executive summary

**1. Qoder has a real code graph, and it is the only one of the four systems that does.** From
their own engineering blog `[primary, "Codebase-Aware Code Retrieval", Aug 2025]`: "On the client
side, we build a code graph representing functions, classes, modules and the relationships between
them (e.g., **call graphs, inheritance, cross-language links**)." This is the structural
representation I concluded across three prior reports that nobody maintained. That conclusion was
wrong, and this report corrects it.

**2. But the graph is a retrieval-ranking signal, not a verification oracle.** The published query
flow is: embed the query → vector search for top-N similar snippets → "**use the code graph to
expand or refine the candidates** based on structural relationships" → "**rank the final results by
combining similarity scores with graph-based relevance signals**" `[primary]`. The graph makes
*finding* code better. Nothing in the published architecture uses it to adjudicate whether a claim
the model makes is true. That distinction — graph-for-finding vs. graph-for-verifying — is now the
whole of RepoGuide's remaining differentiation, and it is a narrower claim than "we have a code
graph."

**3. Repo Wiki is LLM-generated prose that nothing verifies, and the agent then answers from it.**
Repo Wiki auto-generates structured architecture documentation, consumes credits per generation,
supports guidance prompts and templates, and outputs in English or Chinese `[primary]` — all
signatures of LLM generation, not structural extraction. Its stated purpose: "Relying on pre-built
architectural knowledge, the agent can quickly answer questions like 'How is X implemented?' or
'Which services depend on this module?' **with almost no need to invoke tools**" `[primary]`.
Staleness handling is *change detection* (signature/class/endpoint changed → prompt to regenerate),
never correctness checking. Nothing ever asks whether the generated claim was true when written.

That third point is the most interesting finding in four days of research, because it is a
competitor **industrializing exactly the failure mode RepoGuide's own ledger documents**. Ledger #2
("plausible-structure padding on broad questions") was live-confirmed on 2026-09-13: an
architecture-style question produced a five-item feature list with **zero citations**. Qoder
generates that class of output at repository scale, stores it as a durable team knowledge asset,
shares it across the team via git, and then has the agent answer architecture questions from it
*instead of* invoking tools against source. If the generated wiki is wrong, the error is persistent,
shared, and consulted in preference to the code.

---

## 1. Product thesis

Qoder's thesis is the closest to RepoGuide's of any system researched: **repository understanding as
the product**, not as plumbing. Marketing and docs both lead with it — "advanced context engineering
with cutting-edge foundation models," understanding "architecture, design patterns, and underlying
logic," and transforming "tribal knowledge into a repository wiki" `[primary/community]`. Qoder 1.0
positions as an "Autonomous Development Desktop" unifying three knowledge sources into a
**team-level knowledge engine**: User Memory, Repo Wiki, and Knowledge Cards `[primary]`.

It is an Alibaba product (the docs footer shows BRIGHT ZENITH PRIVATE LIMITED; the product line
relates to Alibaba Cloud's Lingma lineage), shipping IDE, JetBrains plugin, CLI, Agent SDK, Cloud
Agents, mobile/web remote control, and an enterprise tier `[primary]`.

**For RepoGuide this is the uncomfortable one.** Claude Code and Codex bet on models with thin
harnesses; Cursor bet on retrieval and routing. Qoder bet on *the same thing RepoGuide bet on* —
that durable, structured repository understanding is the differentiator — and got to market first
with a team-scale version.

## 2. Agent harness

Multi-surface: IDE (VS Code-lineage), JetBrains plugin, CLI, Agent SDK, Cloud Agents, mobile/web
`[primary]`. Extension surface is broad and familiar: Custom Agents (subagents), Skills, Plugins,
MCP, **Hooks**, Commands, Canvas, Deeplinks `[primary]`. The presence of Hooks means Qoder has the
same deterministic-enforcement extension point Claude Code has — **Unknown / not publicly
established** whether it can gate tool calls pre-execution the way `PreToolUse` does.

There is also a documented **"Better Harness"** page under the Knowledge section `[primary, not read
in full]` — worth a look if this research continues.

## 3. Agent loop

**Quest Mode** is the headline: spec-driven, long-horizon autonomous work `[primary]`. Flow: align
on scope → generate a structured **Spec** → human reviews/refines → execute against it. Qoder claims
the spec is auto-generated "based on your intent" using "architectural understanding and code
retrieval capabilities" `[primary]`.

Two details matter:

- **Agent Mode inside Quest** "completes development tasks end-to-end — autonomously clarifying
  requirements, planning solutions, executing code, and **verifying results**, without continuous
  manual intervention" `[primary]`. What "verifying results" means mechanically is **Unknown / not
  publicly established** — no published verification mechanism was found beyond running things.
- **Goal mode**: toggle Goal on a Spec card and Quest "runs that Spec in Goal mode — evaluating
  progress at the end of each round and continuing to iterate until it's done" `[primary]`.
  Structurally identical to Claude Code's `/goal` evaluator loop.
- In the CLI, Quest is explicitly **multi-agent**: "the Design Agent handles specs and the Task
  Executor Agent implements them" `[community, quoting Qoder's own announcement]`.

## 4. Repository understanding — the finding that corrects my earlier reports

Three layers, all persistent, all shipped `[primary]`:

**(a) Code graph.** Built **client-side**, representing "functions, classes, modules and the
relationships between them (e.g., call graphs, inheritance, cross-language links)." Updated in
real time — "when you switch branches, edit files or perform search-and-replace operations, the
client notifies the server of the changes... The graph is updated simultaneously." Clients cache
graphs to avoid recomputation.

**(b) Semantic index.** Server-side vector database over code snippets, documentation, and codebase
artifacts, using "**custom AI models trained on code and domain knowledge**" rather than generic
embedding APIs — explicitly motivated by the claim that generic embeddings "prioritize superficial
similarity" and "ignore structural relationships." Ingests new/modified files "within seconds."

**(c) Pre-indexed codebase knowledge (Repo Wiki).** Design documents, architecture diagrams,
internal wiki pages, plus the generated wiki itself, pre-indexed for "graph traversals and
concept-based lookups with ultra-low latency."

**Repo Wiki mechanics** `[primary, docs]`: generated on demand (one click, first time), then
continuously monitored — if code that the wiki describes changes (function signatures, class
definitions, API endpoints), the system detects the inconsistency and offers to regenerate the
affected parts. Users can pre-steer generation via `.qoder/repowiki/wiki_plan.yaml` (templates:
`architecture` or `product_requirement`; guidance notes; an explicit page allowlist; include/exclude
globs), and post-edit via a `/knowledge` command (Generate / Modify / Supplement / Rewrite).
**Human edits are marked and protected from being overwritten by later regeneration, and are
reverse-synced into Knowledge Cards** — Qoder calls these "cognitive deposits." Wiki lives in
`.qoder/repowiki`, committable to git, or auto-shared team-wide on the Teams plan. Limits: **10,000
files max per project**, Git repos with at least one commit.

That human-correction-persists mechanism deserves a specific note `[RepoGuide]`: it is a shipped
version of the "learn from correction" capability RepoGuide's ledger #48 describes as designed but
unbuilt (capture exists, consumption doesn't). Qoder's version is narrow — it persists human edits
to *documentation*, not to retrieval or answer behavior — but it is real and it is shipped.

## 5. Retrieval — hybrid, and the exact usage matters

Published query flow, verbatim in substance `[primary]`:

1. Compute an embedding of the query with the same custom model.
2. Vector search server-side for top-N similar snippets.
3. **"Uses the code graph to expand or refine the candidates based on structural relationships
   (e.g., include the function that calls the retrieved snippet or documentation that references
   it)."**
4. **"Ranks the final results by combining similarity scores with graph-based relevance signals."**

Stated benefit: surfacing "relevant but textually dissimilar code (such as a function definition
referenced by a call-site)" — the classic weakness of pure embedding retrieval.

Privacy/security design is notably similar to Cursor's: no raw code to third parties, all embedding
and search in Qoder's own infrastructure, and **"before retrieving any snippet, the client must
prove possession of the file's content by sending a cryptographic hash"** — the same content-proof
pattern Cursor uses for shared indexes.

**Read step 3 and 4 carefully, because they bound what the graph does.** The graph expands a
candidate set and contributes a ranking signal. It is a better way to *find* code. There is no
published API by which the agent (or the harness) asks the graph a question like "is `foo` the only
caller of `bar`?" and receives an authoritative yes/no that gates anything. Whether such an
interface exists internally is **Unknown / not publicly established** — but nothing published
describes one, and the framing throughout is retrieval quality.

## 6. Context lifecycle

Documented surfaces: an **Indexing** page, a **Rules** page, and **"Context compression" / "smart
context control"** `[primary, nav structure; pages not read in full]`. The Repo Wiki use-case text
explicitly frames the wiki as a context-efficiency mechanism: "When context width is limited, Repo
Wiki accelerates code location" `[primary]`. Mechanism details are **Unknown / not publicly
established** at the depth available for Cursor (which publishes A/B token numbers) or Claude Code.

## 7. Memory and knowledge

Three tiers, unified in 1.0 as a "team-level knowledge engine" `[primary]`:

- **User Memory** — per-user facts (docs page exists; mechanics not read in full).
- **Repo Wiki** — generated architectural knowledge and module relationships (§4).
- **Knowledge Cards** — coding standards and tech-stack knowledge; also the destination for
  reverse-synced human wiki corrections.

Plus **Rules** as a separate static-instruction mechanism `[primary]`.

This is the most elaborate knowledge architecture of the four systems, and the only one pitched at
**team** scope by default rather than per-user.

## 8. Task state

Spec documents are the durable task artifact; Goal mode evaluates progress per round `[primary]`.
No published task-graph API comparable to Claude Code's task tools. **Unknown / not publicly
established.**

## 9. Planning

The strongest planning story of the four: **spec-driven development** as a first-class mode, with
the spec auto-drafted from repository understanding, human-reviewed, then executed against, with
optional autonomous iteration (Goal) `[primary]`. Compare: Claude Code and Cursor both have plan
modes producing a reviewable plan; Codex prescribes TDD by convention. Qoder's is the most
structured, and the spec persists as an artifact rather than as conversation.

## 10. Tools and extensions

MCP, Skills, Plugins, Hooks, Custom Agents/subagents, Commands, Canvas, Deeplinks, plus the
knowledge-engine commands (`/knowledge`, `/knowledge-plan`) `[primary]`.

## 11. Permissions and security

A dedicated security guide exists `[primary, not read in full]`; the retrieval blog documents
content-proof-before-retrieval, in-house embedding/search, and encryption in transit and at rest
`[primary]`. Independent reviews raise **data-privacy concerns tied to Alibaba backing**, note that
code passes through third-party model providers even though Qoder states code isn't used for
training, and flag **opaque model disclosure** `[community]`. SOC 2 / ISO 27001 certifications are
claimed in the site footer `[primary]`.

For RepoGuide's positioning, the same structural point as Cursor applies: Qoder's architecture
requires a server-side index. A genuinely local-first alternative remains differentiated on privacy
grounds — and Qoder's Alibaba association makes that contrast sharper for Western enterprise buyers
than it is against Cursor.

## 12. Execution

Cloud Agents as a product surface, plus local IDE/CLI execution `[primary]`. Sandboxing specifics
are **Unknown / not publicly established** — no equivalent of Codex's documented
Seatbelt/Landlock/seccomp stack was found.

## 13. Multi-agent

Quest CLI runs a Design Agent + Task Executor Agent split `[community, from Qoder's announcement]`;
Custom Agents/subagents are a documented extension point `[primary]`. No published swarm-scale
research comparable to Cursor's.

## 14. Model strategy

Model-agnostic-ish: Qoder uses "cutting-edge foundation models" plus its own custom embedding
models `[primary]`. Independent reviews specifically criticize **opaque model disclosure** — users
report difficulty knowing which model serves a given request `[community]`. Credit-based pricing
with reports of cost escalation under heavy agentic use `[community]`. No published
learned router comparable to Cursor's Compass. **Unknown / not publicly established.**

## 15. Verification — the gap holds, and it is now sharper

What Qoder has: Agent Mode that "verifies results" (mechanism unpublished), Goal-mode
progress evaluation each round, and human review of Specs and diffs `[primary]`. What independent
reviewers say: "**Quest Mode results still need careful review**" `[community]`, which is the
practical summary.

What Qoder does **not** have, per everything published: any mechanism that checks whether a claim
the model makes about the code is true before that claim is acted on or stored. And Qoder is the
system where this matters most, for a reason unique to it:

**Repo Wiki makes unverified generated claims into durable, shared, preferentially-consulted
context.** The chain is: an LLM generates architecture documentation → it is stored in
`.qoder/repowiki` → it is shared team-wide (auto-sync on Teams, or via git) → the agent answers
"How is X implemented?" and "Which services depend on this module?" from it, explicitly "with almost
no need to invoke tools" `[primary]` → specs are drafted using that architectural understanding →
code is written against those specs.

Every link in that chain is reasonable. The chain as a whole has no point at which anything asks
*was the generated claim true?* Staleness detection catches *code changed since generation*; it
cannot catch *the generation was wrong to begin with*. And RepoGuide has live, dated, in-repo
evidence that this exact class of generation fails in this exact way (ledger #2, re-confirmed
2026-09-13: architecture-level question, five-item feature list, zero citations, on a real repo).

**This is the strongest argument for RepoGuide's verification thesis found in four days** — not
because Qoder is bad, but because Qoder is good enough that its generated knowledge will be trusted,
shared, and built upon at team scale. The failure mode isn't "the agent said something wrong once";
it's "the team's shared understanding of its own architecture contains unverified machine-generated
claims that nothing ever checks."

## 16. Complaints and limitations

`[community]`: Quest Mode output requires careful review; credit pricing escalates under heavy
agentic use with no permanent free tier and discount-expiry uncertainty; privacy concerns tied to
Alibaba backing and third-party model providers; opaque model disclosure; less mature extension
ecosystem than Cursor/VS Code; some billing/cancellation complaints; a minority of harsh reviews
calling output ineffective. `[primary]` limits: 10,000 files per project for Repo Wiki; Git-only,
≥1 commit.

The 10,000-file cap is worth noting for RepoGuide's "works at every repository size" design
principle — Qoder's knowledge layer has an explicit scale ceiling, and large monorepos require
manual index exclusions.

## 17. What RepoGuide should learn from Qoder

- **The team-knowledge framing is stronger than the individual-tool framing.** Qoder's most
  differentiated move isn't the graph — it's making repository knowledge a shared, git-committed,
  team-synced asset with human corrections that persist. RepoGuide's ledger discipline is
  philosophically the same idea applied to issues rather than architecture.
- **Human corrections as durable, protected knowledge** (`cognitive deposits`) is a shipped,
  simple version of what RepoGuide's #48 treats as an unsolved design problem. The narrow version —
  persist the human's correction, mark it, don't let regeneration clobber it — is buildable in days,
  not weeks.
- **Pre-generation steering via a committed config file** (`wiki_plan.yaml`: templates, page
  allowlists, scope globs, guidance notes) is a clean pattern for controlling generated output
  without post-hoc editing.
- **Spec-as-durable-artifact** beats plan-as-conversation for long-horizon work.
- **Publishing the retrieval architecture in technical detail builds credibility.** Qoder's blog
  post is specific about mechanism (graph expansion, content-proof hashes, update latency) in a way
  marketing copy isn't. RepoGuide's evidence discipline should be presented the same way.

## 18. What to avoid copying

- **Don't ship generated architecture documentation as authoritative agent context without
  verification.** This is Qoder's central structural risk and RepoGuide's clearest contrast.
- **Don't build a knowledge layer with a hard file-count ceiling** if "works at every repository
  size" remains a design principle.
- **Don't be opaque about which model produced what** — it's a named, recurring complaint.
- **Don't require server-side indexing** if local-first privacy remains RepoGuide's differentiator;
  it's the one axis where both Cursor and Qoder are structurally committed the other way.

## 19. Updated hypothesis board — final, after all four systems

| Hypothesis | Status | Basis |
|---|---|---|
| **H1** — structured/persistent repo representation improves agent success | **Dead as a differentiator.** Cursor (semantic, +12.5% published), Qoder (semantic **+ code graph**), and arXiv 2606.22417 (controlled ablation) all establish it. | Cursor §5; Qoder §4–5; literature |
| **H2** — risk/complexity-aware model routing | **Dead as a differentiator.** | Cursor Router/Compass |
| **H3** — explicit machine-readable task/evidence state | **Task state commoditized; evidence/decision state still unclaimed but weakly evidenced as valuable.** Qoder's Specs are the strongest task artifact in the category. | Qoder §8–9; Claude Code §8 |
| **D** — deterministic verification of the agent's own structural claims, gating action | **Survives all four systems. Only remaining differentiator.** Qoder has the graph but uses it for retrieval ranking, never adjudication; Codex validates by execution (structurally limited to executable claims); Claude Code and Cursor use model opinion. | Qoder §5, §15; Codex §15; Cursor §15; Claude Code §15 |

**Honest statement of how strong D actually is.** Three caveats, all real:

1. **Qoder has the hard part of the infrastructure** (a real multi-language code graph, maintained
   in real time). Turning a retrieval graph into a verification oracle is an engineering step, not a
   research leap. If Qoder decides to do it, they start far ahead of RepoGuide.
2. **RepoGuide's own graph is 14–18% resolved** (ledger #52) and seven semantic providers are stuck
   in shadow mode (#6). A verifier built on a graph this incomplete must be **one-sided** — support a
   claim when an edge is found, never refute one when an edge is missing — which is exactly what the
   ledger's own #12 analysis already concluded. That materially limits what can be claimed.
3. **Absence of a feature across four competitors is evidence of an opportunity, not proof of one.**
   It's possible all four teams evaluated claim-verification and judged the precision/recall cost too
   high — RepoGuide's own over-blocking history (#14, reverted twice; `deadFileDetector` at ~38%/~13%
   precision) is a reason to take that possibility seriously.

The defensible version of the pitch, stated with those caveats built in: *every shipped system uses
structure to decide **what to show the model**; none uses it to decide **whether to believe the
model**. Here is a measured precision/recall number for doing the second thing, on a claim class
nobody else checks.* That is narrow, honest, buildable in the time available, and demonstrable in
under three minutes.

## 20. Open questions

- Read Qoder's **"Better Harness"**, **Indexing**, and **Hooks** docs in full — specifically whether
  Hooks can gate a tool call pre-execution (which would make Qoder, like Claude Code, a potential
  *host* for a verification layer rather than only a competitor).
- Is there any published accuracy measurement of **Repo Wiki content** — i.e. does Qoder anywhere
  report how often generated architectural claims are correct? Nothing was found. If genuinely
  nobody measures this, it is a publishable gap.
- arXiv 2603.27277 (*Codebase-Memory: Tree-Sitter-Based Knowledge Graphs for LLM Code Exploration
  via MCP*) is still unread and remains the closest published work to RepoGuide's architecture.
- Does Qoder's graph expose anything query-like to the agent (an MCP surface, a tool), or is it
  purely internal to ranking? This is the single fact that most changes how defensible D is.

---

**Competitive research complete: Claude Code, Cursor, Codex, Qoder.** Next is Day 4 synthesis —
now with one surviving hypothesis, three named caveats against it, and a clear evidentiary bar
(a precision/recall number, reported the way OpenAI reported Codex Security's false-positive
reduction).
