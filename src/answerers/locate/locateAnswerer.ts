import { AnswererResult, ComputedFact, ResolvedSubject } from '../answererTypes';
import { classifyPath } from '../shared/hitClass';
import {
    identifierParts, isMultiHump, isStronglyCodeShaped, QUESTION_STOPWORDS, sanitizeTerm, stem, UPPER_SNAKE, workspaceNameWords
} from '../shared/questionWords';
import { grepTerm, listWorkingTreeFiles, WorkingTreeFiles } from '../shared/workingTreeSearch';
import { similarDefinitions } from '../relations/relationsAnswerer';
import { DefinitionSource, IndexedDefinition } from './definitions';
import { ProgramGraphNode } from '../../graph/programGraphTypes';
import { MAX_SUBJECTS } from '../relations/callEdgeFacts';

/**
 * The `locate` answerer (Q1: where is X defined; ADR-001, T-022; rules pre-registered in
 * `eval_data/benchmark_fr/locate_existence_T022_prereg.md` 1.2).
 *
 * Resolves the subject against the index's definitions (program graph, then symbol index), then a
 * working-tree definition search, then feature-word name matching. No model, no network. Every
 * "not found" says what was searched.
 */

export const LOCATE_LABEL = "Computed from your code's index and files (no model used).";
const MAX_SIMILAR = 5;

export interface LocateStores {
    workspaceRoot: string;
    definitions?: DefinitionSource | null;
    indexSnapshot?: string;
    builtAt?: string;
}

export interface LocateAnswer {
    result: AnswererResult;
    text: string;
}

