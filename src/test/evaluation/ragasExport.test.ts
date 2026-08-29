import test from 'node:test';
import * as assert from 'node:assert/strict';
import { buildRetrievedContexts } from '../../query/queryDispatcher';
import { buildRagasExport, contextsForResult, formatContext, toJsonl } from '../../evaluation/ragasExport';
import { EvalRunResult, EvalQuestionResult, CapturedContext } from '../../evaluation/types';

/**
 * Covers the RAGAS capture + export path added for
 * docs/ACCURACY_EVALUATION_METHODOLOGY.md.
 *
 * The property that actually matters, and the one the methodology doc calls out as the gap:
 * every pre-existing capture on `CapturedContext` is an IDENTIFIER, and RAGAS's Context
 * Precision / Context Recall judge retrieved TEXT. So these assert on content, not on counts
 * -- a test that only checked `contexts.length > 0` would pass against a capture that
 * faithfully recorded file paths and no source at all, which is exactly the bug this path
 * exists to avoid.
 */

function evidence(over: Partial<any> = {}): any {
    return {
        id: 'e1', file: 'lib/core/Axios.js', startLine: 10, endLine: 20,
        role: 'implementation', type: 'snippet',
        content: 'function dispatchRequest(config) { return config; }',
        retrieval_signal: 'bm25', score: 1, confidence: 1, extractionMethod: 'heuristic',
        ...over
    };
}

test('buildRetrievedContexts carries the actual source text, not just identifiers', () => {
    const contexts = buildRetrievedContexts({
        items: [evidence({ id: 'i1', content: 'const CONFIG_TIMEOUT = 5000;' })],
        facts: []
    });

    assert.equal(contexts.length, 1);
    assert.equal(contexts[0].text, 'const CONFIG_TIMEOUT = 5000;',
        'the retrieved TEXT is the entire point -- an id/path-only capture is what this replaced');
    assert.equal(contexts[0].file, 'lib/core/Axios.js');
    assert.equal(contexts[0].kind, 'item');
});

test('buildRetrievedContexts includes facts, tagged distinctly from items', () => {
    const contexts = buildRetrievedContexts({
        items: [evidence({ id: 'i1', content: 'item body' })],
        facts: [evidence({ id: 'f1', file: 'lib/defaults/index.js', content: 'maxContentLength: -1' })]
    });

    assert.deepEqual(contexts.map(c => c.kind), ['item', 'fact']);
    // Facts carry the constant/threshold text that answers many location questions;
    // dropping them would understate Context Recall for exactly those.
    assert.equal(contexts[1].text, 'maxContentLength: -1');
    assert.equal(contexts[1].file, 'lib/defaults/index.js');
});

test('buildRetrievedContexts on an empty packet yields an empty list, not a throw', () => {
    assert.deepEqual(buildRetrievedContexts({ items: [], facts: [] }), []);
});

test('buildRetrievedContexts records only what the packer actually packed', () => {
    // The packet is the full retrieval result; the model only sees the budgeted subset.
    // Measured on a real axios run: ~480 retrieved vs ~16 packed. Capturing the unpacked
    // set would make RAGAS Context Precision judge ~30x more contexts than the model saw
    // and report a retrieval failure that did not happen.
    const contexts = buildRetrievedContexts(
        {
            items: [
                evidence({ id: 'kept', content: 'packed body' }),
                evidence({ id: 'dropped', content: 'budget-dropped body' })
            ],
            facts: [
                evidence({ id: 'fkept', content: 'packed fact' }),
                evidence({ id: 'fdropped', content: 'dropped fact' })
            ]
        },
        { itemIds: ['kept'], factIds: ['fkept'] }
    );

    assert.deepEqual(contexts.map(c => c.id), ['kept', 'fkept']);
    assert.ok(!contexts.some(c => c.text.includes('dropped')), 'budget-dropped evidence must not be exported');
});

test('buildRetrievedContexts with no packing info falls back to the whole packet', () => {
    // Absent packing information must not silently export zero contexts, which would read
    // as "retrieval returned nothing".
    const contexts = buildRetrievedContexts({
        items: [evidence({ id: 'a' }), evidence({ id: 'b' })],
        facts: []
    });
    assert.equal(contexts.length, 2);
});

test('formatContext prefixes the location, which is part of what a judge scores', () => {
    assert.equal(
        formatContext('lib/core/Axios.js', 10, 20, 'body'),
        'lib/core/Axios.js:10-20\nbody'
    );
    // Degenerate ranges fall back to the bare path rather than emitting "file:0-0".
    assert.equal(formatContext('a.js', NaN as unknown as number, 5, 'body'), 'a.js\nbody');
});

