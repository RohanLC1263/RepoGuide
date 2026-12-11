import test from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import {
    findLocalPathLeaks,
    LocalPathLeakError,
    redactLocalPaths,
    toRepoRelativeEvidenceId,
    toRepoRelativePath
} from '../../store/pathNormalization';
import { guardEvidenceItems, guardEvidencePacket, guardOutboundValue } from '../../query/evidencePathGuard';
import { EvidenceItem, EvidencePacket } from '../../query/evidencePacket';
import { RetrievalOrchestrator } from '../../query/retrievalOrchestrator';
import { SymbolIndexProvider } from '../../query/symbolIndexProvider';
import { EvidenceProvider } from '../../query/retrievalProvider';
import { InvestigationEngine } from '../../query/investigationEngine';

/**
 * T-005 (ledger #88, #108): no absolute local path in any evidence id, file field, packet,
 * prompt text or MCP output. Every assertion holds on Windows and POSIX hosts alike: the
 * helpers never consult the host's own `path` rules for absoluteness.
 */

const WIN_ROOT = 'C:\\Users\\dev\\projects\\ws';
const POSIX_ROOT = '/home/dev/projects/ws';

function withGuardMode<T>(mode: 'strict' | 'redact', fn: () => T): T {
    const saved = process.env.REPOGUIDE_PATH_GUARD;
    process.env.REPOGUIDE_PATH_GUARD = mode;
    try {
        return fn();
    } finally {
        if (saved === undefined) { delete process.env.REPOGUIDE_PATH_GUARD; } else { process.env.REPOGUIDE_PATH_GUARD = saved; }
    }
}

async function withGuardModeAsync<T>(mode: 'strict' | 'redact', fn: () => Promise<T>): Promise<T> {
    const saved = process.env.REPOGUIDE_PATH_GUARD;
    process.env.REPOGUIDE_PATH_GUARD = mode;
    try {
        return await fn();
    } finally {
        if (saved === undefined) { delete process.env.REPOGUIDE_PATH_GUARD; } else { process.env.REPOGUIDE_PATH_GUARD = saved; }
    }
}

function item(overrides: Partial<EvidenceItem>): EvidenceItem {
    return {
        id: 'x', file: 'lib/a.js', startLine: 1, endLine: 2, role: 'implementation', type: 'code',
        content: 'const a = 1;', retrieval_signal: 'test', score: 1, confidence: 1, extractionMethod: 'test',
        ...overrides
    };
}

// ── The rule: one converter ────────────────────────────────────────────────────────────

test('toRepoRelativePath: repo-relative, forward-slashed and normalised, for both path styles', () => {
    assert.equal(toRepoRelativePath(`${WIN_ROOT}\\lib\\websocket-server.js`, WIN_ROOT), 'lib/websocket-server.js');
    assert.equal(toRepoRelativePath(`${POSIX_ROOT}/lib/websocket-server.js`, POSIX_ROOT), 'lib/websocket-server.js');
    assert.equal(toRepoRelativePath('./lib//a/../b.js', POSIX_ROOT), 'lib/b.js');
    assert.equal(toRepoRelativePath('lib\\b.js', WIN_ROOT), 'lib/b.js');
    assert.equal(toRepoRelativePath(WIN_ROOT, WIN_ROOT), '');
});

test('toRepoRelativePath: Windows root matched case-insensitively, remainder keeps its case', () => {
    assert.equal(toRepoRelativePath('c:\\users\\DEV\\Projects\\WS\\Lib\\Receiver.js', WIN_ROOT), 'Lib/Receiver.js');
});

