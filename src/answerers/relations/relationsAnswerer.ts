import { ProgramGraphNode } from '../../graph/programGraphTypes';
import { AnswererResult, AnswerStatus, ComputedFact, ResolvedSubject, UnresolvedSite } from '../answererTypes';
import { CallEdgeGraph, resolveSubjects } from './callEdgeFacts';
import { buildTemplateAnswer, cannotDetermine, RelationShape, shapeOf, TemplateAnswer } from './relationsTemplate';

/**
 * The `relations` answerer (Q2: who calls X, what does X call; ADR-001, T-021).
 *
 * Deterministic: it reads the one program graph (through `callEdgeFacts.ts`) and the template of
 * the 2026-11-01 measurement (`relationsTemplate.ts`), and calls no model and no network. The
 * structured facts are read back from the builder's own fixed-format edge lines, so the text and
 * the facts cannot disagree.
 */

export const COMPUTED_LABEL = "Computed from your code's call graph (no model used).";

/** What the answerer reads. Everything is optional so a partial index degrades to a typed status. */
export interface RelationsStores {
    graph?: (CallEdgeGraph & { getAllNodes?(): ProgramGraphNode[]; getBuiltAt?(): string | undefined }) | null;
    /** True when `name` occurs as a whole word in the indexed code (any unit, not only definitions). */
    codeContainsName?: (name: string) => Promise<boolean>;
    /** Index generation id + HEAD sha. */
    indexSnapshot?: string;
}

export interface RelationsAnswer {
    result: AnswererResult;
    /** The rendered answer: label, opening, template lines, coverage line. Empty for `not_applicable`. */
    text: string;
}

const DEFINITION_TYPES = new Set(['function', 'method', 'class']);
const MAX_CANDIDATES = 5;
/** A question about calls, not only about where something is used. */
const CALL_WORDS = /\b(?:calls?|called|calling|callers?|callees?|invokes?|invoked)\b/i;

function labelOf(node: ProgramGraphNode): string {
    return node.className && node.type !== 'class' ? `${node.className}.${node.symbol}` : (node.symbol ?? node.id);
}

function toSubject(node: ProgramGraphNode, calledBy?: string): ResolvedSubject {
    return { symbol: labelOf(node), kind: node.type, file: node.filePath, line: node.startLine, ...(calledBy ? { calledBy } : {}) };
}

function definitions(stores: RelationsStores): ProgramGraphNode[] {
    return (stores.graph?.getAllNodes?.() ?? []).filter(n => DEFINITION_TYPES.has(n.type) && n.symbol);
}

function editDistance(a: string, b: string, max: number): number {
    if (Math.abs(a.length - b.length) > max) {
        return max + 1;
    }
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
        const cur = [i];
        for (let j = 1; j <= b.length; j++) {
            cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
        prev = cur;
    }
    return prev[b.length];
}

/**
 * Definitions with a name like `name`: same name ignoring case, within edit distance 2, or (for a
 * dotted name such as `Tabel.insert`) the same last part. Listed, never answered about.
 */
export function similarDefinitions(name: string, defs: ProgramGraphNode[]): ResolvedSubject[] {
    const last = name.split('.').pop() ?? name;
    const lower = last.toLowerCase();
    const scored: Array<{ d: number; node: ProgramGraphNode }> = [];
    for (const node of defs) {
        const sym = node.symbol as string;
        let d: number | undefined;
        if (name.includes('.') && sym === last) {
            d = 0;
        } else if (sym.toLowerCase() === lower) {
            d = 0;
        } else if (lower.length >= 4) {
            const e = editDistance(sym.toLowerCase(), lower, 2);
            if (e <= 2) {
                d = e;
            }
        }
        if (d !== undefined) {
            scored.push({ d, node });
        }
    }
    scored.sort((a, b) => a.d - b.d || a.node.filePath.localeCompare(b.node.filePath) || (a.node.startLine ?? 0) - (b.node.startLine ?? 0));
    return scored.slice(0, MAX_CANDIDATES).map(s => toSubject(s.node));
}

/** Coverage: how many files the call graph holds, and when it was built. */
function coverageOf(stores: RelationsStores): AnswererResult['coverage'] {
    const nodes = stores.graph?.getAllNodes?.() ?? [];
    const files = new Set(nodes.map(n => n.filePath)).size;
    const builtAt = stores.graph?.getBuiltAt?.();
    return {
        indexedFiles: files,
        totalFiles: files,
        scopeCovered: files > 0,
        note: files > 0
            ? `The call graph covers the ${files} files RepoGuide indexed${builtAt ? ` (built ${builtAt})` : ''}. Files it did not index (git-ignored, generated, unsupported languages, or over the file budget) are not covered, and a file changed since then may have moved its lines.`
            : 'No call graph is loaded.'
    };
}

