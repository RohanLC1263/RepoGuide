import test from 'node:test';
import * as assert from 'node:assert/strict';
import { findCitationIdSpans, isWithinCitationIdSpan } from '../../query/citationIdSpans';

/**
 * Unit coverage for the bracket parser itself, isolated from the two checks that consume it
 * (see answerGateCitationIdBrackets.test.ts for the end-to-end ledger #64 reproductions).
 */

test('findCitationIdSpans finds a compound unit id, in the real shape evidencePrompt.ts produces', () => {
    const answer = 'The output is handled here [id: data/sampler.go::sample::function::57].';
    const spans = findCitationIdSpans(answer);
    assert.equal(spans.length, 1);
    assert.equal(spans[0].id, 'data/sampler.go::sample::function::57');
    assert.equal(answer.slice(spans[0].start, spans[0].end), '[id: data/sampler.go::sample::function::57]');
});

test('findCitationIdSpans finds a bare fact hash id', () => {
    const answer = 'Parsed via util.ParseFloat [id: d53c4fd4de3049ddc0217d7f3e53d497].';
    const spans = findCitationIdSpans(answer);
    assert.equal(spans.length, 1);
    assert.equal(spans[0].id, 'd53c4fd4de3049ddc0217d7f3e53d497');
});

test('findCitationIdSpans finds every bracket in order, including several in one answer', () => {
    const answer = 'First [id: a.py::f::function::1], then [id: b.py::g::function::2].';
    const spans = findCitationIdSpans(answer);
    assert.deepEqual(spans.map(s => s.id), ['a.py::f::function::1', 'b.py::g::function::2']);
    assert.ok(spans[0].start < spans[1].start, 'spans must be in appearance order');
});

test('findCitationIdSpans finds nothing in an answer with no brackets', () => {
    assert.deepEqual(findCitationIdSpans('Plain prose with no citations at all.'), []);
});

test('isWithinCitationIdSpan is true only for an occurrence fully inside a span', () => {
    const answer = 'Line [id: x.py::f::function::57] end.';
    const spans = findCitationIdSpans(answer);
    const trailingNumberIndex = answer.lastIndexOf('57');
    assert.equal(isWithinCitationIdSpan(trailingNumberIndex, 2, spans), true);
    // The word "Line" at the very start of the answer is not inside the bracket.
    assert.equal(isWithinCitationIdSpan(0, 4, spans), false);
});

test('isWithinCitationIdSpan is false for an occurrence that only partially overlaps a span boundary', () => {
    const answer = '[id: a.py::f::function::1]';
    const spans = findCitationIdSpans(answer);
    // A hypothetical 3-char occurrence starting one character before the closing bracket would
    // extend past `end` -- must not count as "within".
    assert.equal(isWithinCitationIdSpan(spans[0].end - 1, 3, spans), false);
});
