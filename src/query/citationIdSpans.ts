/**
 * Locates the `[id: <value>]` citation brackets a model is instructed to cite evidence with
 * (`evidencePrompt.ts`'s "cited with the item id, e.g. [id: 123]" rule; the real header a model
 * actually sees is `formatItem()`'s `--- Item [id: ${item.id}] | ... ---`, and
 * `evidenceExplainSelectionPrompt.ts` uses the identical `[id: ${item.id}]` shape).
 *
 * WHY THIS EXISTS (ledger #64). `item.id` is not the short decimal number the prompt's own
 * illustrative example shows -- for a logical unit it is a compound string built by
 * `logicalUnitExtractor.ts`'s `buildUnit()` as `${filePath}::${symbol ?? 'block'}::${type}::
 * ${startLine}` (e.g. `data/sampler.go::sample::function::57`), and for a fact it is a bare hash
 * (e.g. `d53c4fd4de3049ddc0217d7f3e53d497`). A model that follows the instruction literally and
 * cites `[id: data/sampler.go::sample::function::57]` produces a bracket whose trailing segment
 * is a real number and whose middle segments can be snake_case-shaped text -- both of which two
 * separate downstream checks were reading as claims the answer made, rather than as citation
 * metadata:
 *   - `AnswerGate` check 1 (numeric claims) scanned the answer for `\d+` tokens with no idea a
 *     citation bracket could contain one, so `57` was flagged as an unsupported numeric claim.
 *   - `citationVerifier.ts`'s `extractCitedSymbolClaims` paired any snake_case/camelCase token
 *     near a file mention as a claimed symbol -- and a citation's own kind/role segment
 *     (`whole_file_fallback`, `block`) sits directly next to the citation's own file path, so it
 *     was paired and reported as "does not appear anywhere in <file>".
 *
 * This module is the single place that recognizes the bracket shape, so both checks agree on
 * what one looks like instead of maintaining separate parsers for the same token.
 *
 * Deliberately narrow: a caller must additionally confirm a span's `id` matches a REAL item or
 * fact id in the packet actually being verified (see `answerGate.ts`'s `isKnownCitationId`)
 * before treating anything inside the span as citation metadata rather than a claim. A bracket
 * whose id does not resolve to real evidence is not a citation this pipeline produced, so nothing
 * inside it is exempted -- a model cannot dodge either check by wrapping a fabricated claim in a
 * `[id: ...]`-shaped string.
 */

export interface CitationIdSpan {
    /** Index of the bracket's opening `[`. */
    start: number;
    /** Index one past the bracket's closing `]`. */
    end: number;
    /** The trimmed text between `id:` and `]` -- compared against real item/fact ids. */
    id: string;
}

const CITATION_ID_BRACKET = /\[id:\s*([^\]]+?)\s*\]/g;

/** Every `[id: <value>]` bracket in `answer`, in order of appearance. */
export function findCitationIdSpans(answer: string): CitationIdSpan[] {
    const spans: CitationIdSpan[] = [];
    const regex = new RegExp(CITATION_ID_BRACKET.source, 'g');
    let match: RegExpExecArray | null;
    while ((match = regex.exec(answer)) !== null) {
        spans.push({ start: match.index, end: match.index + match[0].length, id: match[1] });
    }
    return spans;
}

/** True when the half-open range `[index, index + length)` falls entirely inside one of `spans`. */
export function isWithinCitationIdSpan(index: number, length: number, spans: CitationIdSpan[]): boolean {
    return spans.some(span => index >= span.start && index + length <= span.end);
}
