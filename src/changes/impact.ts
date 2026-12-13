import * as fs from 'fs';
import * as path from 'path';
import { ProgramGraphNode } from '../graph/programGraphTypes';
import { directCallerSites, possibleCallerSites } from '../graph/directCallers';
import { ProgramGraphStore } from '../store/programGraphStore';
import { AffectedCaller, CallerPrecision } from './changeTypes';
import { runGit } from './gitRunner';
import { BriefingUnit, ParsedFile, parseFileForBriefing } from './unitModel';

/**
 * Impact of a changed unit (ADR-009 section 2 step 5, T-020): its direct callers (and readers,
 * for values) and the files importing its file.
 *
 * Source 1, the program graph (`.repoguide/graph/graph.json`, the only graph; not rebuilt here):
 * the shared direct-caller lookup `graph/directCallers.ts` (T-024: the same call sites the
 * `relations` answerer lists; parsed `calls`/`calls_method`/`instantiates` edges, innermost caller
 * per site, `precise` when resolved through the same file, `self`/`this` or an import, else
 * `heuristic`). A caller whose file changed after the graph was built is re-checked against the
 * file on disk and dropped if the call is no longer there.
 *
 * Also the one caller lookup of the `impact` answerer (Q8, T-024), which passes the dispatcher's
 * loaded graph and a subject built from a graph node.
 * Source 2, text search (`git grep` over the working tree): used when there is no graph, when the
 * unit has no graph node (new or renamed since the index), for values, and for call sites in
 * files that changed in the briefing's range. Always labelled `heuristic`.
 */

export const MAX_LISTED_CALLERS = 20;
const MAX_GREP_HITS = 400;
const MAX_PARSED_CALLER_FILES = 300;
const TIER1_PATHSPECS = ['*.py', '*.ts', '*.tsx', '*.js', '*.jsx'];

/** What a caller lookup needs to know about the changed or asked-about unit. */
export type ImpactSubject = Pick<BriefingUnit, 'name' | 'shortName' | 'owner' | 'kind' | 'startLine' | 'endLine'>;

/** An unresolved call site naming the subject (`obj.name(` with the receiver's type unknown). */
export interface PossibleCaller {
    symbol: string;
    file: string;
    line: number;
    /** The callee as written. */
    callee: string;
}

export interface ImpactResult {
    callers: AffectedCaller[];
    more: number;
    source: 'program_graph' | 'text_search' | 'none';
}

