import * as fs from 'fs';
import * as path from 'path';
import { EvidencePacket } from './evidencePacket';
import { getAllIgnorePatterns, isIgnoredByPatterns } from '../indexing/fileWalker';
import { DeadFileGraphLookup, isEntryPointOrFrameworkWired } from './deadFileDetector';
import { detectFabricatedTechnologyClaims, hasAnyTechnologyClaim } from './technologyClaimVerifier';
import { verifyCitedSymbolClaims, extractCitedSymbolClaims } from './citationVerifier';
import { findCitations, isWithinCitation } from './citationIdSpans';
import { compareQuantity, unitAfterNumber } from '../checker/quantity';
import { verifyRelationClaims, detectRelationClaims } from './relationClaimVerifier';
import { evaluateUnnamedRelationClaims } from './callGraphRelationVerifier';
import { ConditionFact, verifyBranchClaims } from './branchConsistencyVerifier';
import { abstentionScope } from './abstentionVerifier';
import { isWithinWorkspace } from '../security/pathSafety';
import { isAbsolutePathAnyOs } from '../store/pathNormalization';
import { FunctionCallGraph } from '../comprehension/types';

/**
 * One numbered check's verdict on THIS answer, for the confidence-badge redesign
 * (ADR_2026-09-14_REASONING_VERIFICATION_ROOT_CAUSE_AND_DESIGN.md's Confidence badge
 * redesign step). `checkId` matches verify()'s own inline comment numbering ('1', '3b',
 * '6a2', '6c2', ...).
 *
 * `applicable` is the field the old confidenceFromGate() had no way to ask: whether this
 * check found ANYTHING of its shape in the answer to evaluate at all. Most checks are
 * inapplicable to most answers (an answer with no numbers has nothing for check 1 to do),
 * and treating "never applied" the same as "applied and passed" is exactly how
 * `evidenceCount >= 3` produced Spearman 0.076 -- a huge, well-grounded, entirely
 * unverified answer looked identical to a well-grounded, thoroughly-checked one.
 *
 * `result`:
 *  - 'not_applicable' -- nothing of this check's shape was found (the common case).
 *  - 'supported'      -- found and checked, came back clean.
 *  - 'flagged'         -- found and checked, contradicted or unconfirmed (the check's own
 *    existing revise/block tier still governs what happens to the answer; this only
 *    records THAT it flagged something).
 *  - 'skipped'         -- found something of this check's shape but consciously declined to
 *    render a verdict (an ambiguous or unresolved symbol in 6c2, an entry-point exemption
 *    or unavailable graph in 6b). Deliberately distinct from 'supported': the claim was
 *    never actually confirmed true, only left alone.
 */
export interface CheckOutcome {
    checkId: string;
    applicable: boolean;
    result: 'supported' | 'flagged' | 'skipped' | 'not_applicable';
}

export interface GateResult {
    outcome: 'pass' | 'revise' | 'block';
    supported_claims: string[];
    unsupported_claims: string[];
    removed_or_rewritten_claims: string[];
    required_gaps: string[];
    finalAnswer: string;
    diagnostics: string[];
    /** Additive -- see CheckOutcome. Every existing field above is unchanged; this is new
     *  structured data alongside them, consumed by confidenceFromGate() (queryDispatcher.ts).
     *  Optional so hand-built GateResult mocks that predate this field (several exist in
     *  src/test/) keep compiling unmodified; confidenceFromGate() treats a missing array the
     *  same as an empty one -- zero applicable checks. */
    checks?: CheckOutcome[];
}

export interface AnswerGatePolicy {
    checkNumericClaims: boolean;
    checkQuotedStrings: boolean;
    checkFilePaths: boolean;
}

const DEFAULT_POLICY: AnswerGatePolicy = {
    checkNumericClaims: true,
    checkQuotedStrings: true,
    checkFilePaths: true
};

/**
 * Below this many retrieved sources (facts + evidence items combined) an answer is treated as
 * thinly grounded by check 6d.
 *
 * Kept byte-identical in meaning to the `sparse` threshold in
 * `src/mcp/gatherEvidenceResponseBuilder.ts`, which was validated against a real CraftConnect
 * batch. Both surfaces must call the same answers thin, or the Chat caveat and the MCP evidence
 * card would contradict each other on the same query.
 */
export const THIN_GROUNDING_MIN_SOURCES = 3;

const FILE_PATH_REGEX = /\b[\w-]+\.(ts|js|py|json|md|tsx|jsx)\b/g;
const EQUIVALENCE_PHRASE_REGEX = /\b(identical|same code|no functional difference|no difference|equivalent|duplicate of|exactly the same)\b/i;
const CLAIM_FILE_WINDOW_CHARS = 200;
/** P1-1: `readFileFresh` reads whatever path a citation resolves to -- generous enough for any
 *  legitimate source file this project would ever verify a claim against, small enough that a
 *  citation pointing at a multi-hundred-MB in-workspace file (a lockfile, a bundle, a stray
 *  binary matching FILE_IN_CLAIM's extension list) can't turn one claim check into an
 *  unbounded read. */
const MAX_CITED_FILE_READ_BYTES = 2 * 1024 * 1024;

// --- File-usage claim verifier ------------------------------------------------
// A narrow, deterministic check in the same family as the numeric/quote/code/
// file-identity checks: when an answer AFFIRMATIVELY asserts that a specific FILE
// "is used / imported / called / wired into / consumed by" other code, verify it
// against the program graph's inbound import edges. If no other code imports the
// file, the "used" claim is contradicted -- the reproduced dead-code-called-
// "actively-used" failure (CraftConnect community_engine.py).
//
// Deliberately scoped to FILE subjects only. A symbol-scoped version was validated
// against the same real batch and over-flagged genuinely-used symbols whose wiring
// is invisible to the graph (e.g. `ObservabilityMiddleware`, registered via
// FastAPI's app.add_middleware(...) -- real, but no graph edge). Files are almost
// always made usable by being imported, so their inbound-import absence is a far
// more reliable dead-code signal than a symbol's. Entry-point files (which are run,
// not imported) are excluded. Claims about technologies/services that aren't files
// (e.g. "uses Firestore") are out of scope -- those need answer-vs-evidence
// critique, not a graph metric.
const FILE_USAGE_PREDICATE_REGEX = /\b(?:is|are|appears?\s+to\s+be|gets|being|seems?\s+to\s+be)\s+(?:actively\s+|currently\s+)?(?:used|called|invoked|imported|instantiated|wired(?:\s+(?:in|into|up))?|integrated(?:\s+with)?|consumed|referenced)\b/gi;
const FILE_USAGE_NEGATION_REGEX = /\b(?:not|never|no|n't|nowhere|dead code|unused)\b/i;
const FILE_SUBJECT_REGEX = /[\\/]|\.[a-z]{1,4}$/i;

/** Minimal program-graph surface the file-usage check needs (structurally
 *  satisfied by ProgramGraphStore) -- kept narrow so AnswerGate stays decoupled
 *  from the store and the check is unit-testable with a plain object.
 *  Structurally identical to DeadFileGraphLookup; both describe the same
 *  getDependents surface, so the two checks stay interchangeable. */
export type FileUsageGraphLookup = DeadFileGraphLookup;

/** Detects affirmative "this FILE is used/imported/..." claims. Exported for
 *  direct testing. Returns the file subject (a backticked path) per predicate hit,
 *  skipping negated clauses and non-file subjects. */
export function detectFileUsageClaims(answer: string): Array<{ subject: string; predicate: string }> {
    const claims: Array<{ subject: string; predicate: string }> = [];
    const ticks = [...answer.matchAll(/`([^`]+)`/g)].map(m => ({ at: m.index ?? 0, text: m[1].trim() }));
    if (ticks.length === 0) {
        return claims;
    }
    const regex = new RegExp(FILE_USAGE_PREDICATE_REGEX.source, 'gi');
    let m: RegExpExecArray | null;
    while ((m = regex.exec(answer)) !== null) {
        const predAt = m.index;
        // Negation guard: an "is not used" / "no ... imported" clause is an honest
        // negative claim, never a contradiction to flag.
        const window = answer.slice(Math.max(0, predAt - 25), predAt + m[0].length);
        if (FILE_USAGE_NEGATION_REGEX.test(window)) {
            continue;
        }
        // Subject = nearest backticked token BEFORE the predicate (whole-answer, not
        // clause-split -- a file path's dots would otherwise break clause splitting).
        const preceding = ticks.filter(t => t.at < predAt).pop();
        if (!preceding || !FILE_SUBJECT_REGEX.test(preceding.text)) {
            continue;
        }
        claims.push({ subject: preceding.text, predicate: m[0].trim() });
    }
    return claims;
}
/** Tighter than CLAIM_FILE_WINDOW_CHARS: a symbol/attribute name naming what a
 * number IS should sit close to it ("threshold (0.70)"), not just somewhere in
 * the same paragraph -- a wider window would raise false-positive risk on the
 * contradiction check below with no real gain in recall. */
const CLAIM_SYMBOL_WINDOW_CHARS = 150;
/** Below this length a quote reads as a short phrase/stopword, not a real code excerpt worth a disk re-read. */
const CODE_QUOTE_MIN_LENGTH = 20;
/** Matches fenced code blocks (```lang\n...\n```) -- the same "this is real code" claim as a "..." quote, just a different syntax the model reaches for when illustrating something longer than a single line. */
const FENCED_CODE_REGEX = /```[a-zA-Z0-9_+-]*\n([\s\S]*?)```/g;
/**
 * Inline flag inserted directly after a fence that failed evidence verification in
 * conceptual mode, where blocking is deliberately off (broad architecture-style answers
 * paraphrase heavily -- e.g. flattening a real multi-line signature onto one line -- so
 * hard-blocking there reintroduces the over-blocking class the exact/grounded fence fixes
 * just recovered from). Worded as "could not verify", which is literally true for both a
 * fabrication and a paraphrase; it must never assert fabrication, since the gate cannot
 * distinguish the two without the matching tolerances this remediation deliberately avoids
 * touching. Delivered via the existing 'revise' tier (gate-rewritten finalAnswer), not a
 * new outcome.
 *
 * CROSS-REFERENCE: webviews/sidebar/gateStatusRendering.js's GATE_ANNOTATION_TEXT
 * constant must stay byte-identical to this string, so the webview can render it as a
 * styled inline callout instead of raw blockquote text. If you change this string,
 * change that one too (src/test/webviews/gateStatusRendering.test.ts enforces the match).
 */
const UNVERIFIED_FENCE_ANNOTATION = '\n> ⚠️ RepoGuide could not verify this code block against the indexed evidence. It may be paraphrased or illustrative rather than verbatim source.\n';

/** True when a matched number at `index` (of length `numLength`) reads as a specific
 * line-number reference -- either prefixed by "line"/"lines"/"at line", or one end of a
 * hyphenated range like "900-927" -- rather than a bare count/threshold/percentage. */
function isLineNumberContext(answer: string, index: number, numLength: number): boolean {
    const before = answer.slice(Math.max(0, index - 15), index);
    if (/\b(at\s+)?lines?\s*$/i.test(before)) {
        return true;
    }
    const charBefore = answer[index - 1];
    const charAfter = answer[index + numLength];
    return charBefore === '-' || charAfter === '-';
}

/** True when a matched number at `index` (of length `numLength`) is a markdown
 * ordered-list marker ("1. ", "2) ") rather than a semantic value claim --
 * requires BOTH the digit being immediately followed by ". "/") " (the
 * ordered-list punctuation) AND the digit being the first non-whitespace
 * content on its line (so "reduce retries to 1. This fixes..." is NOT
 * excluded -- the digit there isn't line-initial, so it's still checked
 * normally). Found live: a merge-step answer's own numbered list ("1.
 * **submitAnswer**: ...", "2. **apiFetch**: ...") was read as bare numeric
 * claims "1", "2", "3" and blocked against whatever numeric_threshold fact
 * happened to be textually proximate, regardless of relevance -- confirmed
 * with a minimal, fully deterministic reproduction (a 3-item numbered list,
 * one unrelated fact, all three list markers blocked in sequence). */
function isListMarkerContext(answer: string, index: number, numLength: number): boolean {
    const after = answer.slice(index + numLength, index + numLength + 2);
    if (!/^[.)]\s/.test(after)) {
        return false;
    }
    const lineStart = answer.lastIndexOf('\n', index - 1) + 1;
    const before = answer.slice(lineStart, index);
    return /^\s*$/.test(before);
}

/** Strips per-line indentation/blank lines AND collapses intra-line whitespace runs, so a
 * genuine quote isn't flagged just because the model re-indented it (found in fc-09: a real
 * docstring quoted at 7-space indent vs the file's 8) or respaced it -- while still requiring
 * every real line's token sequence to appear verbatim in the comparison text. */
/** Collapses each run of one or two backticks to one, leaving runs of three or more (fences) alone.
 * Used only by check 3's quote comparison (ledger #76). */
function normalizeBacktickRuns(text: string): string {
    return text.replace(/`+/g, run => (run.length <= 2 ? '`' : run));
}

function normalizeCodeForComparison(text: string): string {
    return text
        .split('\n')
        .map(line => line.trim().replace(/[ \t]+/g, ' '))
        .filter(line => line.length > 0)
        .join('\n');
}

