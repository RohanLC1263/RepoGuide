import { LogicalUnitType } from '../indexing/logicalUnitTypes';
import { unitAfterNumber } from '../checker/quantity';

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
 * Deliberately narrow (T-032, ledger #176; `docs/design/UNIT_AWARE_GATE.md` section 8). Text counts
 * as a citation only when the packet being verified backs it up:
 *   - `known`: the id is exactly that of an item or fact in the packet;
 *   - `near_miss`: a well-formed unit id whose file, symbol and type are in the evidence but whose
 *     line is not. The model made the line up, so the caller must tell the reader;
 *   - `location`: `file.js:20-23` inside the lines of an evidence entry.
 * Anything else (a missing bracket, extra text, an unknown file) is not a citation, and the caller
 * checks its contents like any other text -- a claim cannot dodge a check by looking like a citation.
 */

export interface CitationSpan {
    /** Index of the citation's first character. */
    start: number;
    /** Index one past its last character. */
    end: number;
    /** The id, or the location as written. */
    id: string;
    kind: 'known' | 'near_miss' | 'location';
}

export interface CitableEvidence { id: string | number; file: string; startLine: number; endLine: number; content: string }

/** Exhaustive by type, so a new unit type cannot be forgotten here. */
const UNIT_TYPES: Record<LogicalUnitType, true> = {
    function: true, method: true, class: true, interface: true, file: true, type_alias: true, constant: true, constant_block: true, import_block: true,
    prompt_template: true, config_block: true, branch: true, if: true, for: true, while: true, switch: true, try: true, whole_file_fallback: true
};

const ID_OPENING = /\[id:\s*/g;
const UNIT_ID = /^(.+?)::(.+)::([a-z_]+)::(\d+)$/;
const FILE_LOCATION = /(?<![\w./\\@-])([\w@.-]+(?:\/[\w@.-]+)*\.[A-Za-z]\w*):(\d+)(?:-(\d+))?(?![\w:]|\.\d|-\d)/g;

const slashes = (p: string) => p.replace(/\\/g, '/');

function hasWord(text: string, word: string): boolean {
    return new RegExp(`(?<![\\w$])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`).test(text);
}

function isNearMiss(id: string, evidence: CitableEvidence[]): boolean {
    const m = UNIT_ID.exec(id);
    if (!m || !Object.prototype.hasOwnProperty.call(UNIT_TYPES, m[3])) {
        return false;
    }
    const sameFile = evidence.filter(e => slashes(e.file) === slashes(m[1]));
    const line = Number(m[4]);
    if (line < 1 || !sameFile.some(e => line <= e.endLine)) {
        return false;
    }
    const prefix = id.slice(0, -m[4].length);
    return sameFile.some(e => String(e.id).startsWith(prefix) && /^\d+$/.test(String(e.id).slice(prefix.length)) || hasWord(e.content, m[2]));
}

/** Every citation in `answer` that `evidence` backs up, in order of appearance. */
export function findCitations(answer: string, evidence: CitableEvidence[]): CitationSpan[] {
    const spans: CitationSpan[] = [];
    const ids = [...new Set(evidence.map(e => String(e.id)))].filter(Boolean);
    for (const opening of answer.matchAll(ID_OPENING)) {
        const from = opening.index + opening[0].length;
        // A known id is matched as a whole: `...::[Symbol.iterator]::method::391` holds a `]` itself.
        for (const id of ids.filter(i => answer.startsWith(i, from))) {
            const close = /^\s*\]/.exec(answer.slice(from + id.length, from + id.length + 20));
            if (close) {
                spans.push({ start: opening.index, end: from + id.length + close[0].length, id, kind: 'known' });
                break;
            }
        }
        if (spans[spans.length - 1]?.start === opening.index) {
            continue;
        }
        const written = /^([^\]\n]+?)\s*\]/.exec(answer.slice(from, from + 500));
        if (written && isNearMiss(written[1], evidence)) {
            spans.push({ start: opening.index, end: from + written[0].length, id: written[1], kind: 'near_miss' });
        }
    }
    for (const m of answer.matchAll(FILE_LOCATION)) {
        const first = Number(m[2]), last = Number(m[3] ?? m[2]), end = m.index + m[0].length;
        const cited = evidence.some(e => (slashes(e.file) === m[1] || slashes(e.file).endsWith(`/${m[1]}`)) && first >= 1 && first >= e.startLine && first <= last && last <= e.endLine);
        if (cited && !unitAfterNumber(answer.slice(end, end + 20))) {
            spans.push({ start: m.index, end, id: m[0], kind: 'location' });
        }
    }
    return spans.sort((a, b) => a.start - b.start);
}

/** True when the half-open range `[index, index + length)` falls entirely inside one of `spans`. */
export function isWithinCitation(index: number, length: number, spans: CitationSpan[]): boolean {
    return spans.some(span => index >= span.start && index + length <= span.end);
}
