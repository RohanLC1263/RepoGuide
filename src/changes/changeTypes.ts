/**
 * Change briefing types (ADR-009 sections 1 and 2; T-020). Deterministic part only: no model
 * summary (`summary`) and no why-notes (`why`) are produced yet.
 */

export type ChangeBase =
    | { kind: 'last_briefing' }
    | { kind: 'commit'; sha: string }
    | { kind: 'date'; isoDate: string }
    | { kind: 'branch_point'; branch?: string };

export interface ChangeRange {
    base: ChangeBase;
    baseSha: string;
    headSha: string;
    /** Staged, unstaged and untracked files are included (default true). */
    includeWorkingTree: boolean;
    /** sha256 over the working-tree files that differ from HEAD (path + content hash); absent when clean or excluded. */
    workingTreeHash?: string;
    takenAt: string;
    /** How the base was chosen, in words ("last briefing marked as read on ...", "merge-base with main"). */
    baseDescription: string;
}

export type ChangeFactKind =
    | 'unit_added' | 'unit_removed' | 'signature_changed' | 'body_changed' | 'moved'
    | 'value_changed' | 'condition_changed' | 'condition_added' | 'condition_removed'
    | 'call_added' | 'call_removed' | 'file_added' | 'file_removed';

export type CallerPrecision = 'precise' | 'heuristic';

export interface AffectedCaller {
    /** Qualified name of the calling unit (`Class.method` or `function`), or the file when outside any unit. */
    symbol: string;
    file: string;
    /** Line of the call. */
    line: number;
    precision: CallerPrecision;
}

export interface ChangeFact {
    id: string;
    kind: ChangeFactKind;
    /** Unit kinds: the unit's qualified name. Value facts: the value's name. Condition and call facts: the owning unit. */
    symbol?: string;
    /** Owning unit's qualified name (fact-level kinds). */
    unitSymbol?: string;
    /** For `moved` under a new name: the old qualified name. */
    oldSymbol?: string;
    /** `function`, `method`, `class`, `value`, `type`. */
    unitKind?: string;
    file: string;
    line?: number;
    oldFile?: string;
    oldLine?: number;
    before?: string;
    after?: string;
    /** false = the change is (at least partly) in the working tree only. */
    committed: boolean;
    /** Commits in range that touched the file (file-level, not per unit). */
    commits: string[];
    affectedCallers: AffectedCaller[];
    /** Callers found but not listed (cap per unit). */
    moreCallers?: number;
    /** Files importing the changed file (for the file's first changed unit only, to avoid repeats). */
    affectedImporters?: { file: string; line: number }[];
    /** Tier-2 languages: no fact diff for this file. */
    note?: string;
}

export interface BriefingGroup {
    area: string;
    isTests: boolean;
    facts: ChangeFact[];
    /** Rendered later by a model summary (ADR-009 B); never set by the deterministic core. */
    summary?: unknown;
    why?: unknown;
}

export interface CoverageNote {
    /** Where callers came from. */
    callerSource: 'program_graph' | 'text_search' | 'mixed' | 'none';
    graphBuiltAt?: string;
    /** Changed units with no node in the program graph (new, or the graph is stale for them): text search used. */
    unitsSearchedByText: number;
    /** Files whose callers were re-checked from disk because they changed after the graph was built. */
    staleCallerFiles: number;
    /** Parsed from disk for this briefing (new side) and from git (old side). */
    filesParsed: number;
    /** Files listed at file level only, with the reason. */
    fileLevelOnly: { file: string; reason: string }[];
    notes: string[];
}

export interface OtherChangedFile {
    file: string;
    oldFile?: string;
    status: 'added' | 'removed' | 'modified' | 'renamed';
    committed: boolean;
}

export interface Briefing {
    schemaVersion: 1;
    range: ChangeRange;
    groups: BriefingGroup[];
    omitted: { groups: number; files: number; reason: string };
    coverage: CoverageNote;
    /** Changed files not analysed at unit level (docs, config, unsupported languages). */
    otherFiles: OtherChangedFile[];
    timings: { totalMs: number; gitMs: number; parseMs: number; impactMs: number };
}
