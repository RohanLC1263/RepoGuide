import { ProgramGraphNode } from '../../graph/programGraphTypes';
import { ImpactFinder, ImpactSubject, PossibleCaller } from '../../changes/impact';
import { AffectedCaller } from '../../changes/changeTypes';
import { ProgramGraphStore } from '../../store/programGraphStore';
import { AnswererResult, ComputedFact, ResolvedSubject, TextMatchInTests, UnresolvedSite } from '../answererTypes';
import { CallEdgeSubject, resolveSubjects } from '../relations/callEdgeFacts';
import { similarDefinitions } from '../relations/relationsAnswerer';
import { classifyPath } from '../shared/hitClass';
import { grepTerm } from '../shared/workingTreeSearch';

/**
 * The `impact` answerer (Q8, direct only: "what is affected if I change X"; ADR-001, T-024).
 *
 * Its callers come from the one caller lookup the change briefing uses (`changes/impact.ts`
 * `ImpactFinder`, over the shared `graph/directCallers.ts`), so the briefing's "what could break"
 * line and this answer list the same call sites. Subjects resolve as in `relations`. No model, no
 * network. Direct impact only: callers of callers are not followed (pre-registration
 * `eval_data/benchmark_fr/value_impact_T024_prereg.md` section 1.3). The text never says a symbol
 * is safe to change or that nothing depends on it.
 */

export const IMPACT_COMPUTED_LABEL = 'Computed from your code, no model used.';
/** Call sites listed per definition (more are counted, not listed). */
export const MAX_IMPACT_CALLERS = 60;
const MAX_POSSIBLE = 20;
/** Name matches in test files kept in the result (T-025); the answer text lists fewer. */
export const MAX_TEST_MATCHES = 50;
const MAX_TEST_MATCHES_IN_TEXT = 10;
const MAX_MATCH_TEXT = 200;

/**
 * Whole-identifier matches of `name` in test files, from the same bounded `git grep` search the
 * `existence` answerer uses (ledger #148: the index misses most calls made from tests). Sites
 * already listed as callers or possible callers are left out. Heuristic: a match may be an
 * import, a comment or another symbol with the same name.
 */
async function textMatchesInTests(root: string, name: string, listed: Set<string>): Promise<TextMatchInTests> {
    const r = await grepTerm(root, { text: name, variants: [name], match: 'identifier' });
    const inTests = r.hits.filter(h => classifyPath(h.file) === 'test' && !listed.has(`${h.file}:${h.line}`))
        .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
    return {
        name, method: 'git_grep_identifier', precision: 'heuristic',
        matches: inTests.slice(0, MAX_TEST_MATCHES).map(h => ({ file: h.file, line: h.line, text: h.text.trim().slice(0, MAX_MATCH_TEXT) })),
        omitted: Math.max(0, inTests.length - MAX_TEST_MATCHES),
        searchTruncated: r.truncated || !!r.failed,
        filesWithMatches: new Set(inTests.map(h => h.file)).size
    };
}

function describeTestMatches(t: TextMatchInTests): string[] {
    const total = t.matches.length + t.omitted;
    if (total === 0) {
        // The name is not repeated here: next to a file list, the answer gate would read it as a claim
        // that the name occurs in those files.
        return [`No other matches of this name in test files (whole-word text search${t.searchTruncated ? ', stopped early' : ''}).`];
    }
    const out = [`Name matches in test files (text search, not resolved: they may be calls, imports, comments or other things named \`${t.name}\`): ` +
        `${plural(total, 'line')} in ${plural(t.filesWithMatches, 'file')}${t.searchTruncated ? ' (the search stopped early, so there may be more)' : ''}:`,
    ...t.matches.slice(0, MAX_TEST_MATCHES_IN_TEXT).map(m => `- ${at(m.file, m.line)}`)];
    if (total > MAX_TEST_MATCHES_IN_TEXT) {
        out.push(`... and ${total - MAX_TEST_MATCHES_IN_TEXT} more not listed.`);
    }
    return out;
}

