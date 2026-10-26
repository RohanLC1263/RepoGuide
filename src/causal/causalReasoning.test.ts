import { describe, test, expect, beforeEach } from '@jest/globals';
import { DatabaseSync } from 'node:sqlite';
import { CausalReasoningStore } from './causalReasoningStore';
import { CausalReasoningBuilder } from './causalReasoningBuilder';
import { CausalReasoningQueryEngine } from './causalReasoningQueryEngine';
import { createProductionRepositoryBrainSchema } from '../test/helpers/productionRepositoryBrainSchema';

describe('Causal Reasoning Engine', () => {
    let db: DatabaseSync;
    let store: CausalReasoningStore;
    let builder: CausalReasoningBuilder;
    let query: CausalReasoningQueryEngine;

    beforeEach(() => {
        db = new DatabaseSync(':memory:');
        
        // Production schema (ledger #24). The old fixture hand-wrote `incident_events(timestamp)`
        // and `review_outcomes(is_approved, security_issues)`: once CausalReasoningBuilder was
        // aligned to the real columns (created_at, #53; ReviewIntelligenceStore's review columns,
        // #24) this suite failed against shapes no store has ever created.
        createProductionRepositoryBrainSchema(db);

        store = new CausalReasoningStore(db);
        builder = new CausalReasoningBuilder(db, store);
        query = new CausalReasoningQueryEngine(store);
    });

    test('Identifies simple causal chain and constructs relationships', async () => {
        db.exec(`
            INSERT INTO decision_outcomes (entity_type, entity_id, outcome_type, health_trend) VALUES ('ADR', 'ADR-1', 'FAILED', 'DEGRADING');
            
            -- Day 1: Health Drops
            INSERT INTO architectural_health_history (entity_type, entity_id, snapshot_date, health_score) VALUES ('ADR', 'ADR-1', '2023-01-01', 90);
            INSERT INTO architectural_health_history (entity_type, entity_id, snapshot_date, health_score) VALUES ('ADR', 'ADR-1', '2023-01-02', 70); -- Drop 20

            -- Day 3: Hotspot Escalates
            INSERT INTO knowledge_hotspots (id, entity_type, entity_id) VALUES ('h1', 'ADR', 'ADR-1');
            INSERT INTO hotspot_history (hotspot_id, snapshot_date, hotspot_score) VALUES ('h1', '2023-01-01', 10);
            INSERT INTO hotspot_history (hotspot_id, snapshot_date, hotspot_score) VALUES ('h1', '2023-01-03', 40); -- Escalate 30
        `);

        await builder.build();

        const explanation = query.getExplanation('ADR', 'ADR-1');
        expect(explanation).toBeDefined();
        expect(explanation!.explanationType).toBe('FAILURE');

        const factors = query.getFactors(explanation!.id);
        expect(factors.length).toBe(2);

        const chains = query.getChains(explanation!.id);
        expect(chains.length).toBe(1);
        expect(chains[0].relationship).toBe('CONTRIBUTED_TO'); // because contribution > 30

        const rootCause = query.getRootCause('ADR', 'ADR-1');
        expect(rootCause!.factorType).toBe('HOTSPOT'); // impact 30 > impact 20
    });

    test('Identifies intra-day CORRELATED_WITH relationship', async () => {
        db.exec(`
            INSERT INTO decision_outcomes (entity_type, entity_id, outcome_type, health_trend) VALUES ('ADR', 'ADR-2', 'FAILED', 'DEGRADING');
            
            -- Same Day: Health Drops and Validity Drops
            INSERT INTO architectural_health_history (entity_type, entity_id, snapshot_date, health_score) VALUES ('ADR', 'ADR-2', '2023-01-01', 90);
            INSERT INTO architectural_health_history (entity_type, entity_id, snapshot_date, health_score) VALUES ('ADR', 'ADR-2', '2023-01-02', 70); 

            INSERT INTO knowledge_validity (id, entity_type, entity_id) VALUES ('v1', 'ADR', 'ADR-2');
            INSERT INTO validity_history (validity_id, snapshot_date, validity_score) VALUES ('v1', '2023-01-01', 90);
            INSERT INTO validity_history (validity_id, snapshot_date, validity_score) VALUES ('v1', '2023-01-02', 70); 
        `);

        await builder.build();

        const explanation = query.getExplanation('ADR', 'ADR-2');
        const chains = query.getChains(explanation!.id);
        
        expect(chains.length).toBe(1);
        expect(chains[0].relationship).toBe('CORRELATED_WITH'); 
    });

    test('Confidence Model relies on Signal Agreement', async () => {
        db.exec(`
            INSERT INTO decision_outcomes (entity_type, entity_id, outcome_type, health_trend) VALUES ('ADR', 'ADR-3', 'FAILED', 'DEGRADING');
            
            -- 3 different signals
            INSERT INTO architectural_health_history (entity_type, entity_id, snapshot_date, health_score) VALUES ('ADR', 'ADR-3', '2023-01-01', 90);
            INSERT INTO architectural_health_history (entity_type, entity_id, snapshot_date, health_score) VALUES ('ADR', 'ADR-3', '2023-01-02', 70); 

            INSERT INTO knowledge_validity (id, entity_type, entity_id) VALUES ('v2', 'ADR', 'ADR-3');
            INSERT INTO validity_history (validity_id, snapshot_date, validity_score) VALUES ('v2', '2023-01-02', 90);
            INSERT INTO validity_history (validity_id, snapshot_date, validity_score) VALUES ('v2', '2023-01-03', 70); 

            INSERT INTO incident_events (id, entity_type, entity_id, incident_type, severity, trigger_metric, trigger_value, created_at) VALUES ('i1', 'ADR', 'ADR-3', 'HEALTH_DROP', 'HIGH', 'health_score', '70', '2023-01-04T00:00:00.000Z');
        `);

        await builder.build();

        const explanation = query.getExplanation('ADR', 'ADR-3');
        // 3 unique signals = 60. Depth = 3 = 30. Total = 90. Plus 10 bonus = 100.
        expect(explanation!.confidenceScore).toBe(100);
    });
});
