import { AnswererResult, ComputedFact, ExistenceVerdict, SearchDescription, SearchTermReport } from '../answererTypes';
import { classifyPath, commentRegions, HIT_CLASS_LABELS, HitClass, inRegions, lineStarts } from '../shared/hitClass';
import {
    isMultiHump, isStronglyCodeShaped, QUESTION_STOPWORDS, sanitizeTerm, stem, UPPER_SNAKE, workspaceNameWords
} from '../shared/questionWords';
import { countIgnored, grepTerm, GrepHit, listWorkingTreeFiles, readRepoFile, SearchTerm } from '../shared/workingTreeSearch';
import { DefinitionSource, definitionsFrom, IndexedDefinition } from '../locate/definitions';

/**
 * The `existence` answerer (Q9: "does the code do X at all?", "is X used anywhere?"; ADR-001, T-022).
 *
 * Decomposes the question into search terms with fixed rules, searches the working tree with
 * `git grep` and the index's definitions, and classes every hit as product code or not (tests,
 * docs, comments, examples, other file types, vendored and git-ignored files). No model and no
 * network call. A "not found" answer always states what was searched and what was not; absence of
 * text matches is never reported as "unused" or "dead code" (pre-registration 1.3). Since T-023 an
 * answer has three states: found, partly found (some distinctive terms occur in code, others do not),
 * and not found (no distinctive term occurs in code); see `existenceVerdict`.
 */

export const EXISTENCE_LABEL = 'Computed from a text search of your code (no model used).';
export const MAX_TERMS = 6;
/** Hits listed per term in the text (all are counted). */
const LISTED_HITS = 5;
const LISTED_OUTSIDE = 8;
const MAX_FACTS_PER_TERM = 50;

export interface ExistenceStores {
    workspaceRoot: string;
    definitions?: DefinitionSource;
    indexSnapshot?: string;
}

export interface ExistenceAnswer {
    result: AnswererResult;
    text: string;
}

export interface ExistenceTerms {
    terms: SearchTerm[];
    /** Words beyond the term limit. */
    dropped: string[];
}

/**
 * T-023 (pre-registration `eval_data/benchmark_fr/existence_T023_prereg.md` §1.1): words too generic
 * to show, on their own, that the code does the thing asked about. A word-stem term whose word or stem
 * is listed here is still searched and reported, but its code hits never make an answer "partly found".
 * Names, quoted text and hyphen/slash/digit terms are always distinctive. Fixed before any T-023 run.
 */
export const GENERIC_WORDS: readonly string[] = [
    'data', 'value', 'values', 'item', 'items', 'entry', 'entries', 'element', 'elements', 'object', 'objects',
    'number', 'numbers', 'count', 'amount', 'string', 'strings', 'list', 'lists', 'array', 'arrays', 'result',
    'results', 'information', 'info', 'content', 'contents', 'stuff', 'kind', 'kinds', 'line', 'lines', 'text',
    'name', 'names', 'field', 'fields', 'record', 'records', 'instance', 'instances', 'time', 'times', 'case',
    'cases', 'example', 'examples', 'new', 'old', 'many', 'much', 'more', 'less', 'too', 'very', 'same',
    'different', 'certain', 'specific', 'given', 'possible', 'big', 'small', 'large', 'again', 'already', 'once',
    'still', 'away', 'out', 'off', 'down', 'back', 'over', 'automatic', 'automatically', 'properly', 'correctly',
    'directly'
];
const GENERIC_TERMS = new Set(GENERIC_WORDS.flatMap(w => [w, stem(w)]));

/** A word-stem term on the generic-word list is not distinctive; every other term is. */
export function isDistinctive(term: SearchTerm): boolean {
    return term.match !== 'stem' || !GENERIC_TERMS.has(term.text.toLowerCase());
}

/**
 * The T-023 decision rule, from the per-term product-code hit counts only: `found` when every term has
 * a code hit; `partly_found` when some term has none but at least one distinctive term has one;
 * otherwise `not_found`. A text search cannot show that a concept is absent, so "not found" is said
 * only when no distinctive term occurs in product code.
 */
