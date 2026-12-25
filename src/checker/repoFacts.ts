import * as path from 'path';
import { DefinitionSource, IndexedDefinition } from '../answerers/locate/definitions';
import { definitionPattern } from '../answerers/locate/locateAnswerer';
import { classifyPath, commentRegions, inRegions, lineStarts } from '../answerers/shared/hitClass';
import { grepTerm, listWorkingTreeFiles, matchPositions, readRepoFile, SearchTerm } from '../answerers/shared/workingTreeSearch';
import { parseImportBindings } from '../graph/callTargetRules';
import { CallerPrecision, edgeBasis, edgeLine, isParsedCallEdge, precisionOf } from '../graph/directCallers';
import { resolveImportToFiles } from '../graph/importResolver';
import { ProgramGraphEdge, ProgramGraphNode, ProgramGraphUnresolvedCall } from '../graph/programGraphTypes';

/**
 * The facts the claim checkers compare a claim with (T-026). Nothing is extracted here: definitions
 * come from the index (`definitionsFrom`), calls from the program graph, text from the working-tree
 * search the `locate` and `existence` answerers use, and imports from the import resolver the graph
 * builder uses. What this module adds is the caution a checker needs: every index fact is compared
 * with the file as it is now, and "nothing else" is only said when the text search agrees.
 */

/** The subset of ProgramGraphStore the checker reads. */
export interface CheckerGraph {
    getAllNodes(): ProgramGraphNode[];
    getNode(id: string): ProgramGraphNode | undefined;
    getInboundEdges(id: string): ProgramGraphEdge[];
    getOutboundEdges(id: string): ProgramGraphEdge[];
    getUnresolvedCalls(): ProgramGraphUnresolvedCall[];
}

export interface ParsedName {
    raw: string;
    /** The bare name. */
    name: string;
    /** The segment before it (`Class`, a module, `self`), if any. */
    qualifier?: string;
}

export interface VerifiedDefinition extends IndexedDefinition {
    /** The line holding the `def` / `class` / `function` keyword or the assignment (not a decorator). */
    keywordLine: number;
    /** The program-graph node, for functions, methods and classes. */
    nodeId?: string;
}

export interface Occurrence {
    file: string;
    line: number;
    column: number;
    text: string;
}

export interface ImportStatement {
    line: number;
    endLine: number;
    text: string;
    specifier: string;
    /** Repo files it resolves to; empty for a package outside the repository or an unmapped path. */
    targets: string[];
    /** Local names it binds. */
    bound: string[];
}

export interface CallSite {
    line: number;
    callee: ProgramGraphNode;
    precision: CallerPrecision;
    basis: string;
}

export interface CallerSite {
    file: string;
    line: number;
    precision: CallerPrecision;
    basis: string;
}

export type NameLookup =
    | { kind: 'one'; def: VerifiedDefinition }
    | { kind: 'many'; defs: Array<{ label: string; file: string; line: number }> }
    | { kind: 'none'; verdict: 'not_found' | 'not_indexed' | 'cannot_determine'; reason: string };

const NAME_RE = /^[A-Za-z_$][\w$]*$/;
const CALLABLE = new Set(['function', 'method', 'class']);
const FUNCTIONS = new Set(['function', 'method']);
const DECLARATION_FILE = /\.d\.[cm]?ts$/;
const JS_EXT = /\.(?:[cm]?[jt]sx?)$/;
const MAX_HEADER_LINES = 60;

