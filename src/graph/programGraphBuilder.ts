import * as fs from 'fs';
import * as path from 'path';
import { resolveImportToFiles } from './importResolver';
import { LogicalUnitStore } from '../store/logicalUnitStore';
import { FactStore } from '../store/factStore';
import { LogicalUnit, LogicalUnitType } from '../indexing/logicalUnitTypes';
import { FactRecord } from '../indexing/factTypes';
import { EntryPoint, EntryPointsIndex } from '../comprehension/entryPointDetector';
import { ProgramGraphCallResolver } from './programGraphCallResolver';
import {
    ProgramGraph,
    ProgramGraphNode,
    ProgramGraphEdge,
    ProgramGraphNodeType,
    ProgramGraphEdgeType,
    ProgramGraphUnresolvedCall
} from './programGraphTypes';

/** Single synthetic node representing "the web framework's own request dispatcher" --
 * conceptually one dispatcher, not one per file, so every framework-route edge in the graph
 * shares this one source node rather than inventing a node per file. */
const FRAMEWORK_ROUTE_DISPATCH_NODE_ID = 'framework::route_dispatch';

/** Single synthetic node representing "the ASGI lifespan protocol" -- the thing that actually
 * calls whatever is registered via `lifespan=` at process startup/shutdown. Kept distinct from
 * `FRAMEWORK_ROUTE_DISPATCH_NODE_ID`: a different real mechanism (startup/shutdown lifecycle,
 * not per-request routing), even though both currently surface through the same
 * `frameworkInvokers` getDependents() bucket. */
const FRAMEWORK_LIFESPAN_DISPATCH_NODE_ID = 'framework::lifespan_dispatch';

/**
 * Builds a ProgramGraph from existing LogicalUnitStore and FactStore data.
 * Does not re-parse any source files.
 */
export class ProgramGraphBuilder {

