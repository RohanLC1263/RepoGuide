import * as path from 'path';
import * as fs from 'fs';
import { getCallGraphFilePath } from '../comprehension/callGraph/callGraphArtifact';
import { unwrapArtifact } from '../comprehension/schema-versions';
import { FunctionCallGraph } from '../comprehension/types';

export interface FlowArtifactState {
    behavioralPaths: any | null;
    /** The FunctionCallGraph CallGraphBuilderV2 actually persists (unwrapped), or null. */
    callGraph: FunctionCallGraph | null;
}

/**
 * ARTIFACT FIX (ledger #27). The call graph used to be read from
 * `understanding/call_graph_v2.json` in a `{caller:{relativePath,symbol}, callee:{...}}` edge
 * shape. Neither matches anything a current builder writes: CallGraphBuilderV2 persists a
 * FunctionCallGraph (`edges: {from, to}` node ids into `nodes`) at the .repoguide root, and the
 * only `call_graph_v2.json` found on disk (yarn, 2026-07-03) was left by a since-deleted gap-fill
 * builder. So flow scoring saw no call graph on axios/CraftConnect and scored every flow question
 * 0. It now reads the builder's own location through the shared path helper.
 *
 * `behavioral_paths.json` is still read from understanding/, where the declared-but-unbuilt
 * `behavioral_paths` stage would write it -- it exists on no current repo.
 */
export function loadFlowArtifacts(understandingDir: string, repoguideDir: string = path.dirname(understandingDir)): FlowArtifactState {
    let behavioralPaths = null;
    let callGraph = null;

    try {
        const bpPath = path.join(understandingDir, 'behavioral_paths.json');
        if (fs.existsSync(bpPath)) {
            behavioralPaths = JSON.parse(fs.readFileSync(bpPath, 'utf8'));
        }
    } catch (e) {
        // Handle gracefully
    }

    try {
        const cgPath = getCallGraphFilePath(repoguideDir);
        if (fs.existsSync(cgPath)) {
            callGraph = unwrapArtifact<FunctionCallGraph>(JSON.parse(fs.readFileSync(cgPath, 'utf8')));
        }
    } catch (e) {
        // Handle gracefully
    }

    return { behavioralPaths, callGraph };
}

function normalizePath(p: string, workspaceRoot: string): string {
    const normalized = p.replace(/\\/g, '/').toLowerCase();
    const root = workspaceRoot.replace(/\\/g, '/').toLowerCase();
    return normalized.startsWith(root + '/') ? normalized.slice(root.length + 1) : normalized;
}

export function flowArtifactsContainExpectedPath(
    state: FlowArtifactState,
    files: string[],
    symbols: string[],
    workspaceRoot: string
): { score: 0 | 1 | 2; notes: string[] } {
    const notes: string[] = [];
    const expectedFiles = new Set(files.map(f => normalizePath(f, workspaceRoot)));
    const expectedSymbols = new Set(symbols.map(s => s.toLowerCase()));
    
    if (expectedFiles.size === 0 && expectedSymbols.size === 0) {
        return { score: 0, notes: ["No files or symbols to check in flow artifacts."] };
    }

    const matchedFiles = new Set<string>();
    const matchedSymbols = new Set<string>();

    if (state.behavioralPaths && state.behavioralPaths.paths) {
        for (const p of state.behavioralPaths.paths) {
            if (p.entryPointFile) {
                const normPath = normalizePath(p.entryPointFile, workspaceRoot);
                if (expectedFiles.has(normPath)) matchedFiles.add(normPath);
            }
            if (p.entryPointSymbol) {
                const sym = p.entryPointSymbol.toLowerCase();
                if (expectedSymbols.has(sym)) matchedSymbols.add(sym);
            }
            if (p.happyPath) {
                for (const step of p.happyPath) {
                    if (step.relativePath) {
                        const normPath = normalizePath(step.relativePath, workspaceRoot);
                        if (expectedFiles.has(normPath)) matchedFiles.add(normPath);
                    }
                    if (step.symbol) {
                        const sym = step.symbol.toLowerCase();
                        if (expectedSymbols.has(sym)) matchedSymbols.add(sym);
                    }
                }
            }
        }
    }

    const graph = state.callGraph;
    if (graph && Array.isArray(graph.edges) && graph.nodes) {
        const visit = (nodeId: string) => {
            const node = graph.nodes[nodeId];
            if (!node) {
                return;
            }
            const normPath = normalizePath(node.filePath, workspaceRoot);
            if (expectedFiles.has(normPath)) matchedFiles.add(normPath);
            // functionName is the bare name (`toString`); the node id's suffix may be qualified
            // (`AxiosHeaders.toString`). Accept either spelling of an expected symbol.
            const bare = node.functionName.toLowerCase();
            const qualified = nodeId.slice(nodeId.lastIndexOf('::') + 2).toLowerCase();
            for (const sym of [bare, qualified]) {
                if (expectedSymbols.has(sym)) matchedSymbols.add(sym);
            }
        };
        for (const edge of graph.edges) {
            visit(edge.from);
            visit(edge.to);
        }
    }

    const totalExpected = expectedFiles.size + expectedSymbols.size;
    const totalMatched = matchedFiles.size + matchedSymbols.size;
    
    if (totalMatched === 0) {
        notes.push("Flow artifacts did not contain any expected files or symbols.");
        return { score: 0, notes };
    }
    
    if (totalMatched >= totalExpected) {
        notes.push(`Flow artifacts contained all ${totalExpected} expected items.`);
        return { score: 2, notes };
    }

    const ratio = totalMatched / totalExpected;
    if (ratio >= 0.5) {
        notes.push(`Flow artifacts contained most expected items (${totalMatched}/${totalExpected}).`);
        return { score: 2, notes };
    }

    notes.push(`Flow artifacts contained only partial expected items (${totalMatched}/${totalExpected}).`);
    return { score: 1, notes };
}

export class FlowArtifactInspector {
    constructor(a?:any, b?:any) {}
    async inspect() { return {}; }
}