export function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Reads a name as a claim writes it: `Class.method`, `X.prototype.m`, `Class#m`, `f()`. Null when it is not a code name. */
export function parseName(raw: string): ParsedName | null {
    const text = raw.trim().replace(/\(\s*\)$/, '').replace(/\.prototype\./g, '.').replace(/#|::/g, '.').replace(/^(?:module\.)?exports\./, '');
    const segments = text.split('.');
    if (segments.length === 0 || !segments.every(s => NAME_RE.test(s))) {
        return null;
    }
    return { raw, name: segments[segments.length - 1], ...(segments.length > 1 ? { qualifier: segments[segments.length - 2] } : {}) };
}

export function fileStem(file: string): string {
    return path.posix.basename(file).replace(/\.[^.]+$/, '');
}

/** Product code as the claims are about it: not tests, docs, examples or vendored files. */
export function isProductFile(file: string): boolean {
    return classifyPath(file) === 'code';
}

/** Product code that can hold a call or be called: a type declaration (`index.d.ts`) has no bodies. */
export function isRunnableFile(file: string): boolean {
    return isProductFile(file) && !DECLARATION_FILE.test(file);
}

/** A line that defines `name` as something callable or as a declared variable (stricter than `definitionPattern`). */
function strictDefinition(name: string, file: string): RegExp {
    const n = escapeRegExp(name);
    if (/\.pyi?$/.test(file)) {
        return new RegExp(`^\\s*(?:async\\s+)?(?:def|class)\\s+${n}(?![\\w$])|^\\s*${n}\\s*(?::[^=]+)?=\\s*lambda\\b`);
    }
    return new RegExp([
        `\\b(?:class|function\\s*\\*?|const|let|var|interface|type|enum)\\s+${n}(?![\\w$])`,
        `(?<![\\w$])${n}\\s*[:=]\\s*(?:async\\s*)?(?:function\\b|class\\b|\\([^()]*\\)\\s*=>|[\\w$]+\\s*=>)`,
        `^\\s*(?:(?:static|async|get|set|public|private|protected|readonly|override)\\s+|\\*\\s*)*#?${n}\\s*\\([^;]*\\)\\s*(?::[^{]+)?\\{\\s*(?:\\}|$)`
    ].join('|'));
}

function isImportedName(line: string, name: string): boolean {
    return new RegExp(`\\b(?:const|let|var)\\s+${escapeRegExp(name)}\\s*=\\s*(?:await\\s+)?(?:require|import)\\s*\\(`).test(line);
}

interface FileText {
    text: string;
    lines: string[];
    starts: number[];
    comments: Array<[number, number]>;
}

export class RepoFacts {
    private readonly texts = new Map<string, FileText | null>();
    private readonly occurrences = new Map<string, Promise<{ code: Occurrence[]; total: number; files: Set<string>; complete: boolean; failed: boolean }>>();
    private readonly imports = new Map<string, ImportStatement[]>();
    private readonly nodesByPlace = new Map<string, string>();
    private readonly nodesByFile = new Map<string, ProgramGraphNode[]>();
    private readonly indexed = new Set<string>();
    private readonly unresolvedByFile = new Map<string, ProgramGraphUnresolvedCall[]>();
    private tree: Promise<Set<string>> | undefined;

    constructor(readonly root: string, private readonly definitions: DefinitionSource, private readonly graph: CheckerGraph | null) {
        for (const n of graph?.getAllNodes() ?? []) {
            this.indexed.add(n.filePath);
            if (CALLABLE.has(n.type) && n.symbol) {
                this.nodesByPlace.set(`${n.filePath}:${n.startLine ?? 1}:${n.symbol}`, n.id);
                this.nodesByFile.set(n.filePath, [...(this.nodesByFile.get(n.filePath) ?? []), n]);
            }
        }
        for (const u of graph?.getUnresolvedCalls() ?? []) {
            this.unresolvedByFile.set(u.filePath, [...(this.unresolvedByFile.get(u.filePath) ?? []), u]);
        }
    }

    // --- files -------------------------------------------------------------------------------

    files(): Promise<Set<string>> {
        this.tree ??= listWorkingTreeFiles(this.root).then(t => new Set(t.files));
        return this.tree;
    }

    isIndexed(file: string): boolean {
        return this.indexed.has(file);
    }

    text(file: string): FileText | null {
        let t = this.texts.get(file);
        if (t === undefined) {
            const text = readRepoFile(this.root, file);
            t = text === undefined ? null : { text, lines: text.split(/\r?\n/), starts: lineStarts(text), comments: commentRegions(text, file) };
            this.texts.set(file, t);
        }
        return t;
    }

    line(file: string, line: number): string {
        return this.text(file)?.lines[line - 1] ?? '';
    }

    /** Lines `from`..`to` (1-based, inclusive). */
    slice(file: string, from: number, to: number): string {
        return (this.text(file)?.lines ?? []).slice(from - 1, to).join('\n');
    }

    /** A path as a claim writes it: exact, or the one file it is the tail of (the rule `fileMatches` uses for questions). */
    async resolveFile(claimed: string): Promise<{ kind: 'one'; file: string } | { kind: 'many'; files: string[] } | { kind: 'none' }> {
        const token = claimed.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
        const files = await this.files();
        if (files.has(token)) {
            return { kind: 'one', file: token };
        }
        const tail = token ? [...files].filter(f => f.endsWith(`/${token}`)) : [];
        return tail.length === 1 ? { kind: 'one', file: tail[0] } : tail.length > 1 ? { kind: 'many', files: tail.sort() } : { kind: 'none' };
    }

    // --- text --------------------------------------------------------------------------------

    /** Every whole-identifier occurrence of `name` in product code outside comments (type declarations included). */
    occurrencesOf(name: string): Promise<{ code: Occurrence[]; total: number; files: Set<string>; complete: boolean; failed: boolean }> {
        let p = this.occurrences.get(name);
        if (!p) {
            p = (async () => {
                const term: SearchTerm = { text: name, variants: [name], match: 'identifier' };
                const r = await grepTerm(this.root, term);
                const code: Occurrence[] = [];
                const perFile = new Map<string, number>();
                for (const h of r.hits) {
                    perFile.set(h.file, (perFile.get(h.file) ?? 0) + 1);
                    if (classifyPath(h.file) !== 'code') {
                        continue;
                    }
                    const t = this.text(h.file);
                    for (const column of matchPositions(h.text, term)) {
                        if (!t || !inRegions(t.comments, (t.starts[h.line - 1] ?? 0) + column)) {
                            code.push({ file: h.file, line: h.line, column, text: h.text });
                        }
                    }
                }
                // git stops at 50 matching lines per file (`grepTerm`): such a file may hold more.
                const cut = [...perFile.values()].some(n => n >= 50);
                return { code, total: r.hits.length, files: new Set(r.hits.map(h => h.file)), complete: !r.truncated && !r.failed && !cut, failed: !!r.failed };
            })();
            this.occurrences.set(name, p);
        }
        return p;
    }

    /** Definition-like lines of `name` in one file, by the wide pattern `locate` uses. */
    definitionLikeLines(file: string, name: string): number[] {
        const re = definitionPattern(name);
        const attribute = new RegExp(`\\.${escapeRegExp(name)}\\s*=(?!=)`);
        return (this.text(file)?.lines ?? []).flatMap((l, i) => (re.test(l) || attribute.test(l) ? [i + 1] : []));
    }

    // --- definitions -------------------------------------------------------------------------

    /**
     * The index's definitions of a name, each compared with the file now: the definition line must
     * still define the name. An import (`const x = require(…)`) is not a definition.
     */
    definitionsOf(name: string): { verified: VerifiedDefinition[]; stale: IndexedDefinition[] } {
        const verified: VerifiedDefinition[] = [];
        const stale: IndexedDefinition[] = [];
        for (const d of this.definitions.named(name)) {
            const keywordLine = this.keywordLine(d);
            if (keywordLine === undefined) {
                // The symbol table also lists `self.x = …` as a constant `x`: an attribute, neither a definition nor stale.
                const line = this.line(d.file, d.line);
                const attribute = !CALLABLE.has(d.kind) && new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])`).test(line);
                if (!attribute && !isImportedName(line, name)) {
                    stale.push(d);
                }
                continue;
            }
            const nodeId = this.nodesByPlace.get(`${d.file}:${d.line}:${d.symbol}`);
            verified.push({ ...d, keywordLine, ...(nodeId ? { nodeId } : {}) });
        }
        return { verified, stale };
    }

    private keywordLine(d: IndexedDefinition): number | undefined {
        const lines = this.text(d.file)?.lines;
        if (!lines) {
            return undefined;
        }
        const n = escapeRegExp(d.symbol);
        const python = /\.pyi?$/.test(d.file);
        const res = CALLABLE.has(d.kind)
            ? python
                ? [new RegExp(`^\\s*(?:async\\s+)?(?:def|class)\\s+${n}(?![\\w$])`)]
                : [strictDefinition(d.symbol, d.file), new RegExp(`^\\s*(?:(?:static|async|get|set)\\s+|\\*\\s*)*#?${n}\\s*\\(`), new RegExp(`\\.${n}\\s*=\\s*(?:async\\s*)?(?:function|\\(|[\\w$]+\\s*=>)`)]
            : python
                ? [new RegExp(`^\\s*${n}\\s*(?::[^=]+)?=(?!=)`)]
                : [new RegExp(`\\b(?:const|let|var|interface|type|enum)\\s+${n}(?![\\w$])`)];
        const last = Math.min(d.endLine ?? d.line, d.line + MAX_HEADER_LINES, lines.length);
        for (let i = d.line; i <= last; i++) {
            const l = lines[i - 1];
            if (res.some(re => re.test(l))) {
                return isImportedName(l, d.symbol) ? undefined : i;
            }
            // Only decorators, comments and blank lines may come before the definition line.
            if (!python && l.trim() && !/^\s*(?:@|\/\/|\/\*|\*)/.test(l)) {
                return undefined;
            }
        }
        return undefined;
    }

    matchesQualifier(d: IndexedDefinition, qualifier: string): boolean {
        if (d.className) {
            return d.className === qualifier;
        }
        const dir = d.file.split('/').slice(0, -1);
        return fileStem(d.file) === qualifier || dir[dir.length - 1] === qualifier;
    }

    /**
     * The one function, method or class a claim's name means, or why it does not name one.
     * `selfClass` reads `self.x` / `this.x` as a method of the other side's class.
     */
    async resolveCallable(parsed: ParsedName, options: { file?: string; selfClass?: string } = {}): Promise<NameLookup> {
        const { name } = parsed;
        const isSelf = parsed.qualifier === 'self' || parsed.qualifier === 'this' || parsed.qualifier === 'cls';
        const qualifier = isSelf ? options.selfClass : parsed.qualifier;
        const { verified, stale } = this.definitionsOf(name);
        let defs = verified.filter(d => CALLABLE.has(d.kind) && isRunnableFile(d.file));
        const anyProduct = defs.length > 0;
        if (qualifier) {
            defs = defs.filter(d => this.matchesQualifier(d, qualifier));
        }
        if (options.file) {
            defs = defs.filter(d => d.file === options.file);
        }
        if (defs.length === 0) {
            if (stale.length > 0) {
                return { kind: 'none', verdict: 'cannot_determine', reason: `the index's definition of \`${name}\` no longer matches the file (${stale[0].file}:${stale[0].line}); the index may be out of date` };
            }
            if (anyProduct) {
                return { kind: 'none', verdict: 'cannot_determine', reason: `\`${name}\` is defined in the code, but not ${qualifier ? `directly on \`${qualifier}\`` : ''}${qualifier && options.file ? ' or not ' : ''}${options.file ? `in ${options.file}` : ''}, so the claim does not name one definition` };
            }
            return this.unknownName(name);
        }
        if (defs.length > 1) {
            return { kind: 'many', defs: defs.map(d => ({ label: d.label, file: d.file, line: d.keywordLine })) };
        }
        if (!qualifier) {
            // A second definition the index does not hold (a nested function, a variable) makes a bare name ambiguous.
            const { code } = await this.occurrencesOf(name);
            const extra = code.filter(o => (!options.file || o.file === options.file) && isRunnableFile(o.file)
                && !(o.file === defs[0].file && o.line >= defs[0].line && o.line <= defs[0].keywordLine)
                && strictDefinition(name, o.file).test(o.text) && !isImportedName(o.text, name));
            if (extra.length > 0) {
                return { kind: 'many', defs: [defs[0], ...extra].map(d => ({ label: name, file: d.file, line: 'keywordLine' in d ? d.keywordLine : d.line })) };
            }
        }
        return { kind: 'one', def: defs[0] };
    }

    /** Lines of type-declaration files that declare `name`; the index holds only some of them. */
    async declarationsOf(name: string): Promise<Array<{ file: string; line: number }>> {
        const re = new RegExp(`\\b(?:class|function|interface|type|enum|const|let|var)\\s+${escapeRegExp(name)}(?![\\w$])`);
        return (await this.occurrencesOf(name)).code.filter(o => DECLARATION_FILE.test(o.file) && re.test(o.text)).map(o => ({ file: o.file, line: o.line }));
    }

    /** `'delete'` as a string in product code: a method of that name may be generated (`X.prototype[name] = …`, `setattr`). */
    async quotedAt(name: string): Promise<{ file: string; line: number } | undefined> {
        return (await this.occurrencesOf(name)).code.find(o => isRunnableFile(o.file) && /['"`]/.test(o.text[o.column - 1] ?? '') && o.text[o.column + name.length] === o.text[o.column - 1]);
    }

    /** Why a name has no usable definition: nowhere in the files, only in files the index does not cover, or only as text. */
    async unknownName(name: string): Promise<Extract<NameLookup, { kind: 'none' }>> {
        const o = await this.occurrencesOf(name);
        if (o.failed) {
            return { kind: 'none', verdict: 'cannot_determine', reason: 'the text search of the working tree could not run' };
        }
        if (o.total === 0) {
            return { kind: 'none', verdict: 'not_found', reason: `\`${name}\` is in neither the index nor the text of the working tree. This is the result of a search, not proof of absence` };
        }
        const plural = o.total === 1 ? 'line' : 'lines';
        if ([...o.files].every(f => !this.indexed.has(f))) {
            return { kind: 'none', verdict: 'not_indexed', reason: `\`${name}\` occurs only in files the index does not cover: ${o.total} matching ${plural} in ${o.files.size} file(s)` };
        }
        return { kind: 'none', verdict: 'cannot_determine', reason: `\`${name}\` occurs in the text (${o.total} matching ${plural}), but the index holds no product-code definition of it: it may be defined outside this repository, inside another function, or as an attribute` };
    }

    // --- calls -------------------------------------------------------------------------------

    /** Graph units inside a definition's lines, itself included (nested functions belong to the enclosing one). */
    private unitsWithin(def: VerifiedDefinition): string[] {
        const end = def.endLine ?? def.line;
        const ids = (this.nodesByFile.get(def.file) ?? []).filter(n => (n.startLine ?? 0) >= def.line && (n.endLine ?? 0) <= end).map(n => n.id);
        return def.nodeId && !ids.includes(def.nodeId) ? [def.nodeId, ...ids] : ids;
    }

    /** Resolved calls written in a definition's body, one per line and callee. */
    callsFrom(def: VerifiedDefinition): CallSite[] {
        const sites = new Map<string, CallSite>();
        for (const id of this.unitsWithin(def)) {
            for (const edge of (this.graph?.getOutboundEdges(id) ?? []).filter(isParsedCallEdge)) {
                const callee = this.graph?.getNode(edge.to);
                const line = edgeLine(edge);
                if (!callee || line === undefined || !CALLABLE.has(callee.type)) {
                    continue;
                }
                const { precision, basis } = this.judgeEdge(edge, def.file, line, callee, def);
                const key = `${line}|${callee.id}`;
                if (!sites.has(key) || precision === 'precise') {
                    sites.set(key, { line, callee, precision, basis });
                }
            }
        }
        return [...sites.values()].sort((a, b) => a.line - b.line);
    }

    unresolvedFrom(def: VerifiedDefinition): ProgramGraphUnresolvedCall[] {
        return (this.unresolvedByFile.get(def.file) ?? []).filter(u => u.line >= def.line && u.line <= (def.endLine ?? def.line));
    }

    /** Product-code call sites that resolve to a definition, one per file and line. */
    callersOf(def: VerifiedDefinition): CallerSite[] {
        const sites = new Map<string, CallerSite>();
        for (const edge of (def.nodeId ? this.graph?.getInboundEdges(def.nodeId) ?? [] : []).filter(isParsedCallEdge)) {
            const from = this.graph?.getNode(edge.from);
            const line = edgeLine(edge);
            if (!from || line === undefined || !isRunnableFile(from.filePath)) {
                continue;
            }
            const callee = this.graph?.getNode(edge.to) as ProgramGraphNode;
            const { precision, basis } = this.judgeEdge(edge, from.filePath, line, callee, this.enclosing(from.filePath, line).inner);
            const key = `${from.filePath}:${line}`;
            if (!sites.has(key) || precision === 'precise') {
                sites.set(key, { file: from.filePath, line, precision, basis });
            }
        }
        return [...sites.values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
    }

    /** The innermost and outermost function or method holding a line; none for module-level code. */
    enclosing(file: string, line: number): { inner?: ProgramGraphNode; outer?: ProgramGraphNode } {
        const holding = (this.nodesByFile.get(file) ?? []).filter(n => FUNCTIONS.has(n.type) && (n.startLine ?? 0) <= line && (n.endLine ?? 0) >= line)
            .sort((a, b) => ((a.endLine ?? 0) - (a.startLine ?? 0)) - ((b.endLine ?? 0) - (b.startLine ?? 0)));
        return holding.length ? { inner: holding[0], outer: holding[holding.length - 1] } : {};
    }

    /**
     * `precise` only when the call is resolved through `self`/`this`, the same file or an import, and
     * the line still holds the callee's name. A graph edge matched by name alone is raised to an
     * import basis when the calling file has an import statement that binds the called name (or the
     * object it is called on) from the callee's own file. A local variable or parameter of the same
     * name hides the definition, so such a call is only heuristic.
     */
    private judgeEdge(edge: ProgramGraphEdge, file: string, line: number, callee: ProgramGraphNode, within?: { startLine?: number; line?: number; endLine?: number }): { precision: CallerPrecision; basis: string } {
        const basis = edgeBasis(edge) || 'unknown';
        const name = callee.symbol ?? '';
        const text = this.line(file, line);
        const at = this.text(file);
        const term: SearchTerm = { text: name, variants: [name], match: 'identifier' };
        const live = matchPositions(text, term).filter(c => !at || !inRegions(at.comments, (at.starts[line - 1] ?? 0) + c));
        if (live.length === 0) {
            return { precision: 'heuristic', basis: `${basis}, line changed since indexing` };
        }
        const receivers = live.map(c => /([A-Za-z_$][\w$]*)\s*(?:\?\.|\.)\s*$/.exec(text.slice(0, c))?.[1]);
        const bare = receivers.some((r, i) => r === undefined && !/\.\s*$/.test(text.slice(0, live[i])));
        const hidden = (local: string) => {
            const from = within?.startLine ?? within?.line;
            return from !== undefined && this.isLocalName(file, from, within?.endLine ?? from, local);
        };
        if (precisionOf(edge) === 'precise') {
            return bare && basis !== 'self_method' && hidden(name) ? { precision: 'heuristic', basis: 'local name hides the definition' } : { precision: 'precise', basis };
        }
        const boundFromCallee = (local: string) => !hidden(local) && this.importsOf(file).some(i => i.bound.includes(local) && i.targets.includes(callee.filePath));
        if (callee.type !== 'method' && bare && boundFromCallee(name)) {
            return { precision: 'precise', basis: 'import' };
        }
        for (const r of receivers) {
            if (!r || r === 'self' || r === 'this') {
                continue;
            }
            if (callee.type === 'method' ? r === callee.className && (boundFromCallee(r) || (callee.filePath === file && !hidden(r))) : boundFromCallee(r)) {
                return { precision: 'precise', basis: callee.filePath === file ? 'same_file' : 'import' };
            }
        }
        return { precision: 'heuristic', basis };
    }

    /** `name` is a parameter of, or is assigned inside, the function at lines `from`..`to`. */
    private isLocalName(file: string, from: number, to: number, name: string): boolean {
        const body = this.slice(file, from, to);
        const n = escapeRegExp(name);
        const open = body.indexOf('(');
        let end = open;
        for (let depth = 0; open >= 0 && end < body.length; end++) {
            if (body[end] === '(') {
                depth++;
            } else if (body[end] === ')' && --depth === 0) {
                break;
            }
        }
        if (open >= 0 && new RegExp(`(?:^|[,{(\\s*])${n}\\s*(?:[,=:}\\n]|$)`).test(body.slice(open + 1, end))) {
            return true;
        }
        return new RegExp([
            `\\b(?:const|let|var)\\s+(?:\\{[^}]*)?(?<![\\w$.])${n}(?![\\w$])`, `^[ \\t]*${n}[ \\t]*=(?!=)`,
            `\\bfor\\s+(?:\\w+\\s*,\\s*)?${n}\\s+in\\b`, `\\bas\\s+${n}\\s*:`
        ].join('|'), 'm').test(body.split('\n').slice(1).join('\n'));
    }

    // --- imports -----------------------------------------------------------------------------

    /** Import, `require` and `export … from` statements of a file, each resolved as the graph builder resolves them. */
    importsOf(file: string): ImportStatement[] {
        const cached = this.imports.get(file);
        if (cached) {
            return cached;
        }
        const out: ImportStatement[] = [];
        const t = this.text(file);
        if (t) {
            const python = /\.pyi?$/.test(file);
            const re = python
                ? /^[ \t]*(?:from[ \t]+[.\w]+[ \t]+import[ \t]+(?:\([^)]*\)|(?:[^\n\\]|\\\r?\n)*)|import[ \t]+[^\n#]+)/gm
                : /^[ \t]*(?:import|export)\b(?:[^;'"`()=]*?\bfrom)?\s*['"][^'"\n]+['"]|(?:(?:const|let|var)\s+(?:[\w$]+|\{[^}]*\})\s*=\s*)?\b(?:require|import)\s*\(\s*['"][^'"\n]+['"]\s*\)/gm;
            for (const m of t.text.matchAll(re)) {
                const lead = /^\s*/.exec(m[0])?.[0].length ?? 0;
                const offset = m.index + lead;
                if (inRegions(t.comments, offset)) {
                    continue;
                }
                const text = m[0].trim();
                const line = t.text.slice(0, offset).split('\n').length;
                const place = { line, endLine: line + text.split('\n').length - 1, text };
                if (python) {
                    const flat = text.replace(/#[^\n]*/g, '').replace(/\\\r?\n/g, ' ').replace(/\s+/g, ' ');
                    for (const b of parseImportBindings(flat)) {
                        out.push({ ...place, specifier: b.specifier, targets: resolveImportToFiles(b.statement, file, f => this.exists(f)), bound: b.names });
                    }
                } else {
                    const specifier = /['"]([^'"\n]+)['"]\s*\)?$/.exec(text)?.[1] ?? '';
                    out.push({ ...place, specifier, targets: this.resolveSpecifier(specifier, file), bound: /^export\b/.test(text) ? [] : parseImportBindings(text).flatMap(b => b.names) });
                }
            }
        }
        this.imports.set(file, out);
        return out;
    }

    private exists(file: string): boolean {
        return this.text(file) !== null;
    }

    /** A JS/TS path specifier: the exact file when it names one (`./utils.js`), else the graph builder's candidates. */
    resolveSpecifier(specifier: string, fromFile: string): string[] {
        if (!specifier.startsWith('.')) {
            return [];
        }
        const exact = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
        if (JS_EXT.test(exact) && !exact.startsWith('..') && this.exists(exact)) {
            return [exact];
        }
        return resolveImportToFiles(`import x from '${specifier}'`, fromFile, f => this.exists(f));
    }
}
