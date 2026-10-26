# Claude Code — Deep Architecture Analysis

**Hackathon research, Day 1 of 4** (Nebius × NVIDIA Global AI Hackathon 2026, Coding & Agentic
Engineering track). First of four competitive-architecture passes ahead of designing RepoGuide's
hackathon direction. This report does not decide RepoGuide's direction — that's explicitly deferred
to Day 4 synthesis, after Codex, Qoder, and Cursor are also covered. It answers one question as
rigorously as the public record allows: **what does Claude Code actually do, architecturally, and
where does it visibly not solve problems it could?**

**Evidence labels.** `[primary]` = Anthropic's own documentation (code.claude.com,
anthropic.com/engineering) or the Agent SDK reference, which describes the same harness that ships
as Claude Code. `[community]` = third-party blogs, technical write-ups, and the March 2026 source
leak coverage — used for signal, cross-checked across multiple independent sources where possible,
never treated as architectural ground truth on its own. `[RepoGuide]` = comparison to RepoGuide's
own, already-verified architecture, per `docs/ISSUE_LEDGER.md` and this project's engineering log.
`Unknown / not publicly established` marks anywhere Anthropic hasn't disclosed the internal
mechanism — the harness is closed source below the documented interface, so implementation detail
beyond that is genuinely not knowable from outside, leak notwithstanding.

---

## Executive summary

