import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { KnowledgeHotspotBuilder } from '../../hotspots/knowledgeHotspotBuilder';
import { TestCoverageBuilder } from '../../coverage/testCoverageBuilder';
import { TestCoverageStore } from '../../coverage/testCoverageStore';

/**
 * `intent_aware_impacts` is created ONLY by `IntentAwareBlastRadiusStore`, whose owning engine
 * (`IntentAwareBlastRadiusEngine`) is constructed nowhere in `src/`. On every real repository the
 * table is therefore absent, and both builders below threw `no such table: intent_aware_impacts`
 * -- which, combined with the savepoint leak fixed alongside this, silently discarded every
 * subsequent write in the rebuild
 * (docs/engineering-log/JUDGMENT_GAP_DEEP_DIVE_2026-09-12.md §1.2-§1.3).
 *
 * WHY THIS FILE EXISTS SEPARATELY FROM THE BUILDERS' OWN TESTS. `knowledgeHotspot.test.ts` and
 * `testCoverage.test.ts` each CREATE `intent_aware_impacts` themselves in their setup -- with
 * different schemas from each other, at that (`root_node_id, governance_score` vs
 * `target_entity_id, impact_score`). Each test provisions exactly what its own builder needs,
 * which is precisely why neither could ever catch the table's absence in production. These tests
 * deliberately build a database WITHOUT it.
 */

function makeDb(): { db: DatabaseSync; dir: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-missing-table-test-'));
    const db = new DatabaseSync(path.join(dir, 'brain.sqlite'));

    // Everything the two builders touch EXCEPT intent_aware_impacts, which is the point.
    db.exec(`
        CREATE TABLE architectural_health (entity_id TEXT, entity_type TEXT, health_score REAL);
        CREATE TABLE adr_code_links (adr_id TEXT, node_id TEXT);
        CREATE TABLE logical_coupling_edges (source_path TEXT, target_path TEXT);
        CREATE TABLE author_expertise (
            entity_id TEXT, entity_type TEXT, author_email TEXT,
            expertise_score REAL, knowledge_age_days INTEGER, coverage_percentage REAL
        );
        CREATE TABLE knowledge_hotspots (
            id TEXT PRIMARY KEY, entity_type TEXT, entity_id TEXT, hotspot_score REAL,
            severity TEXT, bus_factor INTEGER, expert_count INTEGER,
            knowledge_concentration_score REAL, health_score REAL,
            blast_radius_score REAL, coupling_score REAL
        );
        CREATE TABLE hotspot_history (
            hotspot_id TEXT, snapshot_date TEXT, severity TEXT, hotspot_score REAL,
            bus_factor INTEGER, expert_count INTEGER, health_score REAL,
            blast_radius_score REAL, coupling_score REAL
        );
        CREATE TABLE coverage_entities (entity_type TEXT, entity_id TEXT, coverage_percent REAL, status TEXT);
        CREATE TABLE coverage_risk (entity_type TEXT, entity_id TEXT, risk_score REAL, risk_level TEXT);
    `);

    // One real ADR-shaped entity so the builder has something to process.
    db.exec(`INSERT INTO architectural_health (entity_id, entity_type, health_score) VALUES ('ADR-001', 'ADR', 70.0);`);
    db.exec(`INSERT INTO coverage_entities (entity_type, entity_id, coverage_percent, status) VALUES ('FILE', 'app/main.py', 40.0, 'PARTIAL');`);
    return { db, dir };
}

function cleanup(db: DatabaseSync, dir: string): void {
    try { db.close(); } catch { /* already closed */ }
    fs.rmSync(dir, { recursive: true, force: true });
}

test('KnowledgeHotspotBuilder completes against a database with NO intent_aware_impacts table', async () => {
    const { db, dir } = makeDb();
    try {
        assert.equal(
            db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='intent_aware_impacts'").get()
                ? (db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='intent_aware_impacts'").get() as { n: number }).n
                : 0,
            0,
            'precondition: the table must genuinely be absent'
        );

        // Before the fix this threw `no such table: intent_aware_impacts` in ~4ms.
        await new KnowledgeHotspotBuilder(db).build();

        const rows = db.prepare('SELECT entity_id, blast_radius_score FROM knowledge_hotspots').all() as Array<{ entity_id: string; blast_radius_score: number }>;
        assert.equal(rows.length, 1, 'the builder should still produce its hotspot row');
        assert.equal(rows[0].entity_id, 'ADR-001');
        assert.equal(rows[0].blast_radius_score, 0,
            'a missing optional input must read as "no data" (0), not as an error');
    } finally {
        cleanup(db, dir);
    }
});

test('KnowledgeHotspotBuilder leaves no open transaction after running without the table', () => {
    const { db, dir } = makeDb();
    try {
        return new KnowledgeHotspotBuilder(db).build().then(() => {
            // Pairs with the savepoint-leak fix: a degrading builder must also leave the
            // connection clean, or later writes in the same rebuild are silently discarded.
            db.exec('BEGIN');
            db.exec('ROLLBACK');
        }).finally(() => cleanup(db, dir));
    } catch (e) {
        cleanup(db, dir);
        throw e;
    }
});

test('TestCoverageBuilder computes coverage risk against a database with NO intent_aware_impacts table', async () => {
    const { db, dir } = makeDb();
    try {
        const builder = new TestCoverageBuilder(db, new TestCoverageStore(db));
        // Only the risk-computation stage depends on the missing table; drive it directly so the
        // test does not depend on the builder's file-scanning stages finding a real repo.
        await (builder as unknown as { computeCoverageRisk(): void }).computeCoverageRisk();

        const rows = db.prepare('SELECT entity_id, risk_score FROM coverage_risk').all() as Array<{ entity_id: string; risk_score: number }>;
        assert.equal(rows.length, 1, 'risk rows should still be produced without the optional table');
        assert.equal(rows[0].entity_id, 'app/main.py');
        // (100 - 40) * 0.5 + 0 * 0.25 + 0 * 0.25 = 30
        assert.equal(rows[0].risk_score, 30, 'blast_score should contribute 0 when the table is absent');
    } finally {
        cleanup(db, dir);
    }
});