/**
 * Finds the file path mentioned nearest a quote (checked before the quote first,
 * since "file.py: `...quoted code...`" is the common shape; falls back to after
 * unless `beforeOnly`). Returns null rather than guessing when no path-shaped
 * token is nearby.
 *
 * Fenced code blocks must pass `beforeOnly`: a fence's caption virtually always
 * PRECEDES it ("In file.py, the method is defined as: ```..."), so when the
 * caption names no file, the after-window reaches past the fence into the NEXT
 * passage's prose and attributes the code to whatever file that passage
 * discusses -- found in fc-09, where a verbatim-real studio_write.py fence was
 * "attributed" to mission_orchestrator.py named in the following list item and
 * blocked as misattributed. No file named before a fence means no attribution
 * claim to verify (the fence has already passed the evidence-wide content check).
 */
function findNearestClaimedFile(answer: string, quoteIndex: number, beforeOnly = false): string | null {
    const before = answer.slice(Math.max(0, quoteIndex - CLAIM_FILE_WINDOW_CHARS), quoteIndex);
    const beforeMatches = before.match(FILE_PATH_REGEX);
    if (beforeMatches && beforeMatches.length > 0) {
        return beforeMatches[beforeMatches.length - 1];
    }
    if (beforeOnly) {
        return null;
    }
    const after = answer.slice(quoteIndex, Math.min(answer.length, quoteIndex + CLAIM_FILE_WINDOW_CHARS));
    const afterMatches = after.match(FILE_PATH_REGEX);
    if (afterMatches && afterMatches.length > 0) {
        return afterMatches[0];
    }
    return null;
}

const FSTRING_REGEX = /f(["'])((?:(?!\1)[\s\S])*?)\1/g;
const TEMPLATE_LITERAL_REGEX = /`((?:[^`\\]|\\.)*)`/g;
/** A template's own placeholder(s) resolved to a real value shouldn't run past this
 * many characters (a number, percentage, or short name) -- bounding it, rather than
 * an unbounded wildcard, keeps two coincidentally-matching literal fragments from
 * letting unrelated fabricated text slip through in between. */
const TEMPLATE_PLACEHOLDER_MAX_CHARS = 40;

/**
 * Extracts f-string (Python) / template-literal (JS/TS) spans from evidence
 * content that contain at least one interpolation placeholder ({expr},
 * {expr:fmt}, or ${expr}) -- candidates for the "paraphrased template, not a
 * fabricated literal" check below.
 */
function extractTemplateSpans(content: string): string[] {
    const spans: string[] = [];
    let m: RegExpExecArray | null;
    FSTRING_REGEX.lastIndex = 0;
    while ((m = FSTRING_REGEX.exec(content)) !== null) {
        if (/\{[^}]*\}/.test(m[2])) {
            spans.push(m[2]);
        }
    }
    TEMPLATE_LITERAL_REGEX.lastIndex = 0;
    while ((m = TEMPLATE_LITERAL_REGEX.exec(content)) !== null) {
        if (/\$\{[^}]*\}/.test(m[1])) {
            spans.push(m[1]);
        }
    }
    return spans;
}

/** Builds a regex matching any string that could result from filling in this
 * template's placeholder(s) with real values -- literal segments must match
 * exactly (regex-escaped), placeholder segments become a bounded wildcard.
 * `anchored` (default) requires the WHOLE tested string to match, for
 * comparing against an already-extracted quote; pass false to search for the
 * pattern inside a larger window (a bare number has no quote boundaries to
 * anchor to). */
function templateToRegex(template: string, anchored = true): RegExp {
    const normalized = normalizeCodeForComparison(template);
    const parts = normalized.split(/\{[^}]*\}|\$\{[^}]*\}/);
    const escaped = parts.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const body = escaped.join(`.{0,${TEMPLATE_PLACEHOLDER_MAX_CHARS}}?`);
    return new RegExp(anchored ? `^${body}$` : body, 's');
}

/**
 * True if `quote` plausibly derives from filling in one of the real f-string /
 * template-literal spans found in `content` with an illustrative value, rather
 * than being a fabricated literal unrelated to any real template in evidence.
 *
 * Found live: `customization_interview_agent.py` returns
 * `f"We couldn't hear you clearly (confidence: {confidence:.0%}). Please try
 * again."` -- a real message the model correctly explained with an example
 * filled-in value ("...confidence: 70%)..."), which the exact-substring quote
 * check blocked, since the evidence only contains the unresolved
 * `{confidence:.0%}` placeholder, never a literal percentage. This does not
 * relax verification of the surrounding literal text -- only the placeholder
 * segment(s) are free to vary, and only when a real template exists in
 * evidence with the answer's literal wording matching it exactly.
 *
 * `anchored` (default true) requires `quote` itself to be nothing MORE than
 * the template's resolution -- correct for a genuine quote, which IS just the
 * quoted string. A fenced code block claiming the same resolved value is a
 * LARGER text (e.g. `raise Exception(f"...60s")`, not just `"...60s"`), so
 * the fence-attribution check passes `anchored: false` to search for the
 * template's resolution somewhere within the fence's own (already-bounded)
 * text instead of requiring the whole fence to be nothing but that literal.
 */
function matchesTemplateInContent(quote: string, content: string, anchored = true): boolean {
    const normalizedQuote = normalizeCodeForComparison(quote);
    for (const span of extractTemplateSpans(content)) {
        if (templateToRegex(span, anchored).test(normalizedQuote)) {
            return true;
        }
    }
    return false;
}

/** How much surrounding answer text to search for a template's fixed wording
 * around a bare number (no quote marks to anchor a proximity window to, unlike
 * matchesTemplateInContent's quoted-string case). */
const TEMPLATE_NUMBER_WINDOW_CHARS = 60;

/**
 * Same idea as matchesTemplateInContent, for a bare (unquoted) numeric claim:
 * "the confidence: 70%" fabricates no quote marks, but the number still comes
 * from resolving the exact same f-string placeholder the quote check handles
 * (`{confidence:.0%}`) -- found in the same real case (audit-04) after fixing
 * the quote check alone: the surrounding sentence's quote passed, but the bare
 * "70" inside it still tripped the separate numeric-claims check, which has no
 * concept of quote boundaries at all.
 */
function numberMatchesTemplateNearby(answer: string, numIndex: number, numLength: number, templateSpans: string[]): boolean {
    const windowStart = Math.max(0, numIndex - TEMPLATE_NUMBER_WINDOW_CHARS);
    const windowEnd = Math.min(answer.length, numIndex + numLength + TEMPLATE_NUMBER_WINDOW_CHARS);
    const window = answer.slice(windowStart, windowEnd);
    return templateSpans.some(span => templateToRegex(span, false).test(window));
}

/** Matches structurally-generic single-line code fragments (bare control-flow
 * keywords, plain import statements) that could plausibly appear in ANY
 * file's fence in roughly the right order by coincidence -- excluded from
 * counting as the "distinctive" line fenceLinesMatchInOrder requires below,
 * so a block made entirely of these can't pass on structure alone. */
const GENERIC_CODE_LINE_REGEX = /^(try|else|finally|pass|break|continue)\s*:?\s*$|^except\b.*:?\s*$|^(import|from)\s+[\w.]+(\s+import\s+[\w.,\s*]+)?$/;

/**
 * Fallback for a fenced code block that fails the whole-block contiguous
 * substring check: true when every one of its normalized lines is present in
 * `content` (already normalized), in the same relative order they appear in
 * the fence (a monotonically-advancing search cursor, not re-searched from
 * the start each time -- the same pattern used for the fallback-chain
 * ordering check elsewhere in this codebase), AND at least one of those lines
 * is both >= CODE_QUOTE_MIN_LENGTH and not a GENERIC_CODE_LINE_REGEX match.
 *
 * Exists because a real, verbatim-correct answer can still fail the
 * contiguous check for reasons that have nothing to do with fabrication --
 * found live, both confirmed real via a fresh-from-disk file comparison:
 * (a) flattening a multi-line f-string concatenation into one fence line
 * using literal "\n" text as a human-readable line-break marker (unflattened
 * back into real line breaks below before splitting -- a model that types
 * "A.\nB\nC.\n" is claiming A, B, and C are separate real lines, not that the
 * literal four-character sequence "\n" appears in the source); (b) eliding
 * an intervening structural line (here, a bare `try:`) between two real,
 * verbatim, correctly-ordered lines -- a fully correct answer about
 * ArtifactManager._save_atomic()'s real tempfile prefix/suffix was blocked
 * as "likely fabricated" solely because its illustrative fence dropped one
 * line between two exact, real ones.
 *
 * The distinctive-line requirement is the safety valve against the failure
 * mode this could otherwise open up: splitting a genuinely fabricated block
 * into small fragments and hoping each one coincidentally matches somewhere
 * unrelated. A block made entirely of short, generic fragments in
 * coincidentally-plausible order does not pass -- disclosed as a residual
 * limit in ROADMAP.md, not silently tolerated.
 */
/**
 * Removes a trailing `//` or `#` line comment, leaving the code before it.
 *
 * Quote-aware: a marker inside a string literal is not a comment (`const s = "a // b"`), and
 * `//` immediately preceded by `:` is a URL scheme (`https://...`), not a comment. Returns the
 * line unchanged when there is no trailing comment, and returns an EMPTY string for a line that
 * is nothing but a comment -- callers must decide what to do with that rather than silently
 * treating it as a match.
 *
 * Deliberately not language-aware beyond those two markers. It only ever runs as a fallback
 * after an exact match has already failed (see `fenceLinesMatchInOrder`), so a false positive
 * here can only widen what is accepted by the substantive-code check that still follows -- it
 * can never make genuinely absent code appear present.
 */
export function stripTrailingLineComment(line: string): string {
    let quote: string | null = null;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (quote) {
            if (ch === '\\') { i++; continue; }
            if (ch === quote) { quote = null; }
            continue;
        }
        if (ch === '"' || ch === '\'' || ch === '`') { quote = ch; continue; }
        if (ch === '#') { return line.slice(0, i).trim(); }
        if (ch === '/' && line[i + 1] === '/' && line[i - 1] !== ':') { return line.slice(0, i).trim(); }
    }
    return line;
}

/**
 * Ordered, line-by-line containment check for a fenced code block (LIMITATIONS.md §3.3's
 * "real-but-non-contiguous fence reproduction" acceptance). Each normalized fence line must
 * appear in `content` at or after the previous line's match, and at least one line must be
 * distinctive (long enough and not boilerplate) -- §3.3's disclosed residual, that a fence made
 * entirely of short generic lines stays refused, is deliberately preserved.
 *
 * COMMENT TOLERANCE (2026-09-12). A line is retried with its trailing `//`/`#` comment stripped
 * ONLY after the verbatim line fails to match. This exists because a generator that annotates
 * otherwise-verbatim code (`let x = f(y);   // false for an absolute URL`) was blocked as
 * "likely fabricated illustrative code" even though every substantive token was real --
 * measured against a second, stronger model in
 * docs/engineering-log/MODEL_CEILING_ABLATION_2026-09-12.md, where two CORRECT answers were
 * withheld for exactly this. The retry cannot loosen what "real code" means: the stripped
 * remainder still has to appear verbatim in the evidence, so fabricated code stays blocked.
 *
 * Two deliberate narrowness choices:
 * - A line that is ONLY a comment still has to match verbatim. Skipping pure-comment lines
 *   would let a model inject arbitrary unverified commentary inside a fence.
 * - Distinctiveness is judged on the STRIPPED line, so a line that is only distinctive because
 *   of its comment text cannot be the one distinctive line that satisfies the check.
 */
/**
 * Finds `needle` in `haystack` at or after `fromIndex`, ignoring every whitespace difference
 * between them -- including whether a gap is one space, several, or a real line break. Exact
 * character-for-character equality of every NON-whitespace character is still required, so this
 * can only match a run of `haystack` that is genuinely contiguous once whitespace is disregarded:
 * a real intervening token (another statement, a comment, a closing brace) still breaks the
 * match, because that token's characters would sit inside the searched range with nothing in
 * `needle` to correspond to them. It cannot turn a fabricated token into a real one, and it
 * cannot bridge two unrelated fragments from different parts of the file -- only text that reads,
 * left to right with whitespace erased, exactly like `needle`.
 *
 * DELIBERATELY BOUNDED to bridging AT MOST ONE real line break (`MAX_BRIDGED_NEWLINES`). Without
 * this, the identical mechanism also matches
 * `answerGate.contentVerification.test.ts`'s existing `FLATTENED_FENCE` fixture -- a REAL
 * 6-line `__init__` signature (one parameter per line) the model joined onto one line -- and that
 * fixture's own tests require it to keep failing this check: it must still hard-block in
 * exact/grounded mode and still get the softer conceptual-mode revise+annotation, never a silent
 * pass (2026-07-09 P1 incident). A short line-wrap (one call's arguments wrapped at a column
 * limit, as in the `renderRate := time.Duration(\n  int(...))` case this was built for) bridges
 * exactly one real newline; collapsing an entire multi-line parameter/statement block is a much
 * larger reconstruction and stays exactly as strict as before.
 */
const MAX_BRIDGED_NEWLINES = 1;

