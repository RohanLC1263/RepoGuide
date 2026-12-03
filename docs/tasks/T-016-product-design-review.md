# T-016: Independent product review of the RepoGuide design (before building)

- **Phase:** Redesign gate between design (T-011) and build
- **Goal metric:** a severity-ranked list of problems in the design, judged as a **product** that real developers must choose, trust, adopt and keep using, and that one part-time developer must build and maintain. Every finding has evidence, a severity, and a concrete proposed fix. The owner decides what to change before building.
- **Recommended model:** Opus, in a **fresh session** with no memory of writing the design. You did not write this design; review it as an outside product and engineering lead would.
- **Read-only for the product:** no changes under `src/`, tests, fixtures, eslint or `eval_data/`. Do not edit the ADRs, the requirements or the design documents; propose changes in the review. No model runs. Web research is allowed where a finding needs outside evidence (competitors, platform rules, licences, market).

## What to review
- `docs/design/REQUIREMENTS.md` (positioning in section 0, goal, targets T1 to T9, constraints, Q1 to Q11, use cases U2 and U4 first, U1 and U3 on hold, section 5b, principles, risks, decision record).
- `docs/adr/README.md` (including the owner decisions of 2026-12-03) and ADR-001 to ADR-012, including their 2026-12-03 addenda.
- `docs/design/FIRST_RELEASE_DESIGN.md` (walkthroughs, scope, architecture, UX, 28 acceptance criteria, 25-step build plan) and `docs/design/FREEZE_AMENDMENT_DRAFT.md`.
- The evidence behind them: `docs/design/research/` (problem research, synthesis, gap matrix, RQ briefs), `docs/ARCHITECTURE_AS_BUILT.md`, `STATUS.md`, `docs/ISSUE_LEDGER.md`.
- The code where a design claim depends on it (cite `file:line`).

## Rules
- Be direct and specific. Praise only where it changes a decision. Do not soften findings; do not invent problems to look thorough.
- Every finding: what is wrong, where (document and section, or `file:line`), why it matters to users or to the project, evidence (with a label: [source], [ledger], [research], [web: link + strength], or "reasoning only"), severity, and a proposed fix with rough effort.
- Severity: **Blocker** (building on it would waste the work or ship something harmful or misleading), **Major** (materially hurts adoption, trust, cost or feasibility), **Minor**, **Note**.
- Explicit paths for git add; never `git add -A`; never push; check for a stale `.git/index.lock`; `git --no-optional-locks` for read-only git.

## The review lenses (cover every one)
1. **The user and the value.** Is the target user clear? Is the problem worth solving for them now (use the problem research honestly, including its weak spots)? Would a developer who already uses Copilot, Cursor or Claude Code install RepoGuide, and why exactly? Is the positioning "Know what your AI changed, in plain words, with every claim checked against your code" believable, testable and defensible, and is "every claim checked" safe to say given its actual definition?
2. **First five minutes.** Walk through install, first index, first briefing and first question as a new user on a typical 50k-line TS or Python repo on the owner's laptop (8 GB VRAM, 16 GB RAM). Where would they get confused, wait, or give up? Is anything required that a normal developer will not have (Ollama, models, keys, a build)? What does the empty or failing state look like?
3. **Daily use and retention.** Which feature brings people back every day? How often is the briefing useful in practice? What happens when answers are "not checked" or "cannot determine" often: does honesty make the product feel useless?
4. **Scope and sequencing.** Is the first release the smallest thing that proves the positioning? What should be cut, and what is missing that users will expect? Is the 25-step build plan realistic for one part-time developer (give your own estimate per step and in total)? Which steps are the riskiest, and are they early enough to fail fast?
5. **Architecture soundness.** Internal consistency between requirements, ADRs, the design and the freeze amendment (list every contradiction). Hidden coupling, single points of failure, components that are harder than the design admits (the sentence checker, routing, the change briefing, the provider layer, area-first indexing). Does every requirement trace to a design element and an acceptance criterion (find the gaps)? Are the 28 conditional decisions well formed (threshold, measurement, fallback), and is any decision conditional that should simply be made?
6. **Trust, privacy, security, legal.** Cloud opt-in and disclosure; key storage; what is logged or kept on disk; prompt-injection risk from repository content reaching a model or another assistant through MCP; licences of every proposed dependency (SCIP indexers, rerankers, embedders, MiniCheck, MCP SDK, any model weights) for a product that may be distributed or sold; provider terms; AI-attribution formats (Agent Trace, git-ai) still being drafts.
7. **Quality and evaluation.** Do the acceptance criteria actually prove the positioning? Is the benchmark plan valid (sample sizes, sealed sets, an AI second grader, the clueless-log questions)? What would a sceptical reviewer of the published accuracy page attack?
8. **Distribution and business.** How will developers find it (VS Code Marketplace and Open VSX, MCP registries, GitHub)? Any marketplace or platform rule that affects the design (for example extensions that download models, call local servers or send code to cloud providers)? A plausible pricing or open-source model, and what it implies for the design (for example licences, a free tier, team features). Keep this section short and practical.
9. **Pre-mortem.** It is twelve months after launch and RepoGuide failed. Write the five most likely reasons, each traced to something in the current design or plan, and what would prevent it now.
10. **Competitor response.** Which of the three signature features (checked change briefing, sentence-level checked answers with honest abstention, fact-checker for other assistants) could GitHub, Cursor or Anthropic ship in a few months, and what stays defensible?

## Output
`docs/design/PRODUCT_DESIGN_REVIEW.md`:
1. **Verdict in plain language** (one page): build as designed, build after specific changes, or rethink part of it; the five changes that matter most.
2. **Findings table** sorted by severity (ID, lens, finding, where, severity, fix, effort).
3. Sections per lens with the detail and evidence.
4. **Required changes before building** (all Blockers and the Majors you recommend), each written so the owner can accept or reject it in one line.
5. **A revised first-release scope and build order**, if you recommend one, shown as a diff against the current plan.
6. **Questions for the owner**, at most ten, plain language.

## Definition of Done
- The review file above; no absolute local paths or usernames.
- Report `docs/tasks/T-016-product-design-review.report.md` per CLAUDE.md "Task workflow".
- `docs/BUILD_LOG.md` line. Also commit any uncommitted docs already in the working tree under `docs/` and `STATUS.md` (Cowork updates since T-011: ADR addenda, owner decisions, requirements, task files), listing them in the report.
- Confirm `git diff --stat` is empty for `src/`, tests, fixtures, eslint, `eval_data/`.
- Commits with explicit paths: first the pending Cowork docs (`docs: owner decisions and ADR addenda after T-011`), then `docs: T-016 product design review`. Then `git status --short`.
