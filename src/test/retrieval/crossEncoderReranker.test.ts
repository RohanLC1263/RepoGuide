import test from 'node:test';
import * as assert from 'node:assert/strict';
import { CrossEncoderReranker, resolveRerankerBackend, sigmoid, applyShapeRankCorrection } from '../../retrieval/crossEncoderReranker';
import { EvidenceItem } from '../../query/evidencePacket';

/**
 * The reranker's job is to change WHICH evidence survives the context budget. The packer
 * sorts by `score + 0.75 * lexicalRelevance`, so these tests are mostly about failure
 * modes and score scale -- a correct ranking written at the wrong magnitude is a no-op,
 * which is exactly what the first working version did (top hit at 0.002 against
 * competitors at 0.9).
 */

function item(id: string, file: string, score: number): EvidenceItem {
    return {
        id, file, startLine: 1, endLine: 5, role: 'implementation' as never, type: 'function',
        content: `content of ${file}`, retrieval_signal: 'lance_store', score,
        confidence: 1, extractionMethod: 'tree_sitter' as never
    } as EvidenceItem;
}

test('unknown or absent configuration disables reranking rather than guessing', () => {
    assert.equal(resolveRerankerBackend(undefined), 'off');
    assert.equal(resolveRerankerBackend('off'), 'off');
    assert.equal(resolveRerankerBackend('nonsense'), 'off');
    assert.equal(resolveRerankerBackend('bge'), 'bge');
    assert.equal(resolveRerankerBackend('minilm'), 'minilm');
});

test('sigmoid maps cross-encoder logits onto the [0,1] scale the packer assumes', () => {
    assert.equal(sigmoid(0), 0.5);
    assert.ok(sigmoid(-10) < 0.001);
    assert.ok(sigmoid(10) > 0.999);
});

test('a failing model degrades to the existing order instead of costing an answer', async () => {
    const reranker = new CrossEncoderReranker('bge');
    // Force the failure path without touching the network.
    (reranker as unknown as { pipelinePromise: Promise<unknown> }).pipelinePromise =
        Promise.reject(new Error('offline'));
    const items = [item('a', 'x.py', 0.4), item('b', 'y.py', 0.9)];
    const outcome = await reranker.rerank('where is x', items);
    assert.equal(outcome.reranked, 0);
    assert.equal(items[0].score, 0.4, 'original scores must be left untouched');
    assert.equal(items[1].score, 0.9);
});

test('an empty packet is a no-op, not an error', async () => {
    const reranker = new CrossEncoderReranker('minilm');
    const outcome = await reranker.rerank('anything', []);
    assert.equal(outcome.reranked, 0);
});

test('once failed it stays failed, rather than retrying a broken model every query', async () => {
    const reranker = new CrossEncoderReranker('bge');
    (reranker as unknown as { pipelinePromise: Promise<unknown> }).pipelinePromise =
        Promise.reject(new Error('offline'));
    await reranker.rerank('q', [item('a', 'x.py', 0.5)]);
    const second = await reranker.rerank('q', [item('a', 'x.py', 0.5)]);
    assert.ok(second.durationMs < 50, 'second call must short-circuit');
});

/**
 * issue #1: code-vs-prose shape-bias correction. `docs/engineering-log/
 * ALL_8_ISSUES_EVIDENCE_2026-09-06.md` #1 confirmed both offered backends systematically score
 * code-shaped passages below prose/docstring-shaped ones for the same question, even when the
 * code passage is the decisive evidence. These tests cover `applyShapeRankCorrection` directly
 * (no real ONNX model needed -- same reasoning as `computeDegradedChannels`'s own tests
 * elsewhere), plus one integration-level test exercising the full `rerank()` path with a
 * stubbed pipeline reproducing the real motivating case's bias shape end to end.
 */

// Real content, verbatim from CraftConnect's app/llm_backends/llm_router.py get_backend()
// (docstring excluded -- tested separately below as the competing prose passage), preserving
// the file's own multi-line call formatting. An earlier cut of this test hand-collapsed each
// call onto one line, which changed the passage's real shape enough to land exactly on
// isCodeShaped's `> 0` boundary (score 0, i.e. classified as prose) -- a real trap for any
// caller that reformats code before classifying it, not just a test-authoring slip. Using the
// file's actual formatting is what makes this test representative of what production really
// classifies.
const REAL_GET_BACKEND_CODE =
    'fallback_order = []\n\n' +
    'if self.backends["nova2"].is_available():\n' +
    '    fallback_order.append("nova2")\n' +
    '    logger.info(\n' +
    '        "[LLMRouter] Nova2 available. "\n' +
    '        "Using as primary backend."\n' +
    '    )\n' +
    'else:\n' +
    '    logger.warning(\n' +
    '        "[LLMRouter] Nova2 unavailable. "\n' +
    '        "Falling back to Groq as primary."\n' +
    '    )\n\n' +
    'fallback_order.extend([\n' +
    '    "groq",\n' +
    '    "gemini",\n' +
    '    "ollama",\n' +
    '    "mock"\n' +
    '])';

const REAL_LLM_ROUTER_DOCSTRING =
    'Routes LLM requests through ordered fallback chain.\n\n' +
    'Priority Order (LOCKED):\n' +
    '1. Gemini (Primary)\n' +
    '2. Groq (Fallback when Gemini quota exceeded)\n' +
    '3. Ollama (Optional/Future - not required)\n' +
    '4. Mock (Last resort - always succeeds)';

