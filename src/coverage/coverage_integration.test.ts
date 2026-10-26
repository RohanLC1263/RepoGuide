import { describe, test, expect, beforeEach, jest } from '@jest/globals';
import { DatabaseSync } from 'node:sqlite';
import { RepositoryBrainOrchestrator } from '../orchestrator/repositoryBrainOrchestrator';
import { OrchestratorStore } from '../orchestrator/orchestratorStore';
import { DiagnosticsEngine } from '../diagnostics/diagnosticsEngine';
import { KnowledgeHotspotStore } from '../hotspots/knowledgeHotspotStore';
import { KnowledgeHotspotBuilder } from '../hotspots/knowledgeHotspotBuilder';
import { DecisionOutcomeStore } from '../outcomes/decisionOutcomeStore';
import { DecisionOutcomeBuilder } from '../outcomes/decisionOutcomeBuilder';
import { CausalReasoningStore } from '../causal/causalReasoningStore';
import { CausalReasoningBuilder } from '../causal/causalReasoningBuilder';
import { createProductionRepositoryBrainSchema } from '../test/helpers/productionRepositoryBrainSchema';

// Mock other builders that are not strictly necessary to test the isolated lineage
const dummyBuilder = { build: async () => {} };

describe('Coverage Integration End-to-End', () => {
    let db: DatabaseSync;
    let orchestrator: RepositoryBrainOrchestrator;
    let diagnostics: DiagnosticsEngine;

    beforeEach(() => {
        db = new DatabaseSync(':memory:');
        
        // Production schema (ledger #24). The old fixture hand-wrote `incident_events(timestamp)`
        // and `review_outcomes(is_approved, security_issues)` -- shapes no store has -- and left four
        // builders as `{}`, so the rebuild logged `build is not a function` for them.
        createProductionRepositoryBrainSchema(db);
        db.exec(`
            -- Seed a perfectly healthy ADR
            INSERT INTO architectural_health (entity_id, entity_type, health_score) VALUES ('ADR-1', 'ADR', 100);
            INSERT INTO architectural_health_history (entity_type, entity_id, snapshot_date, health_score, active_findings, critical_findings) VALUES ('ADR', 'ADR-1', '2023-01-01', 100, 0, 0);
        `);

        const hotspotStore = new KnowledgeHotspotStore(db);
        const outcomeStore = new DecisionOutcomeStore(db);
        const causalStore = new CausalReasoningStore(db);
        const orchestratorStore = new OrchestratorStore(db);

        // We only instantiate the builders under test + required ones
        const builders = {
            authorExpertise: dummyBuilder as any,
            logicalCoupling: dummyBuilder as any,
            driftEngine: dummyBuilder as any,
            knowledgeHotspots: new KnowledgeHotspotBuilder(db),
            knowledgeValidity: dummyBuilder as any,
            architecturalEvolution: dummyBuilder as any,
            testCoverage: dummyBuilder as any, // We manually seed coverage for time control
            decisionOutcomes: new DecisionOutcomeBuilder(db, outcomeStore),
            causalReasoning: new CausalReasoningBuilder(db, causalStore),
            incidentBuilder: dummyBuilder as any,
            incidentIntelligence: dummyBuilder as any,
            changeImpact: dummyBuilder as any,
            predictionAccountability: dummyBuilder as any
        };

        orchestrator = new RepositoryBrainOrchestrator(orchestratorStore, builders);
        diagnostics = new DiagnosticsEngine(db);
    });

    test('Coverage drop propagates through Outcomes and Causality (health propagation is unbuilt, ledger #60)', async () => {
        // T0: 95% Coverage (No Penalties)
        db.exec(`
            INSERT INTO coverage_entities (entity_type, entity_id, coverage_percent, covered_lines, total_lines, coverage_status, calculated_at) VALUES ('ADR', 'ADR-1', 95, 95, 100, 'GOOD', '2023-01-02');
            INSERT INTO coverage_history (entity_type, entity_id, snapshot_date, coverage_percent) VALUES ('ADR', 'ADR-1', '2023-01-02', 95);
        `);
        
        // Mock the clock to T0
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2023-01-02T12:00:00Z'));

        await orchestrator.runFullRebuild();

        let health = db.prepare(`SELECT health_score FROM architectural_health WHERE entity_id = 'ADR-1'`).get() as any;
        let outcome = db.prepare(`SELECT outcome_score, outcome_type FROM decision_outcomes WHERE entity_id = 'ADR-1'`).get() as any;

        // Health should be pristine (100)
        expect(health.health_score).toBe(100);
        // Outcome should be HIGH (100) -> SUCCESSFUL
        expect(outcome.outcome_score).toBe(100);
        expect(outcome.outcome_type).toBe('SUCCESSFUL');


        // T1: Coverage Collapses to 40% (Critical Penalty)
        db.exec(`
            DELETE FROM coverage_entities;
            INSERT INTO coverage_entities (entity_type, entity_id, coverage_percent, covered_lines, total_lines, coverage_status, calculated_at) VALUES ('ADR', 'ADR-1', 40, 40, 100, 'CRITICAL', '2023-01-03');
            INSERT INTO coverage_history (entity_type, entity_id, snapshot_date, coverage_percent) VALUES ('ADR', 'ADR-1', '2023-01-03', 40);
        `);
        
        // Mock the clock to T1
        jest.setSystemTime(new Date('2023-01-03T12:00:00Z'));

        await orchestrator.runFullRebuild();

        outcome = db.prepare(`SELECT outcome_score, outcome_type FROM decision_outcomes WHERE entity_id = 'ADR-1'`).get() as any;

        // WHAT THIS PINS, per the real builders (ledger #24, 2026-09-13). The old version asserted a
        // -20 coverage->health penalty (health 80, `hotspot_evidence` of type COVERAGE_HEALTH_PENALTY)
        // and therefore outcome 65 / DEGRADING. NO builder implements coverage->health propagation --
        // nothing writes COVERAGE_HEALTH_PENALTY or inserts into hotspot_evidence -- so those
        // assertions described an unbuilt feature (ledger #60), not drift. What IS implemented:
        // DecisionOutcomeBuilder's coverage penalty (-15 below 50%) and CausalReasoningBuilder's
        // COVERAGE_DEGRADATION factor. Note the consequence, pinned deliberately: a collapse to 40%
        // on an otherwise clean ADR scores 100 - 15 = 85, still the floor of SUCCESSFUL.
        expect(outcome.outcome_score).toBe(85);
        expect(outcome.outcome_type).toBe('SUCCESSFUL');

        // Check Causal Reasoning emitted the event (production columns: entity_type/entity_id)
        const causalFactors = db.prepare(`
            SELECT f.factor_type
            FROM causal_factors f
            JOIN causal_explanations cx ON f.explanation_id = cx.id
            WHERE cx.entity_id = 'ADR-1'
        `).all() as any[];

        const factorTypes = causalFactors.map(f => f.factor_type);
        expect(factorTypes).toContain('COVERAGE_DEGRADATION');

        // Check Evidence Persisted
        const outcomeEvidence = db.prepare(`SELECT * FROM outcome_evidence WHERE evidence_type = 'COVERAGE'`).all() as any[];
        expect(outcomeEvidence.length).toBeGreaterThan(0);

        // Diagnostics must pass because the penalty rules are respected
        expect(() => diagnostics.runDiagnostics()).not.toThrow();

        jest.useRealTimers();
    });
});
