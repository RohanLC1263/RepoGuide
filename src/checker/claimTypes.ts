import { CallerPrecision } from '../graph/directCallers';

/**
 * Structured code claims and verdicts for `check_claims` (ADR-006 CodeClaim, ADR-010 section 2,
 * T-026). The claim shape is the JSON Schema `docs/mcp/claims.schema.json`; `claimValidation.ts`
 * checks it and a unit test keeps the two in step.
 */

export type DefinitionKind = 'function' | 'method' | 'class' | 'constant' | 'any';

interface ClaimBase {
    /** Optional label chosen by the caller, echoed in the result. */
    id?: string;
}

export interface ExistsClaim extends ClaimBase { type: 'exists'; subject: string; kind?: DefinitionKind; negated?: boolean }
export interface DefinedInClaim extends ClaimBase { type: 'defined_in'; subject: string; file: string; line?: number; kind?: DefinitionKind }
export interface CallsClaim extends ClaimBase { type: 'calls'; subject: string; object: string; file?: string; negated?: boolean }
export interface CalledByClaim extends ClaimBase { type: 'called_by'; subject: string; object: string; file?: string; only?: boolean; negated?: boolean }
export interface ImportsClaim extends ClaimBase { type: 'imports'; subject: string; object: string; names?: string[]; negated?: boolean }
export interface ValueOfClaim extends ClaimBase { type: 'value_of'; subject: string; value: string; scope?: string }
export interface CountClaim extends ClaimBase {
    type: 'count'; subject: string; relation: 'callers' | 'callees' | 'definitions'; count: number; unit?: 'functions' | 'call_sites'; file?: string;
}
export interface ChangedClaim extends ClaimBase { type: 'changed'; subject: string; base: string; head?: string; file?: string; negated?: boolean }

export type CodeClaim = ExistsClaim | DefinedInClaim | CallsClaim | CalledByClaim | ImportsClaim | ValueOfClaim | CountClaim | ChangedClaim;
export type ClaimType = CodeClaim['type'];

export const CLAIM_TYPES: ClaimType[] = ['exists', 'defined_in', 'calls', 'called_by', 'imports', 'value_of', 'count', 'changed'];

/**
 * ADR-010 verdicts. `confirmed` means "checked" in the ADR-006 sense: every reference in the
 * claim matched a fact with a precise basis. Nothing else is a confirmation.
 */
export type Verdict = 'confirmed' | 'contradicted' | 'not_found' | 'not_indexed' | 'cannot_determine' | 'not_checkable';

/** One fact behind a verdict: what the index or the working tree says, with a repo-relative place. */
export interface ClaimEvidence {
    kind: 'definition' | 'call' | 'possible_call' | 'name_in_body' | 'import' | 'value' | 'change' | 'text_match' | 'file';
    file: string;
    line?: number;
    /** The name or text the fact is about (repository text). */
    symbol?: string;
    /** Callee or import target, for calls and imports. */
    target?: string;
    /** A value as written, for value facts. */
    value?: string;
    precision: CallerPrecision;
    /** How the fact was found (`self_method`, `import`, `index`, `git_diff`, `text`, ...). */
    basis: string;
}

export interface ClaimResult {
    /** The claim as given (a string is echoed as it came; an object is echoed after validation). */
    claim: CodeClaim | string | unknown;
    id?: string;
    /** The claim's main type, when it is a structured claim. */
    type?: ClaimType;
    verdict: Verdict;
    /** True only for `confirmed` (the F-01 label rule): resolving the names is not enough. */
    checked: boolean;
    evidence: ClaimEvidence[];
    /** For `contradicted`: what the code says, built from a template and structured facts only. */
    correction?: string;
    /** Plain reason for every verdict except `confirmed`. */
    reason?: string;
}
