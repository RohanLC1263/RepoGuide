import { FunctionCallGraph, FunctionNode } from '../comprehension/types';
import { UnnamedRelationClaim, detectUnnamedRelationClaims } from './relationClaimVerifier';

/**
 * Verifies "`<symbolA>` calls `<symbolB>`" claims (ledger #12's unnamed half, `sm_bool_3`'s
 * shape) against `CallGraphBuilderV2`'s persisted output -- `call_graph_v1.json`, loaded via
 * `callGraphArtifact.ts` -- rather than re-reading a file, because unnamed claims name no file.
 *
 * WHY THIS GRAPH, NOT `ProgramGraphStore`/`DeadFileGraphLookup`. A symbol-scoped usage check
 * built on that graph was withdrawn (`LIMITATIONS.md` §2.1): it inherited `deadFileDetector`'s
 * ~38%/13% inbound-edge precision wall and `ProgramGraphStore`'s lowercased bare-name symbol
 * index (where `execute` unifies every agent method with sqlite3's `cursor.execute`), and it
 * false-negatived on `app.add_middleware(ObservabilityMiddleware)` -- a real, framework-wired
 * use with no direct call edge. `CallGraphBuilderV2`'s graph is separately, better measured
 * (`REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md` §4: 68.6%-97.2% resolution against calls whose
 * target name is defined somewhere in the repo, high precision on found edges) and this module
 * resolves symbols by exact, case-sensitive `functionName` equality against `graph.nodes`
 * directly -- never through the graph's own internal edge-resolution symbol lookup, which
 * lowercases names for its own matching (`edgeResolver.ts`'s `buildSymbolLookup`) and would
 * reintroduce the same collision class this module exists to avoid.
 *
 * ONE-SIDED BY CONSTRUCTION (ledger #12's scoping, carried over unchanged): recall is
 * incomplete and incompleteness cannot be proven, so a found edge supports the claim, but a
 * missing edge only means "this graph did not resolve it" -- it downgrades to unconfirmed,
 * never to refuted. `app.add_middleware(ObservabilityMiddleware)`-shaped claims (a real
 * relationship a static call graph cannot see -- the callee is passed as a value, not invoked)
 * MUST land as unconfirmed here, not silently treated as false; that is what "one-sided" means.
 *
 * AMBIGUITY: if a claimed symbol's bare name matches more than one node, the claim is skipped
 * rather than guessed at -- the same discipline `relationClaimVerifier.ts` already applies to
 * ambiguous subjects in the named-claim shape.
 */
export interface UnnamedRelationOutcome extends UnnamedRelationClaim {
    status: 'supported' | 'unconfirmed' | 'skipped';
}

function resolveNodesByName(graph: FunctionCallGraph, name: string): FunctionNode[] {
    const matches: FunctionNode[] = [];
    for (const node of Object.values(graph.nodes)) {
        if (node.functionName === name) {
            matches.push(node);
        }
    }
    return matches;
}

/**
 * Evaluates every unnamed relation claim in `answer` against `graph`. `graph` is `null` when no
 * call graph is available for this repository (e.g. Ruby, which the comprehension pipeline
 * currently builds zero call-graph functions for -- `REPOGUIDE_CAPABILITY_REPORT_2026-09-14.md`
 * §4.3) -- every claim is then `skipped`, never treated as unconfirmed or refuted, since there
 * is no basis to say anything about it either way.
 *
 * Exported for direct testing of all three outcomes; `verifyUnnamedRelationClaims` below is the
 * thin wrapper `AnswerGate` actually calls.
 */
export function evaluateUnnamedRelationClaims(answer: string, graph: FunctionCallGraph | null): UnnamedRelationOutcome[] {
    const claims = detectUnnamedRelationClaims(answer);
    if (claims.length === 0) {
        return [];
    }
    return claims.map(claim => {
        if (!graph) {
            return { ...claim, status: 'skipped' as const };
        }
        const nodesA = resolveNodesByName(graph, claim.symbolA);
        const nodesB = resolveNodesByName(graph, claim.symbolB);
        if (nodesA.length !== 1 || nodesB.length !== 1) {
            return { ...claim, status: 'skipped' as const };
        }
        const [nodeA] = nodesA;
        const [nodeB] = nodesB;
        const edgeFound = graph.edges.some(e => e.from === nodeA.id && e.to === nodeB.id);
        return { ...claim, status: edgeFound ? ('supported' as const) : ('unconfirmed' as const) };
    });
}

/** Claims that resolved unambiguously but found no connecting edge -- the only outcome that
 *  produces gate action (downgrade + caveat). `supported` needs no action; `skipped` is
 *  deliberately silent, per the one-sided design above. */
export function verifyUnnamedRelationClaims(answer: string, graph: FunctionCallGraph | null): UnnamedRelationClaim[] {
    return evaluateUnnamedRelationClaims(answer, graph)
        .filter((o): o is UnnamedRelationOutcome & { status: 'unconfirmed' } => o.status === 'unconfirmed')
        .map(({ symbolA, symbolB, context }) => ({ symbolA, symbolB, context }));
}
