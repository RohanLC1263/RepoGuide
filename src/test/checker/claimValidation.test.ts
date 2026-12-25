import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import Ajv from 'ajv';
import { CLAIM_EXAMPLES } from '../../checker/claimChecker';
import { CLAIM_TYPES } from '../../checker/claimTypes';
import { validateClaim } from '../../checker/claimValidation';
import { compareValues, evaluateArithmetic } from '../../checker/valueCompare';

/** T-026: `validateClaim` accepts exactly what docs/mcp/claims.schema.json accepts. */

const ROOT = path.resolve(__dirname, '../../..');
const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/mcp/claims.schema.json'), 'utf8'));
const byJsonSchema = new Ajv({ schemaId: 'auto' }).compile(schema);

test('every example is valid, and every type has one', () => {
    assert.deepEqual(Object.keys(CLAIM_EXAMPLES).sort(), [...CLAIM_TYPES].sort());
    for (const example of Object.values(CLAIM_EXAMPLES)) {
        assert.equal(byJsonSchema(example), true, JSON.stringify(example));
        assert.equal(validateClaim(example).ok, true, JSON.stringify(example));
    }
});

test('validateClaim agrees with the JSON Schema on every mutation of every example', () => {
    const values = [undefined, null, '', 'x', 'x'.repeat(301), 'x'.repeat(1001), 0, 1, -1, 1.5, true, false, [], ['a'], [''], [1], Array(21).fill('a'), {}, 'callers', 'call_sites', 'method'];
    const fields = ['type', 'id', 'negated', 'subject', 'object', 'file', 'line', 'kind', 'only', 'names', 'value', 'scope', 'relation', 'count', 'unit', 'base', 'head', 'unknown_field'];
    let compared = 0;
    for (const example of Object.values(CLAIM_EXAMPLES)) {
        for (const field of fields) {
            for (const value of values) {
                const claim: Record<string, unknown> = { ...example, [field]: value };
                if (value === undefined) {
                    delete claim[field];
                }
                assert.equal(validateClaim(claim).ok, byJsonSchema(claim), JSON.stringify(claim).slice(0, 200));
                compared++;
            }
        }
    }
    assert.ok(compared > 2500);
    for (const bad of [null, 'a sentence', 7, [], {}]) {
        assert.equal(validateClaim(bad).ok, false);
    }
});

test('literal arithmetic is evaluated, nothing else is', () => {
    for (const [text, n] of [['2**30', 1073741824], ['1024 * 1024', 1048576], ['(1 << 4) - 1', 15], ['100_000', 100000], ['0xff', 255], ['-1', -1], ['-2 ** 2', -4], ['7 // 2', 3], ['1e3', 1000]] as const) {
        assert.equal(evaluateArithmetic(text), n, text);
    }
    for (const text of ['x', '2 GB', '1 +', 'f(2)', '', '1; 2', '1 2']) {
        assert.equal(evaluateArithmetic(text), undefined, text);
    }
});

test('values are equal, different, or not comparable', () => {
    const equal = [['30', '30'], ['2 ** 30', '1073741824'], ['"utf-8"', "'utf-8'"], ['{ "a": 1 }', "{'a': 1}"], ['None', 'None'], ['JSONStorage', 'JSONStorage']];
    const different = [['31', '30'], ["'utf-9'", "'utf-8'"], ['True', 'False'], ['0', 'None'], ["'30'", '30'], ["'a b'", "'ab'"]];
    const no = [['1 GB', '2 ** 30'], ['30 seconds', '30'], ['true', 'True'], ['utf-8', "'utf-8'"], ['{}', '[1]'], ['OtherStorage', 'JSONStorage'], ['', "''"]];
    for (const [a, b] of equal) { assert.equal(compareValues(a, b), 'equal', `${a} / ${b}`); }
    for (const [a, b] of different) { assert.equal(compareValues(a, b), 'different', `${a} / ${b}`); }
    for (const [a, b] of no) { assert.equal(compareValues(a, b), 'not_comparable', `${a} / ${b}`); }
});