export function existenceVerdict(terms: Array<{ term: SearchTerm; codeHits: number }>): ExistenceVerdict {
    if (terms.every(t => t.codeHits > 0)) {
        return 'found';
    }
    return terms.some(t => t.codeHits > 0 && isDistinctive(t.term)) ? 'partly_found' : 'not_found';
}

const QUOTED = /`([^`]+)`|(?<![A-Za-z0-9])"([^"]+)"(?![A-Za-z0-9])|(?<![A-Za-z0-9])'([^']+)'(?![A-Za-z0-9])/g;
const TOKEN = /[A-Za-z0-9_$][\w$./-]*[\w$]|[A-Za-z0-9_$]/g;

function dedupe(values: string[]): string[] {
    return Array.from(new Set(values.filter(v => v.length > 0)));
}

/**
 * Search terms by the fixed rules of pre-registration 1.3: quoted text, code-shaped identifiers,
 * hyphenated/slashed/letter+digit tokens, then stemmed content words; at most `MAX_TERMS`.
 */
export function existenceTerms(question: string, workspaceRoot?: string): ExistenceTerms {
    const nameWords = workspaceNameWords(workspaceRoot);
    const byRule: SearchTerm[][] = [[], [], [], []];
    const seen = new Set<string>();
    const add = (rule: number, term: SearchTerm) => {
        const key = `${term.match}|${term.text.toLowerCase()}`;
        if (!seen.has(key) && term.variants.length > 0) {
            seen.add(key);
            byRule[rule].push(term);
        }
    };
    let rest = question;
    for (const m of question.matchAll(QUOTED)) {
        const lit = sanitizeTerm(m[1] ?? m[2] ?? m[3] ?? '');
        if (lit) {
            add(0, { text: lit, variants: [lit], match: 'literal' });
        }
        rest = rest.replace(m[0], ' ');
    }
    // Sentence position: a capitalised word that is not the first word of a sentence is a name.
    const tokens = Array.from(rest.matchAll(TOKEN));
    for (const m of tokens) {
        let token = m[0].replace(/[./-]+$/, '');
        if (!token) {
            continue;
        }
        const before = rest.slice(0, m.index ?? 0);
        const sentenceStart = before.trim() === '' || /[.?!:;]\s*$/.test(before);
        const lower = token.toLowerCase();
        if (/[A-Za-z0-9][-/][A-Za-z0-9]/.test(token)) {
            const compact = token.replace(/[-/]/g, '');
            add(2, { text: token, variants: dedupe([token, compact]), match: 'literal_ci' });
            continue;
        }
        if (token.endsWith('()')) {
            token = token.slice(0, -2);
        }
        const capitalisedName = /^[A-Z][A-Za-z0-9]*$/.test(token) && !sentenceStart && !QUESTION_STOPWORDS.has(lower) && !nameWords.has(lower) && token.length >= 2;
        if (isStronglyCodeShaped(token) || isMultiHump(token) || UPPER_SNAKE.test(token) || capitalisedName) {
            const last = token.split('.').filter(Boolean).pop() ?? token;
            add(1, { text: last, variants: [last], match: 'identifier' });
            continue;
        }
        if (/[A-Za-z][0-9]|[0-9][A-Za-z]/.test(token)) {
            add(2, { text: token, variants: [token], match: 'literal_ci' });
            continue;
        }
        if (lower.length < 3 || QUESTION_STOPWORDS.has(lower) || nameWords.has(lower) || /^[0-9]+$/.test(lower)) {
            continue;
        }
        const s = stem(lower);
        add(3, { text: s, variants: [s], match: 'stem' });
    }
    const ordered = byRule.flat();
    return { terms: ordered.slice(0, MAX_TERMS), dropped: ordered.slice(MAX_TERMS).map(t => t.text) };
}

interface ClassedHit {
    file: string;
    line: number;
    text: string;
    hitClass: HitClass;
    fromIndex?: IndexedDefinition;
}

/** Classes hits by path, then (for product-code files) by whether the match is in a comment or docstring. */
function classify(root: string, hits: GrepHit[], cache: Map<string, { regions: Array<[number, number]>; starts: number[] } | null>): ClassedHit[] {
    return hits.map(h => {
        const pathClass = classifyPath(h.file);
        if (pathClass !== 'code') {
            return { file: h.file, line: h.line, text: h.text, hitClass: pathClass };
        }
        let lexed = cache.get(h.file);
        if (lexed === undefined) {
            const content = readRepoFile(root, h.file);
            lexed = content === undefined ? null : { regions: commentRegions(content, h.file), starts: lineStarts(content) };
            cache.set(h.file, lexed);
        }
        if (lexed) {
            const offset = (lexed.starts[h.line - 1] ?? 0) + h.column;
            if (inRegions(lexed.regions, offset)) {
                return { file: h.file, line: h.line, text: h.text, hitClass: 'comment' as HitClass };
            }
        }
        return { file: h.file, line: h.line, text: h.text, hitClass: 'code' as HitClass };
    });
}

function countByClass(files: string[]): Record<string, number> {
    const out: Record<string, number> = {};
    for (const f of files) {
        const c = classifyPath(f);
        out[c] = (out[c] ?? 0) + 1;
    }
    return out;
}

function quote(t: string): string {
    return `\`${t.replace(/`/g, "'")}\``;
}