export interface ImpactStores {
    workspaceRoot: string;
    graph?: ProgramGraphStore | null;
    indexSnapshot?: string;
}

/** A typed impact question (MCP `get_impact`): the symbol, and optionally the file defining it. */
export interface ImpactQuestion {
    symbol: string;
    file?: string;
}

export interface ImpactAnswer {
    result: AnswererResult;
    text: string;
}

const FILE_TOKEN = /[\w./-]+\.(?:py|pyi|js|jsx|ts|tsx|mjs|cjs)\b/gi;
const CHANGE_VERB = /\b(?:chang(?:e|es|ed|ing)|modif(?:y|ies|ied|ying)|renam(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|delet(?:e|es|ed|ing)|edit(?:s|ed|ing)?|depends?\s+on|of(?!\s+(?:chang|modif|renam|remov|delet|edit)))\s+(?:the\s+)?(?:function\s+|method\s+|class\s+)?`?([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)/gi;
const NOT_SUBJECT = new Set(['it', 'this', 'that', 'the', 'a', 'an', 'code', 'something', 'anything', 'what', 'which', 'function', 'method', 'class', 'file']);

function isCodeShaped(token: string): boolean {
    return token.includes('.') || /_/.test(token) || /[a-z][A-Z]/.test(token) || /^[A-Z][a-z0-9]+[A-Z]/.test(token);
}

/** The subject name and file of an impact question (pre-registration 1.3). */
export function impactSubjectOf(question: string): { name?: string; file?: string } {
    const file = question.match(FILE_TOKEN)?.[0];
    const text = question.replace(FILE_TOKEN, ' ');
    const tick = /`([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)`/.exec(text);
    if (tick) {
        return { name: tick[1], file };
    }
    for (const m of text.matchAll(CHANGE_VERB)) {
        if (!NOT_SUBJECT.has(m[1].toLowerCase()) && !/^chang|^modif|^renam|^remov|^delet/i.test(m[1])) {
            return { name: m[1], file };
        }
    }
    const code = (text.match(/(?<![\w$.-])[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*(?:\(\))?(?![\w$-])/g) ?? []).map(t => t.replace(/\(\)$/, '')).find(isCodeShaped);
    return { name: code, file };
}

function labelOf(node: ProgramGraphNode): string {
    return node.className && node.type !== 'class' ? `${node.className}.${node.symbol}` : (node.symbol ?? node.id);
}

function toSubject(node: ProgramGraphNode): ResolvedSubject {
    return { symbol: labelOf(node), kind: node.type, file: node.filePath, line: node.startLine };
}

function at(file: string, line?: number): string {
    return line ? `${file}:${line}` : file;
}

function plural(n: number, word: string): string {
    return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/**
 * Test files with functions in the call graph. The indexer records only part of the test code (for
 * example no `test_*.py` module and few `*.test.js` callbacks, measured in T-024), so calls made
 * from tests are often missing; every impact answer says so and none is `complete`.
 */
function testFilesInGraph(graph: ProgramGraphStore): number {
    return new Set(graph.getAllNodes().filter(n => (n.type === 'function' || n.type === 'method' || n.type === 'class') && classifyPath(n.filePath) === 'test').map(n => n.filePath)).size;
}

function coverageOf(graph: ProgramGraphStore): AnswererResult['coverage'] {
    const files = new Set(graph.getAllNodes().map(n => n.filePath)).size;
    const builtAt = graph.getBuiltAt();
    const tests = testFilesInGraph(graph);
    return {
        indexedFiles: files, totalFiles: files, scopeCovered: files > 0,
        note: `Direct impact only: what calls these callers is not followed. The call graph covers the ${files} Python, JavaScript and TypeScript files that were indexed${builtAt ? ` (built ${builtAt})` : ''}. ` +
            (tests === 0
                ? 'Test code is not in the call graph, so calls made from tests are not listed. '
                : `Test code is only partly in the call graph (functions from ${tests} test file${tests === 1 ? '' : 's'}), so calls made from tests are often not listed. `) +
            'Also not covered: other languages (for example shell scripts), git-ignored and unindexed files, and calls made dynamically, through callbacks or by name in strings.'
    };
}

interface SubjectImpact {
    subject: CallEdgeSubject;
    callers: AffectedCaller[];
    more: number;
    possible: PossibleCaller[];
    importers: Array<{ file: string; line: number }>;
}

function subjectUnit(node: ProgramGraphNode): ImpactSubject {
    return {
        name: labelOf(node), shortName: node.symbol ?? '', owner: node.className,
        kind: node.type === 'class' ? 'class' : node.type === 'method' ? 'method' : 'function',
        startLine: node.startLine ?? 1, endLine: node.endLine ?? node.startLine ?? 1
    };
}

function callerLine(c: AffectedCaller): string {
    return `- ${at(c.file, c.line)}, in \`${c.symbol}\` [${c.precision === 'precise' ? 'precise' : 'heuristic: matched by name'}]`;
}

function describe(impact: SubjectImpact, heading: boolean): string[] {
    const node = impact.subject.node;
    const label = impact.subject.label;
    const product = impact.callers.filter(c => classifyPath(c.file) !== 'test');
    const tests = impact.callers.filter(c => classifyPath(c.file) === 'test');
    const out: string[] = [];
    if (heading) {
        out.push(`**\`${label}\`** (${at(node.filePath, node.startLine)}):`);
    }
    if (impact.callers.length === 0) {
        out.push(`No direct callers found in the indexed code for \`${label}\` (${at(node.filePath, node.startLine)}). It may still be reached in ways the call graph does not record: callbacks, dynamic calls, names in strings, other languages, or code outside the index (see Coverage).`);
    } else {
        if (product.length > 0) {
            out.push('Direct callers in product code:', ...product.map(callerLine));
        }
        if (tests.length > 0) {
            out.push('Direct callers in tests:', ...tests.map(callerLine));
        }
        if (impact.more > 0) {
            out.push(`... and ${plural(impact.more, 'more call site')} not listed.`);
        }
    }
    if (impact.possible.length > 0) {
        out.push(`May call it (the receiver's type is unknown, so these may call a different \`${node.symbol}\`):`,
            ...impact.possible.slice(0, MAX_POSSIBLE).map(p => `- ${at(p.file, p.line)}, in \`${p.symbol}\`: \`${p.callee}\``));
        if (impact.possible.length > MAX_POSSIBLE) {
            out.push(`... and ${impact.possible.length - MAX_POSSIBLE} more not listed.`);
        }
    }
    if (impact.importers.length > 0) {
        out.push(`Files that import ${node.filePath} (they may use other parts of it): ${impact.importers.map(i => at(i.file, i.line)).join(', ')}.`);
    }
    return out;
}

function opening(impacts: SubjectImpact[]): string {
    const i = impacts[0];
    const label = i.subject.label;
    const node = i.subject.node;
    const total = i.callers.length + i.more;
    if (total === 0) {
        return `No direct callers of \`${label}\` (${at(node.filePath, node.startLine)}) were found in the indexed code${i.possible.length ? `, and ${plural(i.possible.length, 'call site')} that may call it` : ''}. Calls from tests are often not recorded (see Coverage). This is direct impact only.`;
    }
    const tests = i.callers.filter(c => classifyPath(c.file) === 'test').length;
    const files = new Set(i.callers.map(c => c.file)).size;
    return `Changing \`${label}\` (${at(node.filePath, node.startLine)}) directly affects ${plural(total, 'call site')} in ${plural(files, 'file')} that the call graph records` +
        `${tests ? ` (${tests} of them in tests)` : ''}${i.possible.length ? `, plus ${plural(i.possible.length, 'call site')} that may call it` : ''}. ` +
        'Calls from tests are often not recorded (see Coverage). This is direct impact only: what calls those callers is not followed.';
}

/** Answers a Q8 question, or a typed one (`get_impact`). */
export async function answerImpact(question: string, stores: ImpactStores, typed?: ImpactQuestion): Promise<ImpactAnswer> {
    const t0 = Date.now();
    const result: AnswererResult = {
        schemaVersion: 1, answerer: 'impact', status: 'not_applicable', subject: null, subjects: [], candidates: [], facts: [], unresolved: [],
        coverage: { indexedFiles: 0, totalFiles: 0, scopeCovered: false }, indexSnapshot: stores.indexSnapshot ?? '', timingMs: 0
    };
    const done = (text: string): ImpactAnswer => {
        result.timingMs = Date.now() - t0;
        return { result, text };
    };
    const subjectText = typed ? { name: typed.symbol.trim() || undefined, file: typed.file?.trim() || undefined } : impactSubjectOf(question);
    if (!subjectText.name) {
        return done('');
    }
    const graph = stores.graph;
    if (!graph || !graph.isLoaded() || graph.getAllNodes().length === 0) {
        result.status = 'not_indexed';
        result.abstention = { kind: 'not_indexed_yet', reasons: ['no call graph is loaded for this workspace'] };
        result.coverage = { indexedFiles: 0, totalFiles: 0, scopeCovered: false, note: 'No call graph is loaded: index this folder with RepoGuide first.' };
        return done([IMPACT_COMPUTED_LABEL, 'RepoGuide has no call graph for this folder yet, so it cannot say what a change affects. Index the folder first.'].join('\n'));
    }
    result.coverage = coverageOf(graph);
    const coverageLine = `Coverage: ${result.coverage.note}${result.indexSnapshot ? ` Index: ${result.indexSnapshot}.` : ''}`;

    // Subjects resolve as relations resolves them (ledger #92: defined symbols, never raw words).
    const canonical = `What calls ${subjectText.name}${subjectText.file ? ` in ${subjectText.file}` : ''}?`;
    const resolution = resolveSubjects(canonical, graph);
    if (resolution.subjects.length === 0) {
        const names = resolution.notFound.length ? resolution.notFound : [subjectText.name];
        if (!typed && resolution.notFound.length === 0 && !isCodeShaped(subjectText.name)) {
            return done(''); // a plain word, not a code name: the open path answers it
        }
        const defs = graph.getAllNodes().filter(n => (n.type === 'function' || n.type === 'method' || n.type === 'class') && n.symbol);
        result.candidates = similarDefinitions(names[0], defs);
        result.status = 'not_found';
        result.abstention = { kind: 'not_in_code', reasons: [`no indexed function, method or class named ${names[0]}`] };
        const lines = [IMPACT_COMPUTED_LABEL,
            `No function, method or class named \`${names[0]}\` is defined in the ${result.coverage.indexedFiles} indexed files, so what a change to it affects cannot be listed. ` +
            'Files the index does not cover, such as shell scripts or other languages, were not searched; it may be defined there.'];
        if (result.candidates.length) {
            lines.push(`Similar names that are defined (not answered about): ${result.candidates.map(c => `${c.symbol} (${at(c.file, c.line)})`).join(', ')}.`);
        }
        lines.push('', coverageLine);
        return done(lines.join('\n'));
    }

    const finder = new ImpactFinder(stores.workspaceRoot, new Map(), graph);
    await finder.init();
    const impacts: SubjectImpact[] = [];
    for (const subject of resolution.subjects) {
        const unit = subjectUnit(subject.node);
        const found = await finder.callersOf(unit, subject.node.filePath, MAX_IMPACT_CALLERS);
        const listed = new Set(found.callers.map(c => `${c.file}:${c.line}`));
        const possible = finder.possibleCallersOf(unit, subject.node.filePath).filter(p => !listed.has(`${p.file}:${p.line}`));
        const importers = await finder.importersOf(subject.node.filePath);
        impacts.push({ subject, callers: found.callers, more: found.more, possible, importers });
    }

    for (const i of impacts) {
        const label = i.subject.label;
        result.facts.push(...i.callers.map((c): ComputedFact => ({
            kind: 'impact', symbol: `${c.symbol} -> ${label}`, file: c.file, line: c.line, basis: 'graph:direct_caller', precision: c.precision,
            sourceId: `graph:${c.file}:${c.line}`, direction: 'caller', subject: label
        })));
        result.facts.push(...i.importers.map((m): ComputedFact => ({
            kind: 'import', symbol: `${m.file} imports ${i.subject.node.filePath}`, file: m.file, line: m.line, basis: 'graph:import', precision: 'precise',
            sourceId: `graph:${m.file}:${m.line}`, subject: label
        })));
        result.unresolved.push(...i.possible.map((p): UnresolvedSite => ({
            inSymbol: p.symbol, callee: p.callee, file: p.file, line: p.line, reason: 'receiver type unknown', direction: 'caller', subject: label
        })));
    }
    result.subjects = impacts.map(i => toSubject(i.subject.node));
    const omittedCallers = impacts.reduce((n, i) => n + i.more, 0);
    const omittedPossible = impacts.reduce((n, i) => n + Math.max(0, i.possible.length - MAX_POSSIBLE), 0);
    if (omittedCallers > 0 || omittedPossible > 0) {
        result.omitted = { ...(omittedCallers ? { callers: omittedCallers } : {}), ...(omittedPossible ? { possible_callers_in_text: omittedPossible } : {}) };
    }
    // T-025 (#148): test references by text, in their own field, never mixed into the callers.
    const listedSites = new Set([...impacts.flatMap(i => i.callers), ...impacts.flatMap(i => i.possible)].map(c => `${c.file}:${c.line}`));
    const shortName = impacts[0].subject.node.symbol ?? impacts[0].subject.label.split('.').pop() as string;
    result.textMatchInTests = await textMatchesInTests(stores.workspaceRoot, shortName, listedSites);
    const lines: string[] = [IMPACT_COMPUTED_LABEL];
    if (resolution.ambiguous.size > 0) {
        const name = [...resolution.ambiguous.keys()][0];
        const last = name.split('.').pop() as string;
        result.status = 'ambiguous_subject';
        result.candidates = graph.getAllNodes().filter(n => n.symbol === last && (n.type === 'function' || n.type === 'method' || n.type === 'class'))
            .sort((a, b) => a.filePath.localeCompare(b.filePath) || (a.startLine ?? 0) - (b.startLine ?? 0)).map(toSubject);
        const total = Math.max(result.candidates.length, impacts.length);
        lines.push(`\`${name}\` is defined ${total} times, and the question does not say which; the direct callers of each one are listed separately below${total > impacts.length ? ` (the first ${impacts.length}; the others are named at the end)` : ''}. This is direct impact only: what calls those callers is not followed.`);
        for (const i of impacts) {
            lines.push('', ...describe(i, true));
        }
        const shown = new Set(result.subjects.map(s => `${s.file}:${s.line}`));
        const rest = result.candidates.filter(c => !shown.has(`${c.file}:${c.line}`));
        if (rest.length) {
            lines.push('', `Other definitions of this name, not listed above: ${rest.map(c => `${c.symbol} (${at(c.file, c.line)})`).join(', ')}.`);
        }
    } else {
        result.subject = result.subjects[0];
        const i = impacts[0];
        // `complete` would claim every direct caller is listed; with test code only partly in the
        // call graph that is never known, so an impact answer is `partial` (T-024 deviation D1).
        result.status = 'partial';
        lines.push(opening(impacts), '');
        for (const each of impacts) {
            lines.push(...describe(each, impacts.length > 1));
        }
    }
    lines.push('', ...describeTestMatches(result.textMatchInTests));
    if (finder.notes.size > 0) {
        lines.push('', `Notes: ${[...finder.notes].join('; ')}.`);
    }
    lines.push('', coverageLine);
    return done(lines.join('\n'));
}

/** The canonical text of a typed impact question (MCP `get_impact`). */
export function impactQuestionText(q: ImpactQuestion): string {
    return `What is directly affected if I change ${q.symbol}${q.file ? ` in ${q.file}` : ''}?`;
}