const FILE_TOKEN = /(?:[A-Za-z]:)?[\w./\\-]*[\w-]\.(?:py|pyi|js|jsx|mjs|cjs|ts|tsx|mts|cts|go|rs|java|rb|cs|cpp|cc|c|h|hpp|php|swift|kt|json|ya?ml|toml|md|rst|txt|cfg|ini|html|css)\b/gi;
const KIND_WORDS = '(?:function|method|class|constant|decorator|variable|module|type|interface|helper|hook)';
const SUBJECT_POSITION = new RegExp(`\\bwhere\\s+(?:is|are)\\s+(?:the\\s+)?(?:${KIND_WORDS}\\s+)?([A-Za-z_$][\\w$.]*(?:\\(\\))?)`, 'i');
const IDENT = /(?<![\w$.-])[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*(?:\(\))?(?![\w$-])/g;
const LOCATE_EXTRA_STOP = new Set(['implementation', 'implemented', 'handled', 'code', 'where', 'defined', 'which', 'what']);
const PRIMARY_KINDS = new Set(['function', 'method', 'class']);
/** Words in the subject position that stand for "it", not for a name. */
const SUBJECT_PLACEHOLDERS = new Set(['it', 'this', 'that', 'there', 'file', 'code', 'one', 'something', 'anything', 'everything', 'thing', 'what', 'which', 'where', 'how']);

/** Definition-like lines for a name (pre-registration 1.2 step 3). Heuristic. */
export function definitionPattern(name: string): RegExp {
    const n = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp([
        `\\b(?:def|class|function|const|let|var|interface|type|enum)\\s+${n}(?![\\w$])`,
        `(?<![\\w$.])${n}\\s*(?:=(?!=)|:(?!:))`,
        `(?<![\\w$.])${n}\\s*\\([^)]*\\)\\s*\\{`
    ].join('|'));
}

interface Located {
    defs: IndexedDefinition[];
    basis: 'index' | 'working_tree';
    name: string;
}

function toSubject(d: IndexedDefinition): ResolvedSubject {
    return { symbol: d.label, kind: d.kind, file: d.file, line: d.line };
}

function toFact(d: IndexedDefinition, basis: string, precision: 'precise' | 'heuristic', subject: string): ComputedFact {
    return {
        kind: 'definition', symbol: d.label, file: d.file, line: d.line, ...(d.endLine ? { endLine: d.endLine } : {}),
        basis, precision, sourceId: `${basis.startsWith('lexical') ? 'text' : 'index'}:${d.file}:${d.line}`, subject
    };
}

function fileStem(file: string): string {
    return (file.split('/').pop() ?? file).replace(/\.[^.]+$/, '');
}

function fileMatches(file: string, token: string): boolean {
    const f = file.replace(/\\/g, '/');
    const t = token.replace(/\\/g, '/').replace(/^\.\//, '');
    return f === t || f.endsWith('/' + t);
}

/** Index definitions for a token: graph kinds first; constants and interfaces only when none. */
function indexDefinitions(defs: DefinitionSource, token: string, fileTokens: string[]): IndexedDefinition[] {
    const segments = token.replace(/\(\)$/, '').split('.');
    const name = segments[segments.length - 1];
    let found = defs.named(name);
    const primary = found.filter(d => PRIMARY_KINDS.has(d.kind));
    found = primary.length > 0 ? primary : found.filter(d => d.kind === 'constant' || d.kind === 'interface');
    if (segments.length > 1) {
        const q = segments[segments.length - 2];
        if (q !== 'self' && q !== 'this') {
            found = found.filter(d => d.className === q || fileStem(d.file) === q || d.file.includes(`/${q}/`));
        }
    }
    if (fileTokens.length > 0) {
        const inFile = found.filter(d => fileTokens.some(f => fileMatches(d.file, f)));
        if (inFile.length > 0) {
            found = inFile;
        }
    }
    return found;
}

/** Working-tree definition search: git grep for the name, keeping definition-like product-code lines. */
async function workingTreeDefinitions(root: string, name: string): Promise<IndexedDefinition[]> {
    const bare = name.replace(/\(\)$/, '').split('.').pop() ?? name;
    if (!/^[A-Za-z_$][\w$]*$/.test(bare)) {
        return [];
    }
    const r = await grepTerm(root, { text: bare, variants: [bare], match: 'identifier' });
    const pattern = definitionPattern(bare);
    return r.hits
        .filter(h => classifyPath(h.file) === 'code' && pattern.test(h.text))
        .map(h => ({ symbol: bare, label: bare, kind: 'definition-like line', file: h.file, line: h.line, source: 'working_tree' as const, text: h.text.trim() }));
}

interface FeatureMatch {
    def: IndexedDefinition;
    score: number;
    matched: string[];
}

/** Feature-word name matching (pre-registration 1.2 step 4). */
function featureMatches(defs: IndexedDefinition[], stems: string[]): FeatureMatch[] {
    const kindRank = (k: string) => (PRIMARY_KINDS.has(k) ? 0 : k === 'interface' ? 1 : 2);
    const matches: FeatureMatch[] = [];
    for (const def of defs) {
        const parts = identifierParts(def.symbol);
        const matched = stems.filter(s => parts.some(p => p.startsWith(s)));
        if (matched.length > 0) {
            matches.push({ def, score: matched.length, matched });
        }
    }
    return matches.sort((a, b) => b.score - a.score || kindRank(a.def.kind) - kindRank(b.def.kind)
        || a.def.symbol.length - b.def.symbol.length || a.def.file.localeCompare(b.def.file) || a.def.line - b.def.line);
}

function contentStems(question: string, workspaceRoot: string): string[] {
    const nameWords = workspaceNameWords(workspaceRoot);
    const words = question.replace(FILE_TOKEN, ' ').split(/[^A-Za-z0-9]+/).filter(Boolean);
    const out: string[] = [];
    for (const w of words) {
        const lower = w.toLowerCase();
        if (lower.length < 3 || QUESTION_STOPWORDS.has(lower) || LOCATE_EXTRA_STOP.has(lower) || nameWords.has(lower) || /^[0-9]+$/.test(lower)) {
            continue;
        }
        const s = stem(lower);
        if (!out.includes(s)) {
            out.push(s);
        }
    }
    return out;
}

function at(d: { file: string; line?: number; endLine?: number }): string {
    if (!d.line) {
        return d.file;
    }
    return d.endLine && d.endLine > d.line ? `${d.file}:${d.line}-${d.endLine}` : `${d.file}:${d.line}`;
}

function baseResult(stores: LocateStores, t0: number): AnswererResult {
    const indexed = stores.definitions?.indexedFileCount() ?? 0;
    return {
        schemaVersion: 1, answerer: 'locate', status: 'not_applicable', subject: null, subjects: [], candidates: [], facts: [], unresolved: [],
        coverage: { indexedFiles: indexed, totalFiles: indexed, scopeCovered: indexed > 0 },
        indexSnapshot: stores.indexSnapshot ?? '', timingMs: Date.now() - t0
    };
}

function coverageNote(stores: LocateStores, tree: WorkingTreeFiles | undefined, indexed: number): string {
    const idx = indexed > 0
        ? `The index covers ${indexed} files${stores.builtAt ? ` (built ${stores.builtAt})` : ''}; files it did not index (git-ignored, generated, unsupported languages, test_* files, over the file budget) hold no index definitions.`
        : 'No index is loaded.';
    const wt = tree && !tree.failed ? ` The working tree has ${tree.files.length} files (tracked and untracked, not git-ignored).` : '';
    return idx + wt;
}

function render(lines: string[], result: AnswererResult): string {
    return [LOCATE_LABEL, ...lines, '', `Coverage: ${result.coverage.note}${result.indexSnapshot ? ` Index: ${result.indexSnapshot}.` : ''}`].join('\n');
}

function q(t: string): string {
    return `\`${t.replace(/`/g, "'")}\``;
}

