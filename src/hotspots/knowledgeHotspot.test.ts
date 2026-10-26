import { describe, test, expect, beforeEach } from '@jest/globals';
import { DatabaseSync } from 'node:sqlite';
import { KnowledgeHotspotStore } from './knowledgeHotspotStore';
import { KnowledgeHotspotBuilder } from './knowledgeHotspotBuilder';
import { KnowledgeHotspotQueryEngine } from './knowledgeHotspotQueryEngine';
import { IntentAwareBlastRadiusStore } from '../impact/intentAwareBlastRadiusStore';
import { createProductionRepositoryBrainSchema } from '../test/helpers/productionRepositoryBrainSchema';

describe('Knowledge Hotspot Engine', () => {
    let db: DatabaseSync;
    let store: KnowledgeHotspotStore;
    let builder: KnowledgeHotspotBuilder;
    let query: KnowledgeHotspotQueryEngine;

    beforeEach(() => {
        db = new DatabaseSync(':memory:');
        
        // Production schema (ledger #24). The old hand-written tables diverged from production:
        // `author_expertise` had no `entity_type` (the builder joins FILE-level expertise through
        // adr_code_links), and `intent_aware_impacts` existed although no wired production code
        // creates it. Combined with un-awaited build() calls, the resulting SQLite error escaped
        // the test as an unhandled rejection and crashed the jest worker.
        createProductionRepositoryBrainSchema(db);

        store = new KnowledgeHotspotStore(db);
        builder = new KnowledgeHotspotBuilder(db);
        query = new KnowledgeHotspotQueryEngine(store);
    });

    test('Computes Hotspot with concentration score correctly', async () => {
        // Setup an ADR with low health
        db.exec(`INSERT INTO architectural_health (entity_id, entity_type, health_score) VALUES ('ADR-1', 'ADR', 20.0);`);
        
        // Link node to ADR
        db.exec(`INSERT INTO adr_code_links (id, adr_id, node_id) VALUES ('L1', 'ADR-1', 'file.ts');`);
        
        // Setup Blast Radius Impact. intent_aware_impacts is OPTIONAL in production (its engine is
        // unwired); created here through its one real store to exercise the present case.
        new IntentAwareBlastRadiusStore(db);
        db.exec(`INSERT INTO intent_aware_impacts (id, root_node_id, governance_score) VALUES ('I1', 'file.ts', 80.0);`);
        
        // Setup experts on the linked FILE (Bus Factor = 1, Concentration = 0.8)
        db.exec(`
            INSERT INTO author_expertise (author_email, entity_type, entity_id, coverage_percentage, knowledge_age_days, expertise_score)
            VALUES 
            ('alice@test.com', 'FILE', 'file.ts', 1.0, 10, 80.0),
            ('bob@test.com', 'FILE', 'file.ts', 0.1, 10, 20.0); -- low coverage, no bus factor
        `);

        await builder.build();

        const hotspots = query.getHotspots();
        expect(hotspots.length).toBe(1);

        const h = hotspots[0];
        expect(h.healthScore).toBe(20.0);
        expect(h.blastRadiusScore).toBe(80.0);
        expect(h.couplingScore).toBe(0.0); // No coupling defined
        expect(h.busFactor).toBe(1); // Only Alice
        expect(h.expertCount).toBe(2);
        expect(h.knowledgeConcentrationScore).toBe(0.8); // 80 / 100
        
        // Calculation: 
        // BaseRisk = ((100-20)*0.4) + (80*0.3) + (0*0.3) = (80*0.4)+24 = 32 + 24 = 56
        // HotspotScore = 56 * 1.5 (BF=1) = 84
        expect(h.hotspotScore).toBe(84.0);
        expect(h.severity).toBe('CRITICAL');
    });

    test('Excludes stale experts from Bus Factor', async () => {
        db.exec(`INSERT INTO architectural_health (entity_id, entity_type, health_score) VALUES ('ADR-1', 'ADR', 80.0);`);
        db.exec(`INSERT INTO adr_code_links (id, adr_id, node_id) VALUES ('L1', 'ADR-1', 'file.ts');`);
        db.exec(`
            INSERT INTO author_expertise (author_email, entity_type, entity_id, coverage_percentage, knowledge_age_days, expertise_score)
            VALUES 
            ('alice@test.com', 'FILE', 'file.ts', 1.0, 400, 100.0); -- Stale
        `);

        await builder.build();

        const h = query.getHotspot('ADR-1');
        expect(h).not.toBeNull();
        expect(h!.busFactor).toBe(0); // Alice is stale
        expect(h!.expertCount).toBe(1);
        expect(h!.knowledgeConcentrationScore).toBe(1.0); // 100/100
        
        // BaseRisk = (20*0.4) = 8
        // Multiplier = 2.0
        // Score = 16
        expect(h!.hotspotScore).toBe(16.0);
        expect(h!.severity).toBe('LOW');
    });

    test('Coupling Density Normalization', async () => {
        db.exec(`INSERT INTO architectural_health (entity_id, entity_type, health_score) VALUES ('ADR-1', 'ADR', 100.0);`);
        db.exec(`INSERT INTO architectural_health (entity_id, entity_type, health_score) VALUES ('ADR-2', 'ADR', 100.0);`);
        
        // ADR-1 has 2 files
        db.exec(`INSERT INTO adr_code_links (id, adr_id, node_id) VALUES ('L1', 'ADR-1', 'f1.ts');`);
        db.exec(`INSERT INTO adr_code_links (id, adr_id, node_id) VALUES ('L2', 'ADR-1', 'f2.ts');`);
        db.exec(`INSERT INTO adr_code_links (id, adr_id, node_id) VALUES ('L3', 'ADR-2', 'ext.ts');`);
        
        // 3 coupling edges from ADR-1 to outside
        db.exec(`INSERT INTO logical_coupling_edges (id, source_path, target_path) VALUES ('E1', 'f1.ts', 'ext.ts');`);
        db.exec(`INSERT INTO logical_coupling_edges (id, source_path, target_path) VALUES ('E2', 'f2.ts', 'ext.ts');`);
        db.exec(`INSERT INTO logical_coupling_edges (id, source_path, target_path) VALUES ('E3', 'f1.ts', 'other.ts');`);

        await builder.build();

        const h1 = query.getHotspot('ADR-1');
        // density = 3 edges / 2 nodes = 1.5
        // score = 1.5 * 10 = 15.0
        expect(h1!.couplingScore).toBe(15.0);
    });
});