    async build(
        unitStore: LogicalUnitStore,
        factStore: FactStore,
        repoRoot: string
    ): Promise<ProgramGraph> {
        const nodes: Record<string, ProgramGraphNode> = {};
        const edges: ProgramGraphEdge[] = [];
        const symbolCache = new Map<string, string[]>(); // symbol name → unit IDs

        // Step 1: Load all unit indexes
        const allUnits = await unitStore.listIndexes({ limit: Number.POSITIVE_INFINITY });

        // Step 2: Create file nodes and unit nodes
        const fileNodes = new Set<string>();
        for (const unit of allUnits) {
            // File node (synthetic)
            const fileNodeId = `file::${unit.filePath}`;
            if (!fileNodes.has(fileNodeId)) {
                fileNodes.add(fileNodeId);
                const fileStem = unit.filePath.split(/[\\/]/).pop()?.split('.')[0] || undefined;
                nodes[fileNodeId] = {
                    id: fileNodeId,
                    type: 'file',
                    symbol: fileStem,
                    filePath: unit.filePath,
                    role: unit.role
                };
            }

            // Unit node
            const nodeType = mapUnitTypeToGraphNodeType(unit.type);
            nodes[unit.id] = {
                id: unit.id,
                uuid: unit.uuid,
                type: nodeType,
                symbol: unit.symbol,
                filePath: unit.filePath,
                startLine: unit.startLine,
                endLine: unit.endLine,
                role: unit.role
            };

            // Index symbol → node IDs for resolution
            if (unit.symbol) {
                const key = unit.symbol.toLowerCase();
                if (!symbolCache.has(key)) {
                    symbolCache.set(key, []);
                }
                symbolCache.get(key)!.push(unit.id);
            }

            // Contains edge: file → unit
            edges.push({
                from: fileNodeId,
                to: unit.id,
                type: 'contains',
                weight: 1.0
            });
        }

        // Step 3: Containment edges from parentUnitId (unit → child unit)
        const fullUnits: LogicalUnit[] = [];
        for (const unit of allUnits) {
            // Load full unit to get parentUnitId and metadata
            const fullUnit = await unitStore.getUnit(unit.id);
            if (!fullUnit) continue;
            fullUnits.push(fullUnit);
            if (fullUnit.metadata?.className) {
                nodes[unit.id].className = fullUnit.metadata.className;
            }

            if (fullUnit.parentUnitId && nodes[fullUnit.parentUnitId]) {
                edges.push({
                    from: fullUnit.parentUnitId,
                    to: unit.id,
                    type: 'contains',
                    weight: 1.0
                });
            }

            // Reads edges from metadata
            if (fullUnit.metadata?.readsSymbols) {
                for (const sym of fullUnit.metadata.readsSymbols) {
                    const targetIds = symbolCache.get(sym.toLowerCase());
                    if (targetIds) {
                        for (const targetId of targetIds.slice(0, 3)) {
                            if (targetId !== unit.id) {
                                edges.push({
                                    from: unit.id,
                                    to: targetId,
                                    type: 'reads',
                                    weight: 0.8
                                });
                            }
                        }
                    }
                }
            }

            // Assigns edges from metadata
            if (fullUnit.metadata?.writesSymbols) {
                for (const sym of fullUnit.metadata.writesSymbols) {
                    const targetIds = symbolCache.get(sym.toLowerCase());
                    if (targetIds) {
                        for (const targetId of targetIds.slice(0, 3)) {
                            if (targetId !== unit.id) {
                                edges.push({
                                    from: unit.id,
                                    to: targetId,
                                    type: 'assigns',
                                    weight: 0.7
                                });
                            }
                        }
                    }
                }
            }
        }

        // Step 4: Build edges from facts. Call-type facts go through the receiver-aware resolver
        // (ledger #93); a call it cannot decide becomes an unresolved record, not a guessed edge.
        const edgeFacts = await this.loadEdgeFacts(factStore);
        const fieldAssignmentFacts = (await factStore.findByType('assignment', { limit: Number.POSITIVE_INFINITY }))
            .filter(f => typeof f.symbol === 'string' && /^(this|self)\./.test(f.symbol));
        const callResolver = new ProgramGraphCallResolver(
            fullUnits,
            [...edgeFacts, ...fieldAssignmentFacts],
            candidate => Object.prototype.hasOwnProperty.call(nodes, `file::${candidate}`)
        );
        const unresolvedCalls = new Map<string, ProgramGraphUnresolvedCall>();
        for (const fact of edgeFacts) {
            this.addFactEdge(fact, edges, nodes, symbolCache, callResolver, unresolvedCalls);
        }

        // Step 5: Framework-route edges from entry_points.json (issue #3 sub-capability 1).
        // Best-effort and silent on absence: entry_points.json only exists once a repo has been
        // reindexed after this feature shipped, and every other artifact this builder reads
        // (unit/fact stores) already tolerates being asked to build without every optional
        // upstream artifact present.
        const entryPointsIndex = this.loadEntryPointsIndex(repoRoot);
        this.addFrameworkRouteEdges(entryPointsIndex, edges, nodes);

        // Step 6: Framework-lifespan edges from entry_points.json (issue #3 sub-capability 2,
        // bare-identifier case). Same tolerant-of-absence contract as Step 5.
        this.addFrameworkLifespanEdges(entryPointsIndex, edges, nodes);

        return {
            version: '1.0.0',
            builtAt: new Date().toISOString(),
            repoRoot,
            nodeCount: Object.keys(nodes).length,
            edgeCount: edges.length,
            nodes,
            edges,
            unresolvedCalls: [...unresolvedCalls.values()]
        };
    }

