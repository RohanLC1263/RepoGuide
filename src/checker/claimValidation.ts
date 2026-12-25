import { CLAIM_TYPES, ClaimType, CodeClaim } from './claimTypes';

/**
 * Checks one input against `docs/mcp/claims.schema.json` (draft-07, `additionalProperties: false`
 * per type) without a schema library at run time. `src/test/checker/claimValidation.test.ts` runs
 * the JSON Schema itself over the same inputs and asserts the two agree.
 */

type FieldRule = { kind: 'name' | 'path' | 'string' | 'boolean' | 'int' | 'names'; max?: number; min?: number; enum?: readonly string[] };

const NAME: FieldRule = { kind: 'name', min: 1, max: 300 };
const PATH: FieldRule = { kind: 'path', min: 1, max: 500 };
const BOOL: FieldRule = { kind: 'boolean' };
const ID: FieldRule = { kind: 'string', max: 100 };
const KIND: FieldRule = { kind: 'string', enum: ['function', 'method', 'class', 'constant', 'any'] };

const FIELDS: Record<ClaimType, { required: string[]; props: Record<string, FieldRule> }> = {
    exists: { required: ['subject'], props: { id: ID, negated: BOOL, subject: NAME, kind: KIND } },
    defined_in: { required: ['subject', 'file'], props: { id: ID, subject: NAME, file: PATH, line: { kind: 'int', min: 1 }, kind: KIND } },
    calls: { required: ['subject', 'object'], props: { id: ID, negated: BOOL, subject: NAME, object: NAME, file: PATH } },
    called_by: { required: ['subject', 'object'], props: { id: ID, negated: BOOL, subject: NAME, object: NAME, file: PATH, only: BOOL } },
    imports: { required: ['subject', 'object'], props: { id: ID, negated: BOOL, subject: PATH, object: PATH, names: { kind: 'names' } } },
    value_of: { required: ['subject', 'value'], props: { id: ID, subject: NAME, value: { kind: 'string', max: 1000 }, scope: { kind: 'string', max: 300 } } },
    count: {
        required: ['subject', 'relation', 'count'],
        props: {
            id: ID, subject: NAME, relation: { kind: 'string', enum: ['callers', 'callees', 'definitions'] }, count: { kind: 'int', min: 0 },
            unit: { kind: 'string', enum: ['functions', 'call_sites'] }, file: PATH
        }
    },
    changed: { required: ['subject', 'base'], props: { id: ID, negated: BOOL, subject: NAME, file: PATH, base: { kind: 'string', min: 1, max: 200 }, head: { kind: 'string', max: 200 } } }
};

export type ValidationResult = { ok: true; claim: CodeClaim } | { ok: false; field: string; problem: string };

function checkField(value: unknown, rule: FieldRule): string | undefined {
    switch (rule.kind) {
        case 'boolean':
            return typeof value === 'boolean' ? undefined : 'must be true or false';
        case 'int':
            return typeof value === 'number' && Number.isInteger(value) && value >= (rule.min ?? -Infinity) ? undefined : `must be a whole number${rule.min !== undefined ? ` of at least ${rule.min}` : ''}`;
        case 'names':
            if (!Array.isArray(value) || value.length > 20) {
                return 'must be a list of at most 20 names';
            }
            return value.every(v => typeof v === 'string' && v.length >= 1 && v.length <= 300) ? undefined : 'must hold names of 1 to 300 characters';
        default: {
            if (typeof value !== 'string') {
                return 'must be text';
            }
            if (rule.enum && !rule.enum.includes(value)) {
                return `must be one of ${rule.enum.join(', ')}`;
            }
            if (value.length < (rule.min ?? 0) || value.length > (rule.max ?? Infinity)) {
                return `must be ${rule.min ?? 0} to ${rule.max} characters`;
            }
            return undefined;
        }
    }
}

export function validateClaim(input: unknown): ValidationResult {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { ok: false, field: 'claim', problem: 'must be an object (or a sentence, which Release 0 does not check)' };
    }
    const obj = input as Record<string, unknown>;
    if (typeof obj.type !== 'string' || !(CLAIM_TYPES as string[]).includes(obj.type)) {
        return { ok: false, field: 'type', problem: `must be one of ${CLAIM_TYPES.join(', ')}` };
    }
    const spec = FIELDS[obj.type as ClaimType];
    for (const key of spec.required) {
        if (obj[key] === undefined) {
            return { ok: false, field: key, problem: 'is required' };
        }
    }
    for (const [key, value] of Object.entries(obj)) {
        if (key === 'type') {
            continue;
        }
        const rule = spec.props[key];
        if (!rule) {
            return { ok: false, field: key, problem: `is not a field of a ${obj.type} claim` };
        }
        const problem = checkField(value, rule);
        if (problem) {
            return { ok: false, field: key, problem };
        }
    }
    return { ok: true, claim: obj as unknown as CodeClaim };
}