const E_LINE = /^E\d+ CALLS caller (.+?) \((.+?)\) -> callee (.+?) \((.+?)\) \[(.+?)\]$/;
const U_LINE = /^U\d+ UNRESOLVED call in (.+?) \((.+?)\): (.+?), receiver type unknown$/;
const SUBJECT_LINE = /^SUBJECT (.+?) \((.+?)\) \[(\w+)(?:, second hop: called by (.+?))?\]$/;

function splitSites(sitePart: string): { file: string; lines: number[] } {
    const m = /^(.+?):([\d, ]+)$/.exec(sitePart);
    if (!m) {
        return { file: sitePart.replace(/, call line unknown$/, ''), lines: [] };
    }
    return { file: m[1], lines: m[2].split(',').map(s => parseInt(s.trim(), 10)).filter(n => !Number.isNaN(n)) };
}

/** Structured facts read back from the template's own edge lines (one fact per call-site line). */
function factsFromLines(lines: string[]): { facts: ComputedFact[]; unresolved: UnresolvedSite[]; subjects: ResolvedSubject[] } {
    const facts: ComputedFact[] = [];
    const unresolved: UnresolvedSite[] = [];
    const subjects: ResolvedSubject[] = [];
    let current: ResolvedSubject | undefined;
    let direction: 'caller' | 'callee' = 'caller';
    for (const line of lines) {
        const s = SUBJECT_LINE.exec(line);
        if (s) {
            const def = splitSites(s[2]);
            current = { symbol: s[1], kind: s[3], file: def.file, ...(def.lines[0] ? { line: def.lines[0] } : {}), ...(s[4] ? { calledBy: s[4] } : {}) };
            subjects.push(current);
            continue;
        }
        if (/^(CALLERS|POSSIBLE CALLERS)\b/.test(line)) {
            direction = 'caller';
        } else if (/^(CALLEES|UNRESOLVED calls made by)\b/.test(line)) {
            direction = 'callee';
        }
        const e = E_LINE.exec(line);
        if (e) {
            const [, caller, sitePart, callee, , basisText] = e;
            const site = splitSites(sitePart);
            const precise = basisText.split('; ').every(b => b.startsWith('resolved:'));
            for (const n of site.lines.length ? site.lines : [0]) {
                facts.push({
                    kind: 'call_edge', symbol: `${caller} -> ${callee}`, file: site.file, line: n,
                    basis: basisText, precision: precise ? 'precise' : 'heuristic',
                    sourceId: `graph:${site.file}:${n}`, direction, ...(current ? { subject: current.symbol } : {})
                });
            }
            continue;
        }
        const u = U_LINE.exec(line);
        if (u) {
            const site = splitSites(u[2]);
            for (const n of site.lines.length ? site.lines : [0]) {
                unresolved.push({
                    inSymbol: u[1], callee: u[3], file: site.file, line: n, reason: 'receiver type unknown', direction,
                    ...(current ? { subject: current.symbol } : {})
                });
            }
        }
    }
    return { facts, unresolved, subjects };
}

