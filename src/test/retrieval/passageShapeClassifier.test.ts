import test from 'node:test';
import * as assert from 'node:assert/strict';
import { classifyPassageShape, isCodeShaped } from '../../retrieval/passageShapeClassifier';

/**
 * A representative slice of the real, mechanically-extracted sample this classifier was
 * validated against (docs/engineering-log/ISSUES_1_3_5_GAP_CLOSURE_2026-09-06.md #1 Gap A --
 * 1,374 real prose/comment candidates, 18,124 real code candidates, from CraftConnect, axios,
 * and RepoGuide's own source; full-population result: 6.6% false-positive rate, 97.0%
 * precision, 99.5% recall). Every string below is real content, verbatim from those
 * codebases, not invented for this test.
 */

test('a real indented comment block classifies as prose, not code (the original heuristic\'s failure shape)', () => {
    // axios, lib/core/AxiosError.js -- the exact shape that produced an 80.8% false-positive
    // rate under the original (pre-refinement) heuristic: consistent indentation, no real
    // code tokens, and it lives inside a function body.
    const text =
        '        // Make message enumerable to maintain backward compatibility\n' +
        '        // The native Error constructor sets message as non-enumerable,\n' +
        '        // but axios < v1.13.3 had it as enumerable';
    assert.ok(!isCodeShaped(text), 'an indented // comment block must not classify as code');
});

test('a real JSDoc block, including its closing */ line, classifies as prose', () => {
    // axios, lib/utils.js. Regression case for a bug found and fixed during Gap A: an earlier
    // cut of this classifier excluded a bare "*/" closer line from the comment-density count,
    // which under-credited short JSDoc blocks specifically.
    const text =
        '     * Determine if a value is a Date\n' +
        '     *\n' +
        '     * @param {*} val The value to test\n' +
        '     *\n' +
        '     * @returns {boolean} True if value is a Date, otherwise false\n' +
        '     */';
    assert.ok(!isCodeShaped(text), 'a JSDoc block must not classify as code, including its closing */ line');
});

test('a real Python docstring with prose sentences classifies as prose', () => {
    // CraftConnect, app/agents/output_validator.py module docstring.
    const text =
        '5-step validation pipeline:\n' +
        '1. Length validation\n' +
        '2. Forbidden pattern detection\n' +
        '3. Named entity validation\n' +
        '4. Citation validation\n' +
        '5. Confidence alignment verification';
    assert.ok(!isCodeShaped(text));
});

test('real Python code (a decisive fallback-chain branch) classifies as code', () => {
    // CraftConnect, app/llm_backends/llm_router.py get_backend() -- the exact motivating case
    // for issue #1's reranker correction. Verbatim, preserving the file's own multi-line call
    // formatting -- collapsing each call onto one line (an earlier cut of this test did) changes
    // the passage's real shape enough to land it right on the classifier's `> 0` boundary.
    const text =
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
    assert.ok(isCodeShaped(text));
});

test('real JS code (axios settle.js, a full function) classifies as code', () => {
    const text =
        'export default function settle(resolve, reject, response) {\n' +
        '  const validateStatus = response.config.validateStatus;\n' +
        '  if (!response.status || !validateStatus || validateStatus(response.status)) {\n' +
        '    resolve(response);\n' +
        '  } else {\n' +
        "    reject(new AxiosError('Request failed with status code ' + response.status));\n" +
        '  }\n' +
        '}';
    assert.ok(isCodeShaped(text));
});

test('a real config/constants block classifies as code', () => {
    const text =
        'FALLBACK_FONTS = {\n' +
        '    "Poppins": "Helvetica",\n' +
        '    "Poppins-Bold": "Helvetica-Bold",\n' +
        '    "Poppins-Medium": "Helvetica-Bold",\n' +
        '}';
    assert.ok(isCodeShaped(text));
});

test('KNOWN RESIDUAL: a vocabulary-free docstring body with no comment syntax still misclassifies as code', () => {
    // CraftConnect, app/agents/llm_client.py -- one of the 3 remaining real false positives at
    // full population scale. Disclosed, not fixed: this content has neither comment-syntax
    // markers (it's inside the docstring already, no per-line # or //) nor real sentence
    // punctuation for the classifier to see. This test documents the accepted miss so a future
    // change to the formula is forced to notice it, rather than silently "fixing" it back to a
    // passing assertion without addressing the actual gap.
    const text =
        'Async HTTP client for Ollama server running Mistral 7B\n' +
        'Architecture: Laptop (this client) → HTTP → Colab (Ollama + Mistral)\n' +
        'Uses httpx for non-blocking I/O and Connection Pooling.';
    assert.ok(isCodeShaped(text), 'documents a known, accepted miss -- see the module comment for why');
});

test('classifyPassageShape returns the raw signed score, not just a boolean', () => {
    const proseScore = classifyPassageShape('This is a plain sentence. It has real punctuation.');
    const codeScore = classifyPassageShape('def foo():\n    return self.bar(x, y)');
    assert.ok(proseScore <= 0);
    assert.ok(codeScore > 0);
});

test('empty text is treated as prose (score 0), not as an error', () => {
    assert.equal(classifyPassageShape(''), 0);
    assert.ok(!isCodeShaped(''));
});