function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class ImpactFinder {
    private store: ProgramGraphStore;
    private graphLoaded = false;
    private builtAtMs = 0;
    private nodeIndex = new Map<string, ProgramGraphNode[]>();
    private parsedCache = new Map<string, ParsedFile | null>();
    private staleChecked = new Set<string>();
    graphBuiltAt?: string;
    unitsSearchedByText = 0;
    notes = new Set<string>();

    /** `store`: an already loaded graph (the dispatcher's); otherwise `init` loads it from the repo. */
    constructor(private repoRoot: string, private changedNewFiles: Map<string, ParsedFile>, store?: ProgramGraphStore) {
        this.store = store ?? new ProgramGraphStore();
    }

    async init(): Promise<void> {
        let nodes: ProgramGraphNode[];
        let builtAt: string | undefined;
        if (this.store.isLoaded()) {
            nodes = this.store.getAllNodes();
            builtAt = this.store.getBuiltAt();
        } else {
            const graph = await this.store.load(this.repoRoot);
            if (!graph) {
                return;
            }
            nodes = Object.values(graph.nodes);
            builtAt = graph.builtAt;
        }
        this.graphLoaded = true;
        this.graphBuiltAt = builtAt;
        this.builtAtMs = (builtAt ? Date.parse(builtAt) : 0) || 0;
        for (const node of nodes) {
            if (!node.symbol || node.type === 'file') {
                continue;
            }
            const key = `${node.filePath}\0${node.symbol}`;
            this.nodeIndex.set(key, [...(this.nodeIndex.get(key) ?? []), node]);
        }
    }

    get hasGraph(): boolean {
        return this.graphLoaded;
    }

    get staleCallerFiles(): number {
        return this.staleChecked.size;
    }

    private parseOnDisk(relPath: string): ParsedFile | null {
        if (this.changedNewFiles.has(relPath)) {
            return this.changedNewFiles.get(relPath) ?? null;
        }
        if (this.parsedCache.has(relPath)) {
            return this.parsedCache.get(relPath) ?? null;
        }
        if (this.parsedCache.size >= MAX_PARSED_CALLER_FILES) {
            this.notes.add(`more than ${MAX_PARSED_CALLER_FILES} caller files: callers in the rest are named by file only`);
            return null;
        }
        let parsed: ParsedFile | null = null;
        try {
            parsed = parseFileForBriefing(relPath, fs.readFileSync(path.join(this.repoRoot, relPath), 'utf8'));
        } catch {
            parsed = null;
        }
        this.parsedCache.set(relPath, parsed);
        return parsed;
    }

    private enclosingUnit(relPath: string, line: number): string {
        const parsed = this.parseOnDisk(relPath);
        let best: BriefingUnit | undefined;
        for (const u of parsed?.units ?? []) {
            if (line >= u.startLine && line <= u.endLine && (!best || u.endLine - u.startLine < best.endLine - best.startLine)) {
                best = u;
            }
        }
        return best?.name ?? `(top level of ${relPath})`;
    }

    private fileChangedSinceGraph(relPath: string): boolean {
        if (this.changedNewFiles.has(relPath)) {
            return true;
        }
        try {
            return fs.statSync(path.join(this.repoRoot, relPath)).mtimeMs > this.builtAtMs;
        } catch {
            return true;
        }
    }

    private lineText(relPath: string, line: number): string | null {
        try {
            const lines = fs.readFileSync(path.join(this.repoRoot, relPath), 'utf8').split(/\r?\n/);
            return lines[line - 1] ?? null;
        } catch {
            return null;
        }
    }

    private findCallNow(caller: ProgramGraphNode, name: string, oldLine: number): number | undefined {
        const callRe = new RegExp(`(?:^|[.\\s])${escapeRegExp(name)}$`);
        const parsed = this.parseOnDisk(caller.filePath);
        const units = (parsed?.units ?? []).filter(u => u.shortName === caller.symbol && (!caller.className || !u.owner || u.owner === caller.className));
        if (units.length > 0) {
            const lines = units.flatMap(u => u.calls.filter(c => c.callee === name || callRe.test(c.callee)).map(c => c.line));
            if (lines.length === 0) {
                return undefined;
            }
            return lines.sort((a, b) => Math.abs(a - oldLine) - Math.abs(b - oldLine))[0];
        }
        // caller unit not found by name (parse failed or it was renamed): the same line only
        const text = this.lineText(caller.filePath, oldLine) ?? '';
        return new RegExp(`(?<![\\w$])${escapeRegExp(name)}\\s*\\(`).test(text) ? oldLine : undefined;
    }

    private graphNodes(unit: ImpactSubject, file: string): ProgramGraphNode[] {
        const nodes = this.nodeIndex.get(`${file}\0${unit.shortName}`) ?? [];
        return nodes.filter(n => !unit.owner || !n.className || n.className === unit.owner)
            .filter(n => n.type === 'function' || n.type === 'method' || n.type === 'class');
    }

    private fromGraph(unit: ImpactSubject, file: string): AffectedCaller[] | null {
        if (!this.graphLoaded) {
            return null;
        }
        const nodes = this.graphNodes(unit, file);
        if (nodes.length === 0) {
            return null;
        }
        const out: AffectedCaller[] = [];
        for (const node of nodes) {
            for (const site of directCallerSites(this.store, node.id)) {
                const caller = site.caller;
                let precision: CallerPrecision = site.precision;
                let line = site.line ?? (caller.startLine ?? 1);
                if (this.fileChangedSinceGraph(caller.filePath)) {
                    // The graph predates this file's current text: find the call again inside the
                    // same calling unit in the file as it is now, or drop the caller.
                    this.staleChecked.add(caller.filePath);
                    const found = this.findCallNow(caller, unit.shortName, line);
                    if (found === undefined) {
                        continue;
                    }
                    if (found !== line) {
                        precision = 'heuristic';
                        line = found;
                    }
                }
                if (precision === 'heuristic' && unit.kind === 'method' && caller.filePath !== file
                    && !this.looksLikeMemberCall(this.lineText(caller.filePath, line), unit.shortName)) {
                    continue; // a name-only graph edge from a bare `name(` or `super().name(` elsewhere
                }
                const name = this.enclosingUnit(caller.filePath, line);
                out.push({ symbol: name, file: caller.filePath, line, precision });
            }
        }
        return out;
    }

    /**
     * A method defined in another file is reached as `obj.name(`: not as a bare `name(` (a
     * builtin or local function), and not as `this.name(` or `super().name(` (the caller's own
     * class hierarchy). An unreadable line is given the benefit of the doubt.
     */
    private looksLikeMemberCall(text: string | null, name: string): boolean {
        if (!text) {
            return true;
        }
        const at = text.search(new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])`));
        if (at < 0) {
            return true;
        }
        const before = text.slice(0, at);
        return /\.\s*$/.test(before) && !/(?:\bthis|\bself|\bcls)\.\s*$/.test(before) && !/\bsuper\s*\(\s*\)\s*\.\s*$/.test(before);
    }

    private async grep(term: string): Promise<Array<{ file: string; line: number; text: string }>> {
        const hits: Array<{ file: string; line: number; text: string }> = [];
        try {
            await runGit(this.repoRoot, ['grep', '-n', '-I', '-w', '-F', '--untracked', '-e', term, '--', ...TIER1_PATHSPECS], {
                okExitCodes: [1],
                onLine: l => {
                    const m = /^(.*?):(\d+):(.*)$/.exec(l);
                    if (m && !m[1].startsWith('.repoguide/')) {
                        hits.push({ file: m[1], line: Number(m[2]), text: m[3] });
                    }
                    return hits.length < MAX_GREP_HITS;
                }
            });
        } catch {
            this.notes.add('text search (git grep) failed; callers may be incomplete');
        }
        if (hits.length >= MAX_GREP_HITS) {
            this.notes.add(`"${term}" appears more than ${MAX_GREP_HITS} times; only the first ${MAX_GREP_HITS} were checked`);
        }
        return hits;
    }

    private moduleMentioned(lineTexts: string[], definingFile: string): boolean {
        const base = path.basename(definingFile).replace(/\.[^.]+$/, '');
        const re = new RegExp(`(?:import|require|from)\\b.*(?<![\\w$])${escapeRegExp(base)}(?![\\w$])`);
        return lineTexts.some(t => re.test(t));
    }

    /** Callers by text search: call or callback references to the name, in files that can see it. */
    private async fromText(unit: ImpactSubject, file: string): Promise<AffectedCaller[]> {
        this.unitsSearchedByText++;
        const name = unit.shortName;
        const hits = await this.grep(name);
        const callRe = unit.kind === 'value'
            ? new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$]|\\s*=[^=])`)
            : new RegExp(`(?<![\\w$])${escapeRegExp(name)}\\s*\\(|(?<![\\w$])new\\s+${escapeRegExp(name)}(?![\\w$])|[(,]\\s*${escapeRegExp(name)}\\s*[,)]`);
        const fileText = new Map<string, string[]>();
        const linesOf = (f: string) => {
            if (!fileText.has(f)) {
                try {
                    fileText.set(f, fs.readFileSync(path.join(this.repoRoot, f), 'utf8').split(/\r?\n/));
                } catch {
                    fileText.set(f, []);
                }
            }
            return fileText.get(f) as string[];
        };
        const nameRe = new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])`);
        const out: AffectedCaller[] = [];
        for (const h of hits) {
            if (h.file === file && h.line >= unit.startLine && h.line <= unit.endLine) {
                continue; // the definition itself
            }
            if (/^\s*(?:\/\/|\/?\*|#)/.test(h.text) || !callRe.test(h.text) || this.isDefinitionLine(h.text, name) || this.onlyInsideStrings(h.text, nameRe)) {
                continue;
            }
            if (unit.kind !== 'value' && /=>|\bfunction\b|\bdef\b|\blambda\b/.test(h.text) && !new RegExp(`(?<![\\w$])${escapeRegExp(name)}\\s*\\(`).test(h.text)) {
                continue; // a parameter list (`(a, name, b) =>`), not a callback argument
            }
            const before = h.text.slice(0, h.text.search(nameRe));
            const viaThis = /(?:this|self|cls)\.\s*$/.test(before);
            const sameFile = h.file === file;
            if (!sameFile) {
                if (viaThis) {
                    continue; // `this.name()` in another file is that file's own class
                }
                if (unit.kind === 'method' && !/\.\s*$/.test(before)) {
                    continue; // a method in another file is reached as `obj.name(`, never as a bare `name(`
                }
                if (/\bsuper\s*\(\s*\)\s*\.\s*$/.test(before)) {
                    continue; // `super().name(` reaches the caller's own base class
                }
                if (unit.kind === 'method') {
                    // a method is reached through an object: only files that name its class and
                    // do not define a class of the same name themselves
                    const owner = unit.owner ?? '';
                    const ownerRe = new RegExp(`(?<![\\w$])${escapeRegExp(owner)}(?![\\w$])`);
                    const defRe = new RegExp(`\\bclass\\s+${escapeRegExp(owner)}(?![\\w$])|\\bfunction\\s+${escapeRegExp(owner)}\\s*\\(`);
                    if (!owner || !linesOf(h.file).some(t => ownerRe.test(t)) || linesOf(h.file).some(t => defRe.test(t))) {
                        continue;
                    }
                } else if (!this.moduleMentioned(linesOf(h.file), file) && !(unit.kind === 'value' && this.importsName(linesOf(h.file), name))) {
                    continue;
                }
            } else if (unit.kind === 'method' && !viaThis) {
                continue;
            }
            const caller = this.enclosingUnit(h.file, h.line);
            if (unit.kind === 'value' && this.assignsLocally(h.file, h.line, name)) {
                continue; // a local variable of the same name
            }
            out.push({ symbol: caller, file: h.file, line: h.line, precision: 'heuristic' });
        }
        return out;
    }

    private isDefinitionLine(text: string, name: string): boolean {
        const n = escapeRegExp(name);
        return new RegExp(`\\b(?:function\\*?|def|class)\\s+${n}(?![\\w$])`).test(text)
            || new RegExp(`^\\s*(?:(?:public|private|protected|static|async|override|readonly|get|set)\\s+)*\\*?${n}\\s*\\([^)]*\\)\\s*(?::[^={]+)?\\{\\s*(?:\\}\\s*)?$`).test(text)
            || new RegExp(`\\.${n}\\s*=\\s*(?:async\\s+)?function\\b`).test(text);
    }

    private onlyInsideStrings(text: string, nameRe: RegExp): boolean {
        // every occurrence of the name sits inside a '...', "..." or `...` literal on this line
        const re = new RegExp(nameRe.source, 'g');
        let m: RegExpExecArray | null;
        let any = false;
        while ((m = re.exec(text)) !== null) {
            any = true;
            const prefix = text.slice(0, m.index);
            const inString = ['\'', '"', '`'].some(q => (prefix.split(q).length - 1) % 2 === 1);
            if (!inString) {
                return false;
            }
        }
        return any;
    }

    private importsName(lineTexts: string[], name: string): boolean {
        const n = escapeRegExp(name);
        return lineTexts.some(t => new RegExp(`\\bimport\\b[^;]*(?<![\\w$])${n}(?![\\w$])|\\bconst\\s*\\{[^}]*(?<![\\w$])${n}(?![\\w$])[^}]*\\}\\s*=\\s*require`).test(t));
    }

    /** The unit around `line` assigns `name` itself (a local variable, loop variable or parameter). */
    private assignsLocally(relPath: string, line: number, name: string): boolean {
        const parsed = this.parseOnDisk(relPath);
        const unit = (parsed?.units ?? []).filter(u => line >= u.startLine && line <= u.endLine)
            .sort((a, b) => (a.endLine - a.startLine) - (b.endLine - b.startLine))[0];
        if (!unit || unit.kind === 'value') {
            return false;
        }
        const n = escapeRegExp(name);
        const re = new RegExp(`(?<![\\w$.])${n}\\s*(?:=(?!=)|[+\\-*/]=)|\\bfor\\s*\\(?\\s*(?:const|let|var)?\\s*${n}\\b|\\b(?:let|const|var)\\s+${n}\\b|\\bfor\\s+${n}\\s+in\\b`);
        if (re.test(unit.ownText)) {
            return true;
        }
        const header = unit.ownText.split('\n')[0] ?? '';
        return new RegExp(`\\(([^)]*[,(\\s])?${n}(?![\\w$])`).test(header) && /\b(def|function)\b|=>|\)\s*\{/.test(header);
    }

    /** Call sites in the briefing's own changed files (new callers the graph cannot know). */
    private fromChangedFiles(unit: ImpactSubject, file: string): AffectedCaller[] {
        const out: AffectedCaller[] = [];
        const re = new RegExp(`(?:^|[.\\s])${escapeRegExp(unit.shortName)}$`);
        for (const [p, parsed] of this.changedNewFiles) {
            for (const u of parsed.units) {
                if (p === file && u.name === unit.name) {
                    continue;
                }
                for (const c of u.calls) {
                    if (re.test(c.callee) || c.callee === unit.shortName) {
                        if (unit.kind === 'method' && p === file && !/^(this|self|cls)\./.test(c.callee)) {
                            continue;
                        }
                        if (unit.kind === 'method' && p !== file
                            && (!c.callee.includes('.') || /^(?:this|self|cls)\./.test(c.callee) || /\bsuper\s*\(\s*\)\s*\./.test(c.callee))) {
                            continue; // in another file a method is reached as `obj.name(`
                        }
                        out.push({ symbol: u.name, file: p, line: c.line, precision: 'heuristic' });
                    }
                }
            }
        }
        return out;
    }

    /** Direct callers of `unit` (defined in `file`), precise first; at most `maxListed` are returned. */
    async callersOf(unit: ImpactSubject, file: string, maxListed = MAX_LISTED_CALLERS): Promise<ImpactResult> {
        let source: ImpactResult['source'] = 'none';
        let callers: AffectedCaller[] = [];
        const viaGraph = unit.kind === 'value' ? null : this.fromGraph(unit, file);
        if (viaGraph) {
            source = 'program_graph';
            callers = [...viaGraph, ...this.fromChangedFiles(unit, file)];
        } else {
            source = 'text_search';
            callers = await this.fromText(unit, file);
        }
        const seen = new Set<string>();
        const unique: AffectedCaller[] = [];
        // precise first, then by file and line
        for (const c of callers.sort((a, b) => (a.precision === b.precision ? 0 : a.precision === 'precise' ? -1 : 1) || a.file.localeCompare(b.file) || a.line - b.line)) {
            const key = `${c.file}:${c.line}`;
            if (!seen.has(key)) {
                seen.add(key);
                unique.push(c);
            }
        }
        return { callers: unique.slice(0, maxListed), more: Math.max(0, unique.length - maxListed), source };
    }

    /**
     * Unresolved call sites naming the unit (the shared lookup's possible callers): reported as
     * "may call it", never as callers. Empty without a graph node.
     */
    possibleCallersOf(unit: ImpactSubject, file: string): PossibleCaller[] {
        if (!this.graphLoaded || this.graphNodes(unit, file).length === 0) {
            return [];
        }
        return possibleCallerSites(this.store, this.store.getUnresolvedCalls(), unit.shortName)
            .map(p => ({ symbol: this.enclosingUnit(p.call.filePath, p.call.line), file: p.call.filePath, line: p.call.line, callee: p.call.callee }));
    }

    /** Files importing `file`: graph `imports` edges, else a text search for the module name in import lines. */
    async importersOf(file: string): Promise<Array<{ file: string; line: number }>> {
        if (this.graphLoaded) {
            const edges = this.store.getInboundEdges(`file::${file}`).filter(e => e.type === 'imports');
            const out = edges.map(e => {
                const from = this.store.getNode(e.from);
                const line = typeof e.metadata?.line === 'number' ? e.metadata.line : (from?.startLine ?? 1);
                return from ? { file: from.filePath, line } : null;
            }).filter((x): x is { file: string; line: number } => x !== null);
            if (out.length > 0) {
                return out.slice(0, MAX_LISTED_CALLERS);
            }
        }
        const base = path.basename(file).replace(/\.[^.]+$/, '');
        if (base === 'index' || base === '__init__') {
            return [];
        }
        const hits = await this.grep(base);
        const importRe = new RegExp(`(?:\\bimport\\b|\\brequire\\s*\\(|\\bfrom\\b)[^\\n]*['"./]${escapeRegExp(base)}(?:\\.[jt]sx?|\\.py)?['"]|\\bfrom\\s+[\\w.]*\\b${escapeRegExp(base)}\\s+import\\b|^\\s*import\\s+[\\w.]*\\b${escapeRegExp(base)}\\b`);
        return hits.filter(h => h.file !== file && importRe.test(h.text)).map(h => ({ file: h.file, line: h.line })).slice(0, MAX_LISTED_CALLERS);
    }
}
