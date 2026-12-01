# Clueless log: template

**Task:** T-015 Part 5. **Purpose:** record, for the owner, each time someone asks about the code and the answer is not known straight away.
- It measures how often the problem in `PROBLEM_RESEARCH.md` happens, where, and at what cost.
- Each entry is also a real question that can become a benchmark item.

## How to use it

- Add one line as soon as possible after the event, ideally the same day. It should take under a minute.
- Log every event, including small ones and ones about code you wrote by hand. The comparison matters.
- Keep the log outside the repository if questions mention private code or people. Use roles ("manager", "reviewer"), not names.
- Run it for at least 4 weeks before drawing conclusions.

## Columns

| Column | What to write |
|---|---|
| Date | YYYY-MM-DD |
| Question | The question as it was asked, in the asker's words |
| Who asked | Role only: manager, teammate, reviewer, customer, self |
| Context | meeting / stand-up / review / debugging / incident / onboarding / handover / chat / other |
| AI-written? | yes / no / mixed / unknown (for the code the question was about) |
| Time to find out | Minutes until you had a confident answer; "gave up" if never |
| What would have helped | Free text: what you needed to see or be told |
| Commit / area (optional) | Commit hash or module, for turning the entry into a benchmark item later |

## Log

| Date | Question | Who asked | Context | AI-written? | Time to find out | What would have helped | Commit / area |
|---|---|---|---|---|---|---|---|
| 2026-12-02 | *(example)* "Does the export still include archived items?" | manager | meeting | yes | 30 min | A list of what changed in export this week | `<commit>` / export |
| | | | | | | | |

## Reading the log after 4 weeks

- **Count by context:** which moments are most frequent. This tests the meeting hypothesis against review and debugging.
- **Compare AI-written against hand-written:** is time to find out longer for AI-written code?
- **Median time to find out**, and the number of "gave up" entries.
- **Group "what would have helped"** into themes and map each to Q1-Q10 or a missing class (see `PROBLEM_RESEARCH.md` 2.3).

## Turning entries into benchmark questions

1. **Pick the entry** and pin the code version: the commit (or the date and branch) at the time of the question.
2. **Rewrite the question** so it stands alone: name the module or behaviour, keep the asker's wording where possible, and remove private names.
3. **Classify it** as one of Q1-Q10 (or a candidate class). Note whether a deterministic answer is possible.
4. **Write the ground truth from the code, not from memory or from any model's answer.** List:
   - the facts that answer it;
   - each fact's file and line at the pinned commit;
   - any condition that changes the answer.
   If the code cannot settle it, the expected answer is "cannot determine", with the reason. That is a valid test of honest refusal.
5. **Record key terms:** the 1-3 names a correct plain answer must keep (for T8 and T9 scoring).
6. **Check privacy.** Only entries about public repositories, or ones rewritten onto a public benchmark repository with an equivalent question, go into committed eval data. Private-code entries stay local.
7. **Add the item** to the question set used by the phase-2 benchmark tasks (format as in the existing stage-2 question set), tagged `source: clueless-log` so real-world questions can be scored separately from synthetic ones.
