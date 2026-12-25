import * as path from 'path';
import { FactQuery, FactRecord } from '../../indexing/factTypes';
import { AnswererResult, AnswerStatus, ComputedFact } from '../answererTypes';
import { findValueSites, givesValue, NameResolution, resolveName, SiteSearch, ValueSite } from './valueSites';

/**
 * The `value` answerer (Q3: "what is the value / default of X"; ADR-001, T-024).
 *
 * Deterministic: a whole-word text search of the working tree plus the fact store's lines for the
 * name, each line placed and read by `valueSites.ts`. No model, no network. The value is always
 * the expression exactly as written; a computed value is reported as computed, with the line and
 * the reason, never evaluated or guessed (pre-registration
 * `eval_data/benchmark_fr/value_impact_T024_prereg.md` section 1.2).
 */

export const VALUE_COMPUTED_LABEL = 'Computed from your code, no model used.';

/** The subset of FactStore this answerer reads. */
export interface ValueFactLookup {
    findBySymbol(symbol: string, options?: FactQuery): Promise<FactRecord[]>;
}

export interface ValueStores {
    workspaceRoot: string;
    facts?: ValueFactLookup | null;
    indexSnapshot?: string;
}

/** A typed value question (MCP `get_value`): the name, and optionally a class, function or file that narrows it. */
export interface ValueQuestion {
    symbol: string;
    scope?: string;
}

export interface ValueAnswer {
    result: AnswererResult;
    text: string;
    /**
     * The sites behind `result.facts`, for the claim checker (`src/checker/`, T-026), which compares
     * a claimed value with each reading. Set only when at least one site was found.
     */
    sites?: ValueSite[];
    /** The asked class, function or file (`scope`, `Class.name`) matched none of the sites, so all are listed. */
    scopeUnmatched?: string[];
    /** The text search stopped early: sites may be missing. */
    searchTruncated?: boolean;
}