function plural(n: number, word: string): string {
    return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function at(s: ResolvedSubject): string {
    return s.line ? `${s.file}:${s.line}` : s.file;
}

/** The plain opening: the resolved subject first, then the counts (ADR-007 section 3, computed answers). */
function opening(shape: RelationShape, status: AnswerStatus, tpl: TemplateAnswer, result: AnswererResult, ambiguousName?: string): string {
    if (shape === 'negative') {
        return tpl.lines[0];
    }
    const top = result.subjects.filter(s => !s.calledBy);
    if (status === 'ambiguous_subject' && ambiguousName) {
        const shown = top.length;
        const total = Math.max(result.candidates.length, shown);
        return `\`${ambiguousName}\` is defined ${total} times, and the question does not say which; ` +
            `${shape === 'callees' ? 'the calls each one makes' : 'the callers of each one'} are listed separately below${total > shown ? ` (the first ${shown}; the others are named at the end)` : ''}.`;
    }
    const s = top[0] ?? result.subjects[0];
    if (!s) {
        return '';
    }
    const mine = (dir: 'caller' | 'callee') => new Set(result.facts.filter(f => f.subject === s.symbol && f.direction === dir).map(f => f.symbol)).size;
    const open = (dir: 'caller' | 'callee') => result.unresolved.filter(u => u.subject === s.symbol && u.direction === dir).length;
    const hop = result.subjects.some(x => x.calledBy) ? ' The functions it calls are followed one step further below.' : '';
    if (shape === 'callees') {
        return `\`${s.symbol}\` (${at(s)}) makes resolved calls to ${plural(mine('callee'), 'function')}` +
            `${open('callee') ? `, plus ${plural(open('callee'), 'call site')} whose target could not be determined from the code` : ''}.${hop}`;
    }
    return `\`${s.symbol}\` (${at(s)}) is called from ${plural(mine('caller'), 'resolved place')}` +
        `${open('caller') ? `, plus ${plural(open('caller'), 'call site')} that may call it (the receiver's type is unknown)` : ''}.${hop}`;
}

function render(result: AnswererResult, body: string[], open: string): string {
    const out = [COMPUTED_LABEL];
    if (open) {
        out.push(open);
    }
    out.push('', ...body);
    if (result.status === 'ambiguous_subject' && result.candidates.length > result.subjects.filter(s => !s.calledBy).length) {
        const shown = new Set(result.subjects.map(s => `${s.file}:${s.line}`));
        const rest = result.candidates.filter(c => !shown.has(`${c.file}:${c.line}`));
        if (rest.length) {
            out.push(`Other definitions of this name, not listed above: ${rest.map(c => `${c.symbol} (${at(c)})`).join(', ')}.`);
        }
    }
    if (result.status === 'not_found' && result.candidates.length) {
        out.push(`Similar names that are defined (not answered about): ${result.candidates.map(c => `${c.symbol} (${at(c)})`).join(', ')}.`);
    }
    out.push('', `Coverage: ${result.coverage.note}${result.indexSnapshot ? ` Index: ${result.indexSnapshot}.` : ''}`);
    return out.join('\n');
}

function baseResult(stores: RelationsStores, t0: number): AnswererResult {
    return {
        schemaVersion: 1, answerer: 'relations', status: 'not_applicable', subject: null, subjects: [], candidates: [],
        facts: [], unresolved: [], coverage: coverageOf(stores), indexSnapshot: stores.indexSnapshot ?? '', timingMs: Date.now() - t0
    };
}

/**
 * Answers a Q2 question. Never guesses a subject: an unresolved name is `not_found` (with similar
 * definitions listed) or `cannot_determine`; a question with no call-graph subject at all is
 * `not_applicable`, which the dispatcher re-routes once to the open path.
 */
export async function answerRelations(question: string, stores: RelationsStores): Promise<RelationsAnswer> {
    const t0 = Date.now();
    const result = baseResult(stores, t0);
    const graph = stores.graph;
    if (!graph || (graph.getAllNodes !== undefined && result.coverage.indexedFiles === 0)) {
        result.status = 'not_indexed';
        result.abstention = { kind: 'not_indexed_yet', reasons: ['no call graph is loaded for this workspace'] };
        result.coverage = { indexedFiles: 0, totalFiles: 0, scopeCovered: false, note: 'No call graph is loaded: index this folder with RepoGuide first.' };
        result.timingMs = Date.now() - t0;
        return { result, text: [COMPUTED_LABEL, 'RepoGuide has no call graph for this folder yet, so it cannot say what calls what. Index the folder first.'].join('\n') };
    }

    const tpl = buildTemplateAnswer(question, graph, { shapefix: true });
    const resolution = resolveSubjects(question, graph);

    if (!tpl) {
        // No indexed definition resolved from the question.
        const names = resolution.notFound;
        if (names.length === 0) {
            result.timingMs = Date.now() - t0;
            return { result, text: '' };
        }
        const present: string[] = [];
        for (const n of names) {
            if (await stores.codeContainsName?.(n)) {
                present.push(n);
            }
        }
        if (present.length === 0) {
            const defs = definitions(stores);
            const seen = new Set<string>();
            for (const n of names) {
                for (const c of similarDefinitions(n, defs)) {
                    const key = `${c.file}:${c.line}`;
                    if (!seen.has(key) && result.candidates.length < MAX_CANDIDATES) {
                        seen.add(key);
                        result.candidates.push(c);
                    }
                }
            }
            result.status = 'not_found';
            result.timingMs = Date.now() - t0;
            const what = names.map(n => `\`${n}\``).join(' or ');
            const open = `No function, method or class named ${what} is defined in the ${result.coverage.indexedFiles} files RepoGuide indexed, and the name does not occur in their code, so RepoGuide cannot list its callers or callees.`;
            return { result, text: render(result, [], open) };
        }
        if (!CALL_WORDS.test(question)) {
            // "Where is X used?" about a constant or property: not a call-graph question.
            result.timingMs = Date.now() - t0;
            return { result, text: '' };
        }
        result.status = 'cannot_determine';
        const reasons = present.map(n => `${n} occurs in the code but is not a function, method or class RepoGuide indexes (it may be a nested function, a callback, a constant or an object property)`);
        result.abstention = { kind: 'cannot_determine_statically', reasons };
        result.timingMs = Date.now() - t0;
        return { result, text: render(result, [cannotDetermine(reasons)], '') };
    }

    const parsed = factsFromLines(tpl.lines);
    result.facts = parsed.facts;
    result.unresolved = parsed.unresolved;
    result.subjects = parsed.subjects;
    result.subject = parsed.subjects.find(s => !s.calledBy) ?? parsed.subjects[0] ?? null;

    let ambiguousName: string | undefined;
    if (tpl.shape === 'negative') {
        result.status = tpl.negativeVerdict === 'cannot' ? 'cannot_determine'
            : result.facts.some(f => f.precision === 'heuristic') ? 'partial' : 'complete';
        if (result.status === 'cannot_determine') {
            result.abstention = { kind: 'cannot_determine_statically', reasons: [tpl.lines[0]] };
        }
    } else if (resolution.ambiguous.size > 0) {
        result.status = 'ambiguous_subject';
        // ADR-001: `subject` is what was answered about; several definitions were, so none is
        // singled out. They are in `subjects`; every definition of the name is in `candidates`.
        result.subject = null;
        ambiguousName = [...resolution.ambiguous.keys()][0];
        const last = ambiguousName.split('.').pop() as string;
        result.candidates = definitions(stores).filter(n => n.symbol === last)
            .sort((a, b) => a.filePath.localeCompare(b.filePath) || (a.startLine ?? 0) - (b.startLine ?? 0))
            .map(n => toSubject(n));
    } else {
        const shown = tpl.lines.join('\n');
        const incomplete = result.unresolved.length > 0 || result.facts.some(f => f.precision === 'heuristic')
            || resolution.notFound.length > 0 || /^Cannot determine statically/m.test(shown) || result.facts.length === 0;
        result.status = incomplete ? 'partial' : 'complete';
    }
    result.timingMs = Date.now() - t0;
    const body = tpl.shape === 'negative' ? tpl.lines.slice(1) : tpl.lines;
    return { result, text: render(result, body, opening(tpl.shape, result.status, tpl, result, ambiguousName)) };
}

export { shapeOf };

/** A typed relations question (ADR-001: subject symbol plus relation), as the MCP lookup tools ask it. */
export interface RelationsQuestion {
    subject: string;
    relation: 'callers' | 'callees';
    /** Optional file that picks one definition when the name has several (MCP `get_callers` / `get_callees`, T-025). */
    file?: string;
}

/**
 * The canonical text of a typed question. The answerer reads questions in this form exactly as it
 * reads chat questions, so `get_dependents("X")` and "What calls X?" in chat give one result.
 */
export function relationsQuestionText(q: RelationsQuestion): string {
    const where = q.file ? ` in ${q.file}` : '';
    return q.relation === 'callers' ? `What calls ${q.subject}${where}?` : `What does ${q.subject}${where} call?`;
}

/** The subset of LogicalUnitStore `unitStoreNameLookup` reads. */
export interface UnitContentLookup {
    searchByContent(queryText: string, options?: { limit?: number }): Promise<Array<{ id: string }>>;
    getUnit(id: string): Promise<{ content?: string } | undefined>;
}

/**
 * `codeContainsName` over the logical-unit store: true when `name` occurs as a whole word
 * (case-sensitive) in the code of an indexed unit. Used only to tell a name that is in the code
 * but not a definition (a constant, an object property, a nested function) from a name that is
 * nowhere in the indexed code.
 */
export function unitStoreNameLookup(store: UnitContentLookup, limit = 25): (name: string) => Promise<boolean> {
    return async (name: string) => {
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const word = new RegExp(`(?<![\\w$])${escaped}(?![\\w$])`);
        for (const hit of await store.searchByContent(name, { limit })) {
            const unit = await store.getUnit(hit.id);
            if (unit?.content && word.test(unit.content)) {
                return true;
            }
        }
        return false;
    };
}
