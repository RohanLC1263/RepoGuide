import * as fs from 'node:fs';
import * as path from 'node:path';
import { ProgramGraphBuilder } from '../../graph/programGraphBuilder';
import { ProgramGraph } from '../../graph/programGraphTypes';
import { extractLogicalUnits } from '../../indexing/logicalUnitExtractor';
import { extractFacts } from '../../indexing/factExtractor';
import { LogicalUnit } from '../../indexing/logicalUnitTypes';
import { FactRecord } from '../../indexing/factTypes';
import { LogicalUnitStore } from '../../store/logicalUnitStore';
import { FactStore } from '../../store/factStore';
import { ProgramGraphStore } from '../../store/programGraphStore';

/** Trimmed real excerpts of python-diskcache @ ebfa37cd and ws @ b54ca101 (dev repos only). */
export const GRAPH_FIXTURES = path.resolve(__dirname, '../../../src/test/fixtures/graph-precision');

export interface BuiltFixtureGraph {
    graph: ProgramGraph;
    units: LogicalUnit[];
}

/** Runs the real unit and fact extractors and ProgramGraphBuilder over fixture files. */
export async function buildFixtureGraph(repo: string, files: Array<[string, string]>): Promise<BuiltFixtureGraph> {
    const units: LogicalUnit[] = [];
    const facts: FactRecord[] = [];
    for (const [relPath, language] of files) {
        const content = fs.readFileSync(path.join(GRAPH_FIXTURES, repo, relPath), 'utf8');
        const fileUnits = extractLogicalUnits(relPath, content, language);
        units.push(...fileUnits);
        for (const unit of fileUnits) {
            facts.push(...extractFacts(unit));
        }
    }
    const unitStore = {
        listIndexes: async () => units.map(u => ({
            id: u.id, type: u.type, symbol: u.symbol, filePath: u.filePath, language: u.language,
            startLine: u.startLine, endLine: u.endLine, role: u.role, parseStatus: u.parseStatus
        })),
        getUnit: async (id: string) => units.find(u => u.id === id)
    } as unknown as LogicalUnitStore;
    const factStore = {
        findByType: async (type: string) => facts.filter(f => f.factType === type)
    } as unknown as FactStore;
    const graph = await new ProgramGraphBuilder().build(unitStore, factStore, '/nonexistent-repo');
    return { graph, units };
}

/** A ProgramGraphStore holding `graph`, as if load() had read it from disk. */
export function storeFor(graph: ProgramGraph): ProgramGraphStore {
    const store = new ProgramGraphStore();
    (store as unknown as { graph: ProgramGraph }).graph = graph;
    (store as unknown as { buildIndexes(): void }).buildIndexes();
    return store;
}

export const DISKCACHE_FIXTURE_FILES: Array<[string, string]> = [
    ['diskcache/core.py', 'python'],
    ['diskcache/fanout.py', 'python'],
    ['diskcache/djangocache.py', 'python']
];
export const WS_FIXTURE_FILES: Array<[string, string]> = [
    ['lib/websocket.js', 'javascript'],
    ['lib/sender.js', 'javascript'],
    ['lib/websocket-server.js', 'javascript'],
    ['lib/event-target.js', 'javascript'],
    ['lib/buffer-util.js', 'javascript']
];