    /**
     * Adds `invoked_by_framework_route` edges from entry_points.json, scoped to entries
     * classified `type: 'http_route'` with `detectionSource: 'decorator'` specifically -- the
     * anchored-regex classification (`/^(router|app)\.(get|post|put|delete|patch|options|head)$/`
     * in typeDecoratorInheritanceBuilders.ts's inferDecoratorRole) that
     * ISSUES_3_5_BUILD_DECISION_2026-09-07.md's risk assessment found has low false-positive
     * risk. Deliberately excludes `detectionSource: 'pattern'` (a different, separately-scoped
     * detection strategy) and every non-route entry point type ('task'/'event_handler'/etc.,
     * whose looser substring-matched classification that same report flagged as unhardened).
     */
    /** Loads and lightly validates entry_points.json, shared by every entry-point-driven edge
     * step. Returns null on absence or any parse/shape problem -- every caller must already
     * tolerate this (entry_points.json only exists once a repo has been reindexed after issue
     * #3's features shipped). */
    private loadEntryPointsIndex(repoRoot: string): EntryPointsIndex | null {
        const entryPointsPath = path.join(repoRoot, '.repoguide', 'understanding', 'entry_points.json');
        if (!fs.existsSync(entryPointsPath)) {
            return null;
        }
        try {
            const raw = JSON.parse(fs.readFileSync(entryPointsPath, 'utf-8'));
            // Tolerates both a bare EntryPointsIndex and the wrapArtifact() envelope
            // (`{ ..., data: EntryPointsIndex }`) other understanding artifacts are wrapped in,
            // since this pass doesn't force writeUnderstandingArtifact's envelope convention
            // onto this reader if it's ever written a different way in the future.
            const index = (raw && typeof raw === 'object' && 'entryPoints' in raw) ? raw : raw.data;
            if (!index || !Array.isArray(index.entryPoints)) {
                return null;
            }
            return index;
        } catch {
            return null;
        }
    }

    private addFrameworkRouteEdges(
        index: EntryPointsIndex | null,
        edges: ProgramGraphEdge[],
        nodes: Record<string, ProgramGraphNode>
    ): void {
        if (!index) {
            return;
        }

        const routeEntryPoints = index.entryPoints.filter(
            (ep: EntryPoint) => ep.type === 'http_route' && ep.detectionSource === 'decorator'
        );
        if (routeEntryPoints.length === 0) {
            return;
        }

        let dispatchNodeAdded = false;
        for (const ep of routeEntryPoints) {
            const targetId = this.resolveEntryPointUnitId(ep, nodes);
            if (!targetId) {
                continue;
            }
            if (!dispatchNodeAdded) {
                nodes[FRAMEWORK_ROUTE_DISPATCH_NODE_ID] = {
                    id: FRAMEWORK_ROUTE_DISPATCH_NODE_ID,
                    type: 'logical_unit',
                    symbol: 'route_dispatch',
                    filePath: '<framework>',
                    role: 'implementation'
                };
                dispatchNodeAdded = true;
            }
            edges.push({
                from: FRAMEWORK_ROUTE_DISPATCH_NODE_ID,
                to: targetId,
                type: 'invoked_by_framework_route',
                // Lower than a literal 'calls' edge's typical weight (0.8) -- this rests on
                // trusting a decorator-pattern classification, not on parsing an actual call
                // expression, and callers of getDependents() should be able to tell the two
                // apart by edge type rather than by weight alone, but the weight itself should
                // still reflect the lower-certainty basis.
                weight: 0.75,
                metadata: {
                    httpMethod: ep.httpMethod,
                    routePath: ep.routePath,
                    entryPointId: ep.id,
                    detectionSource: ep.detectionSource
                }
            });
        }
    }

