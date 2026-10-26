/**
 * Passage "shape" classifier: code-like vs. prose-like, purely from content text.
 *
 * WHY THIS EXISTS. `docs/engineering-log/ALL_8_ISSUES_EVIDENCE_2026-09-06.md` #1 confirmed
 * both cross-encoder reranker backends this project can run (`bge-reranker-base`,
 * `ms-marco-MiniLM-L-6-v2`) systematically prefer prose/docstring-shaped passages over
 * code-shaped ones for the same question, even when the code passage is the decisive,
 * correct evidence -- 8 of 8 tested (question, passage) pairs across both backends,
 * including a synthetic pair with no relation to any real codebase, which rules out
 * "this repo's docstrings happen to be well-written" as the explanation. There is no
 * reranker-side parameter fix: both offered backends show the identical bias, and no
 * differently-trained cross-encoder is available on this stack.
 *
 * This classifier is the corroborating signal `crossEncoderReranker.ts` uses to identify
 * candidates the bias is likely to have mis-scored, so a bounded correction (see
 * `CODE_SHAPE_RANK_FLOOR` there) can apply -- never to gate anything on its own.
 *
 * VALIDATION. `docs/engineering-log/ISSUES_1_3_5_GAP_CLOSURE_2026-09-06.md` #1 Gap A tested
 * this exact scoring formula against a real, mechanically-extracted (not hand-picked) sample:
 * 1,374 real prose/comment/docstring candidates and 18,124 real code candidates from
 * CraftConnect, axios, and RepoGuide's own source. Full-population result: 6.6% false-positive
 * rate (prose misclassified as code), 97.0% precision, 99.5% recall, versus 80.8% FP / 72.9%
 * precision for a naive version that credits indentation on comment-syntax lines. One disclosed
 * residual: vocabulary-free docstring BODY content (no `#`/`//`/`*` markers at all, e.g. a terse
 * parameter list) has neither comment syntax nor sentence punctuation, so no signal here can see
 * it -- a known, accepted miss, not a blocker.
 */

/**
 * A line's leading `#`, `//`, `*`, or `/*` marks it as comment/doc syntax regardless of
 * indentation. A bare block-comment closing line (just a `*` then a `/`, with nothing else) is
 * deliberately included too -- an earlier cut of this excluded it via a negative lookahead meant
 * to avoid double-counting the opening `/*`, which left a 2-line JSDoc block's closing line
 * uncredited, diluting comment density exactly on the shortest (and most common) comment
 * blocks. Real data (see the gap-closure report) showed that fix alone cut the false-positive
 * rate on the sampled prose blocks by more than half.
 */
const COMMENT_LINE = /^[ \t]*(#|\/\/|\*|\/\*)/;

/** First significant word of a code-shape token vocabulary, used only for the raw signal below. */
const CODE_KEYWORDS = /\b(def|class|function|return|import|const|let|var|async|await|self|this)\b/g;

/**
 * Returns `codeSignal - proseSignal`. Positive means code-shaped, non-positive means
 * prose-shaped. Exposed as a raw score (not just a boolean) so a caller can also reason about
 * how confidently code-shaped something is, if that's ever needed.
 */
export function classifyPassageShape(text: string): number {
    const lines = text.split('\n').filter(l => l.trim().length > 0);
    if (lines.length === 0) {
        return 0;
    }

    const commentLines = lines.filter(l => COMMENT_LINE.test(l)).length;
    const commentDensity = commentLines / lines.length;

    // Indentation is only counted on non-comment lines. A comment block's indentation reflects
    // the code it sits inside, not its own content -- crediting it as a code signal is exactly
    // the bug that produced the original heuristic's 80.8% false-positive rate on real indented
    // comment/docstring blocks.
    const nonCommentLines = lines.filter(l => !COMMENT_LINE.test(l));
    const indented = nonCommentLines.length > 0
        ? nonCommentLines.filter(l => /^[ \t]+\S/.test(l)).length / nonCommentLines.length
        : 0;

    const codeKeywords = (text.match(CODE_KEYWORDS) || []).length;
    const braces = (text.match(/[{}();]/g) || []).length;
    const assignments = (text.match(/[a-zA-Z_][a-zA-Z0-9_.]*\s*=[^=]/g) || []).length;
    const sentenceEnds = (text.match(/[.!?]\s+[A-Z]/g) || []).length;
    const wordsPerLine = lines.reduce((sum, l) => sum + l.trim().split(/\s+/).length, 0) / lines.length;

    const codeSignal = indented * 3 + codeKeywords * 0.5 + braces * 0.1 + assignments * 0.5;
    // commentDensity is the multiple-corroborating-signal fix: a block that is mostly
    // comment-syntax lines is prose almost by definition, independent of how it's indented.
    const proseSignal = sentenceEnds * 1.5 + Math.max(0, wordsPerLine - 8) * 0.3 + commentDensity * 4;

    return codeSignal - proseSignal;
}

/** Convenience boolean wrapper -- `classifyPassageShape(text) > 0`. */
export function isCodeShaped(text: string): boolean {
    return classifyPassageShape(text) > 0;
}
