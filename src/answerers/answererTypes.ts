/**
 * The answerer contract (ADR-001 section 3, T-021).
 *
 * An answerer takes a typed question plus the stores and returns structured facts, a coverage
 * note and an answer status. It is a pure function of the question and the index snapshot: it
 * makes no model call and no network call. Paths in every fact are repo-relative (T-005).
 *
 * Built: `relations` (Q2, T-021), `locate` (Q1) and `existence` (Q9, T-022). The other ids are
 * reserved by ADR-001 so routes and results keep one shape as answerers are added.
 */

export type QuestionClass = 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'Q5' | 'Q6' | 'Q7' | 'Q8' | 'Q9' | 'Q10' | 'Q11';
export type AnswererId = 'locate' | 'relations' | 'value' | 'condition' | 'flow' | 'impact' | 'existence';

/** Attached to an `ExecutionPlan` by the planner: which path answers this question. */
export interface AnswerRoute {
    questionClass: QuestionClass;
    kind: 'answerer' | 'open' | 'change';
    answerer?: AnswererId;
    slots: { subjectText: string; inputs?: Record<string, string | number | boolean>; scopePaths?: string[] };
    classifiedBy: 'rules' | 'rules+candidate_choice';
    /** Which rule classified the question (logged so routing accuracy can be measured). */
    ruleId?: string;
    /** Set when an answerer returned `not_applicable` and the question went to the open path instead. */
    rerouted?: boolean;
}

export type AnswerStatus =
    | 'complete'          // every fact the question needs was found; no unresolved site in scope
    | 'partial'           // facts found, plus unresolved sites or heuristic edges (listed)
    | 'ambiguous_subject' // several index candidates; result per candidate
    | 'not_found'         // searched the covered scope, nothing matches
    | 'not_indexed'       // the scope the question needs is outside the coverage
    | 'cannot_determine'  // resolution depends on runtime behaviour; reasons listed
    | 'not_applicable';   // the answerer cannot answer this question shape -> fall back to 'open'

export interface ResolvedSubject {
    /** `Class.method` or the bare function name. */
    symbol: string;
    kind: string;
    file: string;
    line?: number;
    /** Set for a second-hop subject (multi-hop questions): the subject that calls it. */
    calledBy?: string;
}

export interface ComputedFact {
    kind: 'definition' | 'call_edge' | 'usage' | 'import' | 'value' | 'condition' | 'condition_outcome' | 'impact' | 'existence_hit';
    /** For a call edge: `caller -> callee`. */
    symbol: string;
    file: string;
    line: number;
    endLine?: number;
    value?: string;
    /** e.g. 'graph:import', 'graph:unique_name'. */
    basis: string;
    /** Heuristic bases are shown as "lower confidence", never counted as checked. */
    precision: 'precise' | 'heuristic';
    /** Repo-relative store id (no absolute paths). */
    sourceId: string;
    /** For call edges: which side of the subject this edge is on. */
    direction?: 'caller' | 'callee';
    /** The subject this fact was computed for. */
    subject?: string;
}

export interface UnresolvedSite {
    /** The function or method containing the call. */
    inSymbol: string;
    /** The callee text as written (`self._cache.incr`). */
    callee: string;
    file: string;
    line: number;
    reason: string;
    direction: 'caller' | 'callee';
    subject?: string;
}

export interface AnswererResult {
    schemaVersion: 1;
    answerer: AnswererId;
    status: AnswerStatus;
    /** What was actually answered about; always rendered. Null when nothing resolved. */
    subject: ResolvedSubject | null;
    /** All subjects answered (several for an ambiguous name or a multi-hop question). */
    subjects: ResolvedSubject[];
    /** For `ambiguous_subject`: every definition of the name. For `not_found`: similar names, never answered about. */
    candidates: ResolvedSubject[];
    facts: ComputedFact[];
    unresolved: UnresolvedSite[];
    abstention?: { kind: 'not_in_code' | 'not_indexed_yet' | 'cannot_determine_statically'; reasons: string[] };
    coverage: { indexedFiles: number; totalFiles: number; scopeCovered: boolean; note?: string };
    /** Index generation id + HEAD sha. */
    indexSnapshot: string;
    timingMs: number;
    /**
     * What a text search covered and what it did not (T-022, `locate` and `existence`): every
     * "not found" answer carries it, so "not in the code" is always scoped to what was searched.
     */
    search?: SearchDescription;
    /** Items an answerer counted but did not list (list name -> count), e.g. impact callers past the cap (T-025). */
    omitted?: Record<string, number>;
    /**
     * `impact` only (T-025, ledger #148): whole-identifier matches of the subject's name in test
     * files, from the bounded working-tree search `existence` uses. A text match, not a resolved
     * call: never counted as a caller and never listed among `facts`.
     */
    textMatchInTests?: TextMatchInTests;
}

export interface TextMatchInTests {
    /** The name searched (the subject's bare name). */
    name: string;
    method: 'git_grep_identifier';
    precision: 'heuristic';
    /** Matches not already listed as callers or possible callers, at most the cap. */
    matches: Array<{ file: string; line: number; text: string }>;
    /** Matches found but not listed (over the cap). */
    omitted: number;
    /** The search itself stopped early (per-file or per-class cap, output limit or timeout). */
    searchTruncated: boolean;
    filesWithMatches: number;
}

export interface SearchTermReport {
    /** As shown to the user. */
    text: string;
    /** identifier: whole identifier, case-sensitive; literal: exact text; literal_ci: text, any case; stem: word start, any case (heuristic). */
    match: 'identifier' | 'literal' | 'literal_ci' | 'stem';
    /** Hits in product code (not comments, tests, docs, examples, other file types, vendored or ignored files). */
    codeHits: number;
    /** Hits in the searched files that are not product code (listed separately). */
    outsideHits: number;
    /**
     * T-023: false for a word-stem term on the fixed generic-word list (`entries`, `values`, ...).
     * A generic term is searched and reported, but its code hits alone never make an answer "partly found".
     */
    distinctive?: boolean;
}

/** T-023 existence states: every term in code / some distinctive term in code / no distinctive term in code. */
export type ExistenceVerdict = 'found' | 'partly_found' | 'not_found';

export interface SearchDescription {
    method: string;
    /** `existence` only (T-023): which of the three states the answer is in. */
    verdict?: ExistenceVerdict;
    terms: SearchTermReport[];
    /** Files searched (tracked and untracked, not git-ignored), and how many of them are in each class. */
    filesSearched: number;
    filesByClass: Record<string, number>;
    /** What was not searched, in plain words. */
    notSearched: string[];
    /** Question words left out (over the term limit). */
    wordsNotSearched?: string[];
    /** Hits outside product code: tests, docs, comments, other file types, vendored and git-ignored files. */
    outside: Array<{ file: string; line: number; hitClass: string; term: string; text: string }>;
    /** An output cap or a timeout stopped a search early. */
    truncated?: boolean;
}