function snippet(text: string): string {
    const t = text.trim().replace(/\s+/g, ' ');
    return t.length > 100 ? `${t.slice(0, 97)}...` : t;
}

const MATCH_WORDS: Record<SearchTerm['match'], string> = {
    identifier: 'whole identifier, exact case',
    literal: 'exact text',
    literal_ci: 'text, any case',
    stem: 'word start, any case; lower confidence'
};

function baseResult(stores: ExistenceStores, t0: number): AnswererResult {
    return {
        schemaVersion: 1, answerer: 'existence', status: 'not_applicable', subject: null, subjects: [], candidates: [],
        facts: [], unresolved: [],
        coverage: { indexedFiles: stores.definitions?.indexedFileCount() ?? 0, totalFiles: 0, scopeCovered: false },
        indexSnapshot: stores.indexSnapshot ?? '', timingMs: Date.now() - t0
    };
}

/**
 * Answers a Q9 question. `not_applicable` (no search term could be formed) re-routes to the open
 * path in chat; `not_indexed` means git could not search the folder, never "not in the code".
 */
export async function answerExistence(question: string, stores: ExistenceStores): Promise<ExistenceAnswer> {
    const t0 = Date.now();
    const result = baseResult(stores, t0);
    const root = stores.workspaceRoot;
    const { terms, dropped } = existenceTerms(question, root);
    if (terms.length === 0) {
        result.timingMs = Date.now() - t0;
        return {
            result,
            text: [EXISTENCE_LABEL, 'No search term could be formed from this question (no name, quoted text or content word), so it did not search. Name the thing to look for, for example a function name or a word in backticks.'].join('\n')
        };
    }

    const tree = await listWorkingTreeFiles(root);
    if (tree.failed) {
        result.status = 'not_indexed';
        result.abstention = { kind: 'not_indexed_yet', reasons: [`git could not list the working tree: ${tree.failed}`] };
        result.coverage = { ...result.coverage, scopeCovered: false, note: 'The working tree could not be searched (git is missing or this folder is not a git working tree), so RepoGuide cannot say whether the code does this.' };
        result.timingMs = Date.now() - t0;
        return { result, text: [EXISTENCE_LABEL, `This folder could not be searched: git could not list its files (${tree.failed}). Nothing was searched, so this is not an answer either way.`].join('\n') };
    }
    const treeSet = new Set(tree.files);
    const byClass = countByClass(tree.files);
    result.coverage = {
        indexedFiles: stores.definitions?.indexedFileCount() ?? 0,
        totalFiles: tree.files.length,
        scopeCovered: true,
        note: `Searched the ${tree.files.length} files of the working tree (tracked and untracked, not git-ignored) with git grep, and the index's definitions.`
    };

    const grepped = await Promise.all(terms.map(t => grepTerm(root, t)));
    const failed = grepped.find(g => g.failed);
    if (failed) {
        result.status = 'not_indexed';
        result.abstention = { kind: 'not_indexed_yet', reasons: [`git grep failed: ${failed.failed}`] };
        result.timingMs = Date.now() - t0;
        return { result, text: [EXISTENCE_LABEL, `This folder could not be searched: git grep failed (${failed.failed}). Nothing is claimed either way.`].join('\n') };
    }
    const lexCache = new Map<string, { regions: Array<[number, number]>; starts: number[] } | null>();
    const perTerm: Array<{ term: SearchTerm; code: ClassedHit[]; outside: ClassedHit[] }> = [];
    let truncated = grepped.some(g => g.truncated);
    const defs = stores.definitions;
    terms.forEach((term, idx) => {
        const classed = classify(root, grepped[idx].hits, lexCache);
        // Index definitions with the term's name (identifier-shaped terms only).
        if (defs && (term.match === 'identifier' || (term.match === 'literal' && /^[A-Za-z_$][\w$]*$/.test(term.text)))) {
            for (const d of defs.named(term.text)) {
                const same = classed.find(c => c.file === d.file && c.line === d.line);
                if (same) {
                    same.fromIndex = d;
                } else {
                    classed.push({ file: d.file, line: d.line, text: `${d.kind} ${d.symbol}`, hitClass: classifyPath(d.file), fromIndex: d });
                }
            }
        }
        classed.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
        perTerm.push({ term, code: classed.filter(c => c.hitClass === 'code'), outside: classed.filter(c => c.hitClass !== 'code') });
    });

    const verdict = existenceVerdict(perTerm.map(p => ({ term: p.term, codeHits: p.code.length })));
    const found = verdict === 'found';
    // A term with no code hit whose search was cut short (output limit or timeout) is not evidence
    // of absence: the answer says it cannot tell, never "not found".
    const cutShort = perTerm.filter((p, idx) => p.code.length === 0 && grepped[idx].codeMayBeMissing).map(p => p.term.text);
    const notSearched: string[] = [];
    if (!found) {
        // Wider search: git-ignored files too, listed separately as outside the searched area.
        const wider = await Promise.all(terms.map(t => grepTerm(root, t, { includeIgnored: true })));
        wider.forEach((w, idx) => {
            truncated = truncated || w.truncated;
            for (const h of w.hits) {
                if (!treeSet.has(h.file) && !h.file.startsWith('.repoguide/')) {
                    perTerm[idx].outside.push({ file: h.file, line: h.line, text: h.text, hitClass: 'ignored' });
                }
            }
        });
        const ignored = await countIgnored(root);
        notSearched.push(ignored.count > 0
            ? `${ignored.count} git-ignored file(s) or folder(s) (for example ${ignored.examples.join(', ')}) were not part of the main search; a wider search of them is listed below as outside the searched area${ignored.truncated ? ' (stopped at the time limit)' : ''}`
            : 'git-ignored files (there are none here besides the index folder .repoguide)');
    }
    notSearched.push('binary files');
    if (tree.hasSubmodules) {
        notSearched.push('git submodules (listed in .gitmodules)');
    }
    notSearched.push('other names or wordings for the same thing: this is a text search, so code that does it under a different name is not found');

    const termReports: SearchTermReport[] = perTerm.map(p => ({ text: p.term.text, match: p.term.match, codeHits: p.code.length, outsideHits: p.outside.length, distinctive: isDistinctive(p.term) }));
    const outsideAll = perTerm.flatMap(p => p.outside.map(o => ({ file: o.file, line: o.line, hitClass: o.hitClass, term: p.term.text, text: snippet(o.text) })));
    const search: SearchDescription = {
        method: 'git grep over the working tree (fixed strings, tracked and untracked files, not git-ignored; binary files skipped) plus the index\'s definitions',
        verdict,
        terms: termReports,
        filesSearched: tree.files.length,
        filesByClass: byClass,
        notSearched,
        ...(dropped.length ? { wordsNotSearched: dropped } : {}),
        outside: outsideAll,
        ...(truncated ? { truncated: true } : {})
    };
    result.search = search;

    for (const p of perTerm) {
        for (const h of p.code.slice(0, MAX_FACTS_PER_TERM)) {
            const fact: ComputedFact = {
                kind: h.fromIndex ? 'definition' : 'existence_hit',
                symbol: h.fromIndex ? h.fromIndex.symbol : p.term.text,
                file: h.file,
                line: h.line,
                ...(h.fromIndex?.endLine ? { endLine: h.fromIndex.endLine } : {}),
                basis: h.fromIndex ? `index:${h.fromIndex.source}` : `lexical:${p.term.match}`,
                precision: p.term.match === 'stem' ? 'heuristic' : 'precise',
                sourceId: `${h.fromIndex ? 'index' : 'text'}:${h.file}:${h.line}`,
                subject: p.term.text
            };
            result.facts.push(fact);
        }
    }

    if (found) {
        result.status = terms.some(t => t.match !== 'stem') ? 'complete' : 'partial';
    } else if (verdict === 'partly_found') {
        // Some of the question's words are in the code and some are not: never "not in the code".
        result.status = 'partial';
    } else if (cutShort.length > 0) {
        result.status = 'cannot_determine';
        result.abstention = {
            kind: 'cannot_determine_statically',
            reasons: [`the search for ${cutShort.map(quote).join(', ')} stopped at its output or time limit before it finished, so a missing match does not show absence`]
        };
    } else {
        result.status = 'not_found';
        const missing = perTerm.filter(p => p.code.length === 0).map(p => p.term.text);
        result.abstention = {
            kind: 'not_in_code',
            reasons: [`no product-code line matches ${missing.map(quote).join(', ')} in the ${tree.files.length} files searched`, ...notSearched.map(n => `not searched: ${n}`)]
        };
    }
    if (result.status === 'cannot_determine') {
        // Not one of the three states: the search could not finish, so no verdict is given.
        delete search.verdict;
    }
    result.timingMs = Date.now() - t0;
    return { result, text: renderExistence(result, perTerm, dropped, cutShort) };
}