    /** Adds `invoked_by_framework_lifespan` edges (issue #3 sub-capability 2, bare-identifier
     * case) from entry_points.json, scoped to entries classified
     * `type: 'framework_lifespan'` with `detectionSource: 'keyword_argument'` -- the only shape
     * `EntryPointDetector.detectLifespanRegistrations()` produces (the other real shapes found
     * by ISSUES_3_FASTAPI_REGISTRATION_PATTERNS_RESEARCH_2026-09-07.md --
     * `partial(...)`-wrapped, instance-variable, list-of-callables -- are none of them detected
     * upstream, so this filter is defensive/future-proofing rather than load-bearing today). */
    private addFrameworkLifespanEdges(
        index: EntryPointsIndex | null,
        edges: ProgramGraphEdge[],
        nodes: Record<string, ProgramGraphNode>
    ): void {
        if (!index) {
            return;
        }

        const lifespanEntryPoints = index.entryPoints.filter(
            (ep: EntryPoint) => ep.type === 'framework_lifespan' && ep.detectionSource === 'keyword_argument'
        );
        if (lifespanEntryPoints.length === 0) {
            return;
        }

        let dispatchNodeAdded = false;
        for (const ep of lifespanEntryPoints) {
            const targetId = this.resolveEntryPointUnitId(ep, nodes);
            if (!targetId) {
                continue;
            }
            if (!dispatchNodeAdded) {
                nodes[FRAMEWORK_LIFESPAN_DISPATCH_NODE_ID] = {
                    id: FRAMEWORK_LIFESPAN_DISPATCH_NODE_ID,
                    type: 'logical_unit',
                    symbol: 'lifespan_dispatch',
                    filePath: '<framework>',
                    role: 'implementation'
                };
                dispatchNodeAdded = true;
            }
            edges.push({
                from: FRAMEWORK_LIFESPAN_DISPATCH_NODE_ID,
                to: targetId,
                type: 'invoked_by_framework_lifespan',
                // Same reasoning as invoked_by_framework_route's weight: below a literal
                // 'calls' edge, reflecting that this rests on a keyword-argument
                // identifier-resolution classification, not a parsed call site.
                weight: 0.75,
                metadata: {
                    entryPointId: ep.id,
                    detectionSource: ep.detectionSource
                }
            });
        }
    }

    /** Resolves an entry point's (relativePath, symbol) to a real unit node id, preferring an
     * exact same-file symbol match and falling back to matching only the last dot-segment (for
     * a method entry point resolved against a unit whose own `symbol` field is the bare method
     * name rather than `ClassName.methodName`). Returns null rather than guessing across files
     * if nothing in the entry point's own file matches -- a wrong edge asserting framework
     * invocation is worse than no edge at all. */
    private resolveEntryPointUnitId(
        ep: EntryPoint,
        nodes: Record<string, ProgramGraphNode>
    ): string | null {
        const normalizedEpPath = ep.relativePath.replace(/\\/g, '/');
        const symbolLower = ep.symbol.toLowerCase();
        const lastSegmentLower = symbolLower.split('.').pop() || symbolLower;

        let fallback: string | null = null;
        for (const [id, node] of Object.entries(nodes)) {
            if (!node.symbol) continue;
            const normalizedNodePath = node.filePath.replace(/\\/g, '/');
            if (normalizedNodePath !== normalizedEpPath) continue;

            const nodeSymbolLower = node.symbol.toLowerCase();
            if (nodeSymbolLower === symbolLower) {
                return id;
            }
            if (nodeSymbolLower === lastSegmentLower && !fallback) {
                fallback = id;
            }
        }
        return fallback;
    }

    private async loadEdgeFacts(factStore: FactStore): Promise<FactRecord[]> {
        const edgeFactTypes = [
            'call_site', 'instantiation', 'import',
            'fallback_chain', 'dependency_injection',
            'calls_method', 'implements_interface'
        ] as const;

        const allFacts: FactRecord[] = [];
        for (const ft of edgeFactTypes) {
            // No cap: a fixed { limit: 5000 } silently dropped the tail of each
            // edge-fact type on large repos (queryFacts orders by confidence,
            // filePath, startLine, so alphabetically-later files fell off). On
            // CraftConnect there are 12k+ call_site and 7k+ calls_method facts,
            // and app/main.py's call_site facts sorted past position 5000 -- so
            // its call/instantiation edges were never built. queryFacts skips the
            // SQL LIMIT clause entirely when limit is POSITIVE_INFINITY. These
            // rows are small; loading all of them is cheap relative to the rest
            // of indexing.
            const facts = await factStore.findByType(ft, { limit: Number.POSITIVE_INFINITY });
            allFacts.push(...facts);
        }
        return allFacts;
    }