function findWhitespaceAgnosticMatch(needle: string, haystack: string, fromIndex: number): { start: number; end: number } | null {
    const needleStripped = needle.replace(/\s+/g, '');
    if (needleStripped.length === 0) {
        return null;
    }
    let haystackStripped = '';
    const originalIndex: number[] = [];
    for (let i = fromIndex; i < haystack.length; i++) {
        if (!/\s/.test(haystack[i])) {
            haystackStripped += haystack[i];
            originalIndex.push(i);
        }
    }
    const at = haystackStripped.indexOf(needleStripped);
    if (at === -1) {
        return null;
    }
    const lastStrippedIndex = at + needleStripped.length - 1;
    const start = originalIndex[at];
    const end = originalIndex[lastStrippedIndex] + 1;
    const bridgedNewlines = (haystack.slice(start, end).match(/\n/g) ?? []).length;
    if (bridgedNewlines > MAX_BRIDGED_NEWLINES) {
        return null;
    }
    return { start, end };
}

function fenceLinesMatchInOrder(rawCode: string, content: string): boolean {
    const unflattened = rawCode.replace(/\\n/g, '\n');
    const lines = normalizeCodeForComparison(unflattened).split('\n').filter(line => line.length > 0);
    if (lines.length === 0) {
        return false;
    }
    let cursor = 0;
    let hasDistinctiveLine = false;
    for (const line of lines) {
        let matched = line;
        let idx = content.indexOf(line, cursor);
        if (idx === -1) {
            const stripped = stripTrailingLineComment(line);
            // `stripped !== line` means a trailing comment was actually removed; a non-empty
            // remainder means the line still carries real code to verify.
            if (stripped !== line && stripped.length > 0) {
                idx = content.indexOf(stripped, cursor);
                matched = stripped;
            }
        }
        if (idx === -1) {
            // REFLOW TOLERANCE (ledger #65). A generator can join a real multi-line statement
            // onto one fence line -- measured live: `renderRate := time.Duration(
            // int(float64(minRateMs)*refreshRateToRenderRateRatio)) * time.Millisecond` in the
            // real source (two lines, wrapped at the opening paren) was written by the model as
            // one line with the newline simply deleted (no replacement space inserted at the
            // join), so the exact-line and comment-stripped attempts above -- and a naive
            // "treat every newline as one space" flatten -- both fail to find it, even though
            // every token is real. Retried only here, after both simpler attempts have failed:
            // does `content`, read from the cursor with ALL whitespace disregarded, contain this
            // exact line's tokens contiguously? `findWhitespaceAgnosticMatch`'s own contract is
            // what keeps this from loosening what "real code" means -- see its comment.
            const reflowed = findWhitespaceAgnosticMatch(line, content, cursor);
            if (reflowed) {
                idx = reflowed.start;
                matched = content.slice(reflowed.start, reflowed.end);
            }
        }
        if (idx === -1) {
            return false;
        }
        cursor = idx + matched.length;
        if (matched.length >= CODE_QUOTE_MIN_LENGTH && !GENERIC_CODE_LINE_REGEX.test(matched)) {
            hasDistinctiveLine = true;
        }
    }
    return hasDistinctiveLine;
}

/** Resolves a path fragment mentioned in prose (e.g. "orchestrator_agent.py") to the
 * full evidence-cited path, then to an absolute, readable path if possible. */
function resolveEvidenceFilePath(claimedFile: string, allFiles: Set<string>, workspaceRoot?: string): string | null {
    const matched = Array.from(allFiles).find(f => f.endsWith(claimedFile));
    if (!matched) {
        return null;
    }
    if (isAbsolutePathAnyOs(matched)) {
        return matched;
    }
    return workspaceRoot ? path.join(workspaceRoot, matched) : null;
}

/** A number written with digit groups ("30,000"): one number, although the scan in check 1 sees its pieces. */
const GROUPED_NUMBER_REGEX = /(?<![\d,.])\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\d])/g;

type UnitReading = { verdict: 'equal' | 'different' } | { verdict: 'unit_open'; fact: NumericFact; claimed: string; condition: string };

/**
 * What the unit after a number says about the facts it is paired with (ledger #175). Undefined: no
 * unit, or nothing certain, so the caller compares the bare numbers as before. `equal` needs every
 * fact to be equal; one open unit leaves the claim open.
 */
function readWithUnit(answer: string, idx: number, num: string, grouped: Array<{ start: number; text: string }>, facts: NumericFact[]): UnitReading | undefined {
    const group = grouped.find(g => idx >= g.start && idx < g.start + g.text.length);
    const text = group ? group.text.replace(/,/g, '') : num;
    const end = group ? group.start + group.text.length : idx + num.length;
    const unit = unitAfterNumber(answer.slice(end, end + 20));
    if (!unit) {
        return group && facts.every(f => f.value === Number(text)) ? { verdict: 'equal' } : undefined;
    }
    const results = facts.map(f => {
        const q = compareQuantity(text, unit, String(f.value), f.symbol);
        const sameNumber = f.value === Number(text);
        // The same number under a name with no unit stays supported as a number, as before. A conflict
        // needs a stated unit, or a percentage: without one, the bare-number rules below decide.
        if (q.verdict === 'unit_open' && sameNumber || q.verdict === 'different' && !q.explicit && (sameNumber || unit.kind !== 'percent')) {
            return { verdict: 'not_compared' as const };
        }
        return q;
    });
    if (results.every(r => r.verdict === 'equal')) {
        return { verdict: 'equal' };
    }
    if (results.every(r => r.verdict === 'different')) {
        return { verdict: 'different' };
    }
    if (results.every(r => r.verdict === 'equal' || r.verdict === 'unit_open')) {
        const i = results.findIndex(r => r.verdict === 'unit_open');
        const open = results[i];
        if (open.verdict === 'unit_open') {
            return { verdict: 'unit_open', fact: facts[i], claimed: `${group ? group.text : num}${unit.label === 'percent' ? '%' : ` ${unit.label}`}`, condition: open.condition };
        }
    }
    const conflict = results.some(r => r.verdict === 'different');
    return group && !conflict && facts.every(f => f.value === Number(text)) ? { verdict: 'equal' } : undefined;
}

export interface NumericFact {
    symbol: string;
    value: number;
    file: string;
    line: number;
}

/** Below this length, a symbol's stripped full name is too generic to trust as
 * a standalone single-word proximity match -- see symbolProximityTokens. */
const MIN_STANDALONE_SYMBOL_CHARS = 8;

/** Below this length, an individual word SEGMENT of a compound symbol is
 * dropped as noise -- unless it's a distinctive short prefix excluded from
 * GENERIC_SHORT_WORD_TOKENS below. Lowered from 4 to 3 (found live): a 4-char
 * floor stripped meaningful short prefixes like "min"/"max" out of compound
 * names -- "min_words" degenerated to the single surviving word "words",
 * weakening "require ALL of the symbol's words nearby" down to "require one
 * maximally generic word nearby" (a numbered-list answer mentioning "words"
 * with no relation to min_words at all still matched). Lowering this floor
 * can only make the AND-match in findNearbyNumericFacts STRICTER (more
 * distinct words must co-occur nearby), never looser, so it's safe by
 * construction for the existing all-words-required logic. */
const MIN_WORD_TOKEN_CHARS = 3;

/** Common short English function words that must never count as one of a
 * symbol's "distinctive" word tokens, even once MIN_WORD_TOKEN_CHARS is low
 * enough to admit them -- without this exclusion, a symbol whose segments
 * happened to include one of these would risk the same generic-word
 * collision class this filter exists to prevent, just via two filler words
 * instead of one. */
const GENERIC_SHORT_WORD_TOKENS = new Set([
    'the', 'and', 'for', 'are', 'was', 'has', 'can', 'all', 'not', 'but',
    'you', 'his', 'her', 'its', 'our', 'who', 'how', 'why', 'now', 'out'
]);

/**
 * Splits a fact's symbol into its distinctive word tokens: strips a leading
 * self./this./cls. instance-reference prefix (a fact for
 * "self.confidence_threshold" must still match the answer saying just
 * "confidence_threshold"), then splits snake_case/camelCase/bracket/quote
 * boundaries, keeping only tokens >= MIN_WORD_TOKEN_CHARS chars that aren't
 * themselves a generic English function word (drops true noise like
 * "id"/"is"/"the" while preserving meaningful short prefixes like
 * "min"/"max"/"num"). Also returns the full stripped symbol (lowercased) as
 * a separate exact-phrase candidate.
 *
 * `specific` is false for a symbol too generic to trust matching alone: a
 * single word under MIN_STANDALONE_SYMBOL_CHARS (found live -- a fact named
 * just "base", 4 chars, matched an unrelated "4 attempts" claim that happened
 * to have SOME mention of "base" nearby in the answer's broader evidence
 * discussion). A compound name (2+ word tokens, e.g. "confidence_threshold")
 * is always specific regardless of individual word length, since matching it
 * already requires ALL of its words present, not just one.
 */
function symbolProximityTokens(symbol: string): { fullPhrase: string; words: string[]; specific: boolean } {
    const stripped = symbol.replace(/^(self|this|cls)\./i, '');
    const words = stripped
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .split(/[^a-zA-Z0-9]+/)
        .map(w => w.toLowerCase())
        .filter(w => w.length >= MIN_WORD_TOKEN_CHARS && !GENERIC_SHORT_WORD_TOKENS.has(w));
    const uniqueWords = Array.from(new Set(words));
    const fullPhrase = stripped.toLowerCase();
    const specific = uniqueWords.length >= 2 || fullPhrase.length >= MIN_STANDALONE_SYMBOL_CHARS;
    return { fullPhrase, words: uniqueWords, specific };
}

/**
 * Finds real, structured numeric_threshold facts named within
 * CLAIM_SYMBOL_WINDOW_CHARS of a numeric claim -- either by the full compound
 * symbol appearing verbatim ("confidence_threshold"), or by EVERY one of its
 * distinctive word tokens appearing somewhere nearby ("a certain threshold"
 * ... "the confidence is below" both present matches "confidence_threshold"
 * via ["confidence","threshold"]), even though the answer never spells out
 * the attribute's exact name.
 *
 * Requires ALL word tokens, not just one, deliberately: found live (this
 * check's own first real-pipeline run) that requiring only one shared word
 * let "confidence_threshold" and an unrelated frontend "confidence_score"
 * state variable collide on the single shared word "confidence" -- the
 * mechanism blocked a genuinely wrong claim but attributed it to the wrong
 * fact. Requiring the full word SET disambiguates compound names that share
 * one generic modifier but differ in their more specific second word.
 *
 * Deliberately narrow to numeric_threshold facts: factExtractor.ts emits one
 * unconditionally for every numeric literal assignment (regardless of
 * const-ness), with value already parsed as a real number (valueKind:
 * 'number') straight from the AST assignment node -- never from a docstring
 * or comment, since tree-sitter's assignment-node walk never descends into a
 * string literal's own text. A stale docstring value can appear in evidence
 * CONTENT (the unit's raw text) but can never produce this fact type. This is
 * what lets the caller trust these facts as "the live value," not just
 * "present somewhere."
 */
function findNearbyNumericFacts(answer: string, claimIndex: number, claimLength: number, numericFacts: NumericFact[]): NumericFact[] {
    let windowStart = Math.max(0, claimIndex - CLAIM_SYMBOL_WINDOW_CHARS);
    let windowEnd = Math.min(answer.length, claimIndex + claimLength + CLAIM_SYMBOL_WINDOW_CHARS);

    // Nearest-binding attribution (ledger #72 type C). Every rule below only NARROWS which
    // symbols a number may pair with; none of them removes a number from the check, and each one
    // falls back to the plain window when the pairing is genuinely ambiguous.
    // (1) A fenced block is its own region: a number inside one pairs only with symbols inside it,
    //     and prose never pairs across a fence into code (a worked `8 + 3 >= 10` substitution is
    //     not a claim about a symbol named in the quoted method above it).
    const [regionStart, regionEnd] = claimRegionBounds(answer, claimIndex);
    windowStart = Math.max(windowStart, regionStart);
    windowEnd = Math.min(windowEnd, regionEnd);
    // (2) A number attached to an identifier (`max_delay=10`, `stop_after_delay(60)`, `max` is 10)
    //     belongs to THAT identifier. It may still pair with a fact whose symbol is the same name
    //     or a longer/shorter spelling of it, but never with an unrelated symbol that merely
    //     appears nearby.
    const bound = attachedIdentifier(answer, claimIndex, windowStart);
    // (3) A number with no attached identifier, in a paragraph/list item that names its own code
    //     identifiers, pairs only within that paragraph. A paragraph with no code identifiers at
    //     all ("It equals 0.70.") is a plain reference to what came before, so it keeps the full
    //     window.
    if (!bound) {
        const [unitStart, unitEnd] = claimUnitBounds(answer, claimIndex, windowStart, windowEnd);
        if (unitHasCodeIdentifier(answer.slice(unitStart, unitEnd))) {
            windowStart = unitStart;
            windowEnd = unitEnd;
        }
    }
    const windowText = answer.slice(windowStart, windowEnd);
    const window = windowText.toLowerCase();
    const windowWords = identifierWords(windowText);

    return numericFacts.filter(fact => {
        const { fullPhrase, words, specific } = symbolProximityTokens(fact.symbol);
        if (!specific) {
            return false;
        }
        if (bound && !symbolsCompatible(bound, fact.symbol)) {
            return false;
        }
        // Whole matches only (ledger #74 type D). A substring test let the single-word fact
        // `redirect` match inside `redirects`/`REDIRECT_STATUSES` and the word `res` match inside
        // "corresponds", pairing unrelated status codes with those facts.
        if (containsWholeIdentifier(window, fullPhrase)) {
            return true;
        }
        if (words.length === 1 && words[0] === fullPhrase) {
            // A single-word symbol is its own full name: it must appear as a whole identifier
            // (checked above), not as one segment of a longer one (`REDIRECT_STATUSES`).
            return false;
        }
        // A compound symbol's words may still match the START of a word (`min` in "minimum",
        // `attempt` in "attempts"): requiring every word keeps that safe, and the pinned
        // `min_words` true positive depends on it. A word buried inside another word
        // (`res` in "corresponds") no longer counts.
        return words.length > 0 && words.every(word => windowWords.some(w => w.startsWith(word)));
    });
}