const FACT_TYPES = new Set(['assignment', 'constant', 'numeric_threshold', 'string_literal', 'environment_variable']);
const NAME_RE = /^[A-Za-z_$][\w$]*$/;
const STOP = new Set([
    'a', 'an', 'the', 'of', 'in', 'for', 'on', 'at', 'to', 'by', 'is', 'are', 'was', 'be', 'it', 'its', 'and', 'or', 'when', 'if',
    'what', 'which', 'how', 'does', 'do', 'set', 'equal', 'value', 'values', 'default', 'defaults', 'fall', 'back', 'with', 'that',
    'this', 'there', 'used', 'use', 'from', 'into', 'per', 'each', 'my', 'our', 'your', 'their'
]);
const IDENT_TOKEN = /(?<![\w$.-])[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*(?![\w$-])/g;

function isCodeShaped(token: string, index: number): boolean {
    return token.includes('.') || /_/.test(token) || /[a-z][A-Z]/.test(token) || /^[A-Z][a-z0-9]+[A-Z]/.test(token)
        || /^[A-Z][A-Z0-9]+$/.test(token) && token.length > 1 || (index > 0 && /^[A-Z][A-Za-z0-9]*$/.test(token));
}

export interface ValueCandidate {
    name: string;
    qualifiers: string[];
    /** Formed from plain words ("size limit" -> size_limit): a guess at the spelling, so finding nothing is not "not found". */
    fromPlainWords: boolean;
}

/** Subject names for a value question, in the order they are tried (pre-registration 1.2). */
export function valueCandidates(question: string): ValueCandidate[] {
    const qualifiers: string[] = [];
    for (const m of question.matchAll(/\b(?:of|in|for|on)\s+(?:the\s+|a\s+|an\s+)?([A-Za-z_$][\w$.]*)(?:\s+([A-Z][\w$]*))?/g)) {
        for (const t of [m[1], m[2]]) {
            if (t && !STOP.has(t.toLowerCase())) {
                qualifiers.push(t.replace(/\.(?:py|js|ts|jsx|tsx|mjs|cjs)$/, ''));
            }
        }
    }
    const out: ValueCandidate[] = [];
    const add = (raw: string, fromPlainWords = false) => {
        const segs = raw.split('.').filter(Boolean);
        const name = segs[segs.length - 1];
        if (!name || !NAME_RE.test(name) || out.some(c => c.name === name)) {
            return;
        }
        const own = segs.length > 1 ? [segs[segs.length - 2]] : [];
        out.push({ name, qualifiers: [...own, ...qualifiers.filter(q => q !== raw && q !== name)], fromPlainWords });
    };
    for (const m of question.matchAll(/`([^`]+)`|"([^"]+)"|'([^']+)'/g)) {
        const t = (m[1] ?? m[2] ?? m[3]).trim();
        if (/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(t)) {
            add(t);
        }
    }
    const unquoted = question.replace(/`[^`]*`|"[^"]*"|'[^']*'/g, ' ');
    const tokens = Array.from(unquoted.matchAll(IDENT_TOKEN)).map((m, i) => ({ t: m[0], i }));
    const code = tokens.filter(({ t, i }) => isCodeShaped(t, i) && !STOP.has(t.toLowerCase()));
    for (const { t } of code.filter(({ t }) => !qualifiers.includes(t))) {
        add(t);
    }
    // plain words after "default" / "value of": "default size limit" -> size_limit, sizeLimit, SIZE_LIMIT
    const after = /\b(?:default(?:\s+value)?(?:\s+(?:of|for))?|value\s+of|values?\s+for)\s+(?:the\s+|a\s+|an\s+)?([\s\S]*)$/i.exec(unquoted);
    if (after) {
        const words: string[] = [];
        for (const w of after[1].split(/[\s?,.;:!()]+/)) {
            if (!/^[A-Za-z][A-Za-z0-9]*$/.test(w) || STOP.has(w.toLowerCase()) || words.length >= 3) {
                break;
            }
            words.push(w.toLowerCase());
        }
        for (let j = words.length; j >= (words.length === 1 ? 1 : 2); j--) {
            const ws = words.slice(0, j);
            add(ws.join('_'), true);
            add(ws[0] + ws.slice(1).map(w => w[0].toUpperCase() + w.slice(1)).join(''), true);
            add(ws.join('_').toUpperCase(), true);
        }
    }
    for (const { t } of code.filter(({ t }) => qualifiers.includes(t))) {
        add(t);
    }
    return out;
}

function fileStem(file: string): string {
    return path.posix.basename(file).replace(/\.[^.]+$/, '');
}

function siteMatches(s: ValueSite, q: string): boolean {
    const f = s.file.toLowerCase();
    const ql = q.toLowerCase();
    return s.className === q || s.functionName === q || s.container === q || fileStem(s.file) === q
        || f.startsWith(`${ql}/`) || f.includes(`/${ql}/`) || f === ql || f.endsWith(`/${ql}`);
}

function at(s: { file: string; line: number }): string {
    return `${s.file}:${s.line}`;
}

function valuePhrase(s: ValueSite): string {
    const r = s.reading;
    switch (r.kind) {
        case 'literal': return `\`${r.text}\``;
        case 'chain': return `${r.steps.join(', then ')}, then \`${r.literal}\``;
        case 'name': {
            const res = r.resolved;
            if (!res) {
                return `\`${r.text}\` (another name, not a single constant that can be read from the code)`;
            }
            if (res.kind === 'literal') {
                return `\`${r.text}\`, which is \`${res.literal}\``;
            }
            if (res.kind === 'definition') {
                return `\`${r.text}\`, a ${res.what}`;
            }
            return `\`${r.text}\`, a built-in type`;
        }
        default: return '';
    }
}

/**
 * Where a followed name is defined, said after the site's own place: the gate's citation check
 * pairs a name with the nearest path, so the subject must sit next to its own file (T-024: an
 * answer citing `tinydb/storages.py` right after `default_storage_class` drew a false warning).
 */
function resolvedAt(s: ValueSite): string {
    const res = s.reading.kind === 'name' ? s.reading.resolved : undefined;
    if (!res || res.kind === 'builtin') {
        return '';
    }
    return `; \`${(s.reading as { text: string }).text}\` is ${res.kind === 'literal' ? 'set' : 'defined'} at ${res.file}:${res.line}`;
}

function wherePhrase(s: ValueSite): string {
    const fn = s.functionName ? (s.className && s.functionName !== s.className ? `${s.className}.${s.functionName}` : s.functionName) : undefined;
    switch (s.kind) {
        case 'module_constant': return 'module-level constant';
        case 'class_constant': return `attribute of class \`${s.className ?? '?'}\``;
        case 'attribute': return `set on the object in \`${fn ?? s.className ?? '?'}\``;
        case 'property': return `property${s.container ? ` in \`${s.container}\`` : ''}${fn ? ` inside \`${fn}\`` : ''}`;
        case 'parameter_default': return `default of the parameter of \`${fn ?? '?'}\``;
        case 'keyed_fallback': return s.envVar ? `used when the environment variable ${s.envVar} is not set${fn ? `, in \`${fn}\`` : ''}` : `used when the key \`${s.name}\` has no value${fn ? `, in \`${fn}\`` : ''}`;
        case 'environment_read': return `environment variable read${fn ? ` in \`${fn}\`` : ''}`;
        case 'import': return 'import';
    }
}

function siteBullet(s: ValueSite): string {
    if (givesValue(s)) {
        return `- ${valuePhrase(s)}: ${wherePhrase(s)} (${at(s)})${resolvedAt(s)}${s.comment ? `; comment in the code: "${s.comment}"` : ''}`;
    }
    const reason = s.reading.kind === 'computed' ? s.reading.reason : 'refers to another name that is not a single constant that can be read from the code';
    return `- no value written here (${wherePhrase(s)}, ${at(s)}): ${reason}. The line: \`${s.sourceLine.slice(0, 160)}\``;
}