function result(over: Partial<EvalQuestionResult> = {}): EvalQuestionResult {
    const captured: CapturedContext = {
        retrievedChunkIds: ['i1'],
        retrievedArtifacts: [],
        topCitedFiles: ['lib/core/Axios.js'],
        citedFiles: ['lib/core/Axios.js'],
        retrievedContexts: [{
            id: 'i1', file: 'lib/core/Axios.js', startLine: 10, endLine: 20,
            kind: 'item', text: 'function dispatchRequest(config) {}'
        }]
    };
    return {
        id: 'q1', type: 'location', question: 'Where is dispatchRequest defined?',
        expectedAnswer: 'lib/core/dispatchRequest.js', answer: 'It is in lib/core/dispatchRequest.js.',
        controlEvents: {} as any, capturedContext: captured, confidence: null,
        scores: {} as any, notes: [],
        ...over
    } as EvalQuestionResult;
}

function run(results: EvalQuestionResult[]): EvalRunResult {
    return { results } as unknown as EvalRunResult;
}

test('buildRagasExport maps a run onto the exact RAGAS schema', () => {
    const { samples } = buildRagasExport(run([result()]));

    assert.equal(samples.length, 1);
    const s = samples[0];
    assert.equal(s.question, 'Where is dispatchRequest defined?');
    assert.equal(s.answer, 'It is in lib/core/dispatchRequest.js.');
    assert.equal(s.ground_truth, 'lib/core/dispatchRequest.js',
        'ground_truth IS the golden expectedAnswer -- that is why the existing schema was reused');
    assert.ok(Array.isArray(s.contexts), 'contexts must be a LIST; RAGAS scores each one separately');
    assert.equal(s.contexts.length, 1);
    assert.ok(s.contexts[0].includes('function dispatchRequest'), 'real text must survive into the export');
    assert.ok(s.contexts[0].includes('lib/core/Axios.js'));
});

test('contexts stay separate strings rather than being collapsed into one blob', () => {
    const r = result({
        capturedContext: {
            retrievedChunkIds: [], retrievedArtifacts: [], topCitedFiles: [], citedFiles: [],
            retrievedContexts: [
                { id: 'a', file: 'a.js', startLine: 1, endLine: 2, kind: 'item', text: 'alpha' },
                { id: 'b', file: 'b.js', startLine: 3, endLine: 4, kind: 'item', text: 'beta' }
            ]
        }
    });
    const { samples } = buildRagasExport(run([r]));
    assert.equal(samples[0].contexts.length, 2);
});

test('a run with no capture is reported as MISSING, distinct from retrieving nothing', () => {
    const noCapture = result({
        id: 'q-missing',
        capturedContext: { retrievedChunkIds: [], retrievedArtifacts: [], topCitedFiles: [], citedFiles: [] }
    });
    const retrievedNothing = result({
        id: 'q-empty',
        capturedContext: {
            retrievedChunkIds: [], retrievedArtifacts: [], topCitedFiles: [], citedFiles: [],
            retrievedContexts: []
        }
    });

    const { diagnostics } = buildRagasExport(run([noCapture, retrievedNothing]));

    // The distinction matters: one is a broken harness hook, the other is a real retrieval
    // result. Collapsing them would let a silent capture regression read as "retrieval got
    // worse" in the RAGAS numbers.
    assert.deepEqual(diagnostics.missingContexts, ['q-missing']);
    assert.deepEqual(diagnostics.emptyContexts, ['q-empty']);
});

test('blank-text contexts are dropped so they cannot be judged as retrieved evidence', () => {
    const r = result({
        capturedContext: {
            retrievedChunkIds: [], retrievedArtifacts: [], topCitedFiles: [], citedFiles: [],
            retrievedContexts: [
                { id: 'a', file: 'a.js', startLine: 1, endLine: 2, kind: 'item', text: '   ' },
                { id: 'b', file: 'b.js', startLine: 3, endLine: 4, kind: 'item', text: 'real' }
            ]
        }
    });
    assert.deepEqual(contextsForResult(r).length, 1);
});

test('golden-set drift in either direction is reported', () => {
    const goldenSet: any = {
        schemaVersion: '1.0', name: 'x',
        questions: [{ id: 'q1' }, { id: 'q-only-in-golden' }]
    };
    const { diagnostics } = buildRagasExport(run([result({ id: 'q1' }), result({ id: 'q-only-in-run' })]), goldenSet);

    assert.deepEqual(diagnostics.missingFromRun, ['q-only-in-golden']);
    assert.deepEqual(diagnostics.unexpectedInRun, ['q-only-in-run']);
});

test('toJsonl emits one parseable JSON object per line', () => {
    const { samples } = buildRagasExport(run([result({ id: 'q1' }), result({ id: 'q2' })]));
    const lines = toJsonl(samples).trim().split('\n');

    assert.equal(lines.length, 2);
    for (const line of lines) {
        const parsed = JSON.parse(line);
        for (const field of ['question', 'answer', 'contexts', 'ground_truth']) {
            assert.ok(field in parsed, `RAGAS requires \`${field}\` on every sample`);
        }
    }
});

test('toJsonl on an empty sample list produces an empty string, not a stray newline', () => {
    assert.equal(toJsonl([]), '');
});