/** True when `phrase` occurs in `text` (both lowercased) with no identifier character on either side. */
function containsWholeIdentifier(text: string, phrase: string): boolean {
    if (phrase.length === 0) {
        return false;
    }
    const isIdentChar = (ch: string | undefined) => ch !== undefined && /[a-z0-9_]/.test(ch);
    for (let i = text.indexOf(phrase); i !== -1; i = text.indexOf(phrase, i + 1)) {
        if (!isIdentChar(text[i - 1]) && !isIdentChar(text[i + phrase.length])) {
            return true;
        }
    }
    return false;
}

/** Every distinct word in `text`, splitting identifiers at snake_case/camelCase boundaries the same
 * way symbolProximityTokens splits a fact's symbol, so a compound fact still matches through the
 * segments of a differently spelled identifier (`backoff_max` for DEFAULT_BACKOFF_MAX). */
function identifierWords(text: string): string[] {
    return Array.from(new Set(
        text
            .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
            .split(/[^a-zA-Z0-9]+/)
            .map(w => w.toLowerCase())
            .filter(w => w.length > 0)
    ));
}

/**
 * The span of `answer` a claim at `claimIndex` may pair symbols within: the fenced block that
 * contains it, or the stretch of prose between two fences. A fence delimiter is a line starting
 * with three backticks; an unterminated fence runs to the end of the answer.
 */
function claimRegionBounds(answer: string, claimIndex: number): [number, number] {
    const fenceLine = /^[ \t]*```.*$/gm;
    let segmentStart = 0;
    let match: RegExpExecArray | null;
    while ((match = fenceLine.exec(answer)) !== null) {
        if (match.index > claimIndex) {
            return [segmentStart, match.index];
        }
        segmentStart = match.index + match[0].length;
    }
    return [segmentStart, answer.length];
}

/**
 * The paragraph or list item containing the claim, clipped to [lo, hi): bounded by a blank line
 * or by a line that starts a bullet / numbered item. Sentence ends are deliberately NOT
 * boundaries: "The `x` is stored here. It equals 7." is one thought across two sentences.
 */
function claimUnitBounds(answer: string, claimIndex: number, lo: number, hi: number): [number, number] {
    const separator = /\n[ \t]*\n|\n(?=[ \t]*(?:[-*+]|\d+[.)])[ \t])/g;
    const slice = answer.slice(lo, hi);
    let start = lo;
    let end = hi;
    let match: RegExpExecArray | null;
    while ((match = separator.exec(slice)) !== null) {
        const sepStart = lo + match.index;
        const sepEnd = sepStart + match[0].length;
        if (sepEnd <= claimIndex) {
            start = sepEnd;
        } else if (sepStart >= claimIndex) {
            end = sepStart;
            break;
        }
    }
    return [start, end];
}

/** A file name (optionally with `:line`) is code-shaped text but not a symbol a number can be bound to. */
const FILE_LIKE_TOKEN = /^[\w./\\-]+\.(?:py|js|jsx|ts|tsx|go|rs|java|rb|cs|cpp|c|h|json|md|ya?ml|toml|txt)(?::\d+)?$/i;

/** True when `text` names at least one code identifier: a backticked span with a letter in it, or a
 * snake_case / camelCase token, other than a bare file name. */
function unitHasCodeIdentifier(text: string): boolean {
    const candidates = text.match(/`[^`\n]+`|\b[A-Za-z]+_[A-Za-z0-9_]+\b|\b[a-z]+[A-Z][A-Za-z0-9]*\b/g) ?? [];
    return candidates.some(raw => {
        const token = raw.replace(/^`|`$/g, '');
        return /[A-Za-z_]/.test(token) && !FILE_LIKE_TOKEN.test(token);
    });
}

/**
 * The identifier a number at `claimIndex` is syntactically attached to, or null when none is. Three
 * attachment shapes, all read from the text immediately to the number's left:
 *   - assignment / keyword / comparison:  `max_delay=10`, `exp_base: 2`, `attempt_number == 6`
 *   - call argument:                      `stop_after_delay(60`
 *   - prose binding to a CODE-shaped name: "`max` is `10`", "`self.limit` of 4"
 * A prose binding requires a backticked, snake_case, dotted or camelCase name; plain English before
 * "is" ("the exponent is 5", "which is 32") attaches to nothing.
 */