    private addFactEdge(
        fact: FactRecord,
        edges: ProgramGraphEdge[],
        nodes: Record<string, ProgramGraphNode>,
        symbolCache: Map<string, string[]>,
        callResolver: ProgramGraphCallResolver,
        unresolvedCalls: Map<string, ProgramGraphUnresolvedCall>
    ): void {
        const sourceId = fact.unitId;
        if (!nodes[sourceId]) return;

        const symbolStr = typeof fact.value === 'string'
            ? fact.value
            : (fact.symbol || '');

        // One target per call, chosen by the receiver (self/this, a typed field or variable, an
        // imported module or class) -- or an unresolved record. This replaced linking every call to
        // up to 3 same-name definitions with no receiver check (ledger #93), which produced e.g.
        // `self.incr` in Cache.decr -> Cache/DjangoCache/FanoutCache.incr and `new Error` -> an
        // `error` getter.
        const linkCall = (calleeText: string, isConstructor: boolean, edge: (targetId: string, basis: string) => ProgramGraphEdge) => {
            if (callResolver.isOwnSignatureMisparse(sourceId, fact.startLine, calleeText)) {
                return;
            }
            const resolution = callResolver.resolve(sourceId, calleeText, isConstructor);
            if (resolution.kind === 'resolved') {
                if (resolution.targetId !== sourceId) {
                    const built = edge(resolution.targetId, resolution.basis);
                    // A fact from the extractor's regex fallback (confidence 'medium') is not a
                    // parsed call site -- it also matches doctest lines such as `>>> deque = Deque()`
                    // inside docstrings. Kept, but marked, so call-edge facts can leave it out.
                    if (fact.confidence !== 'high') {
                        built.metadata = { ...built.metadata, fromRegexFallback: true };
                    }
                    edges.push(built);
                }
            } else if (resolution.kind === 'unresolved') {
                const key = `${sourceId}|${fact.startLine}|${calleeText}`;
                if (!unresolvedCalls.has(key)) {
                    unresolvedCalls.set(key, {
                        from: sourceId,
                        callee: calleeText,
                        filePath: fact.filePath,
                        line: fact.startLine,
                        candidateCount: resolution.candidateCount
                    });
                }
            }
        };

        switch (fact.factType) {
            case 'call_site': {
                const isConstructor = (fact.sourceText ?? '').trimStart().startsWith('new ');
                linkCall(symbolStr, isConstructor, (targetId, resolution) => ({
                    from: sourceId,
                    to: targetId,
                    type: 'calls',
                    weight: 0.8,
                    metadata: { callee: symbolStr, resolution, line: fact.startLine }
                }));
                break;
            }
            case 'calls_method': {
                // symbolStr is Object.method.
                const calleeSymbol = symbolStr.split('.').pop() || symbolStr;
                linkCall(symbolStr, false, (targetId, resolution) => ({
                    from: sourceId,
                    to: targetId,
                    type: 'calls_method',
                    weight: 0.9,
                    metadata: { method: calleeSymbol, fullCall: symbolStr, resolution, line: fact.startLine }
                }));
                break;
            }
            case 'implements_interface': {
                const interfaceSymbol = symbolStr.split('.').pop() || symbolStr;
                const targetIds = symbolCache.get(interfaceSymbol.toLowerCase());
                if (targetIds) {
                    for (const targetId of targetIds.slice(0, 3)) {
                        if (targetId !== sourceId) {
                            edges.push({
                                from: sourceId,
                                to: targetId,
                                type: 'implements_interface',
                                weight: 1.0,
                                metadata: { interface: interfaceSymbol }
                            });
                        }
                    }
                }
                break;
            }
            case 'instantiation': {
                // The class being instantiated lives in fact.value.instantiatedClass
                // (instantiation facts are valueKind 'ast_node', so fact.value is the
                // object { instantiatedClass, args } and the generic symbolStr fallback
                // above degrades to fact.symbol -- the LHS *variable* name, e.g. `story`
                // in `story = StoryGenerationAgent()`). Resolving on the variable name
                // only ever linked by accidental collision (e.g. `factStore = new
                // FactStore()` where the var lowercases to the class). Resolve on the
                // real class name; keep the LHS variable as edge metadata.
                const instantiatedClass = fact.value && typeof fact.value === 'object' && !Array.isArray(fact.value)
                    ? (fact.value as { instantiatedClass?: unknown }).instantiatedClass
                    : undefined;
                const classRef = typeof instantiatedClass === 'string' && instantiatedClass.length > 0
                    ? instantiatedClass
                    : symbolStr;
                // A constructor: only a class (or JS constructor function) of exactly this name, so
                // `new Error`/`new Set` no longer reach an `error` getter or a `set` method (#93c).
                linkCall(classRef, true, (targetId, resolution) => ({
                    from: sourceId,
                    to: targetId,
                    type: 'instantiates',
                    weight: 0.85,
                    metadata: { className: classRef, assignedTo: fact.symbol, resolution, line: fact.startLine }
                }));
                break;
            }
            case 'import': {
                // Import edges: source unit → file node of the imported module.
                //
                // Resolved by real module-path resolution (see importResolver.ts). The previous
                // implementation scanned file nodes in insertion order and linked to the first
                // whose BASENAME appeared anywhere in the import text. That could never reach a
                // package file -- "__init__" does not occur in `from app.agents import Foo` --
                // so `app/agents/__init__.py`, which has 68 real importers, showed zero; and it
                // produced wrong edges for short basenames (`from . import auth` matched
                // app/core/auth.py regardless of the importing file's directory).
                //
                // Unresolvable imports now yield NO edge, which is correct for stdlib and
                // third-party modules that have no file in this repository.
                const importText = fact.sourceText || '';
                if (importText.length === 0) {
                    break;
                }
                const targets = resolveImportToFiles(
                    importText,
                    fact.filePath,
                    candidate => Object.prototype.hasOwnProperty.call(nodes, `file::${candidate}`)
                );
                for (const target of targets) {
                    const nodeId = `file::${target}`;
                    if (nodeId === sourceId) {
                        continue;
                    }
                    edges.push({
                        from: sourceId,
                        to: nodeId,
                        type: 'imports',
                        weight: 0.7,
                        metadata: { importText: importText.slice(0, 200) }
                    });
                }
                break;
            }
            case 'fallback_chain': {
                // Fallback edges: create edges between the source unit and other units
                // in the same file that represent the fallback targets
                if (Array.isArray(fact.value)) {
                    for (const fallbackSymbol of fact.value) {
                        if (typeof fallbackSymbol !== 'string') continue;
                        const targetIds = symbolCache.get(fallbackSymbol.toLowerCase());
                        if (targetIds) {
                            for (const targetId of targetIds.slice(0, 2)) {
                                if (targetId !== sourceId) {
                                    edges.push({
                                        from: sourceId,
                                        to: targetId,
                                        type: 'fallback_to',
                                        weight: 0.75,
                                        metadata: { fallbackSymbol }
                                    });
                                }
                            }
                        }
                    }
                }
                break;
            }
            case 'dependency_injection': {
                const diSymbol = symbolStr;
                const targetIds = symbolCache.get(diSymbol.toLowerCase());
                if (targetIds) {
                    for (const targetId of targetIds.slice(0, 3)) {
                        if (targetId !== sourceId) {
                            edges.push({
                                from: sourceId,
                                to: targetId,
                                type: 'reads',
                                weight: 0.8,
                                metadata: { injectedParam: diSymbol }
                            });
                        }
                    }
                }
                break;
            }
        }
    }
}

function mapUnitTypeToGraphNodeType(unitType: LogicalUnitType): ProgramGraphNodeType {
    switch (unitType) {
        case 'function': return 'function';
        case 'method': return 'method';
        case 'class': return 'class';
        case 'constant_block': return 'constant';
        case 'import_block': return 'import';
        case 'prompt_template': return 'prompt_template';
        case 'config_block': return 'assignment';
        case 'branch': return 'logical_unit';
        case 'whole_file_fallback': return 'logical_unit';
        default: return 'logical_unit';
    }
}