interface Conflict {
    file: string;
    scope: string;
    sites: ValueSite[];
}

/** The same name assigned more than once in one module or class body with different values, or imported and assigned in one file. */
function conflicts(sites: ValueSite[]): Conflict[] {
    const groups = new Map<string, ValueSite[]>();
    for (const s of sites) {
        if (s.kind === 'module_constant' || s.kind === 'class_constant' || (s.kind === 'import' && s.external)) {
            const key = `${s.file}|${s.kind === 'class_constant' ? s.className : ''}`;
            groups.set(key, [...(groups.get(key) ?? []), s]);
        }
    }
    const out: Conflict[] = [];
    for (const [key, group] of groups) {
        const values = new Set(group.map(s => s.kind === 'import' ? `import:${s.importFrom}` : (s.reading.kind === 'literal' ? s.reading.text : `${s.reading.kind}:${s.sourceLine}`)));
        if (group.length > 1 && values.size > 1) {
            const [file, cls] = key.split('|');
            out.push({ file, scope: cls ? `class \`${cls}\`` : file, sites: group });
        }
    }
    return out;
}

function baseResult(stores: ValueStores, t0: number): AnswererResult {
    return {
        schemaVersion: 1, answerer: 'value', status: 'not_applicable', subject: null, subjects: [], candidates: [], facts: [], unresolved: [],
        coverage: { indexedFiles: 0, totalFiles: 0, scopeCovered: false }, indexSnapshot: stores.indexSnapshot ?? '', timingMs: Date.now() - t0
    };
}

function notRead(search: SiteSearch): string {
    const parts = Object.entries(search.linesNotRead).map(([cls, n]) => `${n} in ${cls === 'test' ? 'tests' : cls === 'examples' ? 'examples' : cls === 'docs' ? 'documentation' : cls === 'vendored' ? 'vendored or generated files' : cls}`);
    return parts.length ? ` Lines with the name that were not read: ${parts.join(', ')}.` : '';
}

function coverageNote(search: SiteSearch): string {
    // The name is not repeated here: the gate pairs it with the nearest path, which here is the
    // last one above (T-024: a false warning on a followed class).
    return `Searched: a whole-word text search for the name in the Python, JavaScript and TypeScript files of the working tree (tracked and untracked, not git-ignored), plus the indexed facts; ${search.filesWithName} product file(s) contain it.${notRead(search)}` +
        ' Function-local variables are not definitions and are not listed. Values given at run time (configuration files, command-line options, the environment) are not known from the code.' +
        `${search.truncated ? ' The search stopped early (too many matches), so sites may be missing.' : ''}`;
}

