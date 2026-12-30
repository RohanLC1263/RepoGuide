import test, { after } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { checkClaims } from '../../checker/claimChecker';
import { detectAbstention } from '../../query/abstentionVerifier';
import { AnswerGate, GateResult } from '../../query/answerGate';
import { EvidencePacket } from '../../query/evidencePacket';
import { checkerRepo, CheckerRepo } from '../helpers/checkerRepo';

/**
 * T-032, ledger #176: the digits of a citation are not a value, every other number is still checked.
 * Pre-registered cases: `eval_data/benchmark_fr/citation_gate_T032_cases.json` (rules and bars:
 * `citation_gate_T032_prereg.md`). Do not edit an expectation to make a case pass.
 */

interface CitationCase { id: string; group: string; answer: string; ignored: string[]; flagged: string[]; supported: string[]; citation_note: boolean; unit_note: boolean }
const SET: { items: object[]; facts: object[]; cases: CitationCase[] } = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../eval_data/benchmark_fr/citation_gate_T032_cases.json'), 'utf8'));
const CITATION_NOTE = 'RepoGuide could not match a citation';
const UNIT_NOTE = 'RepoGuide could not confirm a unit';

function gate(answer: string, gaps: string[] = []): GateResult {
    const shape = { role: 'implementation', retrieval_signal: 'test', score: 1, confidence: 1, extractionMethod: 'tree_sitter' };
    const packet = { query: 'q', plan: { confidence_mode: 'exact' }, items: SET.items.map(i => ({ ...shape, ...i })), facts: SET.facts.map(f => ({ ...shape, ...f })), coverage: [], gaps, coverageScore: 1, tokenEstimate: 0 };
    return new AnswerGate().verify(answer, packet as unknown as EvidencePacket);
}

/** What differs from the expectation; empty when the case passes. */
function problems(c: CitationCase): string[] {
    const r = gate(c.answer);
    const out: string[] = [];
    const flagged = (n: string) => r.unsupported_claims.some(u => u === `Numeric: ${n}` || u.startsWith(`Numeric: ${n} `));
    const supported = (n: string) => r.supported_claims.includes(`Numeric: ${n}`);
    for (const n of c.flagged) { if (!flagged(n) || supported(n) || r.outcome !== 'block') { out.push(`${n} not withheld`); } }
    for (const n of c.ignored) { if (flagged(n) || supported(n)) { out.push(`${n} read as a value`); } }
    for (const n of c.supported) { if (!supported(n)) { out.push(`${n} not supported`); } }
    if (c.flagged.length === 0) {
        const note = c.citation_note || c.unit_note;
        if (r.outcome !== (note ? 'revise' : 'pass')) { out.push(`outcome ${r.outcome} ${r.unsupported_claims.join('; ')}`); }
        if (r.finalAnswer.includes(CITATION_NOTE) !== c.citation_note) { out.push('citation note'); }
        if (r.finalAnswer.includes(UNIT_NOTE) !== c.unit_note) { out.push('unit note'); }
    }
    return out;
}

for (const group of ['marker', 'right_prose', 'wrong_prose', 'fail_closed']) {
    test(`pre-registered cases: ${group}`, () => {
        const failed = SET.cases.filter(c => c.group === group).map(c => [c.id, ...problems(c)]).filter(p => p.length > 1);
        assert.deepEqual(failed, []);
    });
}

test('a wrong number is withheld next to every kind of marker, on either side of it', () => {
    const markers = ['[id: lib/connection.js::terminate::method::25]', '[id: lib/connection.js::close::method::13]', '[id: lib/core/AxiosHeaders.js::[Symbol.iterator]::method::391]',
        '[id: 837b5d1ac9cd8afbe3d4004e17642478]', 'lib/connection.js:22', 'connection.js:20-23'];
    for (const marker of markers) {
        for (const wrong of ['3', '13', '20', '22', '25', '300', '391', '45000', '45 seconds', '25 seconds']) {
            const n = wrong.split(' ')[0];
            for (const answer of [`\`CLOSE_TIMEOUT\` is ${wrong} ${marker}.`, `\`CLOSE_TIMEOUT\` is ${wrong} (${marker}).`, `See ${marker}: \`CLOSE_TIMEOUT\` is ${wrong}.`]) {
                const r = gate(answer);
                assert.equal(r.outcome, 'block', answer);
                assert.ok(!r.supported_claims.includes(`Numeric: ${n}`), answer);
            }
        }
    }
});

test('an unmatched citation is named in the answer and keeps the check from counting as supported', () => {
    const answer = 'The timer uses `CLOSE_TIMEOUT` (30000) [id: lib/connection.js::close::method::13].';
    const r = gate(answer);
    assert.equal(r.finalAnswer, `${answer}\n\n> ${CITATION_NOTE}: \`[id: lib/connection.js::close::method::13]\` is not in the evidence. The file and the name are, so check the line before you rely on it.`);
    assert.equal(r.checks!.find(c => c.checkId === '1')!.result, 'skipped');
    assert.equal(detectAbstention(r.finalAnswer), detectAbstention(answer), 'the note must not make the answer look like an abstention');
    const two = gate(`${answer} See [id: lib/connection.js::Connection::class::7].`, ['a missing fact']);
    assert.match(two.finalAnswer, /^The evidence does not determine[\s\S]*could not match a citation in 2 places/);
});

let repo: CheckerRepo | undefined;
after(() => repo?.dispose());
test('check_claims never confirms a value that has a marker in it', async () => {
    repo = await checkerRepo([{ 'lib/a.js': 'const TIMEOUT_MS = 30000;\nmodule.exports = { TIMEOUT_MS };\n' }]);
    const verdict = async (value: string) => (await checkClaims([{ type: 'value_of', subject: 'TIMEOUT_MS', value }], repo!.stores))[0].verdict;
    assert.equal(await verdict('30 seconds'), 'confirmed');
    for (const value of ['30000 [id: lib/a.js::TIMEOUT_MS::constant::1]', '30 seconds [id: x::5]', '[id: lib/a.js::TIMEOUT_MS::constant::30000]', 'lib/a.js:30000']) {
        assert.equal(await verdict(value), 'cannot_determine', value);
    }
});