/**
 * Answers a Q1 question. `not_applicable` (no subject and no content word) re-routes to the open
 * path; `not_indexed` when neither index nor git is available.
 */
export async function answerLocate(question: string, stores: LocateStores): Promise<LocateAnswer> {
    const t0 = Date.now();
    const result = baseResult(stores, t0);
    const root = stores.workspaceRoot;
    const defs = stores.definitions ?? null;
    const indexed = defs?.indexedFileCount() ?? 0;
    const tree = await listWorkingTreeFiles(root);
    const treeOk = !tree.failed;
    if (indexed === 0 && !treeOk) {
        result.status = 'not_indexed';
        result.abstention = { kind: 'not_indexed_yet', reasons: ['no index is loaded and git cannot list the working tree'] };
        result.coverage = { indexedFiles: 0, totalFiles: 0, scopeCovered: false, note: 'No index is loaded and the folder is not a git working tree.' };
        result.timingMs = Date.now() - t0;
        return { result, text: render(['There is no index for this folder and git cannot list its files, so nothing can be located. Index the folder first.'], result) };
    }
    result.coverage = { indexedFiles: indexed, totalFiles: treeOk ? tree.files.length : indexed, scopeCovered: indexed > 0, note: coverageNote(stores, tree, indexed) };

    const clean = sanitizeTerm(question, 4000);
    const fileTokens = Array.from(new Set((clean.match(FILE_TOKEN) ?? []).map(t => t.replace(/\\/g, '/'))));
    const withoutFiles = clean.replace(FILE_TOKEN, ' ');

    // Subject tokens: the subject-position word, then strongly code-shaped and multi-hump tokens.
    const tokens: Array<{ text: string; strong: boolean }> = [];
    const pushToken = (raw: string, fromSubjectPosition = false) => {
        const text = raw.replace(/\(\)$/, '');
        const lower = text.toLowerCase();
        // The subject-position word is a name unless it is a placeholder ("where is the file?"):
        // generic verbs such as `get` or `set` are common method names (T-022 hand case H10).
        const skip = fromSubjectPosition ? SUBJECT_PLACEHOLDERS.has(lower) : QUESTION_STOPWORDS.has(lower);
        if (text.length < 2 || skip || tokens.some(t => t.text === text)) {
            return;
        }
        tokens.push({ text, strong: isStronglyCodeShaped(raw) || isMultiHump(text) || UPPER_SNAKE.test(text) });
    };
    const pos = SUBJECT_POSITION.exec(withoutFiles);
    if (pos) {
        pushToken(pos[1].replace(/[.]+$/, ''), true);
    }
    for (const raw of withoutFiles.match(IDENT) ?? []) {
        if (isStronglyCodeShaped(raw) || isMultiHump(raw.replace(/\(\)$/, '')) || UPPER_SNAKE.test(raw)) {
            pushToken(raw);
        }
    }

    // 1-2. Index definitions.
    const located: Located[] = [];
    const missing: Array<{ text: string; strong: boolean }> = [];
    for (const t of tokens) {
        const found = defs ? indexDefinitions(defs, t.text, fileTokens) : [];
        if (found.length > 0) {
            located.push({ defs: found, basis: 'index', name: t.text });
        } else {
            missing.push(t);
        }
    }
    // 3. Working-tree definition search for names the index does not define.
    if (located.length === 0 && treeOk) {
        for (const t of missing) {
            const found = await workingTreeDefinitions(root, t.text);
            if (found.length > 0) {
                located.push({ defs: found, basis: 'working_tree', name: t.text });
                break;
            }
        }
    }

    if (located.length > 0) {
        return finishDefinitions(question, result, located, missing, t0);
    }

    // File subjects.
    if (fileTokens.length > 0 && missing.every(m => !m.strong)) {
        const files = treeOk ? tree.files.filter(f => fileTokens.some(t => fileMatches(f, t))) : [];
        if (files.length > 0) {
            result.status = files.length === 1 ? 'complete' : 'ambiguous_subject';
            result.facts = files.map(f => ({ kind: 'definition', symbol: f, file: f, line: 1, basis: 'git:ls-files', precision: 'precise', sourceId: `file:${f}`, subject: fileTokens.join(', ') }));
            result.subjects = files.map(f => ({ symbol: f, kind: 'file', file: f }));
            result.subject = files.length === 1 ? result.subjects[0] : null;
            result.candidates = files.length > 1 ? result.subjects : [];
            result.timingMs = Date.now() - t0;
            const lines = files.length === 1
                ? [`${q(fileTokens[0])} is the file ${files[0]}.`]
                : [`${files.length} files match ${fileTokens.map(q).join(', ')}, and the question does not say which:`, ...files.slice(0, 10).map(f => `- **${f}**`), ...(files.length > 10 ? [`- and ${files.length - 10} more`] : [])];
            return { result, text: render(lines, result) };
        }
        result.status = 'not_found';
        result.abstention = { kind: 'not_in_code', reasons: [`no file in the working tree matches ${fileTokens.join(', ')}`] };
        result.search = {
            method: 'file names of the working tree (git ls-files: tracked and untracked, not git-ignored)', terms: fileTokens.map(t => ({ text: t, match: 'literal', codeHits: 0, outsideHits: 0 })),
            filesSearched: treeOk ? tree.files.length : 0, filesByClass: {}, notSearched: ['git-ignored files', 'paths outside this folder'], outside: []
        };
        result.timingMs = Date.now() - t0;
        return { result, text: render([`No file named ${fileTokens.map(q).join(' or ')} is in this folder's working tree (${treeOk ? tree.files.length : 0} files, tracked and untracked, not git-ignored). Paths outside this folder and git-ignored files were not searched.`], result) };
    }

    // A code-shaped name that matches nothing: not found, with similar names (the T-021 rule).
    const strongMissing = missing.filter(m => m.strong);
    if (strongMissing.length > 0) {
        const nodes: ProgramGraphNode[] = (defs?.all() ?? []).filter(d => PRIMARY_KINDS.has(d.kind)).map(d => ({
            id: `${d.file}:${d.line}`, type: d.kind as ProgramGraphNode['type'], symbol: d.symbol, filePath: d.file, startLine: d.line, className: d.className
        } as ProgramGraphNode));
        const seen = new Set<string>();
        for (const m of strongMissing) {
            for (const c of similarDefinitions(m.text, nodes)) {
                const key = `${c.file}:${c.line}`;
                if (!seen.has(key) && result.candidates.length < MAX_SIMILAR) {
                    seen.add(key);
                    result.candidates.push(c);
                }
            }
        }
        result.status = 'not_found';
        const names = strongMissing.map(m => m.text);
        result.abstention = { kind: 'not_in_code', reasons: [`no index definition named ${names.join(', ')}`, `no definition-like line for it in the ${treeOk ? tree.files.length : 0} working-tree files`] };
        result.search = {
            method: 'index definitions (program graph and symbol index) and git grep over the working tree for definition-like lines', terms: names.map(n => ({ text: n, match: 'identifier', codeHits: 0, outsideHits: 0 })),
            filesSearched: treeOk ? tree.files.length : 0, filesByClass: {}, notSearched: ['git-ignored files', 'definitions written in a form the text patterns do not recognise (for example built at runtime)'], outside: []
        };
        result.timingMs = Date.now() - t0;
        const lines = [`No function, method, class or constant named ${names.map(q).join(' or ')} is defined in the ${indexed} indexed files, and a text search of the working tree (${treeOk ? tree.files.length : 0} files) found no definition-like line for it. Git-ignored files and definitions built at runtime were not searched.`];
        if (result.candidates.length > 0) {
            lines.push(`Similar names that are defined (not answered about): ${result.candidates.map(c => `${c.symbol} (${at(c)})`).join(', ')}.`);
        }
        return { result, text: render(lines, result) };
    }

    // 4. Feature words.
    const stems = contentStems(withoutFiles, root);
    if (stems.length === 0) {
        result.timingMs = Date.now() - t0;
        return { result, text: '' };
    }
    const threshold = Math.ceil(stems.length / 2);
    const matches = defs ? featureMatches(defs.all(), stems) : [];
    const ranked = matches.filter(m => m.score >= threshold);
    result.search = {
        method: 'names of the index definitions (program graph and symbol index), matched by word stems', terms: stems.map(s => ({ text: s, match: 'stem', codeHits: matches.filter(m => m.matched.includes(s)).length, outsideHits: 0 })),
        filesSearched: indexed, filesByClass: {}, notSearched: ['the text inside functions (this answer matches definition names only)', 'files RepoGuide did not index'], outside: []
    };
    if (ranked.length === 0) {
        result.status = 'not_found';
        result.abstention = { kind: 'not_in_code', reasons: [`no definition name in the ${indexed} indexed files contains at least ${threshold} of the words ${stems.join(', ')}`] };
        result.timingMs = Date.now() - t0;
        return {
            result, text: render([
                `No function, method, class or constant in the ${indexed} indexed files has a name containing at least ${threshold} of the question's words (${stems.map(q).join(', ')}).`,
                'This searched definition names only, not the code inside them, so it does not show that the code lacks this behaviour. To search the text of the whole working tree, ask "Is there any code that …?".'
            ], result)
        };
    }
    const top = ranked.slice(0, MAX_SUBJECTS);
    result.status = 'partial';
    result.subjects = top.map(m => toSubject(m.def));
    result.subject = result.subjects[0];
    result.candidates = ranked.slice(MAX_SUBJECTS, MAX_SUBJECTS + MAX_SIMILAR).map(m => toSubject(m.def));
    result.facts = top.map(m => toFact(m.def, `name_match:${m.matched.join('+')}`, 'heuristic', stems.join(' ')));
    result.timingMs = Date.now() - t0;
    const first = top[0];
    const lines = [
        `No definition is named exactly after the question's words. The best name match is ${q(first.def.label)} (${first.def.kind}, ${at(first.def)}), whose name contains ${first.matched.map(q).join(', ')}.`,
        ''
    ];
    lines.push(`Name matches, ranked by how many of the question's words (${stems.map(q).join(', ')}) begin a part of the name:`);
    for (const m of top) {
        lines.push(`- **${q(m.def.label)}** (${m.def.kind}): ${at(m.def)}; matches ${m.matched.join(', ')}`);
    }
    if (result.candidates.length > 0) {
        lines.push(`Other name matches with the same or fewer words: ${result.candidates.map(c => `${c.symbol} (${at(c)})`).join(', ')}.`);
    }
    lines.push('', 'These are matches on names only (lower confidence): the code inside them was not read.');
    return { result, text: render(lines, result) };
}