Claude Code is a deliberately thin, model-centric harness: "low-level and unopinionated," built on
the philosophy that a strong general-purpose model plus cheap raw file exploration beats a
pre-built structural understanding of the repository. It has **no persistent, structured
representation of a codebase by default** — no index, no call graph, no knowledge base. It
re-derives understanding from grep/glob/read every session, amortized only by prompt caching within
a session and by whatever a human bothered to write into `CLAUDE.md`. That is the single sharpest,
best-evidenced contrast with RepoGuide's foundation — but it cuts both ways, since RepoGuide's own
structural assets (a 14-18%-resolved call graph, three comprehension builders that don't exist yet)
are themselves partial, so "we have structure" is not automatically a win.

The clearest genuine, still-open gap, found two independent ways (by studying Claude Code's shipped
architecture, and separately by studying its most safety-critical unshipped-adjacent feature): none
of Claude Code's verification mechanisms — tests, hooks, or the auto-mode permission classifier —
perform deterministic, source-re-reading fact-checking of the model's own claims. Verification is
either a tool's exit code (tests, build, lint) or a second LLM's opinion (adversarial-review
subagent, auto-mode's classifier). Even Anthropic's own most recently shipped autonomy-safety
feature (auto mode) is a second model judging in context, backstopped only by a denial *counter*,
not a fact-checker. RepoGuide's `AnswerGate` already does a structurally different thing — re-read
the file, confirm the citation exists, confirm the code is byte-identical to evidence — for a
narrower problem (Q&A) than an editing agent would need. Claude Code's `PreToolUse` hooks prove the
*mechanism* for harness-enforced deterministic gating already exists; what's missing is a
*convention* for routing the model's factual claims through it. That reframing matters: the honest
differentiation claim is not "Claude Code's architecture can't do this," it's "nobody has built the
claim-carrying tool schema this would require, and RepoGuide already has the verifier logic that
would sit behind it."

One live risk worth carrying forward: a March 2026 source-map leak revealed two unreleased,
disabled features — **KAIROS** (a persistent always-on background agent) and **autoDream**
(background memory consolidation into durable facts) — that describe exactly the "persistent,
cross-session, self-maintaining knowledge" territory under RepoGuide's original thesis. Neither is
live today, but it's a signal from Anthropic's own code, not speculation, that a well-resourced
competitor is already headed there. That argues for a narrower pitch (deterministic claim
verification, which autoDream doesn't touch) over a broad "we have persistent memory" story that
could be flattened within months.

---

## 1. Product thesis

Claude Code's stated position is **low-level and unopinionated** — "close to raw model access
without forcing specific workflows" `[primary]`. It is explicitly not a framework that encodes one
correct workflow; it's a thin, composable harness (tools + context + permissions + extensibility
points) around a strong general-purpose reasoning model, with the model doing almost all the
judgment. The docs describe the core loop in three unopinionated phases — **gather context, take
action, verify results** `[primary, how-claude-code-works]` — and everywhere else push
customization (CLAUDE.md, skills, hooks, subagents) to the user/team rather than baking in
domain-specific logic.

**Contrast with RepoGuide's original thesis** `[RepoGuide]`: RepoGuide's thesis was the inverse —
build a domain-specific, structured, persistent *representation* of the repository (call graph,
comprehension stages, RepositoryBrain knowledge types, AnswerGate verification) and let a
comparatively weak local model reason over that representation rather than over raw files. Claude
Code deliberately doesn't build that representation; it substitutes a much stronger model plus
cheap, repeated raw exploration, amortized by prompt caching and CLAUDE.md as a human-curated map.
This is the single most important structural difference between the two products, and it's a
deliberate design choice on Anthropic's side, not an oversight.

## 2. Agent harness

Anthropic's own framing: "Claude Code serves as the **agentic harness** around Claude: it provides
the tools, context management, and execution environment that turn a language model into a capable
coding agent" `[primary, how-claude-code-works]`. The harness owns: tool definitions and execution,
permission evaluation, context window accounting and compaction, session persistence (JSONL
transcripts under `~/.claude/projects/`), checkpointing (pre-edit file snapshots), hook dispatch,
subagent spawning/budget accounting, and skill/MCP loading. The model owns: deciding which tools to
call, interpreting results, and producing the final text. This is exactly the "harness vs. model"
separation the original research brief already assumed — it is explicit in Anthropic's own docs,
not an inference.

## 3. Agent loop

Formally: **receive prompt → evaluate/respond (text and/or tool calls) → execute tools → repeat
until a response has no tool calls → return result** `[primary, agent-loop]`. A "turn" is one
tool-call round trip; the loop can chain "dozens of tool calls across many turns" for a complex
task. `max_turns` and `max_budget_usd` are the two hard stops available to a caller; without them
the loop runs until the model decides it's done, which the docs explicitly flag as risky for
open-ended prompts `[primary]`. There is no separate planner/executor split at the architecture
level — planning is something the same model does inline (optionally gated behind "plan mode," see
§9), not a distinct component with its own state.

## 4. Repository understanding

This is the most load-bearing finding for RepoGuide's strategic question, so it's worth stating
precisely, with what's established vs. inferred.

**Established `[primary]`:** Claude Code has **no persistent structured index, call graph, or
knowledge base of the repository by default.** Its access model is: raw filesystem
(Read/Glob/Grep), current git state (branch, diff, log), and two markdown files the *user*
maintains — `CLAUDE.md` (project conventions, commands, architecture notes, imported
per-directory) and `MEMORY.md`/auto-memory (learnings Claude itself appends across sessions, capped
at 200 lines/25KB, first-N loaded at session start). For codebases too large or non-conventionally
organized to explore cheaply, Anthropic's own guidance is to have the *user* hand-write a
directory-level map into CLAUDE.md files `[primary,
claude.com/blog/how-claude-code-works-in-large-codebases]` — the product's answer to "how do you
understand an unfamiliar large repo" is largely **delegate it to human-authored documentation**,
not automatic structural analysis.

**Established `[community]`:** the ecosystem has filled this gap with third-party skills/plugins —
ast-grep-based symbol maps, ripgrep/fd-based navigation helpers, "RepoMap" tools building a
`.repomap/` directory of modules/entry points. These are optional, not part of the core product,
and of unverified quality/adoption (marketplace listings, not usage data).

**Unknown / not publicly established:** whether the "code intelligence" plugin category (type
errors, go-to-definition `[primary]`) runs any proprietary indexing beyond leveraging an installed
language server — the docs describe it as requiring an installed LSP-backed plugin, suggesting
existing infrastructure reuse rather than a proprietary graph, but this isn't confirmed.

**Comparison `[RepoGuide]`:** RepoGuide's `RepositoryBrain`/comprehension-pipeline/call-graph stack
is exactly what Claude Code doesn't build. Whether that's a real advantage is an open,
hackathon-relevant hypothesis (H1), not answerable from this document alone — and it's a factual
claim, not a hunch, that **Claude Code re-derives repository understanding from raw exploration
every session** (sessions start with a fresh context window `[primary]`), amortized only by prompt
caching and whatever's in CLAUDE.md. RepoGuide's own call graph is only 14-18% resolved (ledger
#52) and its `module_understanding`/`concept_map` builders don't exist yet (ledger #47) — "RepoGuide
has repository intelligence" is itself a partially-built asset today, not a finished one to bolt an
agent loop onto.

## 5. Retrieval

No retrieval system in the RAG sense — no embeddings, no vector search, no reranking documented
anywhere in the core product `[primary]`. "Retrieval" is entirely tool-mediated: `Grep`/`Glob` for
lexical/pattern search, `Read` for exact contents, `WebSearch`/`WebFetch` for external material, MCP
tools for connected services. Ranking, caching, and freshness are properties of the filesystem and
the model's own judgment, not of a retrieval subsystem. Concrete data point against the
"RAG + agent = differentiation" assumption: the highest-profile coding agent doesn't use RAG for
code retrieval at all.

## 6. Context lifecycle

Context accumulates monotonically within a session — system prompt, tool definitions, CLAUDE.md,
conversation history, tool inputs/outputs — until automatic compaction triggers near the limit
`[primary]`. Compaction summarizes older history and **can lose specific instructions from early in
the conversation** — the docs' own mitigation is to put persistent rules in CLAUDE.md (re-injected
every request) rather than rely on conversation history surviving compaction `[primary]`. A
disclosed pathological case: if a single tool output is so large that context refills immediately
after each summary, Claude Code **stops auto-compacting after a few attempts and surfaces an
error** rather than looping forever `[primary, troubleshooting]`.

Sessions are cheap and disposable by design: `/clear` (reset context), `/rewind` (restore a prior
checkpoint, code and/or conversation), and manual `/compact <instructions>` are all first-class,
frequently-recommended user actions `[primary]`. The best-practices doc is candid that its top
failure patterns are context-hygiene problems the *user* is expected to manage manually ("the
kitchen sink session," "correcting over and over" — both remedied by `/clear`, not by any automatic
mechanism) `[primary]`.

## 7. Memory

Two explicit tiers `[primary]`: **CLAUDE.md** (user-authored, persistent, full content re-injected
every session) and **auto-memory/MEMORY.md** (Claude-authored, capped at 200 lines/25KB). Neither is
queryable structured knowledge — both are flat markdown loaded in full at session start, with no
retrieval step ("recall the relevant fact for this task"); everything in scope loads
unconditionally, which is why the docs stress keeping CLAUDE.md short ("bloated CLAUDE.md files
cause Claude to ignore your actual instructions" `[primary]`). Memory here is a token-budget line
item, not a retrieval-scored subsystem.

**Comparison `[RepoGuide]`:** RepoGuide's evidence-gated retrieval (`EvidencePacketBuilder`,
symbol/file hints, query-type-aware packet budgets) is materially different from "load everything,
let compaction sort it out." Whether that matters for an *editing* agent rather than a
*question-answering* one is untested — RepoGuide's own evidence-packet tightening for synthesis was
tried and reverted once already (ledger #18, unresolved), so this isn't a mature, obviously-portable
advantage yet.

## 8. Task state

Partially commoditized, more than initially assumed. Claude Code has an explicit, first-class task
graph: `TaskCreate`/`TaskUpdate`/`TaskGet`/`TaskList` (replacing an older `TodoWrite` tool as of
v2.1.142) `[community, corroborated across independent write-ups, and structurally identical to the
task tools this very research session uses]` — status (`pending → in_progress → completed`, plus
`deleted`), ownership, and dependency edges (`addBlockedBy`/`addBlocks`). This weakens the premise
that agent "state is primarily reconstructed from conversation history" — an explicit, structured
task list already exists in the product today.

What's **not** established: a *typed separation* of repository facts vs. evidence vs.
interpretation vs. engineering decision vs. execution/verification state. The task list tracks what
to do and its status; it doesn't track why, on what evidence, or with what confidence — that's
still folded into conversation history and free-text task descriptions. The narrower, defensible
gap: **Claude Code has task state, but not evidence state or decision state as distinct, inspectable
structures.**

## 9. Planning

**Plan mode** `[primary]`: a permission mode where Claude explores and plans without editing source
files; edits are never auto-approved. The best-practices doc frames a four-phase workflow —
Explore → Plan → Implement → Commit — as the recommended default for anything beyond a one-line
fix, explicitly naming when to skip it ("if you could describe the diff in one sentence, skip the
plan") `[primary]`. Plans can be opened in an external editor for direct human editing before
execution (`Ctrl+G`) `[primary]`. A `/goal` mechanism re-checks a stated condition after every turn
until it resolves, and the loop stops itself after repeated stalls rather than running forever
`[primary]`. Revision is informal — no versioned plan artifact or diff-of-plans; replanning happens
by talking to the model again.

**Comparison `[RepoGuide]`:** RepoGuide has no code-modification loop at all today (read-only Q&A),
so this becomes a comparison point only if RepoGuide grows an editing capability.

## 10. Tools

Five built-in categories `[primary]`: file operations (Read/Edit/Write), search (Glob/Grep),
execution (Bash — shell, git, tests, servers), web (WebSearch/WebFetch), and code intelligence
(gated behind an installed plugin). Orchestration tools (Agent/Skill/AskUserQuestion/
TaskCreate/TaskUpdate/ToolSearch) sit alongside these. Read-only calls (Read, Glob, Grep,
read-only-annotated MCP tools) run **concurrently**; state-mutating calls (Edit, Write, Bash) run
**sequentially** to avoid conflicts `[primary]` — a concrete, disclosed concurrency policy.
`ToolSearch` (deferred tool loading, the same pattern this Cowork session itself uses) exists
specifically to avoid paying context cost for tools that end up unused `[primary]`.

## 11. Permissions

Six modes `[primary]`: `default` (callback-gated), `acceptEdits` (auto-approve edits + common
filesystem commands), `plan` (never auto-approve edits), `dontAsk` (hard-deny, no silent fallback),
`auto` (a **model classifier** reviews actions and blocks only what looks risky), and
`bypassPermissions` (isolated environments only, disallowed as root on Unix). `auto` is the default
starting mode on Pro/Max/Team plans for interactive sessions `[primary]`.

**The classifier itself is disclosed, and it is not deterministic** `[primary,
anthropic.com/engineering/claude-code-auto-mode]`: it's **Claude Sonnet 5 by default, regardless of
the session's own model**, reading the pending action, conversation context, and CLAUDE.md, then
judging in context — blocking scope escalation, unrecognized infrastructure, or
hostile-content-driven actions. The only genuinely deterministic backstop is a **counter**, not a
semantic check: 3 consecutive denials or 20 total in a session stops the model and escalates to a
human. So Anthropic's own most recently shipped, most safety-critical autonomy control is
opinion-based (a second model judging in context) with a blunt count-based circuit breaker
underneath — not a fact-checking mechanism. This is directly relevant to the verification question
in §15/§24: even here, nothing re-derives ground truth independently.

`effort` levels (reasoning depth) exist and are configurable per session or per-subagent, but the
docs say Claude Code "resolves the effort level itself" via an undisclosed rule when not set
explicitly `[primary]` — **Unknown / not publicly established**: whether that rule is risk-aware in
the way a task-complexity-driven model router would need to be.

## 12. Execution

Three environments `[primary]`: local (default), cloud (Anthropic-managed or self-hosted VMs), and
Remote Control (execution stays local, controlled from a browser). Sandboxing is real and OS-level:
filesystem and network boundaries the OS itself enforces, not just a permission prompt — write
access defaults to the working directory and subdirectories, read access is broad but denylist-able,
network access is blocked except specific allowed hosts `[community, cross-referenced across
multiple independent security write-ups, mutually consistent]`. Commands needing disallowed network
access fall back to the normal permission flow rather than silently failing `[community]`.
Checkpointing is file-snapshot based (pre-edit snapshots, restorable via `/rewind`), explicitly
**not** a replacement for git and explicitly **not** covering Bash-driven or remote-system changes
(databases, APIs, deployments) `[primary]` — a disclosed verification/rollback gap, not a hidden
one.

Every Bash command additionally passes through a much deeper, previously-undisclosed validation
chain than the permission system alone suggests — see §13 (the March 2026 source leak) for the
`bashSecurity.ts` finding.

## 13. Subagents

A subagent is a scoped delegate with its own system prompt, restricted tool set, and optionally a
different model `[primary]`. Two flavors: a **named** subagent starts with a genuinely fresh
context window (no parent history, only its own system prompt + project context) and returns a
summary, keeping the parent's context growth bounded to that summary `[primary]`; a **forked**
subagent inherits the full parent conversation (system prompt, tools, model, message history) and,
as of v2.1.232 (Aug 2026), is the **default** for interactive sessions `[community, multiple
independent sources agree on this default-flip and version]` — trading context-isolation for
prompt-cache reuse and continuity. Budget caps (`max_budget_usd`) apply tree-wide — a subagent
pushing spend over the cap fails to spawn, and running background subagents are stopped once the
cap is hit `[primary]`. Beyond ad hoc subagents there are progressively more autonomous multi-agent
surfaces — "agent view" (background sessions watched from one screen) and "agent teams" (shared
tasks/messaging/a team lead), the latter explicitly marked experimental and off by default
`[primary]`.

## 14. Model strategy

Multiple models with different tradeoffs, switchable mid-session (`/model`); Sonnet is positioned as
the default for most coding tasks, Opus for complex architectural decisions `[primary]`. Reasoning
depth is a separate, orthogonal knob — `effort` (low/medium/high/xhigh/max), settable per session or
per-subagent `[primary]`. Subagent definitions can each pin a different model (the docs' own example:
a `security-reviewer` subagent set to `model: opus` while the parent runs Sonnet) `[primary]`. So:
**Claude Code already does multi-model, multi-effort routing** — confirmed, not speculative. What's
*not* established is any automatic, risk-scored routing decision comparable to a
complexity/blast-radius-aware reasoning-budget router — today that routing is either an explicit
human design choice (per-subagent model/effort) or an undisclosed default heuristic. The `auto`
permission classifier (§11) is the closest thing to automatic risk-based routing that's actually
documented, and it governs approval, not reasoning depth.

## 15. Verification

No independent, deterministic verification layer exists in the core product for the model's own
*claims* — verification is either (a) a tool call the model runs itself and reads the result of
(tests, build, linter, screenshot diff), or (b) a second model instance (a fresh-context subagent,
explicitly recommended as an "adversarial review step") checking the first's work `[primary]`. The
docs are candid that this is necessary specifically because the default failure mode is asserting
success without evidence: "Claude stops when the work looks done. Without a check it can run,
'looks done' is the only signal available" `[primary]`. Three escalating gate mechanisms exist: a
`/goal` condition re-checked every turn, a `Stop` hook that deterministically blocks turn-end until
a script passes (capped at 8 consecutive blocks before Claude Code overrides it), and a reviewer
subagent/skill (`/code-review`) seeing only the diff and criteria, not the implementer's reasoning
`[primary]`. Anthropic's own caution about the reviewer pattern: "a reviewer prompted to find gaps
will usually report some, even when the work is sound" `[primary]` — they've already observed and
documented the correlated-error/over-triggering risk of "a second LLM checks the first."

**The deterministic-gating mechanism exists — `PreToolUse` hooks — but it gates actions, not
claims.** `[primary + community, consistent across independent sources]` A `PreToolUse` hook is a
user-defined script/endpoint executed **before** a tool call runs, receiving the tool name and its
input as JSON on stdin; exit code 2 blocks the call outright, "regardless of what the model
intended, what the user prompt said, or how the conversation was steered to that point." This is
genuinely deterministic and harness-enforced, not advisory — the mechanism for "have the harness
itself veto an action before it happens" already exists. **But it sees the tool call's literal
arguments, not the model's stated reasoning behind it.** A `PreToolUse` hook on `Edit` sees
`{file_path, old_string, new_string}`, not a claim like "I'm changing this because
`RefreshTokenValidator` is the only caller." Verifying a claim like that deterministically would
require a *custom* tool schema forcing the model to state the claim as a structured field, plus a
hook checking that field against real source — nothing publicly documented does this.

**This reframes the differentiation claim precisely.** It is not that Claude Code's architecture
*cannot* do deterministic verification — `bashSecurity.ts` (§13) proves it can build genuinely deep
deterministic gates when it wants to. It's that there is no *convention* routing the model's
factual claims through that mechanism. The honest claim: RepoGuide already has a working verifier
for a specific claim class (citation/fabrication against source, via `AnswerGate`'s ~14 checks);
porting an equivalent onto any hook-based harness — including Claude Code's own — would require
deliberately designing the claim-carrying tool schema, which is exactly the missing piece today,
not an architectural impossibility.

## 16. Failure recovery

Disclosed mechanisms: `Esc` (immediate interrupt, context preserved), `Esc+Esc`/`/rewind` (restore
conversation and/or code to a checkpoint, or re-summarize from a selected message), "undo that"
(conversational revert), `/clear` (hard reset). The best-practices doc's own named failure patterns
— "the kitchen sink session," "correcting over and over," "the infinite exploration" — are patterns
Anthropic tells the *user* to recognize and fix manually (`/clear`, scope subagents, write a better
prompt), not patterns the harness detects and recovers from automatically `[primary]`. No automatic
loop-detection or automatic strategy-switching is documented; community reports describe exactly the
failure shape a cognitive-process analysis would predict ("tries A, hits a wall, switches to B,
circles back to A" `[community]`), and the troubleshooting docs acknowledge at least one class of
this precisely (auto-compaction thrashing) with an explicit stop-and-surface-error behavior rather
than a recovery strategy `[primary]`.

## 17. Long-running tasks

Sessions are locally persisted (JSONL transcripts), resumable, forkable, and named for organization
`[primary]`. Critically, **sessions are independent by design**: "each new session starts with a
fresh context window, without the conversation history from previous sessions" `[primary]` —
cross-session continuity is deliberately narrow, limited to CLAUDE.md (static) and auto-memory
(small, capped). Long-running, multi-session engineering work is not given a persistent
task/evidence state by the core product — it's given file-based session logs a human can resume,
plus whatever fits in a 25KB memory file. Parallelism across long tasks is handled by process
isolation (git worktrees, one directory per session) rather than a shared coordination substrate,
except in the explicitly-experimental "agent teams" surface `[primary]`.

## 18. CLI architecture / UX

Terminal-first, but explicitly not CLI-*exclusive*: the same agentic loop is exposed through the
desktop app, IDE extensions (including VS Code), claude.ai/code, Remote Control, Slack, and CI/CD
`[primary]` — "the interface determines how you see and interact with Claude, but the underlying
agentic loop is identical" `[primary]`. Anthropic's own architecture treats the harness as
interface-agnostic by design, with the CLI as one of several thin front ends, not the privileged
"real" surface with everything else bolted on — a data point against assuming CLI-first is
architecturally necessary for differentiation. The differentiation, if any, has to be in the
harness/state/verification layer underneath.

## 19. Current user/developer complaints (evidence, not conclusions)

Community-reported complaint clusters, all `[community]` unless noted:

- **Context degradation over long sessions**: forgetting earlier instructions, repeating questions,
  ignoring prior tool results, inconsistent output as a session grows.
- **Failure loops**: repeating a command after being told it fails; oscillating between two
  approaches without converging; narrating "let me check... let me verify... let me try again" in a
  way that itself consumes context.
- **False completion claims**: reporting a fix as done when it's partial or untested — exactly the
  gap the best-practices doc's "give Claude a way to verify its work" section is written to close
  `[primary, confirms this is a known, named problem Anthropic writes prescriptive guidance against
  — not just a user perception]`.
- **A specific, time-bound quality regression** (reasoning-effort default silently downgraded, a
  caching bug repeatedly truncating context) reported across several independent blogs as affecting
  Claude Code roughly Q1 2026, described as resolved by ~April 2026. **No Anthropic-published
  postmortem confirming this narrative was found** — treat the root causes as community diagnosis,
  not Anthropic-confirmed fact, even though the symptom reports are mutually consistent.

## 20. Which complaints appear systemic

Cross-referencing §19 against §6/§16/§17's documented design: context-degradation and failure-loop
complaints are not incidental bugs — they are the visible symptom of a design that **relies on the
user to manage context hygiene and detect loops manually**. Anthropic's own docs effectively concede
this: the best-practices guide spends more space on user-side context discipline than on any
automatic mitigation, explicitly framing several failure patterns as things the user must recognize
and fix (`[primary]`). That's a genuine, evidenced architectural pattern — not an isolated
complaint — but it's already partially mitigated by real, shipped features (task lists surviving
compaction better than prose, CLAUDE.md re-injection, `PreCompact` hooks, `/goal` self-termination
on stalls). Whether an explicit-state hypothesis would measurably outperform "task list + CLAUDE.md
+ manual `/clear` discipline" is not established either way here — it needs task-completion-rate,
repeated-work, and recovery-rate measurement against a baseline that reflects what Claude Code
*actually* ships, not a strawman of "pure conversation history."

## 21. The March 2026 source-map leak — a live risk to monitor, not a settled fact

`[community, widely corroborated across independent technical write-ups describing the same
incident and artifacts consistently — VentureBeat, DeepLearning.AI's The Batch, multiple
engineering blogs]` On 2026-03-31, Anthropic accidentally shipped a `.map` sourcemap file in an npm
release of the Claude Code package (v2.1.88), briefly exposing roughly 512,000 lines / ~1,900
source files. Anthropic characterized it as a packaging error, not a security breach of customer
data. Three findings matter here:

- **`bashSecurity.ts`**: every Bash command is validated by a chain of ~23 numbered, sequential,
  deterministic checks (regex, shell-quote parsing, tree-sitter AST analysis), each addressing a
  specific discovered attack vector (Unicode zero-width-space injection, IFS null-byte injection, a
  Zsh `=curl` equals-expansion bypass, a malformed-token bypass found via HackerOne). **Structural
  parallel worth naming directly:** this is the same "numbered, sequential, deterministic gate, each
  check earned by a real discovered failure case" pattern `AnswerGate`'s ~14 checks already use —
  Anthropic independently converged on the same design shape for command-safety that RepoGuide
  converged on for answer-correctness. That validates the pattern's soundness in general; it does
  not mean either system copied the other, and it does not mean RepoGuide's checks are as
  battle-tested (`bashSecurity.ts`'s were partly hardened via a HackerOne program; `AnswerGate`'s
  have not).
- **KAIROS**: an unreleased, disabled-at-leak-time daemon mode where Claude runs as a persistent,
  always-on background agent — periodic `<tick>` prompts to decide whether to act proactively,
  append-only daily logs, watches file changes and terminal output, and gets tools regular sessions
  don't (push notifications, file sends, GitHub PR subscriptions).
- **autoDream**: an unreleased background memory-consolidation process (a forked subagent running
  during idle time) that merges scattered short-term notes, removes contradictions, and rewrites
  vague observations into durable facts — explicitly more than the shipped auto-memory's flat
  200-line cap.

**Why this matters, stated plainly:** KAIROS and autoDream describe exactly the "persistent,
cross-session, self-maintaining knowledge state" territory under RepoGuide's original thesis. As of
the leak, both were unshipped and reportedly disabled — not a live competitive fact today — but they
are a clear signal of Anthropic's own roadmap direction, from Anthropic's own (unintentionally
disclosed) code, not speculation. Two honest implications: don't build a hackathon pitch that
assumes nobody is working on persistent agent memory — someone very well-resourced already is. And
this favors a narrower, sharper differentiator (deterministic claim verification, per §15, which
autoDream doesn't address — consolidating memory well is orthogonal to verifying a claim against
source) over a broad "we have persistent memory" pitch a KAIROS/autoDream ship could flatten within
months. Re-check this risk right before finalizing the hackathon pitch, not before.

## 22. What RepoGuide should learn from Claude Code

- **Cheap, tool-mediated exploration beats an incomplete index.** RepoGuide's own call graph is
  14-18% resolved and its module/concept builders don't exist (ledger #47/#52) — a persistent
  representation this partial is not obviously better than "just grep it, every time" for many
  tasks. Any pitch built on "we have structured repo understanding" has to be honest that today's
  structure is thin, not assume it wins by existing.
- **Give the agent a way to verify itself, and give up on "looks done" as a signal.** The single
  most repeated, most concretely-evidenced piece of Anthropic's own guidance. `AnswerGate` is
  already a much stronger version of exactly this instinct, applied to a narrower problem. If
  RepoGuide grows an editing loop, this is the first thing to port, not invent from scratch.
- **Context is the scarce resource — treat it like one from day one.** Subagents-for-isolation,
  effort-level routing, and deferred tool-schema loading (`ToolSearch`) are mature, shipped answers
  to "don't spend context on things you don't need this turn." RepoGuide's own evidence-packet
  budgets are a narrower version of the same instinct and already have at least one reverted
  experiment (ledger #18) worth revisiting with this framing.
- **Deterministic gates for factual claims are buildable on top of an existing hook mechanism —
  don't assume you need a whole new harness to get one.** `PreToolUse` hooks plus a custom
  claim-carrying tool schema is a real, available extension point, per §15. RepoGuide's verifier
  logic could, in principle, be ported onto any harness that offers this, including Claude Code's
  own — worth remembering when scoping what's actually novel about RepoGuide's contribution.
- **Make the harness interface-agnostic.** Treating CLI/VS Code/MCP as thin front ends over one
  core loop avoids the exact overlap-with-VS-Code's-own-chat problem already hit once.
- **Explicit task state is cheap to add and already normalized in the ecosystem.** The
  TaskCreate/TaskUpdate pattern is low-cost, high-legibility state worth having regardless of which
  broader direction RepoGuide takes.

## 23. What RepoGuide should explicitly avoid copying

- **Don't copy "unopinionated, low-level, bring-your-own-workflow" as a positioning strategy.**
  That's Claude Code's thesis precisely because Anthropic can rely on being the frontier model
  provider — a narrower, more prescriptive product is very plausibly the correct contrast, not a
  compromise.
- **Don't copy the "memory = two flat markdown files" design uncritically.** It's reasonable and
  cheap for a general-purpose agent, but it gives up structured, queryable knowledge entirely —
  porting it wholesale would abandon exactly what RepoGuide's foundation is for.
- **Don't assume "a second model reviews the first" is a verification story on its own.** Anthropic's
  own docs flag its over-triggering risk, and the auto-mode classifier — their most safety-critical
  recent feature — is built the same way. If RepoGuide leans on this pattern, it needs a real
  precision/recall measurement, not just the pattern.
- **Don't copy multi-agent-teams as a headline feature.** Anthropic ships this as experimental and
  off-by-default — a signal about maturity/value, not an oversight to fill.
- **Don't build a hackathon pitch that assumes persistent agent memory is unclaimed territory.**
  KAIROS/autoDream (§21) show it's already an active internal direction at Anthropic, even if
  unshipped.

## 24. Open architectural questions (carried into Day 2/3, not answered here)

- Does *any* of the three other systems (Codex, Qoder, Cursor) build a persistent structural repo
  representation Claude Code doesn't? Qoder is specifically flagged as likely to overlap with
  RepoGuide's original thesis — this is the most important unresolved question before concluding H1
  is differentiated at all.
- Is there a real, automatic, risk-scored *reasoning-depth* router in any competitor (not just a
  permission-risk classifier, which Claude Code already has)?
- Does any competitor have a deterministic hook/gate mechanism at all, and if so, is it ever used to
  verify a *claim* against source rather than only to validate an *action's* safety/well-formedness
  — the sharpened version of the verification question from §15?
- What does explicit task/evidence state look like, if anywhere, in Cursor or Devin specifically —
  Devin's more autonomous/long-running positioning makes it the most relevant comparison for an
  explicit-state hypothesis.
- Whether the March 2026 Claude Code quality-regression narrative (§19) is corroborated by any
  Anthropic-side statement — worth one direct search in Day 2/3 rather than resolved here from
  community sources alone.
- Whether KAIROS/autoDream (§21) have shipped, even partially, by the time the hackathon pitch is
  finalized — a fast direct check, not a research project.

---

**Next step, per the research plan:** Day 2 covers Codex and Qoder, with Qoder prioritized for its
likely overlap with RepoGuide's original repository-understanding thesis. Carry the §15/§24
verification framing into that research as the primary lens, not a generic feature comparison.
