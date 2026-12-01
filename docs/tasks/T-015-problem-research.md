# T-015: Research the problem statement (comprehension debt) before reshaping the product

- **Phase:** Redesign (problem validation, before the ADRs)
- **Goal metric:** a sourced answer to four questions: (1) is "AI writes code faster than developers can understand it" a real, measured and growing problem; (2) exactly what developers fail to explain or understand, and when; (3) who already tries to solve it and how well; (4) where RepoGuide can be clearly better. Plus the tools to validate demand with real developers.
- **Recommended model:** Opus
- **Read-only for the product:** no changes under `src/`, tests, fixtures, eslint or `eval_data/`. No model runs. Web research only.

## The problem statement to test (from the owner's own experience)
"AI tools let me ship code much faster than I can understand it. When my boss or a colleague asks me to explain the code in detail, often in a meeting, I can't, and finding out takes too long. Developers need a tool that keeps them understanding the code AI writes, and explains it in simple language without losing the important technical terms." Proposed positioning: "RepoGuide keeps you understanding your code, even when AI wrote it." Treat this as a hypothesis to test, not a fact: look for evidence against it as hard as evidence for it.

## Rules
- Every claim gets a link and an evidence-strength label: **peer-reviewed or preprint study** (give n and method), **large survey** (give who ran it and n), **official product docs**, **practitioner write-up**, **marketing or SEO, unverified**. Recommendations must not rest on the last two.
- **Verify statistics at their primary source.** Secondary posts already cite, for example, a 2026 controlled study where agent users understood their own code less, and an Anthropic study with a drop in comprehension-quiz scores. Find the original papers or posts, check the exact numbers, sample sizes and conditions, and report any mismatch with how they are quoted.
- Competitor claims: use the vendors' own docs and changelogs where possible, note dates, and do not state a product cannot do something unless its docs show the limit; say "not found in docs" instead.
- Summarise in your own words; no long quotations. Do not sign up for products or send any code anywhere.
- Explicit paths for git add; never `git add -A`; never push; check for a stale `.git/index.lock`; `git --no-optional-locks` for read-only git.

## Part 1: is the problem real?
1. The term and its history: "comprehension debt", "cognitive debt", "intent debt" and related ideas; who coined and popularised them.
2. Evidence of the effect: controlled studies, field studies and large developer surveys (for example the yearly Stack Overflow developer survey, GitHub, JetBrains, DORA and similar) on AI-assisted coding and understanding, trust, review burden, onboarding and maintenance. Effect sizes, populations, limits.
3. Evidence **against** or nuance: studies where AI use did not reduce understanding, or where the cost is small or temporary; conditions that change the outcome.
4. Trend: is the share of AI-written code and agent use growing (with sources), so the problem grows with it?
Verdict: how strong the evidence is that this is a real, important and growing problem, in plain words.

## Part 2: what exactly do developers fail to understand?
1. What questions developers ask when understanding unfamiliar or AI-written code: research on developer information needs and program comprehension (classic and recent), and on code-review questions with AI changes.
2. The moments it hurts: code review, meetings and stand-ups, incidents and on-call, onboarding, handover, interviews, audits. Which are most frequent and most costly, with sources.
3. Map these needs onto RepoGuide's question classes Q1 to Q10 and use cases U1 to U3 in `docs/design/REQUIREMENTS.md`, and list any important need the taxonomy misses.
4. What "explaining clearly" means to the people asking (managers, reviewers, teammates): research on explanation quality, plain language for technical audiences, and the cost of losing key terms.

## Part 3: who already addresses it?
Build a landscape table: AI coding assistants (GitHub Copilot, Cursor, Claude Code, Windsurf, Gemini Code Assist, JetBrains AI and others), codebase understanding and search tools (Sourcegraph, Sourcebot, DeepWiki, Greptile, Swimm, CodeSee or successors, Graphify, repo-wiki tools), change and PR explanation tools (PR summarisers, AI code review), and comprehension-specific ideas (for example a "quiz gate" before accepting AI code). For each: what it does for understanding, explanation of changes, verification of its own claims, plain-language output, local or cloud, price model, date checked, source. Then a gap matrix against RepoGuide's three candidate signature features: (a) "what did the AI just do?" plain-language change briefings with checked claims, including uncommitted work; (b) sentence-level checked answers with honest "cannot determine"; (c) acting as a fact-checker and precise-facts provider for other AI assistants through MCP. Mark each cell: done well, partly, not found.

## Part 4: where RepoGuide can stand out
1. A sharpened problem statement (one paragraph) and the positioning line, revised if the evidence suggests a better one.
2. Two or three user personas, with the moment each needs RepoGuide, grounded in Part 2 sources (the owner's own case is one).
3. The differentiation: what RepoGuide can do that the landscape does not, how defensible it is (what a large competitor could copy quickly), and what proof users would need to believe it (for example published accuracy).
4. Risks to the thesis: reasons developers might not want this (for example "I'll just ask my assistant to explain"), and how RepoGuide would answer each.
5. Implications for `docs/design/REQUIREMENTS.md` and the first release: what to add, drop or reorder. Proposals only; do not edit the requirements.

## Part 5: validate with real people (prepare, do not run)
1. `docs/design/research/INTERVIEW_GUIDE.md`: a 20-minute interview script for 5 developers who use AI coding tools, built to avoid leading questions (ask about past behaviour, not opinions about RepoGuide). Include what to record and how to judge whether the problem is strong.
2. `docs/design/research/CLUELESS_LOG_TEMPLATE.md`: a one-line-per-event log for the owner: date, the question, who asked, context (meeting, review, debugging, incident), whether the code was AI-written, how long finding out took, what would have helped. Explain how entries become benchmark questions later (with ground truth written from the code).

## Output and Definition of Done
- `docs/design/research/PROBLEM_RESEARCH.md` (plain-language summary first, then Parts 1 to 4, sources at the end), `INTERVIEW_GUIDE.md`, `CLUELESS_LOG_TEMPLATE.md`. No absolute local paths or usernames.
- Report `docs/tasks/T-015-problem-research.report.md` per CLAUDE.md "Task workflow" (deviations, Definition of Done item by item, commits, what is left uncommitted).
- `docs/BUILD_LOG.md` line. Also commit any uncommitted docs already in the working tree under `docs/` and `STATUS.md` (task-system and design updates made in Cowork), listing them in the report.
- Confirm `git diff --stat` is empty for `src/`, tests, fixtures, eslint, `eval_data/`.
- One commit with explicit paths: `docs: T-015 problem statement research`. Then `git status --short`.
