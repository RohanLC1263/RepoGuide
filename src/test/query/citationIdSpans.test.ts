import test from 'node:test';
import * as assert from 'node:assert/strict';
import { CitableEvidence, findCitations, isWithinCitation } from '../../query/citationIdSpans';

/**
 * Unit coverage for the bracket parser itself, isolated from the two checks that consume it
 * (see answerGateCitationIdBrackets.test.ts for the end-to-end ledger #64 reproductions).
 */

const at = (id: string, file = id.split('::')[0], startLine = 1, endLine = 60, content = ''): CitableEvidence => ({ id, file, startLine, endLine, content });
const EVIDENCE = ['data/sampler.go::sample::function::57', 'd53c4fd4de3049ddc0217d7f3e53d497', 'a.py::f::function::1', 'b.py::g::function::2', 'x.py::f::function::57'].map(id => at(id));

test('findCitations finds a compound unit id, in the real shape evidencePrompt.ts produces', () => {
    const answer = 'The output is handled here [id: data/sampler.go::sample::function::57].';
    const spans = findCitations(answer, EVIDENCE);
    assert.equal(spans.length, 1);
    assert.equal(spans[0].id, 'data/sampler.go::sample::function::57');
    assert.equal(answer.slice(spans[0].start, spans[0].end), '[id: data/sampler.go::sample::function::57]');
});

test('findCitations finds a bare fact hash id', () => {
    const answer = 'Parsed via util.ParseFloat [id: d53c4fd4de3049ddc0217d7f3e53d497].';
    const spans = findCitations(answer, EVIDENCE);
    assert.equal(spans.length, 1);
    assert.equal(spans[0].id, 'd53c4fd4de3049ddc0217d7f3e53d497');
});

test('findCitations finds every bracket in order, including several in one answer', () => {
    const answer = 'First [id: a.py::f::function::1], then [id: b.py::g::function::2].';
    const spans = findCitations(answer, EVIDENCE);
    assert.deepEqual(spans.map(s => s.id), ['a.py::f::function::1', 'b.py::g::function::2']);
    assert.ok(spans[0].start < spans[1].start, 'spans must be in appearance order');
});

test('findCitations finds nothing in an answer with no brackets', () => {
    assert.deepEqual(findCitations('Plain prose with no citations at all.', EVIDENCE), []);
});

test('isWithinCitation is true only for an occurrence fully inside a span', () => {
    const answer = 'Line [id: x.py::f::function::57] end.';
    const spans = findCitations(answer, EVIDENCE);
    const trailingNumberIndex = answer.lastIndexOf('57');
    assert.equal(isWithinCitation(trailingNumberIndex, 2, spans), true);
    // The word "Line" at the very start of the answer is not inside the bracket.
    assert.equal(isWithinCitation(0, 4, spans), false);
});

test('isWithinCitation is false for an occurrence that only partially overlaps a span boundary', () => {
    const answer = '[id: a.py::f::function::1]';
    const spans = findCitations(answer, EVIDENCE);
    // A hypothetical 3-char occurrence starting one character before the closing bracket would
    // extend past `end` -- must not count as "within".
    assert.equal(isWithinCitation(spans[0].end - 1, 3, spans), false);
});

test('findCitations tells a known id, a made-up line and a file location apart, and drops the rest', () => {
    const evidence = [at('src/a.js::Box::class::5', 'src/a.js', 5, 29, 'class Box { close() {} }'), at('src/a.js::[Symbol.iterator]::method::9', 'src/a.js', 9, 11)];
    const kinds = (text: string) => findCitations(text, evidence).map(c => [c.kind, c.id]);
    assert.deepEqual(kinds('[id: src/a.js::[Symbol.iterator]::method::9] [id: src/a.js::close::method::13] a.js:7 src/a.js:5-29.'),
        [['known', 'src/a.js::[Symbol.iterator]::method::9'], ['near_miss', 'src/a.js::close::method::13'], ['location', 'a.js:7'], ['location', 'src/a.js:5-29']]);
    for (const text of ['[id: src/a.js::close::method::30]', '[id: src/a.js::close::method::0]', '[id: src/a.js::clos::method::13]', '[id: src/a.js::close::setting::13]', '[id: a.js::close::method::13]',
        '[id: src/a.js::close::method::13', '[id: src/a.js::close::method::13 or 14]', 'a.js:4', 'a.js:29-30', 'a.js:9-7', 'a.js:7.5', 'a.js:7:2', 'a.js:7ms', 'a.js:7 ms', 'data.js:7', 'other/a.js:7']) {
        assert.deepEqual(kinds(text), [], text);
    }
});
