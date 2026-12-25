import * as childProcess from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { definitionsFrom } from '../../answerers/locate/definitions';
import { answerValue, valueQuestionText } from '../../answerers/value/valueAnswerer';
import { buildBriefing } from '../../changes/briefingBuilder';
import { CheckerStores } from '../../checker/claimChecker';
import { ProgramGraphBuilder } from '../../graph/programGraphBuilder';
import { extractFacts } from '../../indexing/factExtractor';
import { FactRecord } from '../../indexing/factTypes';
import { extractLogicalUnits } from '../../indexing/logicalUnitExtractor';
import { LogicalUnit } from '../../indexing/logicalUnitTypes';
import { FactStore } from '../../store/factStore';
import { LogicalUnitStore } from '../../store/logicalUnitStore';
import { SymbolEntry } from '../../store/storeTypes';
import { storeFor } from './graphFixtures';

export interface CheckerRepo {
    root: string;
    stores: CheckerStores;
    dispose(): void;
}

/**
 * A temporary git repository with one commit per entry of `commits` (later entries add or overwrite
 * files), indexed by the real extractors and graph builder. `notIndexed` files stay out of the index.
 */
export async function checkerRepo(commits: Array<Record<string, string>>, options: { constants?: SymbolEntry[]; notIndexed?: string[] } = {}): Promise<CheckerRepo> {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-t026-'));
    const root = path.join(base, 'repo');
    fs.mkdirSync(root);
    const git = (...args: string[]) => childProcess.execFileSync('git', args, { cwd: root, stdio: 'pipe' });
    git('init', '-q');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'test');
    git('config', 'core.autocrlf', 'false');
    const files: Record<string, string> = {};
    commits.forEach((commit, i) => {
        for (const [rel, content] of Object.entries(commit)) {
            files[rel] = content;
            fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
            fs.writeFileSync(path.join(root, rel), content);
        }
        git('add', '.');
        git('commit', '-q', '-m', `commit ${i}`);
    });
    const units: LogicalUnit[] = [];
    const facts: FactRecord[] = [];
    for (const [rel, content] of Object.entries(files)) {
        if (!/\.(?:py|js|ts)$/.test(rel) || options.notIndexed?.includes(rel)) {
            continue;
        }
        const fileUnits = extractLogicalUnits(rel, content, rel.endsWith('.py') ? 'python' : rel.endsWith('.ts') ? 'typescript' : 'javascript');
        units.push(...fileUnits);
        for (const unit of fileUnits) {
            facts.push(...extractFacts(unit));
        }
    }
    const unitStore = {
        listIndexes: async () => units.map(u => ({ id: u.id, type: u.type, symbol: u.symbol, filePath: u.filePath, language: u.language, startLine: u.startLine, endLine: u.endLine, role: u.role, parseStatus: u.parseStatus })),
        getUnit: async (id: string) => units.find(u => u.id === id)
    } as unknown as LogicalUnitStore;
    const factStore = { findByType: async (type: string) => facts.filter(f => f.factType === type) } as unknown as FactStore;
    const graph = storeFor(await new ProgramGraphBuilder().build(unitStore, factStore, root));
    const definitions = definitionsFrom(root, graph, options.constants ? { getAllSymbols: () => options.constants as SymbolEntry[] } : null);
    return {
        root,
        stores: { workspaceRoot: root, definitions, graph, value: q => answerValue(valueQuestionText(q), { workspaceRoot: root, facts: null }, q), buildBriefing },
        dispose: () => fs.rmSync(base, { recursive: true, force: true })
    };
}
