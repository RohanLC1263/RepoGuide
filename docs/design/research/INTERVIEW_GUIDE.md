# Interview guide: understanding AI-written code (20 minutes)

**Task:** T-015 Part 5. **Status:** prepared, not run. **Purpose:** find out whether the problem in `PROBLEM_RESEARCH.md` is strong for working developers, especially the moment it is least evidenced: being asked to explain code in a meeting or on the spot.

## Who to interview

- **Who:** 5 developers who used an AI coding assistant or agent at work in the last 2 weeks.
- **Mix:** aim for at least 2 who review other people's pull requests and at least 1 who was on call or onboarded someone in the last 3 months.
- **Exclude:** people who have seen RepoGuide. Do not show or describe RepoGuide before the last question.

## Rules for the interviewer

- Ask about **specific past events** ("the last time…"), not opinions or the future ("would you…").
- **Do not name the problem.** Never say "comprehension debt", "you don't understand AI code" or "explain". Let the person bring it up.
- **Do not suggest answers.** If there is silence, wait. Follow up with "tell me more", "what happened next", "how long did that take".
- Record their words, not your interpretation.
- Get consent to take notes. Do not record audio unless they agree. Do not collect their company's code.

## Script

**0. Opening (1 min)**
"Thanks for your time. I'm learning how developers work with AI coding tools day to day. There are no right answers; I'm interested in what actually happened, not opinions. I'll take notes; nothing will be shared with your name on it."

**1. Context (3 min)**
- "Which AI coding tools did you use last week, and for what?"
- "Roughly what share of the code you merged last week was written by the tool rather than typed by you?" (Accept a guess.)

**2. The last time someone asked about code (6 min)**
- "Think of the last time someone asked you a question about code you're responsible for: a colleague, a reviewer, your manager, anyone. What was the question?"
- "Where were you? (Chat, meeting, review, incident…)"
- "What did you do to answer it? How long did it take?"
- "How did it go?"
- "Who wrote that code: you, a teammate, or an AI tool?"
- If they mention not knowing: "What happened then?" (Do not prompt for this.)

**3. The last time you reviewed or changed code you didn't write (5 min)**
- "Tell me about the last pull request or change you reviewed or picked up that someone or something else wrote."
- "What did you need to find out before you were comfortable with it? How did you find it out?"
- "What was hardest to work out?"
- "Did anything turn out different from what you believed at the time? How did you find out?"

**4. Current workarounds (3 min)**
- "When you need to understand code quickly, what do you do today?" (Probe: ask the assistant, read the diff, search, ask a person, run it.)
- "When the assistant explains something, how do you know whether it's right?"
- "Have you spent money or time on anything to help with this?"

**5. Wrap-up (2 min)**
- "Is there anything about working with AI-written code that we haven't talked about but should have?"
- Only now, optionally: "If a tool could [one-sentence description of the U2 briefing], when would you have used it in the last two weeks, if at all?" Record the answer, but give it the least weight (it is a hypothetical).

## What to record (one sheet per person)

| Field | Example |
|---|---|
| Role, years of experience, team size | Backend, 6 y, 8 |
| AI tools used; estimated AI share of last week's code | Copilot agent, Claude Code; ~60% |
| Last question asked by someone else: what, who, where | "Why do we retry 3 times?", manager, stand-up |
| Could they answer at once? Time to answer | No; 25 min after the meeting |
| Was that code AI-written? | Yes / no / mixed / unknown |
| Last review or pickup: what they needed to know | Callers of the changed function; whether config changed |
| Surprises found later (what, how) | — |
| Workarounds today; how they check assistant explanations | Ask Claude; "I don't, really" |
| Money or time already spent on the problem | — |
| Verbatim quotes (2-3) | — |
| Unprompted mention of not understanding AI code? | Yes / no |

## How to judge whether the problem is strong

Score each interview on four signals:
1. **Unprompted:** they raised difficulty understanding or explaining AI-written code before you hinted at it.
2. **Recent and specific:** a real event in the last 2 weeks, with what was asked and by whom.
3. **Costly:** more than 15 minutes to find out, an embarrassment, a wrong answer, or a bug or incident traced back to it.
4. **Already working around it:** a habit, a tool, a prompt or money spent.

Count an interview as **strong** with at least 3 of the 4 signals.

| Strong interviews (of 5) | Reading | Action |
|---|---|---|
| 4-5 | Strong problem | Proceed with U2 then U1 as planned |
| 2-3 | Real but narrower | Look at *which* moment the strong ones share (review, debugging, meetings) and lead with that moment |
| 0-1 | Weak for this group | Do not build U1 or U3 yet. Re-check whether review (persona 2) or on-call (persona 3) is the stronger entry, and widen the sample before deciding |

Also note separately how many of the 5 described a **meeting or on-the-spot** question (signal for U1), and how many described **checking an assistant's explanation** (signal for the MCP fact-checker).
