import { DefinitionSource } from '../answerers/locate/definitions';
import { ValueAnswer, ValueQuestion } from '../answerers/value/valueAnswerer';
import { Briefing, ChangeBase } from '../changes/changeTypes';
import { revParse } from '../changes/rangeResolver';
import { CLAIM_TYPES, ClaimResult, ClaimType, Verdict } from './claimTypes';
import { validateClaim } from './claimValidation';
import { CheckerGraph, RepoFacts } from './repoFacts';
import { CheckContext, Outcome, runTypeChecker } from './typeCheckers';

/**
 * The structured claim checker (ADR-006, ADR-010 section 2; T-026): the one place a statement about
 * the code is compared with the code. MCP `check_claims` calls it through `QueryDispatcher`; chat
 * and the briefing are to use this same module. Deterministic: no model, no network.
 */

export const MAX_CLAIMS_PER_CALL = 50;
const CONCURRENCY = 4;

/**
 * Types that never answer `contradicted`: in the pre-registered S5 run more than 1 in 20 of their
 * contradictions were wrong (`changed`: 4 of 17, docs/tasks/T-026-check-claims.report.md). The cause
 * is fixed, but a type is switched back on only by a run on claims the fix was not made from.
 */
export const CONFLICTS_OFF: ReadonlySet<ClaimType> = new Set<ClaimType>(['changed']);

export interface CheckerStores {
    workspaceRoot: string;
    definitions: DefinitionSource;
    graph: CheckerGraph | null;
    value(question: ValueQuestion): Promise<ValueAnswer>;
    buildBriefing(repoRoot: string, options: { base: ChangeBase; includeWorkingTree: boolean }): Promise<Briefing>;
}

/** An example of each claim type, shown when an input is not a structured claim. */
export const CLAIM_EXAMPLES: Record<ClaimType, Record<string, unknown>> = {
    exists: { type: 'exists', subject: 'parseHeader', kind: 'function' },
    defined_in: { type: 'defined_in', subject: 'parseHeader', file: 'lib/header.js', line: 12 },
    calls: { type: 'calls', subject: 'Server.start', object: 'parseHeader' },
    called_by: { type: 'called_by', subject: 'parseHeader', object: 'Server.start', only: true },
    imports: { type: 'imports', subject: 'lib/server.js', object: 'lib/header.js' },
    value_of: { type: 'value_of', subject: 'DEFAULT_TIMEOUT', value: '30' },
    count: { type: 'count', subject: 'parseHeader', relation: 'callers', count: 2 },
    changed: { type: 'changed', subject: 'parseHeader', base: 'HEAD~5' }
};

/**
 * The label rule (T-016 F-01, ADR-006 section 1): a statement is "checked" only when its main claim
 * is one of the checkable types and that claim itself matched the code. Finding the names in it is
 * not enough. Anything that labels a statement must use this function.
 */
export function isChecked(result: { type?: ClaimType; verdict: Verdict }): boolean {
    return result.type !== undefined && CLAIM_TYPES.includes(result.type) && result.verdict === 'confirmed';
}

function notCheckable(input: unknown): ClaimResult {
    if (typeof input === 'string') {
        return {
            claim: input, verdict: 'not_checkable', checked: false, evidence: [],
            reason: `Release 0 checks structured claims; here is the structure for this kind of claim. Types: ${CLAIM_TYPES.join(', ')}. Example: ${JSON.stringify(CLAIM_EXAMPLES.called_by)}`
        };
    }
    const v = validateClaim(input);
    const problem = v.ok ? '' : `the field \`${v.field}\` ${v.problem}`;
    const type = input && typeof input === 'object' ? (input as { type?: unknown }).type : undefined;
    const known = typeof type === 'string' && (CLAIM_TYPES as string[]).includes(type) ? type as ClaimType : undefined;
    return {
        claim: input, verdict: 'not_checkable', checked: false, evidence: [],
        reason: `This is not a valid claim: ${problem}. Example${known ? ` of ${known}` : ''}: ${JSON.stringify(CLAIM_EXAMPLES[known ?? 'called_by'])}`
    };
}

/** Checks each claim on its own; the results are in the order of the input. */
export async function checkClaims(claims: unknown[], stores: CheckerStores): Promise<ClaimResult[]> {
    const facts = new RepoFacts(stores.workspaceRoot, stores.definitions, stores.graph);
    const ranges = new Map<string, Promise<{ briefing: Briefing } | { error: string }>>();
    const shas = new Map<string, Promise<string | null>>();
    // A revision is handed to git: one that starts with `-` would be read as an option.
    const headSha = (rev: string): Promise<string | null> => {
        const known = shas.get(rev) ?? (/^-|[\u0000-\u001f]/.test(rev) ? Promise.resolve(null) : revParse(stores.workspaceRoot, rev));
        shas.set(rev, known);
        return known;
    };
    const ctx: CheckContext = {
        facts,
        value: q => stores.value(q),
        headSha,
        changes: base => {
            let p = ranges.get(base);
            if (!p) {
                p = (async () => {
                    const sha = await headSha(base);
                    return sha ? { briefing: await stores.buildBriefing(stores.workspaceRoot, { base: { kind: 'commit', sha }, includeWorkingTree: false }) }
                        : { error: `\`${base}\` is not a commit in this repository` };
                })();
                ranges.set(base, p);
            }
            return p;
        }
    };
    const results: ClaimResult[] = new Array(claims.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, claims.length) }, async () => {
        while (next < claims.length) {
            const i = next++;
            results[i] = await checkOne(claims[i], ctx);
        }
    }));
    return results;
}

function withoutConflict(type: ClaimType, outcome: Outcome): Outcome {
    return outcome.verdict === 'contradicted' && CONFLICTS_OFF.has(type)
        ? { verdict: 'cannot_determine', evidence: outcome.evidence, reason: `The facts point the other way: ${outcome.correction} Conflicts are not stated for \`${type}\` claims, because too many of them were wrong when this was measured.` }
        : outcome;
}

async function checkOne(input: unknown, ctx: CheckContext): Promise<ClaimResult> {
    const v = validateClaim(input);
    if (!v.ok) {
        return notCheckable(input);
    }
    const { claim } = v;
    const base = { claim, ...(claim.id !== undefined ? { id: claim.id } : {}), type: claim.type };
    try {
        const outcome = withoutConflict(claim.type, await runTypeChecker(claim, ctx));
        return { ...base, checked: isChecked({ type: claim.type, verdict: outcome.verdict }), ...outcome };
    } catch (error) {
        return { ...base, verdict: 'cannot_determine', checked: false, evidence: [], reason: `This claim could not be compared with the code: ${error instanceof Error ? error.message : String(error)}` };
    }
}