/** Answers a Q3 question, or a typed one (`get_value`). Never states a value that is not written in the code. */
export async function answerValue(question: string, stores: ValueStores, typed?: ValueQuestion): Promise<ValueAnswer> {
    const t0 = Date.now();
    const result = baseResult(stores, t0);
    let candidates: ValueCandidate[];
    if (typed) {
        const sym = typed.symbol.trim();
        if (!sym) {
            return { result, text: '' };
        }
        const segs = sym.split('.');
        const dotted = segs.length > 1 && segs.every(s => NAME_RE.test(s));
        candidates = [{ name: dotted ? segs[segs.length - 1] : sym, qualifiers: [...(dotted ? [segs[segs.length - 2]] : []), ...(typed.scope ? [typed.scope.replace(/\.(?:py|js|ts|jsx|tsx|mjs|cjs)$/, '').split('/').pop() as string] : [])], fromPlainWords: false }];
    } else {
        candidates = valueCandidates(question);
    }
    if (candidates.length === 0) {
        return { result, text: '' };
    }

    let chosen: { candidate: ValueCandidate; search: SiteSearch; sites: ValueSite[] } | undefined;
    let firstSearch: { candidate: ValueCandidate; search: SiteSearch } | undefined;
    for (const candidate of candidates) {
        const extraLines: Array<{ file: string; line: number }> = [];
        if (stores.facts && NAME_RE.test(candidate.name)) {
            try {
                for (const f of await stores.facts.findBySymbol(candidate.name, { excludeRoles: ['test'] })) {
                    if (FACT_TYPES.has(f.factType)) {
                        const rel = path.isAbsolute(f.filePath) ? path.relative(stores.workspaceRoot, f.filePath) : f.filePath;
                        extraLines.push({ file: rel.replace(/\\/g, '/'), line: f.startLine });
                    }
                }
            } catch {
                // the fact store is optional: the text search alone finds every site
            }
        }
        const search = await findValueSites(stores.workspaceRoot, candidate.name, { extraLines });
        if (search.failed) {
            result.status = 'not_indexed';
            result.abstention = { kind: 'not_indexed_yet', reasons: [`the text search could not run: ${search.failed}`] };
            result.timingMs = Date.now() - t0;
            return { result, text: [VALUE_COMPUTED_LABEL, 'RepoGuide could not search this folder (it needs a git working tree), so it cannot read values from the code.'].join('\n') };
        }
        firstSearch ??= { candidate, search };
        const sites = search.sites.filter(s => !(s.kind === 'import' && !s.external));
        if (sites.length > 0) {
            chosen = { candidate, search, sites };
            break;
        }
    }

    if (!chosen) {
        const first = firstSearch as { candidate: ValueCandidate; search: SiteSearch };
        if (candidates.every(c => c.fromPlainWords)) {
            // The name was guessed from plain words; finding nothing under that spelling is not "not found".
            result.timingMs = Date.now() - t0;
            return { result, text: '' };
        }
        result.status = 'not_found';
        result.abstention = { kind: 'not_in_code', reasons: [`no definition of ${first.candidate.name} in the product code searched`] };
        result.coverage = { indexedFiles: first.search.filesWithName, totalFiles: first.search.filesWithName, scopeCovered: true, note: coverageNote(first.search) };
        result.timingMs = Date.now() - t0;
        const tried = candidates.filter(c => !c.fromPlainWords).map(c => `\`${c.name}\``).join(' or ');
        return {
            result, text: [VALUE_COMPUTED_LABEL,
                `No definition of ${tried} was found in the product code, so its value cannot be read from the code. This does not show it is absent from the program: it may come from a dependency, from the environment or a configuration file, or be built when the program runs.`,
                '', `Coverage: ${result.coverage.note}${result.indexSnapshot ? ` Index: ${result.indexSnapshot}.` : ''}`].join('\n')
        };
    }

    const { candidate, search } = chosen;
    let sites = chosen.sites;
    let narrowNote = '';
    const scopeUnmatched: string[] = [];
    for (const q of candidate.qualifiers) {
        const narrowed = sites.filter(s => siteMatches(s, q));
        if (narrowed.length > 0) {
            sites = narrowed;
            continue;
        }
        scopeUnmatched.push(q);
        if (candidate.qualifiers.length === 1) {
            narrowNote = ` None of them is in \`${q}\`, so all are listed.`;
        }
    }
    // One step through a bare name.
    const cache = new Map<string, NameResolution | null>();
    for (const s of sites) {
        if (s.reading.kind === 'name' && s.reading.text !== candidate.name) {
            s.reading.resolved = await resolveName(stores.workspaceRoot, s.reading.text, s.file, cache);
        }
    }

    const name = candidate.name;
    const valued = sites.filter(givesValue);
    const conflict = conflicts(sites);
    let status: AnswerStatus;
    if (conflict.length > 0 || valued.length === 0) {
        status = 'cannot_determine';
    } else {
        status = valued.length === sites.length ? 'complete' : 'partial';
    }
    const first = sites[0];
    result.status = status;
    result.subject = { symbol: name, kind: 'value', file: first.file, line: first.line };
    result.subjects = [result.subject];
    result.facts = sites.map((s): ComputedFact => ({
        kind: 'value', symbol: s.className && s.kind === 'class_constant' ? `${s.className}.${name}` : name, file: s.file, line: s.line,
        value: givesValue(s) ? (s.reading.kind === 'chain' ? s.reading.literal : s.reading.text) : undefined,
        basis: `text:${s.kind}${givesValue(s) ? '' : ':computed'}`, precision: givesValue(s) ? 'precise' : 'heuristic', sourceId: `text:${s.file}:${s.line}`, subject: name
    }));
    result.coverage = { indexedFiles: search.filesWithName, totalFiles: search.filesWithName, scopeCovered: true, note: coverageNote(search) };
    const lines: string[] = [VALUE_COMPUTED_LABEL];
    if (status === 'cannot_determine') {
        const reasons = conflict.length > 0
            ? conflict.map(c => `\`${name}\` is set ${c.sites.length} times in ${c.scope} (${c.sites.map(at).join(', ')}), so which value applies depends on which branch runs`)
            : sites.map(s => `${at(s)}: ${s.reading.kind === 'computed' ? s.reading.reason : 'refers to another name that is not a single constant'}`);
        result.abstention = { kind: 'cannot_determine_statically', reasons };
        lines.push(conflict.length > 0
            ? `The code does not give one value for \`${name}\`: ${reasons.join('; ')}.`
            : `The code does not give a value for \`${name}\`: no value is written where it is set. It is decided when the program runs.`);
    } else if (sites.length === 1) {
        const s = sites[0];
        lines.push(`\`${name}\` is ${valuePhrase(s)}: ${wherePhrase(s)} (${at(s)})${resolvedAt(s)}.${s.comment ? ` Comment in the code: "${s.comment}".` : ''}`);
    } else if (status === 'complete') {
        lines.push(`\`${name}\` is set in ${sites.length} places in the code, each with its own value:${narrowNote}`);
    } else {
        lines.push(`\`${name}\` has a value written in the code at ${valued.length} of the ${sites.length} places it is set; at the others it is computed when the program runs:${narrowNote}`);
    }
    if (sites.length > 1 || status === 'cannot_determine') {
        lines.push('', ...sites.map(siteBullet));
    }
    lines.push('', 'The values are shown exactly as written in the code.', `Coverage: ${result.coverage.note}${result.indexSnapshot ? ` Index: ${result.indexSnapshot}.` : ''}`);
    result.timingMs = Date.now() - t0;
    return { result, text: lines.join('\n'), sites, scopeUnmatched, searchTruncated: search.truncated };
}

/** The canonical text of a typed value question (MCP `get_value`). */
export function valueQuestionText(q: ValueQuestion): string {
    return `What is the value of ${q.symbol}${q.scope ? ` in ${q.scope}` : ''}?`;
}
