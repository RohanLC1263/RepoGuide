import * as fs from 'node:fs';
import * as path from 'node:path';
import Ajv = require('ajv');

/** A validator for the MCP v2 envelope schema (docs/mcp/envelope.schema.json, T-025): returns the errors, empty when valid. */
export function envelopeValidator(): (value: unknown) => string[] {
    const ajv = new Ajv({ allErrors: true });
    const validate = ajv.compile(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../docs/mcp/envelope.schema.json'), 'utf8')));
    return value => (validate(value) ? [] : (validate.errors ?? []).map(e => `${e.dataPath} ${e.message}`));
}
