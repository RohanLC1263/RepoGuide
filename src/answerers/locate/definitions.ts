import * as path from 'path';
import { ProgramGraphNode } from '../../graph/programGraphTypes';
import { SymbolEntry } from '../../store/storeTypes';

/**
 * Every definition the index knows, in one shape, for `locate` and `existence` (T-022).
 *
 * Two stores hold definitions: the program graph (functions, methods and classes, 1-based lines,
 * repo-relative paths) and the symbol index (also constants and interfaces; 0-based lines and
 * absolute paths, ledger #124). The graph is preferred; the symbol index adds only the kinds the
 * graph does not hold. Instantiations are never definitions.
 */

export interface IndexedDefinition {
    /** The bare name. */
    symbol: string;
    /** `Class.method` for a method, else the name. */
    label: string;
    kind: string;
    /** Repo-relative, forward slashes. */
    file: string;
    /** 1-based. */
    line: number;
    endLine?: number;
    className?: string;
    source: 'program_graph' | 'symbol_index' | 'working_tree';
    /** For a working-tree match: the line's text. */
    text?: string;
}

export interface DefinitionSource {
    all(): IndexedDefinition[];
    named(name: string): IndexedDefinition[];
    indexedFileCount(): number;
}

export interface GraphNodes {
    getAllNodes?(): ProgramGraphNode[];
    isLoaded?(): boolean;
}

export interface SymbolTable {
    getAllSymbols(): SymbolEntry[];
}

const GRAPH_KINDS = new Set(['function', 'method', 'class']);
const SYMBOL_KINDS_EXTRA = new Set(['constant', 'interface']);

function toRepoRelative(root: string, file: string): string | undefined {
    const normal = file.replace(/\\/g, '/');
    if (!path.isAbsolute(file) && !/^[A-Za-z]:\//.test(normal)) {
        return normal.replace(/^\.\//, '');
    }
    const rel = path.relative(path.resolve(root), path.resolve(file));
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
        return undefined;
    }
    return rel.split(path.sep).join('/');
}

export function definitionsFrom(workspaceRoot: string, graph: GraphNodes | null | undefined, symbols: SymbolTable | null | undefined): DefinitionSource {
    let cache: IndexedDefinition[] | undefined;
    let byName: Map<string, IndexedDefinition[]> | undefined;
    let fileCount = 0;
    const build = () => {
        if (cache) {
            return;
        }
        const out: IndexedDefinition[] = [];
        const files = new Set<string>();
        const graphNodes = graph && graph.isLoaded?.() !== false ? graph.getAllNodes?.() ?? [] : [];
        for (const n of graphNodes) {
            files.add(n.filePath);
            if (GRAPH_KINDS.has(n.type) && n.symbol) {
                out.push({
                    symbol: n.symbol,
                    label: n.className && n.type !== 'class' ? `${n.className}.${n.symbol}` : n.symbol,
                    kind: n.type,
                    file: n.filePath.replace(/\\/g, '/'),
                    line: n.startLine ?? 1,
                    ...(n.endLine ? { endLine: n.endLine } : {}),
                    ...(n.className ? { className: n.className } : {}),
                    source: 'program_graph'
                });
            }
        }
        const haveGraph = graphNodes.length > 0;
        const seen = new Set(out.map(d => `${d.file}:${d.line}:${d.symbol}`));
        for (const s of symbols?.getAllSymbols() ?? []) {
            // Destructuring patterns (`{ a, b }`) are stored as constants by the symbol extractor;
            // they are not definitions of a name.
            if (s.kind === 'instantiation' || (haveGraph && !SYMBOL_KINDS_EXTRA.has(s.kind)) || !/^[A-Za-z_$][\w$]*$/.test(s.name)) {
                continue;
            }
            const file = toRepoRelative(workspaceRoot, s.filePath);
            if (!file) {
                continue;
            }
            files.add(file);
            // The symbol index stores 0-based lines.
            const line = s.startLine + 1;
            const key = `${file}:${line}:${s.name}`;
            if (seen.has(key)) {
                continue;
            }
            seen.add(key);
            out.push({ symbol: s.name, label: s.name, kind: s.kind, file, line, endLine: s.endLine + 1, source: 'symbol_index' });
        }
        out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
        cache = out;
        byName = new Map();
        for (const d of out) {
            const list = byName.get(d.symbol) ?? [];
            list.push(d);
            byName.set(d.symbol, list);
        }
        fileCount = files.size;
    };
    return {
        all: () => { build(); return cache as IndexedDefinition[]; },
        named: (name: string) => { build(); return byName?.get(name) ?? []; },
        indexedFileCount: () => { build(); return fileCount; }
    };
}