function hitList(hits: ClassedHit[]): string {
    const shown = hits.slice(0, LISTED_HITS).map(h => `${h.file}:${h.line}${h.fromIndex ? ` (definition: ${h.fromIndex.kind} ${h.fromIndex.symbol})` : ''}`);
    return `${shown.join(', ')}${hits.length > LISTED_HITS ? `, and ${hits.length - LISTED_HITS} more` : ''}`;
}

/** `a`, `a and b`, `a, b and c`. */
function joinAnd(items: string[]): string {
    return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function termBullet(p: { term: SearchTerm; code: ClassedHit[]; outside: ClassedHit[] }): string {
    const generic = isDistinctive(p.term) ? '' : '; a common word, not counted on its own';
    const code = p.code.length === 0 ? 'no match in code' : `${p.code.length} match${p.code.length === 1 ? '' : 'es'} in code: ${hitList(p.code)}`;
    return `- **${quote(p.term.text)}** (${MATCH_WORDS[p.term.match]}${generic}): ${code}${p.outside.length ? `; ${p.outside.length} outside product code (below)` : ''}.`;
}

function renderExistence(result: AnswererResult, perTerm: Array<{ term: SearchTerm; code: ClassedHit[]; outside: ClassedHit[] }>, dropped: string[], cutShort: string[]): string {
    const search = result.search as SearchDescription;
    const out = [EXISTENCE_LABEL];
    const termList = perTerm.map(p => quote(p.term.text)).join(', ');
    const byClassText = () => Object.entries(search.filesByClass).map(([c, n]) => `${n} ${HIT_CLASS_LABELS[c as HitClass] ?? c}`).join(', ');
    if (search.verdict === 'partly_found') {
        // T-023: some of the question's words are in product code and some are not. Say which, and
        // never say "not in the code": the code may name the missing part with other words.
        const matched = perTerm.filter(p => p.code.length > 0).map(p => quote(p.term.text));
        const missing = perTerm.filter(p => p.code.length === 0).map(p => quote(p.term.text));
        out.push(`Partly found in the code: ${joinAnd(matched)} ${matched.length === 1 ? 'has' : 'have'} text matches in product code, but ${joinAnd(missing)} ${missing.length === 1 ? 'has' : 'have'} none.`
            + ` The code may use other words for ${missing.length === 1 ? 'that part' : 'those parts'}, so this does not show ${missing.length === 1 ? 'it is' : 'they are'} missing. Read the matches below to judge whether they are the thing asked about.`);
        out.push('');
        for (const p of perTerm) {
            out.push(termBullet(p));
        }
        out.push('', 'These are text matches: they show where the words occur in the code, not that the behaviour runs.');
        if (cutShort.length > 0) {
            out.push(`The search for ${cutShort.map(quote).join(', ')} stopped at its output or time limit, so it may have missed matches.`);
        }
        out.push('', `Searched: ${search.filesSearched} files of the working tree (${byClassText()}), with git grep (tracked and untracked files, not git-ignored), and the index's definitions. Only matches in product code count; matches in comments, tests, docs, examples and other file types are listed separately.`);
        out.push(`Not searched: ${search.notSearched.join('; ')}.`);
    } else if (result.status === 'complete' || result.status === 'partial') {
        out.push(`Found in the code: every search term (${termList}) has text matches in product code.`
            + (result.status === 'partial' ? ' The terms are word stems, so these matches are lower confidence.' : ''));
        out.push('');
        for (const p of perTerm) {
            out.push(`- **${quote(p.term.text)}** (${MATCH_WORDS[p.term.match]}): ${p.code.length} match${p.code.length === 1 ? '' : 'es'} in code: ${hitList(p.code)}.`);
        }
        out.push('', 'These are text matches: they show where the words occur in the code, not that the behaviour runs.');
    } else if (result.status === 'cannot_determine') {
        out.push(`Cannot tell from the text search: ${result.abstention?.reasons[0] ?? 'a search stopped early'}. Ask with a more specific name or a word in backticks.`);
    } else {
        const missing = perTerm.filter(p => p.code.length === 0);
        out.push(`Not found in the code that was searched: no product-code line matches ${missing.map(p => quote(p.term.text)).join(' or ')}.`
            + ' This is the result of a text search, described below; it is not proof that the code never does this.');
        out.push('');
        for (const p of perTerm) {
            out.push(termBullet(p));
        }
        out.push('', `Searched: ${search.filesSearched} files of the working tree (${byClassText()}), with git grep (tracked and untracked files, not git-ignored), and the index's definitions. Only matches in product code count; matches in comments, tests, docs, examples and other file types are listed separately.`);
        out.push(`Not searched: ${search.notSearched.join('; ')}.`);
    }
    const outside = perTerm.flatMap(p => p.outside.map(o => ({ ...o, term: p.term.text })));
    if (outside.length > 0) {
        out.push('', result.status === 'not_found'
            ? 'Possible matches outside the searched area (not counted as found):'
            : 'Also found outside product code (not counted):');
        for (const o of outside.slice(0, LISTED_OUTSIDE)) {
            out.push(`- **${o.file}:${o.line}** [${HIT_CLASS_LABELS[o.hitClass]}] ${quote(o.term)}: ${snippet(o.text)}`);
        }
        if (outside.length > LISTED_OUTSIDE) {
            out.push(`- and ${outside.length - LISTED_OUTSIDE} more outside product code`);
        }
    }
    if (dropped.length > 0) {
        out.push('', `Words not searched (limit of ${MAX_TERMS} terms): ${dropped.slice(0, 10).map(quote).join(', ')}${dropped.length > 10 ? ` and ${dropped.length - 10} more` : ''}.`);
    }
    if (search.truncated) {
        out.push('', 'A search stopped at its output or time limit, so some matches may not be listed.');
    }
    out.push('', `Coverage: ${result.coverage.note}${result.indexSnapshot ? ` Index: ${result.indexSnapshot}.` : ''}`);
    return out.join('\n');
}

/** A typed existence question (ADR-010 `check_existence`), in the text form the answerer reads. */
export function existenceQuestionText(q: { symbol?: string; description?: string }): string {
    if (q.symbol !== undefined && q.symbol !== null && String(q.symbol).length > 0) {
        return `Is \`${sanitizeTerm(String(q.symbol)).replace(/`/g, '')}\` used anywhere?`;
    }
    return `Is there any code that ${sanitizeTerm(String(q.description ?? ''), 2000)}?`;
}

