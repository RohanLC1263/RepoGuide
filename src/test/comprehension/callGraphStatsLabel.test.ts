import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as Module from 'node:module';

// Same defensive vscode shim as the comprehension engine stage tests.
(function installVscodeShim() {
    const originalRequire = (Module as any).prototype.require;
    const shim = { window: { createOutputChannel: () => ({ appendLine: () => {} }) } };
    (Module as any).prototype.require = function (id: string) {
        if (id === 'vscode') return shim;
        return originalRequire.apply(this, arguments);
    };
})();

import { CallGraphBuilderV2 } from '../../comprehension/callGraph/callGraphBuilderV2';
import { analyzeFileStructure } from '../../comprehension/staticAnalyzer';

/**
 * Ledger #54 (second half): call-graph stats reported `totalEdges`, which only ever counted
 * RESOLVED edges and so always equalled `resolvedEdges` -- a reader took it as the graph's size.
 * The stats now expose `totalCallSites` (resolved + unresolved) and no `totalEdges`.
 */
test('call graph stats report resolved edges against ALL call sites, with no misleading totalEdges', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'call-graph-stats-'));
    const file = path.join(root, 'app.ts');
    const content =
        'export function helper(): number {\n' +
        '    return 1;\n' +
        '}\n\n' +
        'export function main(): void {\n' +
        '    helper();\n' +
        '    notDefinedAnywhere();\n' +
        '}\n';
    await fs.writeFile(file, content, 'utf8');
    const structure = analyzeFileStructure(file, content, root);
    assert.ok(structure);

    const builder = new CallGraphBuilderV2(undefined, path.join(root, '.repoguide'));
    await builder.build([structure!], root);
    const stats = builder.getStats();

    assert.equal('totalEdges' in stats, false, 'the resolved-only count must not be labelled as a total');
    assert.ok(stats.resolvedEdges >= 1, 'main -> helper resolves');
    assert.ok(stats.unresolvedEdges >= 1, 'notDefinedAnywhere() does not resolve');
    assert.equal(stats.totalCallSites, stats.resolvedEdges + stats.unresolvedEdges);
    assert.ok(stats.totalCallSites > stats.resolvedEdges, 'the total must include the unresolved call sites');
});
