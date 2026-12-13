import { ProgramGraphEdge, ProgramGraphNode, ProgramGraphUnresolvedCall } from './programGraphTypes';

/**
 * The one direct-caller lookup over the program graph (T-024). Read by the `relations` answerer
 * (`answerers/relations/callEdgeFacts.ts`, Q2), by the change briefing's "what could break" line
 * (`changes/impact.ts`, T-020) and through it by the `impact` answerer (Q8). Before T-024 the
 * briefing enumerated inbound edges on its own (calls and instantiates only, regex-fallback edges
 * included, no per-site dedupe) while relations used the rules below; the two lists could differ
 * for the same function.
 *
 * Rules:
 * - an edge counts when it is a parsed `calls`, `calls_method` or `instantiates` edge; a
 *   regex-fallback match (for example a doctest line inside a docstring) does not;
 * - the same call site is emitted from the method unit, its class unit and any branch unit: the
 *   innermost function or method is kept as the caller;
 * - `precise` when the edge was resolved through `self`/`this`, the same file or an import,
 *   otherwise `heuristic` (a name-based match).
 */

/** The subset of ProgramGraphStore this module reads. */
export interface CallerGraph {
    getNode(id: string): ProgramGraphNode | undefined;
    getInboundEdges(id: string): ProgramGraphEdge[];
}

export type CallerPrecision = 'precise' | 'heuristic';

const CALL_EDGE_TYPES = new Set(['calls', 'calls_method', 'instantiates']);
const FUNCTION_TYPES = new Set(['function', 'method']);
/** Resolution bases that name the callee exactly. */
export const PRECISE_BASES = new Set(['self_method', 'same_file', 'import']);

/** A call edge from a parsed call site (not a regex-fallback match such as a docstring doctest line). */
export function isParsedCallEdge(edge: ProgramGraphEdge): boolean {
    return CALL_EDGE_TYPES.has(edge.type) && edge.metadata?.fromRegexFallback !== true;
}

export function edgeLine(edge: ProgramGraphEdge): number | undefined {
    return typeof edge.metadata?.line === 'number' ? edge.metadata.line : undefined;
}

export function edgeBasis(edge: ProgramGraphEdge): string {
    return typeof edge.metadata?.resolution === 'string' ? edge.metadata.resolution : '';
}

export function precisionOf(edge: ProgramGraphEdge): CallerPrecision {
    return PRECISE_BASES.has(edgeBasis(edge)) ? 'precise' : 'heuristic';
}

function span(node: ProgramGraphNode): number {
    return (node.endLine ?? Number.MAX_SAFE_INTEGER) - (node.startLine ?? 0);
}

/**
 * Keeps the innermost function or method per call site. A class-level caller survives only when it
 * is the only caller found (a call in a class body).
 */
export function innermostPerSite<T>(entries: Array<{ site: string; caller: ProgramGraphNode; value: T }>): Array<{ caller: ProgramGraphNode; value: T }> {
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

export interface DirectCallerSite {
    /** The innermost graph unit containing the call. */
    caller: ProgramGraphNode;
    edge: ProgramGraphEdge;
    /** Call line, when the graph recorded it. */
    line: number | undefined;
    basis: string;
    precision: CallerPrecision;
}

/** Direct callers of one graph node, one entry per call site, sorted by file and line. */
export function directCallerSites(graph: CallerGraph, nodeId: string): DirectCallerSite[] {
    const inbound = graph.getInboundEdges(nodeId).filter(isParsedCallEdge);
    return innermostPerSite(inbound.flatMap(edge => {
        const caller = graph.getNode(edge.from);
        return caller ? [{ site: `${caller.filePath}|${edgeLine(edge) ?? `?${edge.from}`}`, caller, value: edge }] : [];
    }))
        .map(({ caller, value }) => ({ caller, edge: value, line: edgeLine(value), basis: edgeBasis(value), precision: precisionOf(value) }))
        .sort((a, b) => a.caller.filePath.localeCompare(b.caller.filePath) || (a.line ?? 0) - (b.line ?? 0));
}

export interface PossibleCallerSite {
    caller: ProgramGraphNode;
    call: ProgramGraphUnresolvedCall;
}

/**
 * Call sites the graph could not resolve whose callee text ends in `symbol` (`obj.symbol(`): they
 * may call this definition or another one of the same name. Never counted as callers.
 */
export function possibleCallerSites(graph: CallerGraph, unresolved: ProgramGraphUnresolvedCall[], symbol: string): PossibleCallerSite[] {
    return innermostPerSite(unresolved
        .filter(u => (u.callee.split('.').pop() ?? u.callee).replace(/\(\)$/, '') === symbol)
        .flatMap(u => {
            const caller = graph.getNode(u.from);
            return caller ? [{ site: `${u.filePath}|${u.line}|${u.callee}`, caller, value: u }] : [];
        }))
        // Graph order, unsorted: the relations template groups lines in first-seen order.
        .map(({ caller, value }) => ({ caller, call: value }));
}