function finishDefinitions(question: string, result: AnswererResult, located: Located[], missing: Array<{ text: string }>, t0: number): LocateAnswer {
    void question;
    const all: IndexedDefinition[] = [];
    for (const l of located) {
        for (const d of l.defs) {
            if (!all.some(x => x.file === d.file && x.line === d.line)) {
                all.push(d);
            }
        }
    }
    const fromTree = located.every(l => l.basis === 'working_tree');
    const name = located[0].name;
    const shown = all.slice(0, MAX_SUBJECTS);
    result.subjects = shown.map(toSubject);
    result.facts = shown.map(d => toFact(d, fromTree ? 'lexical:definition_pattern' : `index:${d.source}`, fromTree ? 'heuristic' : 'precise', name));
    const lines: string[] = [];
    const describe = (d: IndexedDefinition) => `- **${q(d.label)}** (${d.kind}): ${at(d)}${d.text ? `: ${d.text.length > 100 ? `${d.text.slice(0, 97)}...` : d.text}` : ''}`;
    if (all.length > 1) {
        result.status = 'ambiguous_subject';
        result.subject = null;
        result.candidates = all.map(toSubject);
        lines.push(`${q(name)} is defined ${all.length} times${fromTree ? ' (found by a text search of the working tree, lower confidence)' : ''}, and the question does not say which:`);
        lines.push(...shown.map(describe));
        if (all.length > shown.length) {
            lines.push(`Other definitions of this name, not listed above: ${all.slice(shown.length).map(d => `${d.label} (${at(d)})`).join(', ')}.`);
        }
    } else {
        const d = all[0];
        result.subject = toSubject(d);
        result.status = fromTree ? 'partial' : 'complete';
        if (fromTree) {
            lines.push(`${q(d.label)} is not a function, class or constant in the index. A text search of the working tree finds a definition-like line for it (lower confidence: found by a text pattern):`);
            lines.push(describe(d));
        } else {
            lines.push(`${q(d.label)} is defined at ${at(d)} (${d.kind}).`);
        }
    }
    if (missing.length > 0 && !fromTree) {
        const strong = missing.filter(m => /[._]|[a-z][A-Z]/.test(m.text));
        if (strong.length > 0) {
            lines.push(`Not found as a definition: ${strong.map(m => q(m.text)).join(', ')}.`);
        }
    }
    result.timingMs = Date.now() - t0;
    return { result, text: render(lines, result) };
}

/** A typed locate question (ADR-010 `find_definition`), in the text form the answerer reads. */
export function locateQuestionText(q: { symbol: string; file?: string }): string {
    const symbol = sanitizeTerm(String(q.symbol ?? ''), 400);
    const file = q.file ? sanitizeTerm(String(q.file), 400) : '';
    return `Where is ${symbol} defined${file ? ` in ${file}` : ''}?`;
}
