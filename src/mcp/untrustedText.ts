/**
 * Untrusted repository text in MCP results (T-025, T-016 finding F-11).
 *
 * Every string a tool returns that comes from the repository (paths, identifiers, code,
 * comments, string literals, commit data, stored chat answers) goes inside the envelope's
 * `repository_data` object, and passes through `sanitizeRepositoryData` first:
 *   - ANSI escape sequences, C0 and C1 control characters (except tab and newline), Unicode
 *     direction overrides and isolates, zero-width characters and the BOM are removed, so the
 *     text cannot hide content from a reader or a terminal, or reorder what it shows;
 *   - each string is length-capped and a cut string ends with `CUT_MARKER`;
 *   - long lists are capped;
 *   - every cut is counted in the envelope's `truncated`, under a key built only from RepoGuide's
 *     own field names (a key that is not one of them is written `*`), so no repository text
 *     reaches the trusted part of the envelope.
 * The tool's own sentences (`message`) are built elsewhere, from templates and counts only.
 */

export const MAX_UNTRUSTED_STRING = 4000;
export const MAX_FREE_TEXT = 50000;
/** Free-text fields: an answer or an evidence document, allowed to be long. */
export const FREE_TEXT_KEYS = new Set(['answer_text', 'markdown']);
export const MAX_LIST_ITEMS = 500;
export const MAX_KEY_LENGTH = 200;
export const CUT_MARKER = ' [cut by RepoGuide]';

// CSI (ESC [ ... final), OSC (ESC ] ... BEL or ESC \), and two-character escapes.
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b[@-Z\\-_]/g;
// Controls other than tab (09) and newline (0a); DEL and C1; zero-width and direction marks;
// embeddings and overrides; isolates; BOM.
const UNSAFE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g;

/**
 * RepoGuide's own field names, the only object keys that may appear in a `truncated` key. Any
 * other key (which could be repository text, e.g. a file name used as a key) is written `*`.
 */
const KNOWN_KEYS = new Set([
    'result', 'facts', 'subjects', 'candidates', 'unresolved', 'search', 'terms', 'outside', 'matches', 'text', 'answer_text', 'markdown',
    'items', 'content', 'briefing', 'groups', 'otherFiles', 'fileLevelOnly', 'notes', 'commits', 'affectedCallers', 'affectedImporters',
    'citations', 'entries', 'references', 'gaps', 'relevance', 'route', 'answer_route', 'gate_status', 'question', 'error',
    'text_match_in_tests', 'abstention', 'reasons', 'coverage', 'note', 'notSearched', 'wordsNotSearched', 'filesByClass', 'before', 'after',
    'symbol', 'file', 'callee', 'inSymbol', 'reason', 'value', 'by_language', 'by_role', 'not_covered', 'index', 'call_graph', 'confidence'
]);

export interface SanitizedString {
    text: string;
    /** Characters removed by the length cap (0 when not cut). */
    cut: number;
}

/** Removes escape sequences and invisible or direction-changing characters, then caps the length. */
export function sanitizeUntrustedString(value: string, cap = MAX_UNTRUSTED_STRING): SanitizedString {
    const clean = value.replace(/\r\n?/g, '\n').replace(ANSI, '').replace(UNSAFE, '');
    if (clean.length <= cap) {
        return { text: clean, cut: 0 };
    }
    const keep = Math.max(0, cap - CUT_MARKER.length);
    return { text: clean.slice(0, keep) + CUT_MARKER, cut: clean.length - keep };
}

function keySegment(key: string): string {
    return KNOWN_KEYS.has(key) ? key : '*';
}

function addCount(truncated: Record<string, number>, key: string, n: number): void {
    if (n > 0) {
        truncated[key] = (truncated[key] ?? 0) + n;
    }
}

function walk(value: unknown, path: string, field: string, truncated: Record<string, number>, depth: number): unknown {
    if (typeof value === 'string') {
        const s = sanitizeUntrustedString(value, FREE_TEXT_KEYS.has(field) ? MAX_FREE_TEXT : MAX_UNTRUSTED_STRING);
        addCount(truncated, `${path} (characters)`, s.cut);
        return s.text;
    }
    if (value === null || typeof value === 'number' || typeof value === 'boolean') {
        return value;
    }
    if (typeof value === 'bigint') {
        return Number(value);
    }
    if (typeof value !== 'object' || depth > 40) {
        return undefined;
    }
    if (Array.isArray(value)) {
        addCount(truncated, `${path} (items)`, value.length - MAX_LIST_ITEMS);
        return value.slice(0, MAX_LIST_ITEMS).map(v => walk(v, `${path}[]`, field, truncated, depth + 1));
    }
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
        if (v === undefined || typeof v === 'function') {
            continue;
        }
        const cleanKey = sanitizeUntrustedString(key, MAX_KEY_LENGTH).text;
        out[cleanKey] = walk(v, `${path}.${keySegment(key)}`, key, truncated, depth + 1);
    }
    return out;
}

/**
 * Sanitises and caps every string, key and list in `data` (repository text). Returns the clean
 * copy and the cut counts, keyed by RepoGuide field names only.
 */
export function sanitizeRepositoryData(data: Record<string, unknown>): { data: Record<string, unknown>; truncated: Record<string, number> } {
    const truncated: Record<string, number> = {};
    const out = walk(data, 'repository_data', 'repository_data', truncated, 0) as Record<string, unknown>;
    return { data: out, truncated };
}
