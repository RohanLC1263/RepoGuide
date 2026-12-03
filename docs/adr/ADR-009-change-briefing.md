# ADR-009 Change briefing (U2): commits and the working tree, diff to symbols to behaviour, "why changed", the daily brief

**Status:** Proposed (2026-12-03). **Task:** T-011. **Requirements:** U2 (first feature), Q10, Q11, T2, T8, T9, C4, C7, P2; positioning (section 0); ledger #110, #112. Quality thresholds measured by a briefing spike (proposed, not yet a task).

## Summary for the owner

This is the first feature: "What did the AI change?" You pick a starting point (since your last briefing, since a commit, since a date, or since this branch started), and RepoGuide lists what changed **including work that is not committed yet**, grouped by area: which functions were added, removed or changed, which values changed (for example a timeout from 30 to 10 seconds), and which other code calls the changed functions and could be affected. Each group gets one to three plain sentences, and every sentence is checked against the actual change before you see it. If commit messages or design notes explain why something changed, RepoGuide quotes them and marks them as the author's explanation, not as checked fact. The existing "daily brief" cannot do this (it lists file names and commit subjects only, ignores uncommitted work, and opening it resets its own starting point); it is replaced by the briefing, keeping its command name.

## Context

- **Today** [source, GAP A4, ledger #112]: `DailyBriefService` runs `git log --since=<last session> --name-status --oneline` (`dailyBriefService.ts:96`); "since" is the last brief time and every call resets it (`:275`); the first call returns an empty brief (`:171-183`); committed changes only; affected modules from LLM community summaries by path suffix (`:207-229`); no model; shown by `repoguide.showDailyBrief` (`extension.ts:995-998`).
- **Building blocks** [source]: logical units carry file and line spans and stable UUIDs from the entity registry (`store/storagePipeline.ts:22-49`); value facts for TS/JS/Python (`factExtractor.ts`); the program graph for callers; the commit store (file-level stats, nothing reads it on an answer path; first-run import capped by a 50 MB buffer, #110).
- **Research** [research, RQ-11]: LLM commit messages are fluent but hallucinate, and reference metrics miss it (IJCNLP-AACL 2025); AI-agent PR descriptions show message-code inconsistency (MSR 2026 preprint); checks against the diff are the proposed remedy. [research, PR]: no product found that documents plain-language change briefings with checked claims; Copilot's docs ask users to review its summaries manually.
- **Owner decisions** (REQUIREMENTS section 9, 2026-12-03): U2 first, uncommitted work included; Q11 added, always marked as interpretation with its source.

## Options considered

| | Option | Verdict |
|---|---|---|
| A | Deterministic briefing only (diff → units → classification → callers) | Exact; no model; readable but terse |
| B | A + model-written plain summary per group, checked against the change facts | The positioning feature; reuses the checker (ADR-006) and renderer (ADR-007) |
| C | Model summarises raw diffs | The known failure (hallucination, unchecked); long diffs exceed a 7B context; rejected |
| D | A + fact-level before/after diff (values, conditions, call edges) | Strongest "behaviour" signal; needs re-extraction of old versions |

## Decision

**A, then B, with D's value and condition diffs for changed units only.**

### 1. Range and snapshot

```ts
type ChangeBase =
  | { kind: 'last_briefing' }                 // explicit marker, moved only when the user says "mark as read"
  | { kind: 'commit'; sha: string }
  | { kind: 'date'; isoDate: string }         // resolved to the last commit before that date on HEAD's history
  | { kind: 'branch_point'; branch: string }; // merge-base with that branch (default: the repo's default branch)
interface ChangeRange { base: ChangeBase; baseSha: string; headSha: string;
  includeWorkingTree: boolean;                // default true: staged + unstaged + untracked files in indexed languages
  workingTreeHash?: string; takenAt: string; } // the snapshot the briefing describes
```
Every briefing states its snapshot ("Changes from `a1b2c3d` to now, including uncommitted work, as of 10:42"). Viewing never moves the marker.

### 2. Pipeline (deterministic part)

1. `git diff --unified=0 --find-renames <baseSha>` (working tree included) and `git diff --name-status`, via `execFile` without a shell, streamed, bounded to a file and hunk budget (proposed 2,000 changed files; beyond it the briefing says so).
2. **Hunk → units.** New side: current index units overlapping the new line ranges. Old side: the old file text (`git show <baseSha>:<path>`) parsed in memory with the same extractor, units overlapping the old ranges. Units are matched old ↔ new by entity-registry signature (stable UUID), then by name and kind.
3. **Classification** per unit: `added`, `removed`, `signature_changed`, `body_changed`, `moved` (same body, new place or name).
4. **Fact diff (D, changed units only):** value facts (`constant`, `numeric_threshold`, `config_value`, `environment_variable`) and conditions (`parsed_condition`, `guard_clause`) extracted for old and new versions and compared: `value_changed`, `condition_changed`, `condition_added`, `condition_removed`; call edges out of the unit compared: `call_added`, `call_removed`.
5. **Impact:** direct callers and importers of changed units from the program graph (the `impact` answerer, ADR-001), with coverage (ADR-003).
6. **Grouping and ranking:** by module or package, ranked by number of affected callers, then by size of change; tests grouped separately ("Tests changed: 4 files").

```ts
interface ChangeFact {
  id: string;
  kind: 'unit_added'|'unit_removed'|'signature_changed'|'body_changed'|'moved'|
        'value_changed'|'condition_changed'|'condition_added'|'condition_removed'|'call_added'|'call_removed'|'file_added'|'file_removed';
  symbol?: string; file: string; line?: number; oldFile?: string; oldLine?: number;
  before?: string; after?: string;           // values, signatures or condition text
  committed: boolean;                        // false = in the working tree only
  commits: string[];                         // shas in range that touched it
  affectedCallers: { symbol: string; file: string; line: number; precision: 'precise'|'heuristic' }[];
}
interface BriefingGroup { area: string; facts: ChangeFact[]; summary?: RenderedAnswer; why?: WhyNote[]; }
interface Briefing { range: ChangeRange; groups: BriefingGroup[]; omitted: { groups: number; reason: string };
  coverage: CoverageNote; }
```

### 3. Plain summary (B) and its check

- `summarise_change` (ADR-005) writes 1-3 sentences per group from its `ChangeFact`s only. Until T-014 enables model phrasing for the provider, the summary is a template ("`send` now gives up after 3 tries instead of 5 (`MAX_RETRIES`, `sender.js:40`)").
- **Change-fact checker** (an ADR-006 type checker): every symbol named must be in the group's facts or their affected callers; every number must equal a `before`/`after`; change verbs must agree with the fact kind ("now", "no longer", "added", "removed", "instead of"); "uncommitted" claims must match `committed`. Contradicted sentences are removed; the deterministic list stays.
- Essential terms and layout as ADR-007; "what could break" is the affected-callers list, never model speculation.

### 4. Where it lives

- A **Changes** view in the RepoGuide sidebar (FIRST_RELEASE_DESIGN section 4); commands "RepoGuide: Brief me on changes" (base picker) and "RepoGuide: Brief me since last briefing"; the old command `repoguide.showDailyBrief` opens the briefing with `last_briefing`; `enableDailyBriefOnStartup` keeps its meaning (off by default).
- The same `Briefing` is returned by the MCP tool `get_changes` (ADR-010), without the model summary unless asked.

### 5. "Why changed" (Q11)

- Sources, local only: commit messages of the commits that touched the unit in range (`git log --format=%H%x00%an%x00%ad%x00%B -L` or per-file log restricted to the range), and repository documents (ADRs, design notes, CHANGELOG) that mention the changed symbol or file by name.
- Shown as `WhyNote { source: 'commit'|'doc'; ref: string; author?: string; date?: string; quote: string }`, rendered as "From the commit message (`a1b2c3d`, 2 Dec): '…'". Always labelled interpretation, never checked, never paraphrased by the model into a fact. Pull-request text from a hosting service is out of the first release (no network calls; `githubProvider.ts` is orphaned).
- Q7 ("why is it built this way") uses the same sources through the `history` retrieval channel (ADR-004).

### 6. The daily brief (#112)

`DailyBriefService` is replaced: its git plumbing is superseded by the pipeline above, its "affected modules" from community summaries is dropped (ADR-011 cuts the summaries), its notes and stale-annotation sections are dropped unless a measured reader asks for them. The panel code is reused for the Changes view where it fits.

## Consequences

**Good.** The first feature is mostly deterministic and fast; every sentence is checked against the actual change; uncommitted agent work is visible; Q11 is honest about being the author's words.
**Bad.** Parsing old versions costs time on large changes (bounded by the budget); working-tree briefings change during the day (the snapshot makes that explicit); renames across files and generated code can produce noisy groups; tier-2 languages get file-level, not unit-level, briefings.

## Conditions and measurements

- **Briefing spike (proposed task, after the deterministic pipeline exists):** 10 real multi-file commits from the public benchmark repos plus 5 working-tree snapshots. Ship the deterministic part if symbol mapping is **at least 95%** correct against a hand-made list; ship model summaries for a provider only if **0** summary sentences are contradicted by the diff on that set (T9) and a reader can state what changed from the summary alone on **at least 80%** of groups (T8-style).
- **T-014** decides whether summaries are model-written or templates per provider (ADR-007 thresholds).
- **T-007:** if diff-to-unit mapping on a 1M-line repo with a 500-file change exceeds 30 s, the briefing shows the file list first and fills unit details progressively.
- **#110:** the briefing does not need the commit store; the store's bounded import (ADR-003) is still required before any history-based Q7 answer on large repos.

## Migration notes

- **New:** `src/changes/` (range resolver, diff runner, hunk-to-unit mapper, classifier, fact differ, briefing builder). Why new: nothing maps diffs to units today; `DailyBriefService` lists files only and its "since" model is incompatible (A4).
- **Changed:** `ui/dailyBriefPanel.ts` → Changes view; `extension.ts:995-998` command handler; the fact extractor gains an in-memory "extract this text as file X" entry point (the old version is never written to disk).
- **Removed:** `brief/dailyBriefService.ts` after the briefing replaces its command.
- **Kept:** the entity registry, the program graph, the commit store (bounded import) for Q7/Q11 history on large repos.

## Addendum 2026-12-03 (Cowork): technology to evaluate before acceptance
- **AI-code attribution records.** Two emerging formats say which lines an AI agent wrote: Agent Trace, a draft open specification from Cursor linking code ranges to the agent conversation (https://agent-trace.dev/), and git-ai, an open-source Git extension that stores line-level agent/model/session attribution in Git Notes (https://github.com/git-ai-project/git-ai). No settled standard yet. Proposal: when either is present, the briefing reads it to say exactly which changes came from which agent session; when absent, it falls back to the diff-based design above. Never require it. Evidence strength: project docs and practitioner coverage [research].
- **Structural diffs.** Tree-sitter-based structural diff tools (difftastic, diffsitter) and the GumTree algorithm compare code by syntax tree. Difftastic is a CLI, not a library. Proposal: prefer a symbol-level diff built from RepoGuide's own units and stable entity ids; use an external structural diff only if the briefing spike shows the unit-level diff misses changes.
