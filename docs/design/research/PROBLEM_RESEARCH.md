# Problem research: comprehension debt and where RepoGuide fits

**Task:** T-015. **Date:** 2026-12-01 (all web sources checked on this date unless a different date is given). **Status:** research only; no product change. Proposals for `docs/design/REQUIREMENTS.md` are in Part 4.5 and are not applied.

**Hypothesis tested (the owner's own experience):** "AI tools let me ship code much faster than I can understand it. When my boss or a colleague asks me to explain the code, often in a meeting, I can't, and finding out takes too long." Proposed positioning: "RepoGuide keeps you understanding your code, even when AI wrote it."

**Evidence labels used below:**
- **[study n=…]** peer-reviewed paper or preprint, with sample size and method.
- **[survey: who, n]** large developer survey; vendor-run surveys are marked *vendor*.
- **[docs]** official product documentation or changelog.
- **[pract]** practitioner write-up.
- **[mkt]** marketing, SEO or unverified secondary coverage.

No recommendation below rests on [pract] or [mkt] alone. Numbers marked "from summary" were read in a search or fetch summary of the source, not in the full text.

---

## Plain-language summary

**Is the problem real?** Yes, but the evidence is narrower than the headlines suggest.
- Three small controlled studies (35 to 54 people each, mostly students or junior engineers) found that people who let AI write their code understood it less afterwards. The biggest gaps were in debugging and in recalling what their own code does.
- Large surveys show something related but different. Most developers use AI (80 to 90%), most do not fully trust its code, and only about half always check it before committing.
- Review work is growing. AI-heavy teams merge more and larger pull requests, and review time rises with them.
- The share of code written by AI and agents is rising fast. Google says 75% of its new code; GitHub reportedly says agents opened over 40% of pull requests in September 2026.
- So the gap between "code shipped" and "code understood" is real, measured and growing.

**What is not measured:** the owner's exact moment, being asked to explain code in a meeting and not being able to. No study or survey found here measures it directly. It is plausible, and it matches "I can't recall what my own code does" in the studies, but it is still unproven. The interview guide and the "clueless log" (Part 5) exist to test it.

**Evidence against:**
- The effect depends on how people use AI. In the same studies, people who asked AI to explain concepts, rather than to write code, kept their understanding. Students also reported AI helping them understand.
- AI explanations can help. They can also mislead, and novices often cannot follow them.
- A tool that explains code for you could make the problem worse if people stop engaging. Design matters.

**Who already helps:**
- Every major assistant can explain code or a diff when asked.
- Several products summarise pull requests: Copilot, CodeRabbit, Gemini Code Assist, Cursor Bugbot and Greptile.
- Copilot can review uncommitted changes in VS Code.
- Wiki and map tools exist: DeepWiki, Codemaps, Sourcebot's Ask and Sourcegraph's Deep Search. They answer questions with links to the code.
- "Quiz gates" that test the author before merging also exist.
- **Not found in any product's documentation:**
  - plain-language change briefings whose sentences are each checked against the code;
  - answers that say "cannot determine" sentence by sentence;
  - a local tool that acts as a fact-checker for other assistants.
- Copilot's own docs tell users to review its summaries manually because they can be inaccurate.

**Where RepoGuide can stand out:**
- A "what did the AI just change?" briefing. It would work locally, include uncommitted work, use plain words that keep the key names, check every claim against the code, and say plainly what it could not check.
- The same checked facts, offered to the developer's own assistant through MCP, so RepoGuide becomes the assistant's fact source rather than its rival.
- The main risk is that a big vendor adds "checked" summaries. The defence is local-first operation plus published accuracy numbers, and both still have to be earned.

**Suggested positioning:** "Know what your AI changed, in plain words, with every claim checked against your code." The owner's line works as a tagline; the checked-claims part is the proof that makes it different.

---

## Part 1: Is the problem real?

### 1.1 The terms and their history

| Term | Who | What it means | Label |
|---|---|---|---|
| **Comprehension debt** | Coined, as far as found, by **Jason Gorman** (Codemanship blog, 30 Sept 2025): teams producing code faster than they can understand it. Popularised in 2026 by **Addy Osmani** (blog; O'Reilly Radar, April 2026). One site credits Arvid Kahl; not corroborated. | The gap between code that exists and code someone on the team understands; it is "paid" later in debugging, change and incidents. | [pract] |
| **Cognitive debt** and **intent debt** | **Margaret-Anne Storey**, "Triple Debt Model" (arXiv 2603.22106, Mar 2026), alongside technical debt. Osmani's blog "The Intent Debt" expands on intent debt. | Cognitive debt: shared understanding across a team erodes. Intent debt: the rationale that people and AI agents need is never written down. | [study, conceptual paper, no n]; Osmani [pract] |
| **Cognitive offloading / "Your Brain on ChatGPT"** | Kosmyna et al. (MIT Media Lab), arXiv 2506.08872 | People who wrote essays with an LLM showed lower brain connectivity (EEG) and struggled to quote their own work. | [study n=54 in sessions 1-3, 18 in session 4; EEG plus essays; preprint; not about code] |
| **Grey-literature synthesis** | Tavantzis, …, Storey et al., arXiv 2610.37888 (under review) | Cognitive debt builds up behind passing tests. Practices that help: written design rationale, review-sized changes, comprehension gates, knowledge sharing. | [study: review of 76 grey-literature sources; preprint] |

**Mismatch found:** secondary posts often say "83% of ChatGPT users couldn't quote their own essay". The paper's abstract says only that LLM users "struggled to accurately quote their own work". The 83% figure was not verified at the primary source in this task. Some posts also say 60 participants; the abstract's analysed numbers are 54 and 18.

### 1.2 Evidence of the effect

#### Controlled studies (closest to the hypothesis)

**Anthropic, "How AI assistance impacts the formation of coding skills"** (blog 29 Jan 2026; paper Shen and Tamkin, arXiv 2601.20245). [study n=52, RCT, mostly junior engineers]
- **Design:** participants learned an unfamiliar library (Trio) in a 35-minute task, with or without AI. They then took a 25-minute quiz without AI.
- **Quiz scores:** 50% with AI versus 67% without (Cohen's d = 0.738, p = 0.01).
- **Speed:** the AI group was about 2 minutes faster, which was not significant (p = 0.391).
- **Largest gap:** debugging questions.
- **Who did well with AI:** people who asked it conceptual questions or asked it to explain.
- **Limits:** small sample; immediate test only; a chat assistant, not an agent.
- **Mismatches:**
  1. "17% lower" is 17 *percentage points*, about 25% in relative terms; it is often repeated as if it were relative.
  2. A figure caption on the same page gives about 65% for the non-AI group.
  3. arXiv v3 (23 Nov 2026) is marked "corrected numerical issues", and the blog's numbers were not re-checked against v3. Cite v3's numbers, not the blog's, when publishing.

**Balepur et al., "(Im)Paired Programming"** (arXiv 2607.26375, Jul 2026, in progress). [study n=54 analysed of 59 recruited; between-subjects; CS students]
- **Design:** participants built a tic-tac-toe website, then extended it. The agent group used Aider with GPT-4.1; the other group used a chat assistant.
- **Comprehension:** agents harmed it (p < 0.002, d > 0.80).
- **Recall:** agent users identified their own code less well (0.593 vs 0.960, from summary of the paper's table).
- **Self-rated understanding:** 3.3 vs 4.2 on "I understand how my code works".
- **Speed:** the agent group was faster and more accurate on the first task, but the advantage did not carry over to the extension task.
- **Auto-accept:** auto-accepting edits scored lower than accepting each edit (0.615 vs 0.777).
- **Limits:** students; exploratory; a single small app.
- **Relevance:** this is the study secondary posts describe as "agent users understood their own code less". The direction of the claim matches; the population is students, which posts often omit.

**Oertel, Klünder and Hebig** (arXiv 2611.24216, Nov 2026). [study n=35; crossover; students, academics and developers]
- Participants understood code they had written themselves 20% faster, and found 11% more mutations in it, than in generated code.
- 36% reported understanding their own code better.
- High reliance with low engagement went with significantly less comprehension.
- The abstract gives no test statistics.

**Ahmad** (arXiv 2604.13277, EASE 2026 companion). [study: 621 diary entries from 207 students; qualitative]
- Four comprehension-debt patterns: black-box acceptance, context mismatch, dependency atrophy and verification bypass.
- One mitigating pattern: GenAI used as a comprehension scaffold.

#### Speed versus perception (context, not comprehension)

**METR RCT** (10 Jul 2025; arXiv 2507.09089). [study n=16 experienced open-source developers, 246 issues]
- Developers were 19% slower with early-2025 tools.
- They had expected to be 24% faster, and afterwards believed they had been 20% faster.
- **Update, 24 Feb 2026:** developers are likely faster now. But selection effects (developers refusing to work without AI) made METR's new estimate unreliable, and METR changed the study design.
- **Mismatch:** an "18% speedup" circulates in secondary coverage; it was not found in METR's own post.
- **Relevance:** developers misjudge AI's effect on their own work. The same could hold for how well they think they understand AI-written code.

#### Surveys (trust, verification, review)

**Stack Overflow Developer Survey 2025.** [survey: Stack Overflow, about 49,000 respondents per its survey pages, n not re-checked in this task]
- 84% use or plan to use AI tools; about 80% use them.
- 46% distrust AI accuracy, up from 31%; 33% trust it, and 3% highly.
- Favourability fell from 72% to 60%.
- About 61% say fully understanding their code matters to them.
- 75% would ask a person when they don't trust an AI answer.

**DORA 2025** (Google). [survey: Google DORA, about 5,000 respondents]
- 90% use AI.
- More than 80% report productivity gains.
- 24% trust AI output a great deal or a lot; 30% a little or not at all.
- AI amplifies a team's existing strengths and weaknesses.

**JetBrains State of Developer Ecosystem 2025.** [survey: JetBrains, n = 24,534]
- 85% regularly use AI; 62% use a coding assistant or agent.
- Later 2026 JetBrains research posts report 90% using AI and heavy weekly agent use (68% daily). Those later figures are [survey: JetBrains, n not checked].

**Sonar State of Code** (Jan 2026). [survey: Sonar, vendor, more than 1,100 developers]
- 96% don't fully trust AI code to be correct, yet only 48% always check it before committing.
- AI wrote 42% of committed code.
- 38% say AI code is harder to review; 27% say it is easier.
- Sonar's 2027 report (fielded Sept 2026): 94% don't fully trust it; 39% always check.
- The Register notes that Sonar sells verification tools.

**Faros AI "AI Productivity Paradox" 2025.** [survey: Faros, vendor telemetry, about 10,000 developers]
- High-adoption teams completed 21% more tasks and merged 98% more pull requests.
- Review time rose 91%, pull-request size 154% and bugs 9%.
- **Mismatch:** a 2026 figure of "+441.5% median review time" comes from secondary coverage and was not verified.

**"Plausible Is Not Enough"** (arXiv 2610.21144). [study: survey of 239 practitioners; mixed methods; preprint]
- Reviewers of AI-written pull requests judged passing tests and plausible explanations insufficient.
- They wanted stronger links between the AI code, human verification and who will maintain it.
- **This is the most direct evidence that "an explanation" alone is not what reviewers want; checked evidence is.**

**Undo / Coleman Parkes** (reported Oct 2026). [survey: vendor, 300 senior engineering leaders; from summary]
- 35% of generated code reaches production before the team fully understands it.

**Lightrun 2026.** [survey: vendor; from summary]
- 43% of AI-generated changes need manual debugging in production.

Both vendors sell debugging tools; use these as direction only.

### 1.3 Evidence against, and nuance

- **How AI is used matters more than whether it is used.**
  - In the Anthropic RCT, high scorers used AI for conceptual questions and explanations.
  - Oertel et al. tie the loss to high reliance with low engagement.
  - Balepur et al. find accepting each edit is better than auto-accept.
  - [study, as above]
- **AI can be a comprehension aid.**
  - Ahmad found a "comprehension scaffold" pattern in student diaries. [study]
  - A controlled experiment on generating code documentation found LLM explanations helped participants understand code, but warned they can mislead when they do not fit the reader's needs. [study, arXiv 2408.00686]
- **Explanations often fail novices.** Non-professional programmers could not follow LLM explanations that used terms such as JOIN or recursion. [study, arXiv 2405.10250] A review of 31 studies reports inaccurate or unclear explanations. [study, from summary]
- **The populations are mostly students and juniors.** No controlled comprehension study with experienced professionals on their own production code was found. METR, the strongest study of experienced developers, measured time, not understanding.
- **The cost may shrink for experienced developers who review carefully.** Not tested. This is the main open question for the owner's persona.
- **Selection and novelty effects** (METR's 2026 update) mean field estimates move quickly as tools change.

### 1.4 Trend

- **Google:**
  - about 25% of new code was AI-generated (Oct 2024);
  - about 50% (late 2025);
  - 75% (Pichai, Cloud Next, 22 Apr 2026).
  - These are company self-reports. [pract/mkt: executive statements]
- **Microsoft:** "20-30%" of code (Nadella, Apr 2025). [pract: executive statement]
- **GitHub Octoverse 2025:**
  - 518.7M pull requests merged (+29% year on year);
  - 80% of new developers use Copilot in their first week.
  - [survey: GitHub platform data]
- **GitHub Octoverse 2026 (28 Oct 2026):**
  - agents started about 110M pull requests, over 40% of September 2026's total, up from 17% in March;
  - read in Visual Studio Magazine's coverage, not on github.blog. [mkt until verified on the GitHub blog]
- **Survey adoption rose year on year:** JetBrains 85% → 90%; Stack Overflow 76% → 84% of respondents using or planning to use AI.

### Verdict (Part 1)

- **Real:** yes, with moderate evidence.
  - Three independent controlled studies point the same way, with medium-to-large effects.
  - Their samples are small (35 to 54) and mostly students or juniors.
- **Important:** probably.
  - Large surveys show low trust and incomplete checking.
  - Vendor telemetry shows review load rising.
  - No study yet measures the downstream cost (incidents, time to answer a question) on professional teams.
- **Growing:** yes, with strong evidence that the volume of AI- and agent-written code is rising fast.
- **The owner's specific moment (explaining in a meeting):** not measured anywhere found. It must be validated with Part 5 before RepoGuide is built around it.

---

## Part 2: What exactly do developers fail to understand?

### 2.1 The questions developers ask

- **Classic program-comprehension research.**
  - Sillito, Murphy and De Volder (FSE 2006 / TSE 2008) catalogued 44 question types in four stages: finding focus points, expanding them, understanding a subgraph, and questions over groups of subgraphs. [study, observational; n as given in RQ-13's source, not re-checked here]
  - Ko, DeLine and Venolia (ICSE 2007): awareness of what coworkers changed was among the most sought information, and questions about design and behaviour were the most often deferred. [study, observational field study at Microsoft; cited in RQ-13]
- **Recent evidence with AI.**
  - The largest comprehension gap is on **debugging**: why does it fail, what does this do when… (Anthropic).
  - It is also on **recall of one's own code**: which part did I write and what does it do (Balepur).
  - On AI pull requests, reviewers mostly intervene to give **project-specific guidance**: conventions and context the agent lacked. [study, arXiv 2610.15567, AIDev data]
  - Reviewers want **evidence and accountability**, not plausibility (arXiv 2610.21144).
  - Agent pull-request descriptions vary in style, and the style affects review engagement and merge outcomes. [study, arXiv 2602.17084]
- **Onboarding.**
  - Newcomers need much of the same information, scattered across many sources. [study, about 100 practitioners, arXiv 2404.18677]
  - Experts repeat the same walkthroughs for each new hire. [study, arXiv 2401.09605, from summary]

### 2.2 The moments it hurts

| Moment | Evidence found | Frequency and cost (as far as known) |
|---|---|---|
| **Code review of AI changes** | Faros (+91% review time, +154% PR size) [vendor]; Sonar (38% harder) [vendor]; 239-practitioner survey [study] | Most evidenced moment; daily for many teams |
| **Debugging and incidents / on-call** | Anthropic (debugging gap) [study]; Undo (35% reaches production before understood) [vendor]; Lightrun [vendor]; on-call blogs [pract] | Costly per event; frequency unknown |
| **Onboarding and handover** | Onboarding literature [study]; intent debt (Storey) [study, conceptual] | Costly, periodic |
| **Meetings, stand-ups, "explain this to me"** | **No direct study found.** Indirect: Balepur (cannot recall own code) [study]; Stack Overflow (75% ask a person) [survey] | **Unmeasured; the owner's hypothesis** |
| **Interviews** (explaining one's own portfolio or take-home code) | No study found | Unknown |
| **Audits and compliance** ("what does this code do with data") | No study found in this task | Unknown |

**Reading:** the best-evidenced moments are review and debugging. The meeting moment, the core of the hypothesis and of U1, has no outside evidence yet. That does not make it false; it makes it the first thing to test (Part 5).

### 2.3 Mapping onto REQUIREMENTS.md (Q1-Q10, U1-U3)

| Need found | Covered by | Note |
|---|---|---|
| Where is it, what calls it, what values or conditions (Sillito stages 1-3) | Q1-Q4, Q2 | Covered |
| What happens step by step; how does this module work | Q5, Q6 | Covered |
| Debugging: why does this fail, what happens when X | Q4, Q5 | Partly: "what happens when X" is covered; "why does it fail at runtime" needs runtime data, out of scope |
| What did the AI / a coworker change, and what does it do now | Q10, U2 | Covered in intent; U2 is the right first use case |
| **Why was it changed / what was the AI asked to do (intent)** | Q7 (partly) | **Gap:** Q7 asks "why is it built this way" from history and ADRs. The intent of a recent AI change lives in the agent session or PR text, not in code. Candidate: link changes to their stated intent where available, and mark the rest "intent not recorded". |
| Recall of one's own code: "which parts did the AI write, what do they do" | U2 (partly) | **Gap:** AI-authored versus human-authored provenance is not in the taxonomy. Only possible where tools record it (co-author trailers, agent session logs). |
| Is it tested / what verifies it | Candidate class "tests/coverage" | **Promote:** reviewers say tests alone are insufficient but still part of the evidence they want |
| Who knows this / who owns it | Candidate class "ownership" | Supported by Ko et al.; keep as a candidate |
| Does this follow our project's conventions | Not covered | Review guidance (2610.15567). Partly out of scope (a review task, not comprehension); record as a known gap |
| Impact: what breaks if I change it | Q8 | Covered |
| Explain it aloud to a manager | U1 (+ T8, T9) | Covered in intent; unvalidated (2.2) |

### 2.4 What "explaining clearly" means to the person asking

- **Managers and non-specialists want enough to decide, not implementation detail.** This comes only from practitioner sources (IEEE Spectrum and others) [pract]; no controlled study was found in this task. RQ-10 has peer-reviewed evidence that jargon lowers engagement even when it is defined (about 650 readers), and that on-demand definitions help but are rarely looked up. [study, cited in RQ-10]
- **Reviewers want checked evidence and someone accountable**, not a fluent explanation (2610.21144) [study].
- **Simplifying loses facts.** Medical plain-language summaries trade simplicity against factuality, and automatic metrics miss it (FactPICO, FaReBio). [study, cited in RQ-10] This is the cost of losing key terms and conditions. It is why T9 (no contradiction of verified facts) and keeping the 1-3 essential names matter.
- **Novices cannot follow explanations full of unexplained terms** (2405.10250) [study].
- **Conclusion:** "clear" means:
  1. the answer first, in words the asker uses;
  2. the one or two names they will need to search for or repeat, each explained once;
  3. nothing that the code contradicts;
  4. an honest "I don't know" rather than a confident guess.

  This matches RQ-10's recommended layered format.

---

## Part 3: Who already addresses it?

### 3.1 Landscape

All rows were checked on 2026-12-01 from the cited docs or search summaries of them. "Not found" means not found in the docs read; it does not mean the product cannot do it.

| Product | What it does for understanding | Change explanation | Verifies its own claims? | Plain language | Local / cloud | Price model | Source (label) |
|---|---|---|---|---|---|---|---|
| **GitHub Copilot** | Chat explain; code review in VS Code for a selection or for **uncommitted changes** (staged and unstaged); coding agent | PR summaries on request; **not refreshed on new commits**; existing PR description ignored | Not found. Docs advise **manual review because summaries can be inaccurate** | Not a stated goal | Cloud | Subscription; uncommitted-changes review uses premium requests; PR summaries not in Free (per one docs page) | docs.github.com responsible-use and code-review pages [docs] |
| **Cursor (Bugbot)** | Editor chat; Bugbot reviews PRs for bugs and security | PR summary and risk score configurable (release notes) | Not found | Not a stated goal | Cloud | About $40/user/month for teams (help page) | cursor.com/docs/bugbot [docs] |
| **Claude Code** | Docs workflow for understanding new codebases; `/code-review` on branch changes or a PR; `/security-review`; managed GitHub Code Review (research preview) | On request, including local changes | Not found as a stated feature | Not a stated goal | Cloud model, local CLI | Subscription or API | code.claude.com docs [docs] |
| **Windsurf / Cognition Codemaps** | AI-annotated maps of how code fits together; nodes link to code; shareable | Not found | Not found (each map is a snapshot) | Annotated maps | Cloud models (SWE-1.5, Sonnet 4.5) | Windsurf plans | cognition.ai blog; docs.windsurf.com [docs] |
| **DeepWiki (Cognition)** | Generated wiki per repository; **MCP server** with `ask_question`, `read_wiki_structure` and `read_wiki_contents` | Not found | Not found | Wiki prose | Cloud; free for public repos, private needs Devin | Free / Devin | cognition.ai/blog/deepwiki-mcp-server; docs.devin.ai [docs] |
| **Gemini Code Assist (GitHub)** | PR review with severity levels; follow-up questions | `/gemini summary` PR summary | Not found | Not a stated goal | Cloud | Enterprise via Google Cloud (no charge in preview per docs; billing account required) | developers.google.com/gemini-code-assist [docs] |
| **JetBrains AI Assistant** | Chat and explain; local models via Ollama or LM Studio; offline mode (2025.2 docs) | Not checked in this task | Not found | Not a stated goal | Cloud or **local models** | JetBrains AI subscription (Ollama guide says one is needed) | jetbrains.com/help/ai-assistant [docs] |
| **Sourcegraph (Deep Search; Cody now Enterprise only; Amp spun out Dec 2025)** | Agentic natural-language search over code with citations | Not found | Not found | Not a stated goal | Cloud or self-hosted Enterprise; not with BYOK models | Enterprise Starter / Enterprise | sourcegraph.com/docs/deep-search; Cody plan-change blog [docs] |
| **Sourcebot** | Self-hosted code search; "Ask" answers with inline citations; **MCP server** (search, read file, Ask) | Not found | Citations only | Not a stated goal | **Self-hosted**, any LLM provider | Fair-source licence (check terms) | docs.sourcebot.dev (from search snippets) [docs] |
| **Greptile** | Graph index of functions, classes and dependencies; agents review each PR | PR review comments and summaries | Not found | Not a stated goal | Cloud or **self-hosted** (air-gapped, own LLM) | Seats plus credits (official page not loaded; secondary sources disagree) | greptile.com/docs (self-hosting) [docs]; price [mkt] |
| **CodeRabbit** | PR review | **Walkthrough comment on every PR**: summary, file-by-file table, sequence diagrams, review effort | Not found | Summary prose | Cloud | Seats (Lite / Pro / Enterprise); Pro free for public repos | docs.coderabbit.ai [docs] |
| **Swimm** | Docs coupled to code; "/ask Swimm"; dependency mapping; claims a "local mode" | Not found | Not found | Docs prose | Claims local mode and on-prem | Not checked | swimm.io [mkt]; official docs not found |
| **CodeSee** | Code visualisation; acquired by GitKraken 14 May 2024 and folded into the GitKraken DevEx platform | Not found | Not found | — | Cloud | — | gitkraken.com press release [docs] |
| **Graphify** | Open-source code-to-knowledge-graph; runs as an assistant skill; outputs graph.html; assistants query the graph instead of grepping | Not found | Not found | — | **Local** | Free (open source) | github.com/Graphify-Labs/graphify; InfoQ Sep 2026 [docs/pract] |
| **Quiz gates (Commit Comprehension Gate, sphinx-ci, PR Quiz)** | Generate questions from the diff; block merge until the author passes | Indirect | **No.** HN commenters point out that the answer key is itself AI-generated and unchecked | — | Cloud LLM (Anthropic or OpenAI) | Open source; about $0.05-0.10 per PR claimed | Product Hunt, DEV, Show HN [pract/mkt] |

### 3.2 Gap matrix against RepoGuide's three candidate signature features

- **(a)** "What did the AI just do?": a plain-language change briefing with checked claims, including uncommitted work.
- **(b)** Sentence-level checked answers with an honest "cannot determine".
- **(c)** A fact-checker and precise-facts provider for other assistants via MCP.

| Product | (a) | (b) | (c) |
|---|---|---|---|
| GitHub Copilot | **Partly**: PR summaries and uncommitted-change *review*; claims not checked (docs say review manually) | Not found | Not found |
| Cursor Bugbot | Partly: PR summary and risk score; PRs only | Not found | Not found |
| Claude Code | Partly: explains or reviews local changes on request; no claim checking found | Not found | Not found (it is an MCP *client*) |
| Codemaps / DeepWiki | Not found | Partly: answers link to code; no sentence checking found | **Partly**: DeepWiki MCP answers questions for other agents; cloud; not checked against code |
| Gemini Code Assist | Partly: PR summary | Not found | Not found |
| JetBrains AI | Not checked | Not found | Not found |
| Sourcegraph Deep Search | Not found | Partly: cited answers | Not found in docs read |
| Sourcebot | Not found | Partly: inline citations | **Partly**: MCP server with search and Ask; self-hosted; no claim checking found |
| Greptile | Partly: PR review and summaries | Not found | Not found in docs read |
| CodeRabbit | **Partly (strongest for PRs)**: walkthrough on every PR; no claim checking found; uncommitted work not found | Not found | Not found |
| Swimm | Not found | Not found | Not found |
| Graphify | Not found | Not found | Partly: local graph queried by assistants; facts not verified |
| Quiz gates | Not found (tests the human, not the change) | Not found | Not found |

**No cell is "done well".** Change explanation exists widely for pull requests (a), and cited answers exist (b), but no product documents checking each sentence of an explanation against the code, or giving a sentence-level "cannot determine". MCP access to codebase knowledge (c) exists (DeepWiki, Sourcebot, Graphify), but as a provider of answers or graphs, not as a fact-checker.

---

## Part 4: Where RepoGuide can stand out

### 4.1 Sharpened problem statement and positioning

**Problem statement.**
- AI assistants and agents now write a large and fast-growing share of code, and developers already distrust it but often skip checking it.
- Controlled studies show that people who let AI write their code understand and recall it less, especially when debugging.
- The cost lands at the moments someone has to explain or change that code: reviewing it, debugging it, handing it over, and (unproven, but the owner's daily experience) answering a colleague's question about it.
- Today's tools explain code and summarise pull requests fluently. Their own docs tell users to check those explanations by hand, which is the work the user was trying to avoid.

**Positioning (revised):** "Know what your AI changed, in plain words, with every claim checked against your code." The owner's line, "keeps you understanding your code, even when AI wrote it", still works as the promise. The checked-claims clause is what separates RepoGuide from every assistant in Part 3.

### 4.2 Personas

1. **The fast shipper (the owner).**
   - **Who:** a developer using agents daily who ships much more than they write by hand.
   - **When they need RepoGuide:** before a stand-up or a meeting with their manager ("what did we change in billing this week?"), and when asked on the spot.
   - **Needs:** U2 then U1, both short and safe to repeat aloud.
   - **Grounding:** Balepur (can't identify own agent-written code); Anthropic (lower understanding); Sonar (half don't always check). The meeting moment itself is unvalidated.
2. **The reviewer / tech lead.**
   - **Who:** reviews a growing stream of larger AI-written pull requests.
   - **When they need RepoGuide:** before approving a pull request.
   - **Needs:** what changed in behaviour, what calls it, what it affects (Q8) and what is unverified, as evidence rather than a plausible story.
   - **Grounding:** Faros review-time growth [vendor]; 239-practitioner survey [study]; agent PR description study [study].
3. **The on-call engineer or newcomer.**
   - **Who:** reads code they did not write, under time pressure or for the first time.
   - **When they need RepoGuide:** during an incident ("what happens when the retry fails?"), or in the first weeks on a team.
   - **Needs:** Q4, Q5 and Q2 answered exactly, with "cannot determine" instead of a guess.
   - **Grounding:** onboarding information needs [study]; Anthropic's debugging gap [study]; incident surveys [vendor].

### 4.3 Differentiation, defensibility and proof

**What RepoGuide can do that the landscape does not document:**
1. Change briefings whose every sentence is checked against the diff and the index, covering uncommitted work. This fills the (a) gap.
2. Answers that mark each sentence as verified or "cannot determine". This fills the (b) gap.
3. Serving checked facts and a "check this claim" tool to the user's own assistant through MCP. This fills the (c) gap and turns competitors into channels.
4. Doing all of it locally, on a small model (project principle: small local models first).

**Defensibility: moderate to low.**
- The ingredients (diffs, indexes, LLM summaries) are common, and a large vendor could add "checked" summaries within months.
- What is harder to copy quickly:
  - a deterministic, local fact layer that is accurate across TS/JS, Python and Java (the hard engineering in RQ-02 and RQ-03);
  - a published, reproducible accuracy record;
  - privacy (no code leaves the machine).
- None of these exist yet as measured results. They are the work of phase 2.

**What users would need to believe it:**
- published accuracy on public repositories (T7; RQ-13), stating the share of claims checked and the false "cannot determine" rate;
- a visible "checked / not checked" mark on every sentence;
- a demonstration on an AI-written change set in which RepoGuide catches a wrong claim that a plain assistant summary makes.

### 4.4 Risks to the thesis, and answers

| Risk | Answer |
|---|---|
| "I'll just ask my assistant to explain." | Most will, and the explanation is often good. But vendors' own docs say to check it, and reviewers say plausible is not enough. RepoGuide's answer is to be the checker *behind* the assistant via MCP (c), not a rival chat window. |
| An explainer increases passive reliance (cognitive offloading), the very cause in the studies. | Design for engagement: short briefings that point to the code, "restate" prompts, an optional self-check. The evidence says *how* AI is used decides the outcome. Unproven for RepoGuide; measure it. |
| The meeting moment is rare or unimportant for most developers. | Unknown; validate with 5 interviews and the owner's log (Part 5) before building U1 or U3. If it is weak, lead with review (persona 2). |
| Big vendors copy it. | Compete on local-first, measured accuracy and MCP neutrality (works with any assistant). Accept that the feature alone is not a moat. |
| A 7B local model writes poor plain language. | Architecture 1 (T-010): facts are deterministic and the model only phrases; templates for structured classes; T-014 measures it. |
| The problem fades as agents improve. | Comprehension loss comes from not engaging, not from bad code. Better agents write more code people did not read, so the gap does not close by itself. |
| The evidence is mostly from students. | Say so publicly. Part 5 adds professional evidence; RepoGuide's own benchmark adds more. |

### 4.5 Implications for REQUIREMENTS.md (proposals only; not applied)

1. **Keep U2 first.** Sharpen it to "change briefing for a chosen range **including uncommitted work** and an agent session's changes, every claim checked, unverifiable parts marked". This matches RQ-11 option A then B.
2. **Promote MCP fact-provision to a named use case (for example U4: "fact-check my assistant").** It answers the biggest risk, and the gap matrix shows it is open.
3. **Add a candidate question class for change intent** ("why was this changed / what was the AI asked to do"). Where no intent is recorded, it is answered with an honest "not recorded". Consider reading agent session logs or PR text locally as sources.
4. **Promote "tests/coverage" from candidate to a proposed class**, because reviewers want verification evidence.
5. **Gate U1 and U3 on validation.** U1 should not move ahead of review-oriented work until the interviews and log show the meeting moment is frequent. **Lower U3 (voice)**: no demand evidence was found.
6. **Add a validation requirement:** at least 5 interviews and 4 weeks of clueless-log entries before the U1 design is frozen. The log also seeds benchmark questions with code-derived ground truth (see CLUELESS_LOG_TEMPLATE.md).
7. **Add a published-accuracy requirement** for the first release: claim-checked rate and false-"cannot determine" rate on public repositories, since it is the proof users need (4.3).

---

## Sources

All checked 2026-12-01 unless stated.

**Terms**
- Gorman, "Comprehension Debt", Codemanship blog, 30 Sept 2025: https://codemanship.wordpress.com/ [pract] (post located via search; date from the post)
- Storey, "Triple Debt Model" (cognitive and intent debt): https://arxiv.org/abs/2603.22106 [study, conceptual]
- Osmani, blog posts on comprehension debt and intent debt: https://addyosmani.com/blog/ [pract]
- Kosmyna et al., "Your Brain on ChatGPT": https://arxiv.org/abs/2506.08872 [study n=54/18, preprint]
- Tavantzis, …, Storey et al., grey-literature review: https://arxiv.org/abs/2610.37888 [study, 76 sources, preprint]

**Controlled and field studies**
- Anthropic, "How AI assistance impacts the formation of coding skills": https://www.anthropic.com/research/AI-assistance-coding-skills ; paper https://arxiv.org/abs/2601.20245 [study n=52, RCT]
- Balepur et al., "(Im)Paired Programming": https://arxiv.org/abs/2607.26375 [study n=54]
- Oertel, Klünder, Hebig: https://arxiv.org/abs/2611.24216 [study n=35, crossover]
- Ahmad, comprehension-debt patterns: https://arxiv.org/abs/2604.13277 [study, 621 diaries / 207 students]
- METR RCT: https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/ ; https://arxiv.org/abs/2507.09089 ; update https://metr.org/blog/2026-02-24-uplift-update/ [study n=16]
- "Plausible Is Not Enough": https://arxiv.org/abs/2610.21144 [study, survey n=239]
- Reviewer guidance on agent PRs: https://arxiv.org/abs/2610.15567 [study]
- Agent PR description styles: https://arxiv.org/abs/2602.17084 [study]
- Code documentation generation experiment: https://arxiv.org/abs/2408.00686 [study]
- IntelliExplain (non-professional programmers): https://arxiv.org/abs/2405.10250 [study]
- Newcomer onboarding information needs: https://arxiv.org/abs/2404.18677 [study]
- Onboarding and software visualisation: https://arxiv.org/abs/2401.09605 [study]
- Sillito, Murphy, De Volder; Ko, DeLine, Venolia: see `RQ-13-evaluation-for-the-paper.md` [study]

**Surveys and platform data**
- Stack Overflow Developer Survey 2025: https://survey.stackoverflow.co/2025/ [survey]
- DORA 2025: https://dora.dev/research/2025/ [survey]
- JetBrains State of Developer Ecosystem 2025: https://www.jetbrains.com/lp/devecosystem-2025/ ; JetBrains research blog https://blog.jetbrains.com/research/ [survey]
- Sonar State of Code (Jan 2026): https://www.sonarsource.com/blog/state-of-code-developer-survey-report-the-current-reality-of-ai-coding/ ; 2027 report https://www.sonarsource.com/company/press-releases/sonar-releases-2027-developer-survey-report/ ; The Register https://www.theregister.com/2026/01/09/devs_ai_code/ [survey, vendor]
- Faros AI Productivity Paradox 2025: https://www.faros.ai/blog/ai-productivity-paradox-report-2025 [survey, vendor]
- Undo / Lightrun via LeadDev and VentureBeat: https://leaddev.com/ai/ai-code-causes-real-world-production-outages ; https://venturebeat.com/technology/43-of-ai-generated-code-changes-need-debugging-in-production-survey-finds [survey, vendor; from summary]
- GitHub Octoverse 2025: https://github.blog/news-insights/octoverse/octoverse-a-new-developer-joins-github-every-second-as-ai-leads-typescript-to-1/ [survey, platform data]
- Octoverse 2026 coverage: https://visualstudiomagazine.com/articles/2026/10/29/github-octoverse-agents-started-more-than-40-percent-of-september-pull-requests.aspx [mkt until verified on github.blog]

**Products**
- GitHub Copilot PR summaries (responsible use): https://docs.github.com/en/copilot/responsible-use/pull-request-summaries ; code review: https://docs.github.com/en/copilot/how-tos/use-copilot-agents/request-a-code-review/use-code-review [docs]
- Cursor Bugbot: https://cursor.com/docs/bugbot [docs]
- Claude Code code review: https://code.claude.com/docs/en/code-review ; common workflows https://docs.anthropic.com/en/docs/claude-code/common-workflows [docs]
- Windsurf Codemaps: https://cognition.ai/blog/codemaps ; https://docs.windsurf.com/windsurf/codemaps [docs]
- DeepWiki MCP: https://cognition.ai/blog/deepwiki-mcp-server ; https://docs.devin.ai/work-with-devin/deepwiki-mcp [docs]
- Gemini Code Assist on GitHub: https://developers.google.com/gemini-code-assist/docs/review-github-code [docs]
- JetBrains AI local models: https://www.jetbrains.com/help/ai-assistant/use-custom-models.html [docs]
- Sourcegraph Deep Search: https://sourcegraph.com/docs/deep-search ; Cody plan changes https://sourcegraph.com/blog/changes-to-cody-free-pro-and-enterprise-starter-plans [docs]
- Sourcebot: https://docs.sourcebot.dev/ [docs]
- Greptile self-hosting: https://www.greptile.com/docs/self-hosting/self-hosted-greptile [docs]
- CodeRabbit: https://docs.coderabbit.ai/guides/code-review-overview [docs]
- Swimm: https://swimm.io/ [mkt]
- GitKraken acquires CodeSee: https://gitkraken.com/press/gitkraken-acquires-codesee-launches-devex-platform [docs]
- Graphify: https://github.com/Graphify-Labs/graphify ; https://www.infoq.com/news/2026/09/graphify-codebase-exploration/ [docs/pract]
- Quiz gates: https://dev.to/islandbytes/i-built-a-merge-gate-that-quizzes-developers-on-their-own-code-changes-heres-why-and-how-5460 ; https://www.producthunt.com/p/sphinx-ci ; https://hn.svelte.dev/item/44726672 [pract/mkt]
- Explaining to non-technical stakeholders: https://spectrum.ieee.org/engineering-communication [pract]