test('toRepoRelativePath: outside the root, or escaping it, gives a placeholder, never the path', () => {
    for (const p of ['C:\\Users\\dev\\.ssh\\id_rsa', '/etc/passwd', '../../secret.ts', '\\\\server\\share\\x.ts']) {
        const out = toRepoRelativePath(p, WIN_ROOT);
        assert.match(out, /^<outside-repo>\/[0-9a-f]{8}\/[^/]+$/, `${p} -> ${out}`);
        assert.deepEqual(findLocalPathLeaks(out, WIN_ROOT, true), []);
    }
    // Idempotent on its own output.
    const once = toRepoRelativePath('/etc/passwd', POSIX_ROOT);
    assert.equal(toRepoRelativePath(once, POSIX_ROOT), once);
});

test('toRepoRelativePath without a root never emits an absolute path', () => {
    assert.match(toRepoRelativePath('C:\\anything\\a.ts', undefined), /^<outside-repo>\//);
});

// ── Re-keying old ids (the ledger examples) ────────────────────────────────────────────

test('ledger #88 and #108 ids re-key to their repo-relative form', () => {
    assert.equal(
        toRepoRelativeEvidenceId(`hybrid_symbol_${WIN_ROOT}\\lib\\websocket-server.js_7`, WIN_ROOT),
        'hybrid_symbol_lib/websocket-server.js_7'
    );
    assert.equal(
        toRepoRelativeEvidenceId(`symbol_index_${WIN_ROOT}\\lib\\validation.js_36_45_isValidStatusCode`, WIN_ROOT),
        'symbol_index_lib/validation.js_36_45_isValidStatusCode'
    );
    assert.equal(
        toRepoRelativeEvidenceId(`flow_context_${POSIX_ROOT}/lib/a.js_send_1`, POSIX_ROOT),
        'flow_context_lib/a.js_send_1'
    );
    // Already relative: unchanged.
    assert.equal(toRepoRelativeEvidenceId('lib/a.js::send::function::10', WIN_ROOT), 'lib/a.js::send::function::10');
    // An absolute path that is not under the root still never survives.
    const foreign = toRepoRelativeEvidenceId('symbol_index_D:\\other\\b.js_1_2_x', WIN_ROOT);
    assert.deepEqual(findLocalPathLeaks(foreign, WIN_ROOT, true), [], foreign);
});

test('a re-keyed old id equals the id the new producer builds (no mixed forms in one answer)', () => {
    const file = toRepoRelativePath(`${WIN_ROOT}\\lib\\receiver.js`, WIN_ROOT);
    assert.equal(toRepoRelativeEvidenceId(`symbol_index_${WIN_ROOT}\\lib\\receiver.js_12_20_Receiver`, WIN_ROOT), `symbol_index_${file}_12_20_Receiver`);
});

// ── Leak detection and redaction ───────────────────────────────────────────────────────

test('findLocalPathLeaks: structural fields catch every absolute shape; free text only root and home', () => {
    assert.ok(findLocalPathLeaks('id_C:\\x\\y', undefined, true).length > 0);
    assert.ok(findLocalPathLeaks('id_\\\\server\\share\\y', undefined, true).length > 0);
    assert.ok(findLocalPathLeaks('id_/Users/someone/y', undefined, true).length > 0);
    assert.ok(findLocalPathLeaks('id_/home/someone/y', undefined, true).length > 0);
    assert.deepEqual(findLocalPathLeaks('lib/a.js_1_2_x', WIN_ROOT, true), []);
    // Source code may contain a literal drive path; that is content, not a leak.
    assert.deepEqual(findLocalPathLeaks('const tmp = "C:\\\\temp";', WIN_ROOT, false), []);
    // The repository root in free text is a leak, in either separator style or JSON-escaped.
    assert.ok(findLocalPathLeaks(`File: ${WIN_ROOT}\\lib\\a.js`, WIN_ROOT, false).length > 0);
    assert.ok(findLocalPathLeaks(JSON.stringify({ f: `${WIN_ROOT}\\lib\\a.js` }), WIN_ROOT, false).length > 0);
    assert.ok(findLocalPathLeaks('File: c:/users/dev/projects/ws/lib/a.js', WIN_ROOT, false).length > 0);
    // A sibling directory sharing the name prefix is not the root.
    assert.deepEqual(findLocalPathLeaks('C:\\Users\\dev\\projects\\ws-other\\a.js', WIN_ROOT, false), []);
});

test('redactLocalPaths: root-prefixed paths become relative, JSON-escaped too', () => {
    assert.equal(redactLocalPaths(`File: ${WIN_ROOT}\\lib\\a.js`, WIN_ROOT), 'File: lib\\a.js');
    const json = JSON.stringify({ file: `${WIN_ROOT}\\lib\\a.js` });
    assert.equal(JSON.parse(redactLocalPaths(json, WIN_ROOT)).file, 'lib\\a.js');
    assert.equal(redactLocalPaths(`root is ${POSIX_ROOT}.`, POSIX_ROOT), 'root is <repo>.');
});

// ── Guards: strict throws, production redacts ──────────────────────────────────────────

test('guardEvidenceItems: strict mode throws on a leaking producer', () => {
    const leaking = item({ id: `symbol_index_${WIN_ROOT}\\lib\\a.js_1_2_f` });
    withGuardMode('strict', () => {
        assert.throws(() => guardEvidenceItems([leaking], WIN_ROOT, 'test'), LocalPathLeakError);
        // A clean item passes through as the same object.
        const clean = item({});
        assert.equal(guardEvidenceItems([clean], WIN_ROOT, 'test')[0], clean);
    });
});

test('guardEvidenceItems: production re-keys ids, files, provenance and content, and warns once', () => {
    const warnings: string[] = [];
    const leaking = {
        ...item({ id: `symbol_index_${WIN_ROOT}\\lib\\a.js_1_2_f`, file: `${WIN_ROOT}\\lib\\a.js`, content: `Symbol f located at ${WIN_ROOT}\\lib\\a.js:1-2` }),
        provenance: { providerId: 'p', source: 's', sourceId: `${WIN_ROOT}\\lib\\a.js:1:2:f` },
        canonicalSource: { providerId: 'p', file: `${WIN_ROOT}\\lib\\a.js`, startLine: 1, endLine: 2, sourceType: 'x' }
    };
    const [out] = withGuardMode('redact', () => guardEvidenceItems([leaking as EvidenceItem], WIN_ROOT, 'test', m => warnings.push(m)));
    const o = out as typeof leaking;
    assert.equal(o.id, 'symbol_index_lib/a.js_1_2_f');
    assert.equal(o.file, 'lib/a.js');
    assert.equal(o.provenance.sourceId, 'lib/a.js:1:2:f');
    assert.equal(o.canonicalSource.file, 'lib/a.js');
    assert.equal(o.content, 'Symbol f located at lib\\a.js:1-2');
    assert.equal(warnings.length, 1);
    assert.ok(!warnings[0].includes('dev'), 'the warning itself must not carry the path');
});

test('guardEvidencePacket: items, facts, selection, gaps and planner state', () => {
    const packet = {
        query: 'q',
        plan: { originalQuery: `Explain the selected code in ${WIN_ROOT}\\lib\\a.js.` } as unknown as EvidencePacket['plan'],
        items: [item({ id: `hybrid_symbol_${WIN_ROOT}\\lib\\a.js_7` })],
        facts: [item({ id: 'fact1', file: `${WIN_ROOT}\\lib\\b.js` })],
        coverage: [], gaps: [`missing ${WIN_ROOT}\\lib\\c.js`], diagnostics: [], coverageScore: 0, matchedEvidenceTypes: [],
        selection: { file: `${WIN_ROOT}\\lib\\a.js`, startLine: 1, endLine: 2, text: 'x' }
    } as EvidencePacket;
    withGuardMode('strict', () => assert.throws(() => guardEvidencePacket(packet, WIN_ROOT), LocalPathLeakError));
    const out = withGuardMode('redact', () => guardEvidencePacket(packet, WIN_ROOT, () => undefined));
    const text = JSON.stringify(out);
    assert.deepEqual(findLocalPathLeaks(text, WIN_ROOT, false), []);
    assert.equal(out.items[0].id, 'hybrid_symbol_lib/a.js_7');
    assert.equal(out.facts[0].file, 'lib/b.js');
    assert.equal(out.selection!.file, 'lib/a.js');
});

test('guardOutboundValue (MCP output path): every string in the response is checked', () => {
    const response = { content: [{ type: 'text', text: JSON.stringify({ items: [{ file: `${POSIX_ROOT}/lib/a.js` }] }) }], isError: false };
    withGuardMode('strict', () => assert.throws(() => guardOutboundValue(response, POSIX_ROOT, 'MCP test'), LocalPathLeakError));
    const out = withGuardMode('redact', () => guardOutboundValue(response, POSIX_ROOT, 'MCP test'));
    assert.equal(JSON.parse(out.content[0].text).items[0].file, 'lib/a.js');
    assert.equal(out.isError, false);
});

// ── Producers, through the real orchestrator ───────────────────────────────────────────

function fakeSymbolIndex(root: string, sep: string) {
    const entry = { name: 'Receiver', filePath: [root, 'lib', 'receiver.js'].join(sep), startLine: 12, endLine: 40, kind: 'class' };
    return {
        lookupExact: () => [{ entry, confidence: 1 }],
        lookupFuzzy: () => [],
        lookupByConceptTokens: () => [],
        getStats: () => ({ totalSymbols: 1 })
    } as any;
}

function planFor(providerIds: string[]): any {
    return {
        requestId: 'r', planId: 'p', query: 'Receiver', category: 'symbol_lookup',
        retrievalPlan: { providerIds, targetSymbols: ['Receiver'], targetFiles: [], targetConcepts: [], maxItems: 10, maxLatencyMs: 1000 },
        intelligencePlan: {}, freshnessPolicy: {}, evidencePlan: {}, evidenceRequirements: []
    };
}

for (const [root, sep] of [[WIN_ROOT, '\\'], [POSIX_ROOT, '/']] as const) {
    test(`SymbolIndexProvider builds repo-relative ids, files and text (${sep === '/' ? 'POSIX' : 'Windows'} store paths)`, async () => {
        const provider = new SymbolIndexProvider(fakeSymbolIndex(root, sep));
        await provider.initialize({ repositoryContext: { workspaceRoot: root } as any });
        const orchestrator = new RetrievalOrchestrator([provider], { workspaceRoot: root });
        const result = await withGuardModeAsync('strict', () => orchestrator.execute(planFor([provider.id])));
        assert.equal(result.items.length, 1);
        assert.equal(result.items[0].id, 'symbol_index_lib/receiver.js_12_40_Receiver');
        assert.equal(result.items[0].file, 'lib/receiver.js');
        assert.deepEqual(findLocalPathLeaks(JSON.stringify(result.items), root, true), []);
    });
}

test('RetrievalOrchestrator guards providerResults too (the MCP raw-evidence path reads them)', async () => {
    const leaking: EvidenceProvider = {
        id: 'leaky',
        capabilities: {} as any,
        initialize: async () => ({ ready: true, diagnostics: [] }),
        health: async () => ({ status: 'ready', diagnostics: [] }),
        canHandle: () => ({ canHandle: true }),
        retrieve: async () => ({ providerId: 'leaky', status: 'success', items: [item({ id: `leaky_${POSIX_ROOT}/lib/a.js` })], diagnostics: [], metadata: { latencyMs: 0, sourceCount: 1 } }),
        shutdown: async () => undefined
    } as any;
    const orchestrator = new RetrievalOrchestrator([leaking], { workspaceRoot: POSIX_ROOT });
    await withGuardModeAsync('strict', async () => {
        await assert.rejects(() => orchestrator.execute(planFor(['leaky'])), LocalPathLeakError);
    });
    const result = await withGuardModeAsync('redact', () => orchestrator.execute(planFor(['leaky'])));
    assert.equal(result.providerResults[0].items[0].id, 'leaky_lib/a.js');
    assert.equal(result.items[0].id, 'leaky_lib/a.js');
});

for (const [root, sep] of [[WIN_ROOT, '\\'], [POSIX_ROOT, '/']] as const) {
    test(`terminal investigation: chunk rows with absolute paths become repo-relative ids and files (${sep === '/' ? 'POSIX' : 'Windows'})`, async () => {
        // The "investigate terminal error" command reads BM25/LanceDB chunk rows directly
        // (not through the orchestrator), so its own evidence builder must convert them.
        const absFile = [root, 'lib', 'receiver.js'].join(sep);
        const chunk = { id: `${absFile}_10`, filePath: absFile, language: 'javascript', startLine: 10, endLine: 20, text: 'function receive() {}', hash: 'h' };
        const fusion = {
            lookupSymbolEvidence: () => [],
            getChunksForEvidenceFile: async () => [],
            findPackageOrConfigFiles: async () => [],
            searchBm25Evidence: async () => [chunk]
        } as any;
        const engine = new InvestigationEngine({ workspaceRoot: root } as any, undefined, undefined, fusion, undefined as any, undefined as any);
        (engine as any).retrieveViaOrchestrator = async () => [];
        const evidence = await (engine as any).retrieveTerminalEvidence({ error_type: 'unknown', message: 'boom', anchors: [], preferred_annotation_signals: [], search_queries: ['receive'] });
        assert.equal(evidence.length, 1);
        assert.equal(evidence[0].file, 'lib/receiver.js');
        assert.equal(evidence[0].id, 'bm25_error_search:lib/receiver.js_10:10');
        assert.deepEqual(findLocalPathLeaks(JSON.stringify(evidence), root, true), []);
    });
}

// ── Stored fixture replay (ledger #108's packet) ───────────────────────────────────────

test('stored stage-2 packet s2_ws_2: 3 of 76 item ids leak before, 0 after re-keying', () => {
    // The frozen run artifact is read, never rewritten. Its root is not stored, so it is
    // recovered from the leaking ids themselves: each one's `file` field is the relative tail.
    const packetPath = path.resolve(__dirname, '../../../eval_data/runs/2026-10-31_stage2_after/ws/s2_ws_2/packet.json.gz');
    if (!fs.existsSync(packetPath)) {
        return; // artifact not present in this checkout
    }
    const packet = JSON.parse(zlib.gunzipSync(fs.readFileSync(packetPath)).toString('utf8')) as EvidencePacket;
    assert.equal(packet.items.length, 76);
    const leaking = packet.items.filter(i => findLocalPathLeaks(String(i.id), undefined, true).length > 0);
    assert.equal(leaking.length, 3);
    const sample = leaking[0];
    const absolute = String(sample.id).replace(/^symbol_index_|^hybrid_symbol_/, '');
    const slashed = absolute.replace(/\\/g, '/');
    const rootEnd = slashed.indexOf('/' + sample.file + '_');
    assert.ok(rootEnd > 0, 'root recoverable from the id');
    const root = absolute.slice(0, rootEnd);
    const rekeyed = [...packet.items, ...packet.facts].map(i => toRepoRelativeEvidenceId(String(i.id), root));
    assert.equal(rekeyed.filter(id => findLocalPathLeaks(id, root, true).length > 0).length, 0);
    assert.deepEqual(
        leaking.map(i => toRepoRelativeEvidenceId(String(i.id), root)).sort(),
        ['hybrid_symbol_lib/receiver.js_12', 'hybrid_symbol_lib/sender.js_12', 'symbol_index_lib/validation.js_36_45_isValidStatusCode']
    );
    // Every other id is unchanged by re-keying.
    const unchanged = packet.items.filter(i => !leaking.includes(i)).every(i => toRepoRelativeEvidenceId(String(i.id), root) === String(i.id));
    assert.ok(unchanged);
});