function itemWithProvenance(
    id: string, file: string, content: string, score: number,
    ranks?: { bm25Rank?: number; vectorRank?: number }
): EvidenceItem {
    const base = item(id, file, score);
    base.content = content;
    if (ranks) {
        (base as unknown as { provenance: { metadata: Record<string, unknown> } }).provenance = {
            metadata: { bm25Rank: ranks.bm25Rank, vectorRank: ranks.vectorRank }
        };
    }
    return base;
}

test('applyShapeRankCorrection lifts a code-shaped item with a strong pre-rerank rank that scored below the floor', () => {
    const codeItem = itemWithProvenance('get_backend', 'llm_router.py', REAL_GET_BACKEND_CODE, 0.31, { bm25Rank: 30, vectorRank: 4 });
    const lifted = applyShapeRankCorrection([codeItem]);
    assert.equal(lifted, 1);
    assert.equal(codeItem.score, 0.5);
});

test('applyShapeRankCorrection never lowers a score, even when the gate matches', () => {
    const codeItem = itemWithProvenance('get_backend', 'llm_router.py', REAL_GET_BACKEND_CODE, 0.97, { bm25Rank: 30, vectorRank: 4 });
    applyShapeRankCorrection([codeItem]);
    assert.equal(codeItem.score, 0.97, 'a score already above the floor must be left untouched');
});

test('applyShapeRankCorrection does not touch a prose-shaped item, regardless of rank', () => {
    const proseItem = itemWithProvenance('docstring', 'llm_router.py', REAL_LLM_ROUTER_DOCSTRING, 0.2, { bm25Rank: 1, vectorRank: 1 });
    const lifted = applyShapeRankCorrection([proseItem]);
    assert.equal(lifted, 0);
    assert.equal(proseItem.score, 0.2, 'prose must never be lifted by this correction');
});

test('applyShapeRankCorrection does not touch a code-shaped item with no pre-rerank rank signal at all', () => {
    // Simulates an item sourced from a provider other than hybrid_retrieval (issue #1's
    // disclosed scope limit) -- no provenance.metadata at all, so bestPreRerankRank is null.
    const codeItem = item('get_backend', 'llm_router.py', 0.31);
    codeItem.content = REAL_GET_BACKEND_CODE;
    const lifted = applyShapeRankCorrection([codeItem]);
    assert.equal(lifted, 0);
    assert.equal(codeItem.score, 0.31);
});

test('applyShapeRankCorrection does not touch a code-shaped item whose rank is weak on both channels', () => {
    const codeItem = itemWithProvenance('deep-in-results', 'llm_router.py', REAL_GET_BACKEND_CODE, 0.31, { bm25Rank: 30, vectorRank: 25 });
    const lifted = applyShapeRankCorrection([codeItem]);
    assert.equal(lifted, 0, 'rank 25 on the only qualifying channel is not "strong" -- must not fire');
});

test('applyShapeRankCorrection qualifies on the BEST of the two channels, not both', () => {
    // Mirrors the real motivating case exactly: BM25 rank 30 (weak) but vector rank 4 (strong)
    // -- one strong channel is enough.
    const codeItem = itemWithProvenance('get_backend', 'llm_router.py', REAL_GET_BACKEND_CODE, 0.31, { bm25Rank: 30, vectorRank: 4 });
    const lifted = applyShapeRankCorrection([codeItem]);
    assert.equal(lifted, 1);
});

test('INTEGRATION: the real motivating case (get_backend vs. its class docstring) is corrected end to end through rerank()', async () => {
    const reranker = new CrossEncoderReranker('bge');
    // Stub the pipeline (same technique the failure-path tests above already use) to reproduce
    // the REAL measured bias shape from ALL_8_ISSUES_EVIDENCE_2026-09-06.md #1's direct backend
    // test: bge sigmoid 0.207 (prose) vs 0.022 (code) for this exact pair -- expressed here as
    // raw logits whose relative order and rough magnitude gap match that measurement.
    const fakeLogits = { docstring: 2.0, code: -3.0 };
    (reranker as unknown as { pipelinePromise: Promise<unknown> }).pipelinePromise = Promise.resolve({
        tokenizer: (_texts: string[], _opts: unknown) => ({ _dummy: true }),
        model: async (_inputs: unknown) => ({
            logits: { data: new Float32Array([fakeLogits.docstring, fakeLogits.code]) }
        })
    });

    const docstringItem = itemWithProvenance('docstring', 'llm_router.py', REAL_LLM_ROUTER_DOCSTRING, 0.4);
    const codeItem = itemWithProvenance('get_backend', 'llm_router.py', REAL_GET_BACKEND_CODE, 0.35, { bm25Rank: 30, vectorRank: 4 });

    const outcome = await reranker.rerank('What is the fallback logic for get_backend?', [docstringItem, codeItem]);

    assert.equal(outcome.reranked, 2);
    // Without correction the code item would sit at RERANK_FLOOR (0.3, the min-max minimum of
    // a 2-item batch) -- reproducing the real bias. WITH correction, its strong pre-rerank rank
    // and code shape must lift it back to the calibrated floor.
    assert.equal(outcome.shapeCorrected, 1, 'exactly the code-shaped, strongly-ranked item must be corrected');
    assert.equal(codeItem.score, 0.5, 'the decisive code evidence must be restored to the calibrated floor, not left compressed near RERANK_FLOOR');
    assert.ok(docstringItem.score > codeItem.score, 'the correction is a floor, not an override -- it must not artificially outrank a genuinely strong prose competitor');
});