function attachedIdentifier(answer: string, claimIndex: number, regionStart: number): string | null {
    const left = answer.slice(Math.max(regionStart, claimIndex - 80), claimIndex);
    const keyword = /([A-Za-z_][\w.]*)`?\s*(?:===?|!==?|<=|>=|=>|=|:)\s*[`'"(]?$/.exec(left);
    if (keyword) {
        return keyword[1];
    }
    const callArgument = /([A-Za-z_][\w.]*)\(\s*[`'"]?$/.exec(left);
    if (callArgument) {
        return callArgument[1];
    }
    // Parenthetical default: "`min` (default is 1000 ms)", "`limit` (defaults to 4)".
    const parentheticalDefault = /([A-Za-z_][\w.]*)`?\s*\(\s*defaults?(?:\s+(?:is|to|of|value\s+is))?\s*:?\s*[`'"]?$/i.exec(left);
    if (parentheticalDefault) {
        return parentheticalDefault[1];
    }
    const prose = /(`?)([A-Za-z_][\w.]*)(`?)\s+(?:is|are|was|equals|of|to|at)\s+(?:now\s+)?[`'"(]?$/.exec(left);
    if (prose) {
        const codeShaped = prose[1] === '`' || /[_.]|[a-z][A-Z]/.test(prose[2]);
        if (codeShaped) {
            return prose[2];
        }
    }
    return null;
}

/**
 * Whether a number attached to `bound` could be a claim about `factSymbol`: same name, or one
 * name's words contained in the other's (`timeout` vs `request_timeout`, `retry_state.upcoming_sleep`
 * vs `upcoming_sleep`). Neither containing the other (`max_delay` vs `attempt_number`,
 * `stop_after_attempt` vs `attempt_number`) is a different symbol. When either name reduces to no
 * distinctive words the answer cannot be told, so it stays compatible: today's behaviour.
 */
function symbolsCompatible(bound: string, factSymbol: string): boolean {
    const boundWords = symbolProximityTokens(bound).words;
    const factWords = symbolProximityTokens(factSymbol).words;
    if (boundWords.length === 0 || factWords.length === 0) {
        return true;
    }
    const contains = (outer: string[], inner: string[]) => inner.every(word => outer.includes(word));
    return contains(factWords, boundWords) || contains(boundWords, factWords);
}

/**
 * Turns one check's raw tallies into a `CheckOutcome`. `shapeFound` is how many claims of
 * this check's shape were detected in the answer at all (0 -> not_applicable, regardless
 * of the other two counts). Priority among the rest is flagged > supported > skipped: a
 * single contradicted claim makes the whole check's verdict 'flagged' even if nine other
 * claims of the same shape were clean, because the confidence badge this feeds must never
 * average a real problem away.
 */
function summarizeCheck(checkId: string, shapeFound: number, flaggedCount: number, skippedCount: number = 0): CheckOutcome {
    if (shapeFound === 0) {
        return { checkId, applicable: false, result: 'not_applicable' };
    }
    if (flaggedCount > 0) {
        return { checkId, applicable: true, result: 'flagged' };
    }
    const supportedCount = shapeFound - flaggedCount - skippedCount;
    return { checkId, applicable: true, result: supportedCount > 0 ? 'supported' : 'skipped' };
}

export class AnswerGate {
    /**
     * `supplementalNumericFacts` closes the packet-bound hole in the numeric cross-check
     * (LIMITATIONS.md §3.4). The check can only contradict a claimed number when a matching
     * `numeric_threshold` fact is present; if retrieval never surfaced that fact, a wrong number
     * passed unexamined. Callers with a live FactStore look up the symbols named near numbers in
     * the answer and pass the results here. Optional and defaulted, so every existing call site
     * keeps its current behaviour; the gate itself stays synchronous and store-free.
     */
    verify(answer: string, packet: EvidencePacket, policy: AnswerGatePolicy = DEFAULT_POLICY, workspaceRoot?: string, graphLookup?: FileUsageGraphLookup, presentTechnologies?: Set<string>, supplementalNumericFacts?: NumericFact[], callGraph?: FunctionCallGraph | null, conditionFacts?: ConditionFact[]): GateResult {
        const result: GateResult = {
            outcome: 'pass',
            supported_claims: [],
            unsupported_claims: [],
            removed_or_rewritten_claims: [],
            required_gaps: [],
            finalAnswer: answer,
            diagnostics: [],
            checks: []
        };
        // Non-optional local alias: `GateResult.checks` is optional only so pre-existing
        // hand-built GateResult mocks in src/test/ keep compiling; AnswerGate itself always
        // populates it, initialized just above.
        const checks: CheckOutcome[] = result.checks!;

        // Combine all evidence content for substring matching
        const allContent = [
            ...packet.facts.map(f => f.content),
            ...packet.items.map(i => i.content)
        ].join(' ');

        const allFiles = new Set([
            ...packet.facts.map(f => f.file),
            ...packet.items.map(i => i.file)
        ]);

        const allSymbols = new Set(
            packet.facts.map(f => f.symbol).filter(Boolean) as string[]
        );

        // Ledger #64. `[id: <value>]` is the citation format both evidencePrompt.ts and
        // evidenceExplainSelectionPrompt.ts instruct the model to cite with -- see
        // citationIdSpans.ts for why its contents (a compound unit id or a bare fact hash) were
        // being read as claims by two separate checks (numeric, below, and 6a2's symbol-vs-file
        // check). Only a citation this packet backs up counts, so a fabricated `[id: ...]`-shaped
        // string cannot dodge either check (T-032, ledger #176).
        const citations = findCitations(answer, [...packet.items, ...packet.facts]);

        // Fresh-from-disk reads for citation-content verification below, memoized per
        // verify() call so repeated citations to the same file only read it once.
        // Deliberately re-reads the real file rather than trusting `allContent`, since
        // that blob is a token-budget-trimmed subset of the full evidence -- checking
        // only against it wouldn't catch a claim that's wrong because the disambiguating
        // evidence got trimmed out before generation.
        const fileContentCache = new Map<string, string | null>();
        const readFileFresh = (filePath: string): string | null => {
            if (fileContentCache.has(filePath)) {
                return fileContentCache.get(filePath) ?? null;
            }
            // P1-1: filePath is derived from a citation the ANSWER made -- a claimed file
            // path echoed or reconstructed from model output, not something the user typed.
            // With no containment check, a `../../../etc/passwd`-shaped or absolute-outside-
            // workspace claim was read exactly like a real repo file. Every caller already
            // treats a missing/unreadable file as `null` (see the catch below), so refusing an
            // out-of-workspace path the same way is a null-op for every legitimate citation and
            // closes the escape for every illegitimate one. Only enforced when workspaceRoot is
            // known -- every real production call site (queryDispatcher.ts) always passes it;
            // it is optional only for older test/harness call shapes that have no workspace
            // concept to enforce in the first place.
            if (workspaceRoot && !isWithinWorkspace(filePath, workspaceRoot)) {
                fileContentCache.set(filePath, null);
                return null;
            }
            let content: string | null;
            try {
                // Also cap the read size (audit P1-1's second half): a citation can name any
                // path an answer wrote, including one to a legitimate but huge in-workspace
                // file (a lockfile, a generated bundle, a large binary that happens to match
                // FILE_IN_CLAIM's extension list). Statting first avoids reading an
                // unboundedly large file into a string just to verify a short claim against it.
                const stat = fs.statSync(filePath);
                content = stat.size <= MAX_CITED_FILE_READ_BYTES ? fs.readFileSync(filePath, 'utf8') : null;
            } catch {
                content = null;
            }
            fileContentCache.set(filePath, content);
            return content;
        };

        // Where the answer abstains, by REGION -- see abstentionVerifier.ts.
        //
        // The reason an abstention earns any exemption at all is narrow and positional:
        // inside an abstaining sentence, a number or quote may be the model restating the
        // QUESTION rather than asserting anything ("I cannot determine if 0.85 is the
        // threshold", where 0.85 came from the user). That reasoning covers the artifact
        // sitting in that sentence. It has never covered a claim in a different sentence.
        //
        // Until 2026-08-05 this was a single boolean, `skipStrictBlocking`, set by a
        // substring scan for five phrases -- one of which was the bare word "missing" --
        // and it globally disabled EIGHT `outcome = 'block'` sites plus check 6d. Measured
        // (STRICT_AUDIT_2026-08-04 P0-1): "The project uses Redis for caching." blocked as
        // a fabricated technology; appending "Error handling for a missing key is
        // elsewhere." made the identical fabrication pass, with a green trust chip. Every
        // blocking check in the product was one common English word away from being off.
        //
        // Two changes, both required. (1) The vocabulary is now abstentionVerifier's
        // validated phrase list, so a hedge must actually be a hedge. (2) The exemption is
        // positional: each blocking site asks whether THAT artifact's own offset falls in
        // an abstaining sentence. Only genuinely answer-level checks below -- "has this
        // answer already acknowledged a gap?" (checks 2, 6d, 7) -- read `.any`, and none
        // of those can block; they only add or skip a disclaimer.
        const abstention = abstentionScope(answer);

        // 1. Check numeric claims
        //
        // Structured, AST-derived numeric_threshold facts -- reliable ground truth
        // for a NAMED attribute's live value. factExtractor.ts emits one
        // unconditionally for every numeric literal in an assignment, with the
        // value parsed straight from the AST's right-hand-side node -- never from
        // a docstring or comment, since a tree-sitter assignment-node walk never
        // descends into a string literal's own text. A stale docstring value (e.g.
        // an old design's example return value) can appear in evidence CONTENT --
        // the unit's raw source text, which is what the loose substring check
        // below matches against -- but can never produce this fact type. Built
        // once, reused for every numeric claim in the loop below.
        const numericThresholdFacts: NumericFact[] = [];
        for (const f of packet.facts) {
            if (f.type === 'numeric_threshold' && f.symbol) {
                const parsed = Number(f.content);
                if (!isNaN(parsed)) {
                    numericThresholdFacts.push({ symbol: f.symbol, value: parsed, file: f.file, line: f.startLine });
                }
            }
        }
        // Facts the caller fetched directly from the store for symbols the answer names near a
        // number, covering the case where retrieval never put the relevant fact in the packet
        // (LIMITATIONS.md §3.4). Deduplicated on symbol+value+file+line so a fact present in
        // BOTH sources cannot be counted twice by the contradiction logic below.
        if (supplementalNumericFacts && supplementalNumericFacts.length > 0) {
            const seen = new Set(numericThresholdFacts.map(f => `${f.symbol}|${f.value}|${f.file}|${f.line}`));
            for (const f of supplementalNumericFacts) {
                const key = `${f.symbol}|${f.value}|${f.file}|${f.line}`;
                if (!seen.has(key)) {
                    seen.add(key);
                    numericThresholdFacts.push(f);
                }
            }
        }

        // Same real f-string/template spans the quote check uses (see
        // matchesTemplateInContent) -- a bare number can legitimately be the
        // model's filled-in example for an unresolved {placeholder}, same as a
        // quoted string can. Built once, reused for every numeric claim below.
        const templateSpans = extractTemplateSpans(allContent);

        const numberRegex = /\b\d+(\.\d+)?\b/g;
        const numberMatches = policy.checkNumericClaims ? Array.from(answer.matchAll(numberRegex)) : [];
        const indicesByNumber = new Map<string, number[]>();
        for (const m of numberMatches) {
            const list = indicesByNumber.get(m[0]) ?? [];
            list.push(m.index);
            indicesByNumber.set(m[0], list);
        }
        let numericShapeFound = 0;
        let numericFlagged = 0;
        const groupedNumbers = Array.from(answer.matchAll(GROUPED_NUMBER_REGEX), m => ({ start: m.index, text: m[0] }));
        const openUnits = new Map<string, Extract<UnitReading, { verdict: 'unit_open' }>>();
        for (const num of indicesByNumber.keys()) {
            const numVal = Number(num);

            // Markdown ordered-list markers ("1. ", "2) ") are formatting, never a
            // semantic claim about a value -- excluded per-occurrence (the same
            // digit can still be a genuine claim elsewhere in the same answer) from
            // every occurrence-based check below. supportedByContent/ListCount/ById
            // are content/fact-level checks independent of occurrence position, so
            // they're unaffected and keep their existing (already permissive)
            // behavior either way.
            //
            // An occurrence inside an abstaining sentence is excluded by the SAME
            // per-occurrence rule, and for the same reason: it isn't a claim. "I cannot
            // determine if 0.85 is the threshold" restates the question's number rather
            // than asserting it -- the one case the old global flag was actually reasoning
            // about. Scoping it here means the exemption reaches exactly that occurrence,
            // and a real numeric claim elsewhere in the same answer is still verified.
            //
            // Ledger #64: an occurrence that is the trailing line-number (or any other numeric
            // segment) of a citation the packet backs up (citationIdSpans.ts) is excluded the same way -- it
            // is the model correctly citing evidence per evidencePrompt.ts's own instruction, not
            // a claim about that number. Measured: a real, correct 5-step flow answer citing
            // `[id: data/sampler.go::sample::function::57]` etc. was blocked with "Unsupported
            // numeric claim: 57" purely because none of the existing exemptions recognized a
            // citation bracket's own line number as anything other than a bare digit.
            const claimIndices = indicesByNumber.get(num)!.filter(idx =>
                !isListMarkerContext(answer, idx, num.length) &&
                !abstention.covers(idx) &&
                !isWithinCitation(idx, num.length, citations));
            if (claimIndices.length === 0) {
                // Every occurrence of this number was a list marker -- there is no
                // real claim left to verify at all, so this number is skipped
                // entirely rather than forced through supportedByContent's
                // occurrence-independent substring check (which exists for actual
                // claims, not formatting artifacts, and could otherwise still block
                // a small ordinal that doesn't happen to coincidentally appear
                // elsewhere in the evidence).
                continue;
            }

            // Check if this number exists in the packet content
            // We use simple substring match to avoid strict word boundary issues
            // with characters like (, [, -, or ?.
            const supportedByContent = allContent.includes(num);

            const supportedByListCount = packet.facts.some(f =>
                (f.type === 'list_count' || f.type === 'numeric_threshold') && f.content === num
            );

            // Covers the case evidencePrompt.ts's illustrative example describes ([id: 123]),
            // where an id genuinely IS a bare number. In practice real item/fact ids are compound
            // strings or hashes (see citationIdSpans.ts), so this rarely fires -- the
            // `claimIndices` filter above is what actually exempts a real citation's own numeric
            // segment (ledger #64), by excluding the occurrence positionally rather than by
            // requiring the whole id to equal the bare number.
            const supportedById = packet.items.some(i => String(i.id) === num) || packet.facts.some(f => String(f.id) === num);

            // A number used as a specific in-function line reference (e.g. "at line 900",
            // or as one end of a hyphenated range like "900-927") is tolerated if it falls
            // within an already-cited evidence item's real line span -- even though it
            // isn't a literal substring of the evidence blob (only the item's own
            // startLine-endLine boundary text is). This only applies when the number is
            // used in a line-number-shaped context; a bare count/threshold/percentage
            // still requires literal substring support.
            const supportedByLineSpan = !supportedByContent && !supportedByListCount && !supportedById &&
                claimIndices.some(idx => isLineNumberContext(answer, idx, num.length)) &&
                packet.items.some(item => numVal >= item.startLine && numVal <= item.endLine);

            // Same "resolved template placeholder" allowance the quote check gets
            // (matchesTemplateInContent) -- a bare number with no quote marks around
            // it can equally be the model's filled-in example for an unresolved
            // {placeholder} in a real f-string/template-literal.
            const supportedByTemplate = templateSpans.length > 0 &&
                claimIndices.some(idx => numberMatchesTemplateNearby(answer, idx, num.length, templateSpans));

            // Symbol-anchored contradiction check: even when the number above IS
            // textually "supported" (it may be sitting in a stale docstring/comment,
            // not live code -- see the block comment above numericThresholdFacts), a
            // real structured assignment fact for the SAME named attribute, with a
            // DIFFERENT value, is more authoritative than raw prose presence. Fires
            // only when exactly one distinct real value is found near this specific
            // claim -- if two different attributes' facts are both named nearby with
            // different values, that's genuine ambiguity (e.g. two thresholds
            // discussed close together), and this deliberately does not guess which
            // one the claim refers to; it falls through to the existing checks
            // unchanged. This can only ever make an otherwise-passing claim stricter.
            // A number with a unit is first read in that unit (readWithUnit, ledger #175):
            // an exact match in a unit the code states is supported, and a match that needs
            // a unit the code does not state is left open, never supported.
            let contradiction: NumericFact | undefined;
            let openUnit: Extract<UnitReading, { verdict: 'unit_open' }> | undefined;
            let equalByUnit = 0;
            if (numericThresholdFacts.length > 0) {
                for (const idx of claimIndices) {
                    const nearby = findNearbyNumericFacts(answer, idx, num.length, numericThresholdFacts);
                    const distinctValues = new Set(nearby.map(f => f.value));
                    if (distinctValues.size === 1) {
                        const [onlyValue] = distinctValues;
                        const reading = readWithUnit(answer, idx, num, groupedNumbers, nearby);
                        if (reading?.verdict === 'equal') {
                            equalByUnit++;
                            continue;
                        }
                        if (reading?.verdict === 'unit_open') {
                            openUnit = openUnit ?? reading;
                            continue;
                        }
                        if (reading?.verdict === 'different') {
                            // Not a line reference: it has a unit of the fact's kind, or a percent sign.
                            contradiction = nearby[0];
                            break;
                        }
                        // Domain guard: a sub-1 fraction attribute (a confidence / probability /
                        // ratio threshold, e.g. confidence_threshold = 0.55) cannot have an
                        // integer >= 1 as its value. Such an integer sitting near the attribute in
                        // the answer is a LINE REFERENCE (e.g. "the check at line 277" where the
                        // threshold is read) or an unrelated count -- not a competing value -- so
                        // it must not be flagged as a contradiction. This was blocking the flagship
                        // demo answer ("277 contradicts 0.55"). Genuine value contradictions are
                        // unaffected: a wrong FRACTION (0.85 vs 0.55) is not an integer, and
                        // integer-valued thresholds vs integer claims still compare normally.
                        const factIsFraction = Math.abs(onlyValue) > 0 && Math.abs(onlyValue) < 1;
                        const numIsUnitInteger = Number.isInteger(numVal) && Math.abs(numVal) >= 1;
                        const implausibleAsValue = factIsFraction && numIsUnitInteger;

                        // Generalized citation-leak guard. The fraction case above only
                        // covers a sub-1 fact (0.55 vs "277"); the SAME underlying bug --
                        // the model echoing citation metadata as if it were content --
                        // also happens integer-to-integer and was blocking a correct
                        // answer: `MIN_RESOLUTION_PX = 1000` is DEFINED on line 9, the
                        // answer mentioned "9", and the gate reported "Numeric claim 9
                        // contradicts the actual value 1000". A candidate that exactly
                        // equals the line number where the contradicting fact itself
                        // lives is a reference to that definition, not a rival value for
                        // it. Deliberately narrow: it must match THAT fact's own line, so
                        // a genuinely wrong value (999 vs 1000) is unaffected unless it
                        // happens to be the very line the constant sits on.
                        const matchesFactOwnLine = nearby.some(f => f.value === onlyValue && f.line === numVal);
                        if (onlyValue !== numVal && !implausibleAsValue && !matchesFactOwnLine) {
                            contradiction = nearby.find(f => f.value === onlyValue);
                            break;
                        }
                    }
                }
            }

            numericShapeFound++;
            if (contradiction) {
                numericFlagged++;
                result.unsupported_claims.push(`Numeric: ${num} (contradicts ${contradiction.symbol}=${contradiction.value})`);
                {
                    // No abstention test here: occurrences inside an abstaining sentence were
                    // already removed from claimIndices above, so reaching this point means a
                    // real claim occurrence outside any hedge.
                    const mode = packet.plan.confidence_mode || 'exact';
                    if (mode === 'exact' || mode === 'grounded') {
                        result.diagnostics.push(`Numeric claim ${num} contradicts the actual value of "${contradiction.symbol}" (${contradiction.value}, from ${contradiction.file}:${contradiction.line}) -- likely derived from stale documentation, a comment, or a superseded value rather than the live code.`);
                        result.outcome = 'block';
                    }
                }
            } else if (openUnit) {
                // Never supported: `30` is also a piece of the text `30000`.
                openUnits.set(`${openUnit.claimed}|${openUnit.fact.symbol}`, openUnit);
            } else if (equalByUnit === claimIndices.length || supportedByContent || supportedByListCount || supportedById || supportedByLineSpan || supportedByTemplate) {
                result.supported_claims.push(`Numeric: ${num}`);
            } else {
                numericFlagged++;
                result.unsupported_claims.push(`Numeric: ${num}`);
                {
                    // Same as the contradiction branch above: abstaining occurrences are
                    // already filtered out of claimIndices.
                    const mode = packet.plan.confidence_mode || 'exact';
                    if (mode === 'exact') {
                        result.diagnostics.push(`Unsupported numeric claim: ${num}`);
                        result.outcome = 'block';
                    } else if (mode === 'grounded') {
                        const isFloat = !Number.isInteger(numVal);
                        const isPercentage = answer.includes(`${num}%`);
                        const isLarge = numVal >= 100;

                        // Check if num is accompanied by narrative context
                        const contextRegex = new RegExp(`${num}\\s+(files|modules|handlers|steps|stages|plugins|dependencies|components|directories|folders)`, 'i');
                        const hasContext = contextRegex.test(answer);

                        if (isFloat || isPercentage || (isLarge && !hasContext)) {
                            result.diagnostics.push(`Unsupported numeric claim: ${num}`);
                            result.outcome = 'block';
                        }
                    }
                    // conceptual mode: never hard block on numbers
                }
            }
        }
        if (openUnits.size > 0) {
            const mode = packet.plan.confidence_mode || 'exact';
            for (const { claimed, fact, condition } of openUnits.values()) {
                result.diagnostics.push(`Unit not stated in the code: ${claimed} against ${fact.symbol}=${fact.value} (${fact.file}:${fact.line}).`);
                if (mode === 'exact' || mode === 'grounded') {
                    result.finalAnswer += `\n\n> RepoGuide could not confirm a unit: the answer says ${claimed}, and the code sets \`${fact.symbol}\` to ${fact.value} (${fact.file}:${fact.line}) without saying the unit. They agree only if ${condition}.`;
                    if (result.outcome === 'pass') {
                        result.outcome = 'revise';
                    }
                }
            }
        }
        // A citation with a made-up line is shown to the reader as written, so say that it does not match.
        const nearMisses = [...new Set(citations.filter(c => c.kind === 'near_miss').map(c => c.id))];
        if (nearMisses.length > 0) {
            result.diagnostics.push(`Citations not in the evidence (file and name are): ${nearMisses.join(', ')}.`);
            const mode = packet.plan.confidence_mode || 'exact';
            if (mode === 'exact' || mode === 'grounded') {
                const listed = nearMisses.map(id => `\`[id: ${id}]\``).join(', ');
                result.finalAnswer += nearMisses.length === 1
                    ? `\n\n> RepoGuide could not match a citation: ${listed} is not in the evidence. The file and the name are, so check the line before you rely on it.`
                    : `\n\n> RepoGuide could not match a citation in ${nearMisses.length} places: ${listed} are not in the evidence. The files and the names are, so check the lines before you rely on them.`;
                if (result.outcome === 'pass') {
                    result.outcome = 'revise';
                }
            }
        }
        // An open unit or an unmatched citation keeps the whole check from reading as confirmed, however many other numbers matched.
        checks.push((openUnits.size > 0 || nearMisses.length > 0) && numericFlagged === 0
            ? { checkId: '1', applicable: true, result: 'skipped' }
            : summarizeCheck('1', numericShapeFound, numericFlagged));

        // 2. Check gaps
        // CROSS-REFERENCE: the prepend sentence below must stay byte-identical to
        // webviews/sidebar/gateStatusRendering.js's GATE_PREPEND_TEXTS[0], so the
        // webview can strip it from the flowing answer and render it as a notice bar
        // instead of plain prose. src/test/webviews/gateStatusRendering.test.ts
        // enforces the match.
        if (packet.gaps && packet.gaps.length > 0) {
            // Answer-level by nature: "has this answer already said it couldn't fully
            // answer?" This only ADDS a disclaimer, so a miss costs a redundant sentence,
            // never a suppressed block -- the one shape where `.any` is the right question.
            if (!abstention.any) {
                result.required_gaps.push(...packet.gaps);
                result.finalAnswer = "The evidence does not determine the full answer due to missing facts. " + result.finalAnswer;
                result.removed_or_rewritten_claims.push("Forced gap acknowledgement");
                result.diagnostics.push("Answer lacked gap phrasing; prepended disclaimer.");
                if (result.outcome === 'pass') {
                    result.outcome = 'revise';
                }
                checks.push(summarizeCheck('2', 1, 1));
            } else {
                // The evidence packet has a real gap, but the answer already acknowledged
                // it -- nothing to correct, so this is a clean (supported) verdict, not
                // "not applicable". A gap existed; the check found the answer already
                // honest about it.
                checks.push(summarizeCheck('2', 1, 0));
            }
        }

        // 3. Check quoted strings, including per-citation attribution verification.
        //
        // Scanned on the answer WITH fenced code blocks removed: fence content is
        // verified by its own check (3b below), and scanning it here is actively
        // wrong -- a Python `"""docstring"""` inside a fence pairs the naive `"..."`
        // regex across fence boundaries, manufacturing giant pseudo-"quotes" that mix
        // code and prose and can never match evidence (found in fc-09: a correct
        // answer was blocked on exactly such an artifact, plus real quotes that
        // failed only on a one-space indentation difference -- hence the
        // normalizeCodeForComparison() comparison below as well).
        const answerOutsideFences = answer.replace(FENCED_CODE_REGEX, ' ');
        // Quote offsets below index into answerOutsideFences, whose fence replacement
        // shifts positions relative to `answer` -- so the abstaining regions must be
        // recomputed on that same string rather than reusing `abstention`. Deliberately a
        // second scope rather than padding fences to equal length, which would preserve
        // offsets but change the distances findNearestClaimedFile measures.
        const abstentionOutsideFences = abstentionScope(answerOutsideFences);
        const normalizedAllContent = normalizeCodeForComparison(allContent);
        // Check 3 only: one or two backticks are the same mark (ledger #76, a markdown `0` quoting an
        // RST ``0`` docstring). Checks 3b and 4 keep comparing against normalizedAllContent unchanged.
        const quoteComparableAllContent = normalizeBacktickRuns(normalizedAllContent);
        const quoteRegex = /"([^"]+)"/g;
        let quoteMatch;
        let quotesFound = 0;
        let quotesFlagged = 0;
        while (policy.checkQuotedStrings && (quoteMatch = quoteRegex.exec(answerOutsideFences)) !== null) {
            quotesFound++;
            const innerStr = quoteMatch[1];
            const quoteIndex = quoteMatch.index;
            const normalizedQuote = normalizeBacktickRuns(normalizeCodeForComparison(innerStr));
            const quoteInEvidence =
                quoteComparableAllContent.includes(normalizedQuote) ||
                quoteComparableAllContent.includes(normalizeBacktickRuns(normalizeCodeForComparison(innerStr.replace(/"/g, "'")))) ||
                matchesTemplateInContent(innerStr, allContent);
            // Disallow hallucinated quotes unless it's a short stopword/phrase or it appears in evidence.
            // We check both exact match and a version where the original might have used single quotes.
            if (innerStr.length > 5 && !quoteInEvidence) {
                quotesFlagged++;
                result.unsupported_claims.push(`Quote: "${innerStr}"`);
                // A quote INSIDE an abstaining sentence may be the question's own wording
                // echoed back ("the evidence does not specify what \"retry_budget\" does").
                // A quote anywhere else is an assertion that this text exists in the code.
                if (!abstentionOutsideFences.covers(quoteIndex)) {
                    const mode = packet.plan.confidence_mode || 'exact';
                    if (mode === 'exact' || mode === 'grounded') {
                        result.diagnostics.push(`Unsupported quoted string: "${innerStr}"`);
                        result.outcome = 'block';
                    }
                }
                continue;
            }

            // The quote is real text from somewhere in the evidence. For longer,
            // code-shaped quotes attributed to a specific file in the surrounding
            // prose, additionally verify that file's real content actually contains
            // it -- catches a real quote from file A being misattributed to file B.
            if (policy.checkFilePaths && innerStr.length >= CODE_QUOTE_MIN_LENGTH) {
                const claimedFile = findNearestClaimedFile(answerOutsideFences, quoteIndex);
                if (claimedFile) {
                    const absolutePath = resolveEvidenceFilePath(claimedFile, allFiles, workspaceRoot);
                    const realContent = absolutePath ? readFileFresh(absolutePath) : null;
                    if (realContent !== null) {
                        const normalizedReal = normalizeBacktickRuns(normalizeCodeForComparison(realContent));
                        const matchesClaimedFile =
                            normalizedReal.includes(normalizedQuote) ||
                            normalizedReal.includes(normalizeBacktickRuns(normalizeCodeForComparison(innerStr.replace(/"/g, "'")))) ||
                            matchesTemplateInContent(innerStr, realContent);
                        if (!matchesClaimedFile) {
                            quotesFlagged++;
                            result.unsupported_claims.push(`Misattributed quote: "${innerStr}" (claimed from ${claimedFile})`);
                            if (!abstentionOutsideFences.covers(quoteIndex)) {
                                const mode = packet.plan.confidence_mode || 'exact';
                                if (mode === 'exact' || mode === 'grounded') {
                                    result.diagnostics.push(`Quoted code attributed to ${claimedFile} does not appear in that file's real content -- likely misattributed from a different cited file.`);
                                    result.outcome = 'block';
                                }
                            }
                            continue;
                        }
                    }
                }
            }

            result.supported_claims.push(`Quote: "${innerStr}"`);
        }
        checks.push(summarizeCheck('3', quotesFound, quotesFlagged));

        // 3b. Check fenced code blocks (```...```) -- the same "this is real code" claim as a
        // "..." quote above, just a syntax the model reaches for when illustrating something
        // longer than one line (e.g. "here's a simplified example"). Without this, a fabricated
        // method body dressed up as an illustrative code fence sails through the quote check
        // above untouched, since that check only matches double-quoted strings.
        let fenceMatch;
        const unverifiedFenceBlocks: string[] = [];
        let fencesFound = 0;
        let fencesFlagged = 0;
        while (policy.checkQuotedStrings && (fenceMatch = FENCED_CODE_REGEX.exec(answer)) !== null) {
            const rawCode = fenceMatch[1];
            const normalizedCode = normalizeCodeForComparison(rawCode);
            if (normalizedCode.length < CODE_QUOTE_MIN_LENGTH) {
                continue;
            }
            fencesFound++;
            const fenceIndex = fenceMatch.index;

            if (!normalizedAllContent.includes(normalizedCode) && !fenceLinesMatchInOrder(rawCode, normalizedAllContent)) {
                fencesFlagged++;
                result.unsupported_claims.push(`Fenced code block (not found in evidence): ${rawCode.trim().slice(0, 80)}...`);
                // Positional, same rule as everything else. In practice a fence is its own
                // block and effectively never sits inside a hedging sentence, so this is a
                // near-total removal of the old exemption -- which is correct: a fabricated
                // method body is not a restatement of anything the user asked.
                if (!abstention.covers(fenceIndex)) {
                    const mode = packet.plan.confidence_mode || 'exact';
                    if (mode === 'exact' || mode === 'grounded') {
                        result.diagnostics.push('Fenced code block does not match any evidence content -- likely fabricated illustrative code.');
                        result.outcome = 'block';
                    } else {
                        unverifiedFenceBlocks.push(fenceMatch[0]);
                    }
                }
                continue;
            }

            // The code is real text from somewhere in the evidence. If a specific file is
            // claimed nearby, verify that file's real content actually contains it too --
            // catches a real fence from file A being misattributed to file B.
            if (policy.checkFilePaths) {
                const claimedFile = findNearestClaimedFile(answer, fenceIndex, /* beforeOnly */ true);
                if (claimedFile) {
                    const absolutePath = resolveEvidenceFilePath(claimedFile, allFiles, workspaceRoot);
                    const realContent = absolutePath ? readFileFresh(absolutePath) : null;
                    if (realContent !== null) {
                        const normalizedReal = normalizeCodeForComparison(realContent);
                        const matchesClaimedFile = normalizedReal.includes(normalizedCode) ||
                            matchesTemplateInContent(rawCode, realContent, /* anchored */ false) ||
                            fenceLinesMatchInOrder(rawCode, normalizedReal);
                        if (!matchesClaimedFile) {
                            fencesFlagged++;
                            result.unsupported_claims.push(`Misattributed fenced code block (claimed from ${claimedFile}): ${rawCode.trim().slice(0, 80)}...`);
                            if (!abstention.covers(fenceIndex)) {
                                const mode = packet.plan.confidence_mode || 'exact';
                                if (mode === 'exact' || mode === 'grounded') {
                                    result.diagnostics.push(`Fenced code block attributed to ${claimedFile} does not appear in that file's real content -- likely misattributed from a different cited file.`);
                                    result.outcome = 'block';
                                } else {
                                    unverifiedFenceBlocks.push(fenceMatch[0]);
                                }
                            }
                            continue;
                        }
                    }
                }
            }

            result.supported_claims.push(`Fenced code block: ${rawCode.trim().slice(0, 80)}...`);
        }
        checks.push(summarizeCheck('3b', fencesFound, fencesFlagged));

        // 3c. Conceptual-mode fence remediation: blocking is off above (by design -- see
        // UNVERIFIED_FENCE_ANNOTATION), but leaving a failed fence silently unenforced let a
        // fully fabricated code block sail through broad architecture answers untouched.
        // Middle ground: flag the specific offending fence inline in finalAnswer and downgrade
        // pass -> revise (the existing gate-rewrote-the-answer tier). Insertion is anchored on
        // the fence's own text, not saved offsets, because earlier checks (gap acknowledgement)
        // may already have prepended to finalAnswer; a moving cursor keeps duplicate identical
        // fences each annotated once, in order. A failed lookup skips insertion rather than
        // guessing -- never corrupt the answer to place a warning.
        if (unverifiedFenceBlocks.length > 0) {
            let annotationCursor = 0;
            for (const fenceBlock of unverifiedFenceBlocks) {
                const foundAt = result.finalAnswer.indexOf(fenceBlock, annotationCursor);
                if (foundAt === -1) {
                    result.diagnostics.push('Conceptual mode: an unverified fence could not be located in the final answer text; annotation skipped.');
                    continue;
                }
                const insertAt = foundAt + fenceBlock.length;
                result.finalAnswer = result.finalAnswer.slice(0, insertAt) + UNVERIFIED_FENCE_ANNOTATION + result.finalAnswer.slice(insertAt);
                annotationCursor = insertAt + UNVERIFIED_FENCE_ANNOTATION.length;
                result.removed_or_rewritten_claims.push(`Annotated unverified fenced code block: ${fenceBlock.trim().slice(0, 80)}...`);
                result.diagnostics.push('Conceptual mode: annotated an unverified fenced code block inline instead of blocking.');
                if (result.outcome === 'pass') {
                    result.outcome = 'revise';
                }
            }
        }

        // 4. Check file paths and symbols mentioned as file/paths
        const pathMatches = policy.checkFilePaths ? (answer.match(FILE_PATH_REGEX) || []) : [];
        const uniquePathMatches = new Set(pathMatches);
        let pathsFlagged = 0;
        for (const p of uniquePathMatches) {
            // A path is grounded if it's one of the evidence FILES -- or if it appears
            // verbatim inside evidence CONTENT. The second clause matters for data
            // artifacts: "mission_report.json"/"draft.json" are filenames that exist
            // only as string literals in the code (save_artifact(...,
            // "mission_report.json", ...)) and can never be evidence files themselves,
            // yet an answer citing where a report is written is quoting exactly what
            // it read. Measured (subTaskFlakinessProbe.ts): this false positive
            // DETERMINISTICALLY blocked a correct persistence answer 6/6 runs. Claims
            // about such a file's contents are still checked by the quote/fence/
            // numeric verifiers -- only the mention itself is legitimized here.
            const supported = Array.from(allFiles).some(f => f.endsWith(p)) || normalizedAllContent.includes(p);
            if (!supported) {
                pathsFlagged++;
                result.unsupported_claims.push(`Path: ${p}`);
                const mode = packet.plan.confidence_mode || 'exact';
                if (mode === 'exact' || mode === 'grounded') {
                    // A path can be absent from evidence for two very different reasons:
                    // hallucinated, or real-but-deliberately-excluded from indexing (backup/
                    // archive/temp patterns). Found dogfooding: asking about a real
                    // mission_orchestrator.backup.py surfaced the raw "Unsupported path:
                    // backup.py" internal string -- technically true, useless to a developer
                    // looking at that file in their editor. FILE_PATH_REGEX stops at the last
                    // dot-segment ("backup.py"), but exclusion globs like *.backup.py only
                    // match the full name -- so recover the fuller dotted mention from the
                    // answer text before testing. Only the default patterns are checked (the
                    // gate has no access to user-configured excludePatterns); a user-excluded
                    // file still gets the generic message, which stays honest.
                    const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                    const fullerMention = new RegExp(`[\\w.-]*${escaped}`).exec(answer)?.[0] ?? p;
                    if (isIgnoredByPatterns(fullerMention, getAllIgnorePatterns())) {
                        result.diagnostics.push(
                            `"${fullerMention}" matches one of RepoGuide's indexing exclusion patterns (backup/archive/temp files are deliberately not indexed), so there is no evidence about it. If you need it analyzed, rename it or adjust repoguide.excludePatterns and re-sync the index.`
                        );
                    } else {
                        result.diagnostics.push(`Unsupported path: ${p}`);
                    }
                    result.outcome = 'block';
                }
            } else {
                result.supported_claims.push(`Path: ${p}`);
            }
        }
        checks.push(summarizeCheck('4', uniquePathMatches.size, pathsFlagged));

        // 5. Fallback chains
        const fallbackFacts = packet.facts.filter(f => f.type === 'fallback_chain');
        let fallbackShapeFound = 0;
        let fallbackFlagged = 0;
        if (fallbackFacts.length > 0) {
            // Group by the unit (falling back to file) each fact was extracted from --
            // NOT one global ordering check across every fallback_chain fact in the whole
            // packet. Two facts merely sharing a symbol string (e.g. a generic name like
            // "key" or "status" appearing in unrelated fallback/retry code in two different
            // files) are not necessarily part of the same real chain; checking their
            // relative order against each other produces a false "out of order" flag that
            // has nothing to do with any real reordering. Scoping to unitId/file ties the
            // check to facts that plausibly describe the SAME chain.
            const groups = new Map<string, typeof fallbackFacts>();
            for (const f of fallbackFacts) {
                const key = f.unitId ?? f.file ?? 'unknown';
                const list = groups.get(key) ?? [];
                list.push(f);
                groups.set(key, list);
            }

            let valid = true;
            for (const groupFacts of groups.values()) {
                // Within one real chain's facts, search forward from a monotonically-
                // advancing cursor (the position the previous fact in this chain was found
                // at) rather than re-running answer.indexOf(f.symbol) from position 0 every
                // time -- otherwise a symbol that legitimately recurs across multiple chain
                // facts (e.g. the same class name at several steps of the chain) keeps
                // getting compared against its own static first occurrence and gets flagged
                // as "out of order" against itself, over and over, in a longer, connective
                // answer that naturally repeats a name multiple times.
                //
                // Duplicate facts for the exact same (unit, symbol) pair -- e.g. the same
                // source line extracted more than once -- are collapsed to their first
                // occurrence within the group. Confirmed via real CraftConnect data: a single
                // unit can carry several byte-identical fallback_chain facts, and the answer
                // legitimately only mentions that symbol once; requiring N separate forward
                // occurrences for N duplicate records of the same fact is not a real ordering
                // requirement, just an artifact of the fact extractor recording it more than
                // once.
                const seenSymbols = new Set<string>();
                let searchCursor = 0;
                for (const f of groupFacts) {
                    if (!f.symbol) {continue;}
                    if (seenSymbols.has(f.symbol)) {continue;}
                    seenSymbols.add(f.symbol);
                    const idx = answer.indexOf(f.symbol, searchCursor);
                    if (idx !== -1) {
                        // Found at or after the cursor -- in order by construction. Only
                        // advance the cursor on a genuinely new (forward) position.
                        fallbackShapeFound++;
                        searchCursor = idx;
                    } else if (answer.includes(f.symbol)) {
                        // Not found from the cursor onward, but it does appear earlier in
                        // the text -- a genuine reordering, not just a symbol that's absent.
                        fallbackShapeFound++;
                        fallbackFlagged++;
                        valid = false;
                        result.unsupported_claims.push(`Fallback Chain Mismatch: ${f.symbol}`);
                        result.diagnostics.push(`Symbol ${f.symbol} appeared out of order in fallback chain.`);
                    }
                    // Absent entirely (not found anywhere) is left unflagged, matching prior behavior.
                }
            }
            if (!valid) {
                const mode = packet.plan.confidence_mode || 'exact';
                if (mode === 'exact' || mode === 'grounded') {
                    result.outcome = 'block';
                }
            }
        }
        checks.push(summarizeCheck('5', fallbackShapeFound, fallbackFlagged));

        // 6. Comparative equivalence claims ("identical"/"same code"/"no difference")
        // spanning 2+ cited files -- verified against real file content, not the
        // (possibly stale/trimmed) evidence blob. A different failure shape from a
        // misattributed quote: there's no quoted string to check, just a false
        // claim of equivalence between two real, distinct files.
        let equivalenceShapeFound = 0;
        let equivalenceFlagged = 0;
        if (policy.checkFilePaths && EQUIVALENCE_PHRASE_REGEX.test(answer)) {
            const sentences = answer.split(/(?<=[.!?])\s+/);
            let sentenceCursor = 0;
            for (const sentence of sentences) {
                // Track each sentence's real offset in `answer` so the abstention exemption
                // can be asked positionally, like every other check.
                const sentenceStart = answer.indexOf(sentence, sentenceCursor);
                sentenceCursor = sentenceStart === -1 ? sentenceCursor : sentenceStart + sentence.length;
                if (!EQUIVALENCE_PHRASE_REGEX.test(sentence)) {
                    continue;
                }

                const mentionedPaths = Array.from(new Set(sentence.match(FILE_PATH_REGEX) || []));
                const resolvedFiles = Array.from(new Set(
                    mentionedPaths
                        .map(p => Array.from(allFiles).find(f => f.endsWith(p)))
                        .filter((f): f is string => Boolean(f))
                ));
                if (resolvedFiles.length < 2) {
                    continue;
                }

                const absolutePaths = resolvedFiles
                    .map(f => isAbsolutePathAnyOs(f) ? f : (workspaceRoot ? path.join(workspaceRoot, f) : null))
                    .filter((f): f is string => Boolean(f));
                if (absolutePaths.length !== resolvedFiles.length) {
                    continue; // can't verify without every file resolvable to a real path
                }

                const contents = absolutePaths.map(readFileFresh);
                if (contents.some(c => c === null)) {
                    continue;
                }

                equivalenceShapeFound++;
                const normalized = contents.map(c => c!.replace(/\r\n/g, '\n').trimEnd());
                const allEqual = normalized.every(c => c === normalized[0]);
                if (!allEqual) {
                    equivalenceFlagged++;
                    result.unsupported_claims.push(`Comparative equivalence claim contradicted by real file content: ${resolvedFiles.join(', ')}`);
                    if (sentenceStart === -1 || !abstention.covers(sentenceStart)) {
                        const mode = packet.plan.confidence_mode || 'exact';
                        if (mode === 'exact' || mode === 'grounded') {
                            result.diagnostics.push(`Answer claims ${resolvedFiles.join(' and ')} are identical/equivalent, but their real content differs.`);
                            result.outcome = 'block';
                        }
                    }
                }
            }
        }
        checks.push(summarizeCheck('6', equivalenceShapeFound, equivalenceFlagged));

        // 6a. Fabricated technology/library claims (see technologyClaimVerifier.ts).
        // A bare technology noun in prose previously had NO check of any kind: both
        // "PDF generation uses an asynchronous task queue (e.g. Celery)" and "the studio
        // API exposes GraphQL resolvers" passed the gate completely clean, naming
        // technologies absent from the entire repository. Blocked rather than merely
        // flagged: unlike a dead-file usage claim (which can be dynamically wired and
        // invisible to the graph), a technology that appears nowhere in the indexed
        // repository cannot be in use, so there is no legitimate reading to preserve.
        if (presentTechnologies) {
            const fabricatedTechClaims = detectFabricatedTechnologyClaims(answer, presentTechnologies);
            for (const claim of fabricatedTechClaims) {
                const message = `Answer claims the project uses "${claim.technology}", which does not appear anywhere in the repository.`;
                result.unsupported_claims.push(message);
                result.diagnostics.push(message);
                // No abstention exemption at all, and this one needs none:
                // detectFabricatedTechnologyClaims already refuses to flag any mention
                // inside a negation/absence window (NEGATION_REGEX -- "does not use Celery",
                // "there is no GraphQL layer"), which is precisely the abstaining shape.
                // A hedge somewhere ELSE in the answer was never a reason to permit an
                // affirmative "the project uses X" about a technology that is not in the
                // repository -- that is P0-1's headline reproduction, and the exemption it
                // relied on is removed rather than narrowed.
                result.outcome = 'block';
            }
            // Applicability needs `hasAnyTechnologyClaim`, not just the fabricated list:
            // detectFabricatedTechnologyClaims is silent about a correct claim naming a
            // technology that DOES exist (by design -- that's not a fabrication), so its
            // return value alone can't say whether this check's shape was present at all.
            const techShapeFound = fabricatedTechClaims.length > 0 || hasAnyTechnologyClaim(answer) ? 1 : 0;
            checks.push(summarizeCheck('6a', techShapeFound, fabricatedTechClaims.length > 0 ? 1 : 0));
        }

        // 6a2. Citation verification (see citationVerifier.ts).
        // Claim-listing makes the model attach a citation to every claim, but the local
        // model treats SUPPORT as a LOOKUP rather than a VERIFICATION -- measured: ~20
        // real file:line citations attached to a claim about a symbol that appears zero
        // times in the cited file. This checks mechanically that a cited file actually
        // contains the symbol being claimed. Surfaced as revise + caveat rather than a
        // block: the pairing is proximity-based, so a correct answer that merely
        // mentions two things near each other should be corrected, not withheld.
        const packetFiles = [
            ...packet.items.map(i => i.file),
            ...packet.facts.map(f => f.file)
        ].filter((f): f is string => Boolean(f));
        const citedSymbolClaims = extractCitedSymbolClaims(answer, citations);
        const citationViolations = verifyCitedSymbolClaims(answer, workspaceRoot, readFileFresh, packetFiles, citations);
        for (const violation of citationViolations) {
            const message = `Citation does not support the claim: ${violation.reason}.`;
            result.unsupported_claims.push(message);
            result.diagnostics.push(message);
            const caveat = `⚠️ RepoGuide could not confirm every citation in this answer: ${violation.reason}. `;
            if (!result.finalAnswer.includes(caveat)) {
                result.finalAnswer = caveat + result.finalAnswer;
            }
            if (result.outcome === 'pass') {
                result.outcome = 'revise';
            }
        }
        checks.push(summarizeCheck('6a2', citedSymbolClaims.length, citationViolations.length));

        // 6b. File-usage claim verification (see FILE_USAGE_PREDICATE_REGEX doc).
        // When the answer asserts a specific FILE is used/imported by other code but
        // the program graph shows no other file imports it, that "used" claim is
        // contradicted. Surfaced as a loud caveat + revise (not a hard block): file
        // usage is occasionally dynamic/importlib-driven and invisible to the graph,
        // so an un-missable warning is safer than a refusal, while still flagging.
        if (graphLookup) {
            let fileUsageShapeFound = 0;
            let fileUsageFlagged = 0;
            let fileUsageSkipped = 0;
            for (const claim of detectFileUsageClaims(answer)) {
                fileUsageShapeFound++;
                const base = claim.subject.split(/[\\/]/).pop() ?? claim.subject;
                if (isEntryPointOrFrameworkWired(claim.subject, workspaceRoot, readFileFresh)) {
                    fileUsageSkipped++;
                    continue; // entry points (run, not imported) and framework-wired
                    // routers/middleware (mounted elsewhere via an edge the import graph
                    // misses) legitimately have no direct importers -- not dead code.
                }
                let importers: { filePath: string }[];
                try {
                    importers = graphLookup.getDependents(claim.subject).importers ?? [];
                } catch {
                    fileUsageSkipped++;
                    continue; // graph unavailable for this subject -- do not fabricate a contradiction
                }
                // Keep only importers that are OTHER files. getDependents also pulls
                // inbound edges of units contained in the file, so an intra-file edge
                // can surface with the subject file's own path -- exclude those by
                // precise path/basename identity (not a loose substring match, which
                // could wrongly drop a real external importer whose path contains the
                // stem, producing a false contradiction).
                const externalImporters = importers.filter(n => {
                    const f = n.filePath || '';
                    return !(f === claim.subject || f.endsWith('/' + claim.subject) || f.endsWith('\\' + claim.subject) || (f.split(/[\\/]/).pop() === base));
                });
                if (externalImporters.length === 0) {
                    fileUsageFlagged++;
                    const msg = `Answer asserts \`${claim.subject}\` ${claim.predicate}, but the program graph shows no other code imports it (possible dead code).`;
                    result.unsupported_claims.push(msg);
                    result.diagnostics.push(msg);
                    const caveat = `⚠️ RepoGuide could not confirm that \`${claim.subject}\` is actually used -- the program graph shows no other file imports it, so it may be dead code. `;
                    if (!result.finalAnswer.includes(caveat)) {
                        result.finalAnswer = caveat + result.finalAnswer;
                    }
                    if (result.outcome === 'pass') {
                        result.outcome = 'revise';
                    }
                }
            }
            checks.push(summarizeCheck('6b', fileUsageShapeFound, fileUsageFlagged, fileUsageSkipped));
        }

        // 6c. Relation-claim verification (see relationClaimVerifier.ts).
        // Checks prose "<file> calls/uses <symbol>" claims against the claimed file's REAL
        // source. This is the inbound-dependent fabrication documented in ROADMAP.md
        // ("Still open", 2026-07-25): asked what depends on X, the model narrates over
        // co-occurring chunks and asserts dependents that do not exist. Two measured
        // classes, both caught here -- the symbol is absent from the claimed file entirely
        // (all 7 recorded ArtifactManager/RAGRetrieverAgent instances), or it is present
        // ONLY as that file's own definition (all 10 claimed callers of `execute` in the
        // recorded adv-hot-3 run, which enumerated DEFINERS and narrated them as CALLERS).
        //
        // Unlike check 6b this asks the FILE, not the graph, which is why it does not
        // inherit the framework-wiring false positives that caused the symbol-scoped
        // variant of 6b to be rejected -- `app.add_middleware(ObservabilityMiddleware)` is
        // a textual use and passes cleanly. Same revise + caveat tier as 6a2, for the same
        // reason: proximity-matched prose deserves correction, not withholding.
        const relationClaimsFound = detectRelationClaims(answer);
        const relationViolations = verifyRelationClaims(answer, p => readFileFresh(path.resolve(workspaceRoot ?? '', p)));
        for (const violation of relationViolations) {
            const detail = violation.reason === 'defines'
                ? `\`${violation.file}\` defines \`${violation.symbol}\` but does not call it`
                : `\`${violation.file}\` does not reference \`${violation.symbol}\` at all`;
            const msg = `Answer asserts a dependency that the source contradicts: ${detail}.`;
            result.unsupported_claims.push(msg);
            result.diagnostics.push(msg);
            const caveat = `⚠️ RepoGuide could not confirm every dependency claimed in this answer: ${detail}. `;
            if (!result.finalAnswer.includes(caveat)) {
                result.finalAnswer = caveat + result.finalAnswer;
            }
            if (result.outcome === 'pass') {
                result.outcome = 'revise';
            }
        }
        checks.push(summarizeCheck('6c', relationClaimsFound.length, relationViolations.length));

        // 6c2. Unnamed relation-claim verification (see callGraphRelationVerifier.ts).
        // The other half of ledger #12: "`X` calls `Y`" with no file named for either side --
        // sm_bool_3's exact shape ("`nextValue` calls `transform`", a call that does not exist
        // in the real code). 6c cannot adjudicate this: there is no file to re-read. This
        // checks the claimed symbol pair against CallGraphBuilderV2's persisted call graph
        // instead.
        //
        // ONE-SIDED, same as 6c/6b: recall is incomplete and can't be proven complete
        // (REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md §4), so a found edge supports the claim,
        // an unambiguous symbol pair with no connecting edge downgrades to revise + caveat
        // naming the specific unconfirmed call, and an unresolved or ambiguous symbol is
        // skipped outright -- never a block, and a missing edge is never asserted as false.
        // This is deliberately the same tier as 6a2/6c/6b, for the same reason: a claim this
        // check cannot fully confirm deserves correction, not withholding.
        if (callGraph !== undefined) {
            const unnamedRelationOutcomes = evaluateUnnamedRelationClaims(answer, callGraph);
            let unnamedRelationFlagged = 0;
            let unnamedRelationSkipped = 0;
            for (const claim of unnamedRelationOutcomes) {
                if (claim.status === 'skipped') {
                    unnamedRelationSkipped++;
                    continue;
                }
                if (claim.status !== 'unconfirmed') {
                    continue;
                }
                unnamedRelationFlagged++;
                const detail = `\`${claim.symbolA}\` calling \`${claim.symbolB}\` is not confirmed by the call graph`;
                const msg = `Answer asserts a call that the call graph does not confirm: ${detail}.`;
                result.unsupported_claims.push(msg);
                result.diagnostics.push(msg);
                const caveat = `⚠️ RepoGuide could not confirm every call claimed in this answer: ${detail}. `;
                if (!result.finalAnswer.includes(caveat)) {
                    result.finalAnswer = caveat + result.finalAnswer;
                }
                if (result.outcome === 'pass') {
                    result.outcome = 'revise';
                }
            }
            checks.push(summarizeCheck('6c2', unnamedRelationOutcomes.length, unnamedRelationFlagged, unnamedRelationSkipped));
        }

        // 6d. Evidence-sufficiency check.
        //
        // The gap this closes (Codex audit, ROADMAP.md ~line 499): `gateStatus: pass` could
        // co-occur with essentially no retrieved evidence, so a barely-grounded answer
        // presented as a clean pass. Every other check here verifies a surface artifact
        // (number, quote, fence, path, citation, relation) and none of them fire when the
        // answer simply asserts things with nothing behind it.
        //
        // WHY NOT packet.coverageScore. It is matchedRequiredEvidence/requiredEvidence and is
        // 0 whenever the plan enumerates no required evidence, which is most queries --
        // measured across a real CraftConnect batch, 9 of 12 answers scored 0 and several of
        // those were correct. Gating on it would fire constantly on good answers. That finding
        // is already recorded at gatherEvidenceResponseBuilder.ts, which routes around the
        // score for exactly this reason; this check deliberately reuses that module's
        // validated signal -- actual grounding VOLUME -- and its threshold, so the Chat gate
        // and the MCP evidence card cannot disagree about what "thin" means.
        //
        // Surfaced as revise + caveat, never a block: thin evidence makes an answer
        // low-confidence, not false, and the project has twice reverted checks for
        // over-blocking. A gap-acknowledging answer is already being honest and is skipped.
        //
        // Not applicable to a computed answer (ADR-001, T-021): its packet is one
        // `computed_answer` item by construction, no retrieval ran, and "retrieved very little
        // evidence" would be a false statement prepended to a deterministic answer. Its own
        // coverage line states what the computation covered.
        const groundingVolume = packet.facts.length + packet.items.length;
        const computedAnswer = packet.items.some(i => i.type === 'computed_answer');
        const thinEvidenceFlagged = groundingVolume < THIN_GROUNDING_MIN_SOURCES && !abstention.any && !computedAnswer;
        if (thinEvidenceFlagged) {
            const msg = `Answer rests on thin evidence: only ${groundingVolume} source${groundingVolume === 1 ? '' : 's'} were retrieved.`;
            result.diagnostics.push(msg);
            const caveat = `⚠️ RepoGuide retrieved very little evidence for this question (${groundingVolume} source${groundingVolume === 1 ? '' : 's'}), so treat this answer as low-confidence and verify it against the code. `;
            if (!result.finalAnswer.includes(caveat)) {
                result.finalAnswer = caveat + result.finalAnswer;
            }
            if (result.outcome === 'pass') {
                result.outcome = 'revise';
            }
        }
        // Always applicable -- every answer has a real grounding volume for this check to
        // evaluate, unlike the surface-artifact checks above which need a matching claim
        // shape to exist first.
        checks.push(summarizeCheck('6d', computedAnswer ? 0 : 1, thinEvidenceFlagged ? 1 : 0));

        // 6e. Branch-consistency verification (see branchConsistencyVerifier.ts).
        //
        // The one failure class every check above is structurally blind to: a conclusion that does
        // not follow from a condition the answer quoted CORRECTLY. Checks 1/3/3b/4 verify that a
        // number, quote, fence or path exists in the evidence; 6a2/6c/6c2 verify that a cited or
        // asserted relationship is real. None of them can see "`attempt_number >= max_attempts`,
        // so it does not stop" -- every artifact in that sentence is real and the conclusion is
        // still inverted. LIMITATIONS.md §1.3 measured a same-tier model reproducing exactly these
        // inversions 3/3 when re-asked, while tracing the SAME conditions correctly 3/3 once the
        // identifiers were replaced with opaque symbols, so the evaluation is done here
        // arithmetically rather than asked of any model.
        //
        // ABSTAINS BY DEFAULT. Every leaf of the parsed condition must bind to a value the answer
        // or question actually states (or a code-side constant) before a verdict is rendered;
        // anything else is `undetermined` and recorded as a SKIPPED check, never a guess in either
        // direction. That is §1.3's third finding -- its verifier's other failure was picking a
        // branch when a premise was unspecified -- and `undetermined` is expected to be the common
        // outcome here, not the exception.
        //
        // Caveat + revise tier, never a block: this is the newest and narrowest detector in the
        // gate, the project has reverted two checks for over-flagging (#14, #32), and the
        // confidence badge (#49) already consumes a `flagged` outcome by capping at medium.
        if (conditionFacts && conditionFacts.length > 0) {
            const branchValueFacts = numericThresholdFacts.map(f => ({ symbol: f.symbol, value: f.value }));
            const branchOutcomes = verifyBranchClaims(answer, packet.query ?? '', conditionFacts, branchValueFacts);
            let branchFlagged = 0;
            let branchUndetermined = 0;
            for (const outcome of branchOutcomes) {
                if (outcome.status === 'undetermined') {
                    branchUndetermined++;
                    continue;
                }
                if (outcome.status !== 'flagged') {
                    continue;
                }
                branchFlagged++;
                const detail = `the answer says \`${outcome.subject}\` is ${outcome.claimedConditionTrue ? 'true' : 'false'}, but evaluating ${outcome.evaluatedCondition} under the stated values gives ${outcome.actualConditionTrue}`;
                const msg = `Answer states a branch conclusion the condition contradicts: ${detail}.`;
                result.unsupported_claims.push(msg);
                result.diagnostics.push(msg);
                const caveat = `⚠️ RepoGuide traced this answer's own condition and got the opposite result: ${detail}. `;
                if (!result.finalAnswer.includes(caveat)) {
                    result.finalAnswer = caveat + result.finalAnswer;
                }
                if (result.outcome === 'pass') {
                    result.outcome = 'revise';
                }
            }
            checks.push(summarizeCheck('6e', branchOutcomes.length, branchFlagged, branchUndetermined));
        }

        // 7. Conceptual Mode Fallback
        // CROSS-REFERENCE: the prepend sentence below must stay byte-identical to
        // webviews/sidebar/gateStatusRendering.js's GATE_PREPEND_TEXTS[1] -- same
        // drift guard as the gap-check prepend above.
        if (packet.plan.confidence_mode === 'conceptual') {
            const lowCoverage = packet.coverageScore === undefined || packet.coverageScore < 0.5;
            let conceptualFlagged = false;
            if (lowCoverage && !abstention.any && !result.finalAnswer.includes('partial architectural coverage')) {
                result.finalAnswer = "The retrieved evidence provides only partial architectural coverage. " + result.finalAnswer;
                result.diagnostics.push("Conceptual mode: Appended uncertainty language due to low coverage.");
                if (result.outcome === 'pass') {
                    result.outcome = 'revise';
                }
                conceptualFlagged = true;
            }
            // Applicable only in conceptual mode -- this check's shape (coverage-based
            // architectural-completeness hedging) is meaningless in exact/grounded mode,
            // where the stricter surface checks above already govern blocking.
            checks.push(summarizeCheck('7', 1, conceptualFlagged ? 1 : 0));
        }

        return result;
    }

    /** True if the file is an application entry point (run, not imported) OR defines
     *  a framework-registered router/middleware (mounted elsewhere via
     *  include_router/add_middleware -- an edge the import graph misses). In both
     *  cases the absence of inbound importers is expected, not dead code. Read from
     *  the subject file's own content when resolvable. */
}
