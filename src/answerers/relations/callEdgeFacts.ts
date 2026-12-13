import { ProgramGraphEdge, ProgramGraphNode, ProgramGraphUnresolvedCall } from '../../graph/programGraphTypes';
import { EvidenceItem, SemanticCategory } from '../../query/evidencePacket';

/**
 * Explicit call-edge facts for "what calls X / what does X call" questions (ledger #91, #92;
 * design: docs/engineering-log/STAGE2_DESIGN_2026-10-31.md).
 *
 * Before this, graph evidence reached the model only as one-ended node items ("Graph
 * relationship graph_caller_dependency / Node: set") targeted at raw question words, and almost
 * none survived packing (14 of 592 on the 2026-10-26 scoping). This builds ONE evidence item that
 * names both ends of every edge with file:line, its resolution basis, and the calls the graph
 * could not resolve -- from the same ProgramGraphStore the MCP get_dependents/get_dependencies
 * tools read.
 *
 * Ledger #52 discipline: unresolved stays unresolved, lower-confidence bases are labelled, and
 * the text never claims a symbol has no callers (see NO_CALLERS_FORBIDDEN in the tests).
 */

export const CALL_GRAPH_EDGES_ITEM_TYPE = 'call_graph_edges';
export const CALL_GRAPH_EDGES_ITEM_ID = 'call_graph_edges';
/** Subject definitions per question (an ambiguous name expands to one subject per definition). */
export const MAX_SUBJECTS = 4;
/**
 * Lines per direction (callers, callees, unresolved callers, unresolved callees) per subject.
 * Chosen from the stage-2 baseline indexes of the two DEVELOPMENT repos only: the per-callee
 * caller-count p95 was 8 on both diskcache and ws (p99 19 / 14), so 12 covers p95 with margin
 * while one hot symbol cannot crowd out the prompt.
 */
export const MAX_EDGES_PER_DIRECTION = 12;
/** Hard cap on the whole item, independent of MAX_ITEM_CHARS (the item is never truncated). */
export const CALL_EDGE_BUDGET_CHARS = 6000;

/** The subset of ProgramGraphStore this module reads. */
export interface CallEdgeGraph {
    getNodesBySymbol(symbol: string): string[];
    getNode(id: string): ProgramGraphNode | undefined;
    getInboundEdges(id: string): ProgramGraphEdge[];
    getOutboundEdges(id: string): ProgramGraphEdge[];
    getUnresolvedCalls(): ProgramGraphUnresolvedCall[];
}

const CALL_EDGE_TYPES = new Set(['calls', 'calls_method', 'instantiates']);

/** A call edge from a parsed call site (not a regex-fallback match such as a docstring doctest line). */
function isParsedCallEdge(edge: ProgramGraphEdge): boolean {
    return CALL_EDGE_TYPES.has(edge.type) && edge.metadata?.fromRegexFallback !== true;
}
const DEFINITION_TYPES = new Set(['function', 'method', 'class']);
const FUNCTION_TYPES = new Set(['function', 'method']);

/**
 * A call-graph RELATION question, not merely one that mentions calling. Measured against the
 * 36 development-repo benchmark questions: a bare call-verb test also fired on "from the call
 * down to", "if I call ws.send()" and "After calling close()" (control-flow, branch and numeric
 * questions), which must keep their prompts unchanged.
 */
const RELATION_PATTERNS: RegExp[] = [
    /\b(?:what|which|who)\s+(?:\w+\s+){0,2}?(?:calls?|invokes?)\b/i,          // what calls X, which Cache methods call X
    /\b(?:does|do|did)\s+(?:[\w.$/()]+\s+){1,6}?(?:call|invoke)\b/i,          // what does X call, does X call Y, does anything call X
    /\b(?:callers?|callees?)\b/i,
    /\bwhere\s+is\s+(?:[\w.$/()]+\s+){1,5}?(?:used|called|invoked)\b/i         // where is X used / where is the X function called
];

export function isCallGraphQuestion(question: string): boolean {
    return RELATION_PATTERNS.some(re => re.test(question));
}

