// Program Graph v1 — Type definitions

export type ProgramGraphNodeType =
    | 'file'
    | 'logical_unit'
    | 'function'
    | 'method'
    | 'class'
    | 'constant'
    | 'assignment'
    | 'call_site'
    | 'instantiation'
    | 'import'
    | 'prompt_template';

import { LogicalUnitRole } from '../indexing/logicalUnitTypes';

export type ProgramGraphEdgeType =
    | 'contains'
    | 'imports'
    | 'calls'
    | 'instantiates'
    | 'reads'
    | 'assigns'
    | 'decorates'
    | 'calls_method'
    | 'implements_interface'
    | 'references'
    | 'fallback_to'
    // Issue #3 sub-capability 1: a route handler invoked by a web framework's own dispatch
    // (e.g. FastAPI calling a function decorated `@app.post(...)` when a matching request
    // arrives) rather than by a literal call expression anywhere in this repo's source -- no
    // such call site exists for the graph builder's other edge types to find. Deliberately a
    // distinct type from `calls`, not folded into it: a literal call site and a framework
    // dispatch are different confidence tiers (this edge's existence rests on trusting a
    // decorator-pattern classification, not on parsing an actual call expression), and
    // getDependents() surfaces it in its own bucket for the same reason -- see
    // programGraphStore.ts and docs/engineering-log/ISSUES_3_5_BUILD_DECISION_2026-09-07.md.
    // Scoped to the anchored, low-false-positive 'route' decorator classification only --
    // NOT the looser 'task'/'event_handler' substring-matched classifications, which the same
    // report names as carrying real false-positive risk that hasn't been hardened yet.
    | 'invoked_by_framework_route'
    // Issue #3 sub-capability 2 (bare-identifier case only -- see
    // ISSUES_3_FASTAPI_REGISTRATION_PATTERNS_RESEARCH_2026-09-07.md): a function registered via
    // `FastAPI(lifespan=<identifier>)` / `APIRouter(lifespan=<identifier>)`. Distinct from
    // `invoked_by_framework_route` even though both surface through getDependents()'s same
    // `frameworkInvokers` bucket at the same confidence tier -- they're different registration
    // mechanisms (decorator vs. keyword argument), worth telling apart in the edge/metadata
    // layer for future debugging or filtering even where the API-level bucket doesn't
    // distinguish them today.
    | 'invoked_by_framework_lifespan';

export interface ProgramGraphNode {
    /** Unit ID, fact ID, or synthetic file ID (file::{filePath}). */
    id: string;
    uuid?: string;
    type: ProgramGraphNodeType;
    symbol?: string;
    filePath: string;
    startLine?: number;
    endLine?: number;
    role: LogicalUnitRole;
}

export interface ProgramGraphEdge {
    from: string;
    to: string;
    type: ProgramGraphEdgeType;
    /** 0–1, used for ranking graph-expanded evidence. */
    weight: number;
    metadata?: Record<string, unknown>;
}

export interface ProgramGraph {
    version: string;
    builtAt: string;
    repoRoot: string;
    nodeCount: number;
    edgeCount: number;
    nodes: Record<string, ProgramGraphNode>;
    edges: ProgramGraphEdge[];
}