const STOPWORDS = new Set([
    'a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'from', 'with', 'into', 'onto',
    'what', 'which', 'who', 'whom', 'where', 'when', 'why', 'how', 'is', 'are', 'was', 'were', 'be', 'been',
    'do', 'does', 'did', 'it', 'its', 'that', 'this', 'these', 'those', 'there', 'then', 'than', 'any', 'anything',
    'something', 'nothing', 'besides', 'other', 'else', 'also', 'only', 'all', 'each', 'every', 'way', 'down', 'up',
    'call', 'calls', 'called', 'calling', 'caller', 'callers', 'callee', 'callees', 'invoke', 'invokes', 'invoked',
    'use', 'used', 'uses', 'using', 'function', 'functions', 'method', 'methods', 'class', 'classes', 'module',
    'file', 'code', 'returned', 'return', 'returns', 'inside', 'happen', 'happens', 'turn', 'underlying', 'actually',
    'after', 'before', 'if', 'why', 'trace', 'walk', 'will', 'would', 'can', 'could', 'should', 'not', 'no', 'yes'
]);
const FILE_TOKEN = /[\w./-]+\.(?:py|pyi|js|jsx|ts|tsx|mjs|cjs|go|rs|java|rb|cs|cpp|cc|c|h|hpp|php|swift|kt)\b/gi;
/** Identifiers, but not pieces of a hyphenated word ("Sec-WebSocket-Accept" is a header name, not WebSocket). */
const IDENT_TOKEN = /(?<![\w$.-])[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*(?:\(\))?(?![\w$-])/g;
/** Plain-word positions that name the subject: "calls X", "does X call", "where is (the) X used". */
const SUBJECT_POSITIONS: RegExp[] = [
    /\b(?:calls?|invokes?)\s+(?:the\s+)?([A-Za-z_$][\w$]*)/gi,
    /\b(?:does|do|did)\s+(?:the\s+)?([A-Za-z_$][\w$]*)\s+(?:call|invoke)\b/gi,
    /\bwhere\s+is\s+(?:the\s+)?([A-Za-z_$][\w$]*)\s+(?:function\s+|method\s+)?(?:\S+\s+){0,3}?(?:used|called|invoked)\b/gi
];

/** An identifier that can only be code: dotted, snake_case, camelCase/PascalCase, or written with `()`. */
function isCodeShaped(token: string): boolean {
    return token.includes('.') || token.endsWith('()') || /_/.test(token) || /[a-z][A-Z]/.test(token) || /^[A-Z][a-z0-9]+[A-Z]/.test(token) || /^[A-Z][A-Za-z0-9]*$/.test(token);
}

interface SubjectToken {
    text: string;
    /** Report it as NOT FOUND when it matches no definition (a capitalised sentence word must not be). */
    reportIfMissing: boolean;
}

/** Dotted, snake_case, camelCase or written with `()`: certainly meant as code. */
function isStronglyCodeShaped(token: string): boolean {
    return token.includes('.') || token.endsWith('()') || /_/.test(token) || /[a-z][A-Z]/.test(token);
}

export interface CallEdgeSubject {
    node: ProgramGraphNode;
    /** `Class.method` or the bare function name. */
    label: string;
    /** Set for a second-hop subject: the subject that calls it (multi-hop questions). */
    calledBy?: string;
}

export interface SubjectResolution {
    subjects: CallEdgeSubject[];
    /** Names the question uses as subjects that match no indexed definition. */
    notFound: string[];
    /** Bare names that matched more than one definition: name -> count. */
    ambiguous: Map<string, number>;
}

function labelOf(node: ProgramGraphNode): string {
    if (node.type === 'class' || node.type === 'function' || node.type === 'method') {
        return node.className && node.type !== 'class' ? `${node.className}.${node.symbol}` : (node.symbol ?? node.id);
    }
    return `<module code in ${node.filePath}>`;
}

function definitionsNamed(graph: CallEdgeGraph, name: string): ProgramGraphNode[] {
    const out: ProgramGraphNode[] = [];
    for (const id of graph.getNodesBySymbol(name)) {
        const node = graph.getNode(id);
        if (node && node.symbol === name && DEFINITION_TYPES.has(node.type)) {
            out.push(node);
        }
    }
    return out.sort((a, b) => a.filePath.localeCompare(b.filePath) || (a.startLine ?? 0) - (b.startLine ?? 0));
}

function fileMatches(node: ProgramGraphNode, fileToken: string): boolean {
    const path = node.filePath.replace(/\\/g, '/');
    const token = fileToken.replace(/\\/g, '/');
    return path === token || path.endsWith('/' + token);
}

/** Resolves the question's subject symbol(s) against DEFINED symbols (ledger #92), not raw words. */
export function resolveSubjects(question: string, graph: CallEdgeGraph): SubjectResolution {
    const fileTokens = question.match(FILE_TOKEN) ?? [];
    const withoutFiles = question.replace(FILE_TOKEN, ' ');
    const tokens: SubjectToken[] = [];
    const add = (raw: string, fromSubjectPosition: boolean) => {
        const text = raw.replace(/\(\)$/, '');
        if (text.length < 2 || STOPWORDS.has(text.toLowerCase())) {
            return;
        }
        const reportIfMissing = fromSubjectPosition || isStronglyCodeShaped(raw);
        const existing = tokens.find(t => t.text === text);
        if (existing) {
            existing.reportIfMissing = existing.reportIfMissing || reportIfMissing;
            return;
        }
        tokens.push({ text, reportIfMissing });
    };
    for (const raw of withoutFiles.match(IDENT_TOKEN) ?? []) {
        if (isCodeShaped(raw)) {
            add(raw, false);
        }
    }
    for (const re of SUBJECT_POSITIONS) {
        for (const m of withoutFiles.matchAll(new RegExp(re.source, re.flags))) {
            add(m[1], true);
        }
    }

    const subjects: CallEdgeSubject[] = [];
    const notFound: string[] = [];
    const ambiguous = new Map<string, number>();
    const taken = new Set<string>();
    for (const token of tokens) {
        const segments = token.text.split('.');
        const name = segments[segments.length - 1];
        let defs = definitionsNamed(graph, name);
        if (segments.length > 1) {
            const qualifier = segments[segments.length - 2];
            if (qualifier === 'self' || qualifier === 'this') {
                // `self.x` in a question names x on an unknown class: keep every definition.
            } else {
                defs = defs.filter(d => d.className === qualifier || fileStem(d.filePath) === qualifier
                    || d.filePath.replace(/\\/g, '/').includes(`/${qualifier}/`));
            }
        }
        if (fileTokens.length > 0) {
            const inFile = defs.filter(d => fileTokens.some(f => fileMatches(d, f)));
            if (inFile.length > 0) {
                defs = inFile;
            }
        }
        if (defs.length === 0) {
            if (token.reportIfMissing) {
                notFound.push(token.text);
            }
            continue;
        }
        if (defs.length > 1) {
            ambiguous.set(token.text, defs.length);
        }
        for (const node of defs) {
            if (!taken.has(node.id)) {
                taken.add(node.id);
                subjects.push({ node, label: labelOf(node) });
            }
        }
    }
    // A class named only to qualify a method ("Which Cache methods call _cull?") is not a subject.
    const nonClass = subjects.filter(s => s.node.type !== 'class');
    return { subjects: (nonClass.length > 0 ? nonClass : subjects).slice(0, MAX_SUBJECTS), notFound, ambiguous };
}

function fileStem(filePath: string): string {
    const base = filePath.replace(/\\/g, '/').split('/').pop() ?? filePath;
    return base.replace(/\.[^.]+$/, '');
}

const BASIS_LABELS: Record<string, string> = {
    self_method: 'resolved: self-method',
    same_file: 'resolved: same-file',
    import: 'resolved: import',
    unique_method_name: 'lower confidence: unique method name',
    unique_name: 'lower confidence: unique name',
    variable_type: 'lower confidence: inferred variable type',
    field_type: 'lower confidence: inferred field type',
    super_method: 'lower confidence: super-method',
    class_member: 'lower confidence: class member',
    module_member: 'lower confidence: module member',
    implicit_this: 'lower confidence: implicit this'
};

function basisLabel(edge: ProgramGraphEdge): string {
    const basis = typeof edge.metadata?.resolution === 'string' ? edge.metadata.resolution : '';
    return BASIS_LABELS[basis] ?? 'lower confidence: unknown basis';
}

function edgeLine(edge: ProgramGraphEdge): number | undefined {
    return typeof edge.metadata?.line === 'number' ? edge.metadata.line : undefined;
}

function at(file: string, line: number | undefined): string {
    return line === undefined ? `${file}, call line unknown` : `${file}:${line}`;
}

function defAt(node: ProgramGraphNode): string {
    return node.startLine === undefined ? node.filePath : `${node.filePath}:${node.startLine}`;
}

function span(node: ProgramGraphNode): number {
    return (node.endLine ?? Number.MAX_SAFE_INTEGER) - (node.startLine ?? 0);
}

/**
 * The same call site is emitted from the method unit, its class unit and any branch unit; keep
 * the innermost function or method as the caller.
 */
function innermostPerSite<T>(entries: Array<{ site: string; caller: ProgramGraphNode; value: T }>): Array<{ caller: ProgramGraphNode; value: T }> {
    const bySite = new Map<string, { caller: ProgramGraphNode; value: T }>();
    for (const entry of entries) {
        const current = bySite.get(entry.site);
        const better = !current
            || (FUNCTION_TYPES.has(entry.caller.type) && !FUNCTION_TYPES.has(current.caller.type))
            || (FUNCTION_TYPES.has(entry.caller.type) === FUNCTION_TYPES.has(current.caller.type) && span(entry.caller) < span(current.caller));
        if (better) {
            bySite.set(entry.site, { caller: entry.caller, value: entry.value });
        }
    }
    return Array.from(bySite.values()).filter(e => e.caller.type !== 'class' || bySite.size === 1);
}

interface SiteEntry {
    key: string;
    file: string;
    line: number | undefined;
    basis: string;
    other: ProgramGraphNode;
}

/** Groups call sites by `key`, keeping first-seen order, every line, and the distinct bases. */
function groupLines(entries: SiteEntry[]): Array<{ file: string; lines: Array<number | undefined>; bases: string[]; other: ProgramGraphNode }> {
    const groups = new Map<string, { file: string; lines: Array<number | undefined>; bases: string[]; other: ProgramGraphNode }>();
    for (const e of entries) {
        const g = groups.get(e.key) ?? { file: e.file, lines: [], bases: [], other: e.other };
        if (!g.lines.includes(e.line)) {
            g.lines.push(e.line);
        }
        if (!g.bases.includes(e.basis)) {
            g.bases.push(e.basis);
        }
        groups.set(e.key, g);
    }
    return Array.from(groups.values());
}

function sites(file: string, lines: Array<number | undefined>): string {
    const known = lines.filter((l): l is number => l !== undefined).sort((a, b) => a - b);
    return known.length === 0 ? at(file, undefined) : `${file}:${known.join(', ')}`;
}

function capped(lines: string[], max: number, what: string): string[] {
    if (lines.length <= max) {
        return lines;
    }
    return [...lines.slice(0, max), `... and ${lines.length - max} more ${what} not listed`];
}

/** The edge-fact text for one subject. Never states that a symbol has no callers. */
export function describeSubject(graph: CallEdgeGraph, subject: CallEdgeSubject, unresolved: ProgramGraphUnresolvedCall[], counter: { next: number }): string[] {
    const node = subject.node;
    const lines: string[] = [`SUBJECT ${subject.label} (${defAt(node)}) [${node.type}${subject.calledBy ? `, second hop: called by ${subject.calledBy}` : ""}]`];

    const inbound = graph.getInboundEdges(node.id).filter(isParsedCallEdge);
    const callers = innermostPerSite(inbound.flatMap(edge => {
        const caller = graph.getNode(edge.from);
        return caller ? [{ site: `${caller.filePath}|${edgeLine(edge) ?? `?${edge.from}`}`, caller, value: edge }] : [];
    })).sort((a, b) => a.caller.filePath.localeCompare(b.caller.filePath) || (edgeLine(a.value) ?? 0) - (edgeLine(b.value) ?? 0));

    const unresolvedCallers = innermostPerSite(unresolved
        .filter(u => (u.callee.split('.').pop() ?? u.callee).replace(/\(\)$/, '') === node.symbol)
        .flatMap(u => {
            const caller = graph.getNode(u.from);
            return caller ? [{ site: `${u.filePath}|${u.line}|${u.callee}`, caller, value: u }] : [];
        }));

    const outbound = graph.getOutboundEdges(node.id).filter(isParsedCallEdge);
    const calleeBySite = new Map<string, { edge: ProgramGraphEdge; target: ProgramGraphNode }>();
    for (const edge of outbound) {
        const target = graph.getNode(edge.to);
        if (target) {
            calleeBySite.set(`${edge.to}|${edgeLine(edge) ?? '?'}`, { edge, target });
        }
    }
    const callees = Array.from(calleeBySite.values()).sort((a, b) => (edgeLine(a.edge) ?? 0) - (edgeLine(b.edge) ?? 0));
    const unresolvedCallees = unresolved.filter(u => u.from === node.id).sort((a, b) => a.line - b.line);

    // One line per caller->callee pair, listing every call-site line: a function that calls the
    // same target from six places must not spend six of MAX_EDGES_PER_DIRECTION lines (measured:
    // handleUpgrade's six abortHandshakeOrEmitwsClientError calls pushed completeUpgrade off).
    lines.push('CALLERS (resolved static call sites):');
    if (callers.length === 0) {
        lines.push(`No resolved static callers found; ${unresolvedCallers.length} unresolved call site(s) name ${node.symbol}.`);
    } else {
        lines.push(...capped(groupLines(callers.map(c => ({ key: c.caller.id, file: c.caller.filePath, line: edgeLine(c.value), basis: basisLabel(c.value), other: c.caller }))).map(g =>
            `E${counter.next++} CALLS caller ${labelOf(g.other)} (${sites(g.file, g.lines)}) -> callee ${subject.label} (${defAt(node)}) [${g.bases.join('; ')}]`
        ), MAX_EDGES_PER_DIRECTION, 'resolved callers'));
    }
    if (unresolvedCallers.length > 0) {
        lines.push(`POSSIBLE CALLERS (unresolved call sites naming ${node.symbol}; the receiver's type is unknown, so the target may be another ${node.symbol}):`);
        lines.push(...capped(groupLines(unresolvedCallers.map(u => ({ key: `${u.caller.id}|${u.value.callee}`, file: u.value.filePath, line: u.value.line, basis: u.value.callee, other: u.caller }))).map(g =>
            `U${counter.next++} UNRESOLVED call in ${labelOf(g.other)} (${sites(g.file, g.lines)}): ${g.bases.join(', ')}, receiver type unknown`
        ), MAX_EDGES_PER_DIRECTION, 'unresolved callers'));
    }
    if (node.type !== 'class') {
        lines.push(`CALLEES (resolved static calls made by ${subject.label}):`);
        if (callees.length === 0) {
            lines.push('No resolved static callees found.');
        } else {
            lines.push(...capped(groupLines(callees.map(c => ({ key: c.target.id, file: node.filePath, line: edgeLine(c.edge), basis: basisLabel(c.edge), other: c.target }))).map(g =>
                `E${counter.next++} CALLS caller ${subject.label} (${sites(g.file, g.lines)}) -> callee ${labelOf(g.other)} (${defAt(g.other)}) [${g.bases.join('; ')}]`
            ), MAX_EDGES_PER_DIRECTION, 'resolved callees'));
        }
        if (unresolvedCallees.length > 0) {
            lines.push(`UNRESOLVED calls made by ${subject.label} (target not determined statically):`);
            lines.push(...capped(groupLines(unresolvedCallees.map(u => ({ key: u.callee, file: u.filePath, line: u.line, basis: u.callee, other: node }))).map(g =>
                `U${counter.next++} UNRESOLVED call in ${subject.label} (${sites(g.file, g.lines)}): ${g.bases.join(', ')}, receiver type unknown`
            ), MAX_EDGES_PER_DIRECTION, 'unresolved calls'));
        }
    }
    lines.push(`Static call sites found for ${subject.label}: ${callers.length} resolved caller(s), ${unresolvedCallers.length} unresolved; ` +
        `${node.type === 'class' ? 'callees not listed for a class' : `${callees.length} resolved callee(s), ${unresolvedCallees.length} unresolved`}. ` +
        'Dynamic dispatch, callbacks, event listeners and option functions may add callers or callees not listed.');
    return lines;
}

/** "What does that call in turn", "on the way down", "step by step": the question asks past one edge. */
const MULTI_HOP_QUESTION = /\b(?:in turn|and then|eventually|on the way|down to|chain|step by step|ends? up)\b/i;

/**
 * For a multi-hop question, the subjects' RESOLVED callees become subjects too (within
 * MAX_SUBJECTS). Unresolved calls are never followed -- that would be guessing the next hop.
 */
function addSecondHop(subjects: CallEdgeSubject[], graph: CallEdgeGraph): void {
    const taken = new Set(subjects.map(s => s.node.id));
    for (const subject of [...subjects]) {
        const edges = graph.getOutboundEdges(subject.node.id).filter(isParsedCallEdge)
            .sort((a, b) => (edgeLine(a) ?? 0) - (edgeLine(b) ?? 0));
        for (const edge of edges) {
            const target = graph.getNode(edge.to);
            if (subjects.length >= MAX_SUBJECTS) {
                return;
            }
            if (target && FUNCTION_TYPES.has(target.type) && !taken.has(target.id)) {
                taken.add(target.id);
                subjects.push({ node: target, label: labelOf(target), calledBy: subject.label });
            }
        }
    }
}

/**
 * The CALL GRAPH EDGES evidence item for a call-graph question, or null when the question is not
 * one, or names no indexed definition (then the packet -- and the prompt -- stay unchanged).
 */
export function buildCallEdgeFactsItem(question: string, graph: CallEdgeGraph): EvidenceItem | null {
    if (!isCallGraphQuestion(question)) {
        return null;
    }
    const resolution = resolveSubjects(question, graph);
    if (MULTI_HOP_QUESTION.test(question)) {
        addSecondHop(resolution.subjects, graph);
    }
    if (resolution.subjects.length === 0) {
        return null;
    }
    const unresolved = graph.getUnresolvedCalls();
    const counter = { next: 1 };
    const header: string[] = [
        'CALL GRAPH EDGES (static analysis of the indexed code; E = resolved edge, U = unresolved call site):'
    ];
    for (const [name, count] of resolution.ambiguous) {
        header.push(`NOTE: "${name}" is defined ${count} times; the question does not say which, so each definition is listed separately below.`);
    }
    for (const name of resolution.notFound) {
        header.push(`NOT FOUND as an indexed definition: ${name} (it may be a nested function, a callback, or defined outside the indexed code); its callers cannot be determined statically.`);
    }
    const body: string[] = [];
    let used = header.join('\n').length;
    let omitted = 0;
    for (const subject of resolution.subjects) {
        const block = describeSubject(graph, subject, unresolved, counter).join('\n');
        if (used + block.length + 1 > CALL_EDGE_BUDGET_CHARS) {
            omitted++;
            continue;
        }
        body.push(block);
        used += block.length + 1;
    }
    if (omitted > 0) {
        body.push(`... ${omitted} more subject definition(s) omitted to fit the edge budget.`);
    }
    const content = [...header, ...body].join('\n');
    const anchor = resolution.subjects[0].node;
    return {
        id: CALL_GRAPH_EDGES_ITEM_ID,
        file: anchor.filePath,
        startLine: anchor.startLine ?? 1,
        endLine: anchor.endLine ?? anchor.startLine ?? 1,
        role: anchor.role,
        unitId: anchor.id,
        symbol: anchor.symbol,
        type: CALL_GRAPH_EDGES_ITEM_TYPE,
        content,
        retrieval_signal: CALL_GRAPH_EDGES_ITEM_TYPE,
        semanticCategory: SemanticCategory.DEPENDENCY,
        score: 1,
        confidence: 1,
        extractionMethod: 'program_graph'
    };
}
