import { describe, test, beforeAll, expect } from '@jest/globals';
import { DatabaseSync } from 'node:sqlite';
import { RepositoryBrainOrchestrator, BrainBuilders } from '../orchestrator/repositoryBrainOrchestrator';
import { OrchestratorStore } from '../orchestrator/orchestratorStore';

import { AuthorExpertiseBuilder } from '../ownership/authorExpertiseBuilder';
import { AuthorExpertiseStore } from '../ownership/authorExpertiseStore';
import { LogicalCouplingBuilder } from '../evolution/logicalCouplingBuilder';
import { LogicalCouplingStore } from '../evolution/logicalCouplingStore';
import { DriftBuilder } from '../drift/driftBuilder';
import { DriftStore } from '../drift/driftStore';
import { KnowledgeHotspotBuilder } from '../hotspots/knowledgeHotspotBuilder';
import { KnowledgeHotspotStore } from '../hotspots/knowledgeHotspotStore';
import { ReviewIntelligenceStore } from '../review/reviewIntelligenceStore';
import { KnowledgeValidityBuilder } from '../validity/knowledgeValidityBuilder';
import { KnowledgeValidityStore } from '../validity/knowledgeValidityStore';
import { EvolutionBuilder } from '../evolution/evolutionBuilder';
import { EvolutionStore } from '../evolution/evolutionStore';
import { DecisionOutcomeBuilder } from '../outcomes/decisionOutcomeBuilder';
import { DecisionOutcomeStore } from '../outcomes/decisionOutcomeStore';
import { CausalReasoningBuilder } from '../causal/causalReasoningBuilder';
import { CausalReasoningStore } from '../causal/causalReasoningStore';
import { TestCoverageBuilder } from '../coverage/testCoverageBuilder';
import { TestCoverageStore } from '../coverage/testCoverageStore';

import { DiagnosticsEngine } from '../diagnostics/diagnosticsEngine';
import { createProductionRepositoryBrainSchema } from './helpers/productionRepositoryBrainSchema';

describe('End-to-End Repository Brain Simulation (T0 -> T4)', () => {
    let db: DatabaseSync;
    let orchestrator: RepositoryBrainOrchestrator;
    let diagnostics: DiagnosticsEngine;

    // We'll retain stores to manually mock Git/PR events
    let reviewStore: ReviewIntelligenceStore;
    let validityStore: KnowledgeValidityStore;
    let driftStore: DriftStore;

    // The orchestrator swallows step errors (non-fatal by design), so a schema mismatch used to
    // pass through silently as a logged warning. Every stage must now complete with no failed step.
    const rebuildCleanly = async () => {
        await orchestrator.runFullRebuild();
        const state = db.prepare(`SELECT status, failed_at_step, diagnostics FROM orchestrator_state WHERE id = 'GLOBAL'`).get() as any;
        expect({ status: state.status, failed_at_step: state.failed_at_step, diagnostics: state.diagnostics })
            .toEqual({ status: 'COMPLETED', failed_at_step: null, diagnostics: null });
    };

    // No active drift findings, and health 100 if a health row exists at all.
    const expectHealthy = (adrId: string) => {
        const active = db.prepare(`SELECT COUNT(*) AS n FROM drift_findings WHERE entity_id = ? AND resolution_state = 'ACTIVE'`).get(adrId) as any;
        expect(active.n).toBe(0);
        const h = db.prepare(`SELECT health_score FROM architectural_health WHERE entity_id = ?`).get(adrId) as any;
        expect(h?.health_score ?? 100).toBe(100);
    };

    beforeAll(() => {
        db = new DatabaseSync(':memory:');

        // Production schema (ledger #24). The old fixture hand-created ingestion tables in shapes
        // production never had (`commits.hash`, `commit_files.commit_hash/file_path`), plus an
        // `adr_rules` table no production code reads, so every stage failed with `no such column`.
        createProductionRepositoryBrainSchema(db);
        const orchestratorStore = new OrchestratorStore(db);
        
        // Initialize Stores (constructors are CREATE IF NOT EXISTS -- the schema above already has these)
        const expertiseStore = new AuthorExpertiseStore(db);
        const couplingStore = new LogicalCouplingStore(db);
        driftStore = new DriftStore(db);
        const hotspotStore = new KnowledgeHotspotStore(db);
        reviewStore = new ReviewIntelligenceStore(db);
        validityStore = new KnowledgeValidityStore(db);
        const evolutionStore = new EvolutionStore(db);

        // Define builders with their real implementations
        const authorExpertise = new AuthorExpertiseBuilder(db, expertiseStore);
        const logicalCoupling = new LogicalCouplingBuilder(db, couplingStore);
        const driftBuilder = new DriftBuilder(db);
        const knowledgeHotspots = new KnowledgeHotspotBuilder(db);
        const knowledgeValidity = new KnowledgeValidityBuilder(db, validityStore);
        const architecturalEvolution = new EvolutionBuilder(db, evolutionStore);
        const decisionOutcomeStore = new DecisionOutcomeStore(db);
        const decisionOutcomes = new DecisionOutcomeBuilder(db, decisionOutcomeStore);
        const causalReasoningStore = new CausalReasoningStore(db);
        const causalReasoning = new CausalReasoningBuilder(db, causalReasoningStore);
        const testCoverageStore = new TestCoverageStore(db);
        const testCoverage = new TestCoverageBuilder(db, testCoverageStore);

        const builders: BrainBuilders = {
            authorExpertise,
            logicalCoupling,
            driftEngine: driftBuilder,
            knowledgeHotspots,
            knowledgeValidity,
            architecturalEvolution,
            testCoverage,
            decisionOutcomes,
            causalReasoning,
            incidentBuilder: { build: async () => {} } as any,
            incidentIntelligence: { build: async () => {} } as any,
            changeImpact: { build: async () => {} } as any,
            predictionAccountability: { build: async () => {} } as any
        };

        orchestrator = new RepositoryBrainOrchestrator(orchestratorStore, builders);
        diagnostics = new DiagnosticsEngine(db);

        // Seed initial metadata that external ingestion engines would normally provide, in the
        // production columns. ADR-1 governs auth.ts, and auth.ts carries extracted intent evidence --
        // without it the real DriftRuleEngine raises INTENT_MISMATCH and health starts below 100.
        db.exec(`
            INSERT INTO adrs (id, title, status) VALUES ('ADR-1', 'Use Auth0', 'ACCEPTED');
            INSERT INTO adr_code_links (id, adr_id, node_id) VALUES ('link1', 'ADR-1', 'src/auth/auth.ts');

            INSERT INTO intents (id, type, canonical_topic, confidence, evidence_count) VALUES ('INT-1', 'DECISION', 'authentication', 0.9, 1);
            INSERT INTO intent_evidence (intent_id, source_type, source_id, snippet) VALUES ('INT-1', 'FILE', 'src/auth/auth.ts', 'Auth0 login flow');
        `);
    });

    test('T0 Baseline: Initial State', async () => {
        // Run full rebuild with no commits yet
        await rebuildCleanly();
        expect(() => diagnostics.runDiagnostics()).not.toThrow();

        // Healthy. DriftBuilder computes architectural_health only for entities WITH active drift
        // findings, so a drift-free ADR has no row at all -- the old `toBeDefined()` + `.health_score`
        // assumed a 100 row that production never writes.
        expectHealthy('ADR-1');
    });

    test('T1 Team Expansion: Add Commits, evaluate Expertise and Hotspots', async () => {
        const now = new Date().toISOString();
        db.exec(`
            INSERT INTO commits (sha, author_name, author_email, message, timestamp, parent_shas) VALUES ('c1', 'Alice', 'alice@ex.com', 'auth', '${now}', '[]');
            INSERT INTO commit_files (sha, path, additions, deletions, changes, change_type) VALUES ('c1', 'src/auth/auth.ts', 100, 10, 110, 'MODIFY');
            
            INSERT INTO commits (sha, author_name, author_email, message, timestamp, parent_shas) VALUES ('c2', 'Alice', 'alice@ex.com', 'auth', '${now}', '[]');
            INSERT INTO commit_files (sha, path, additions, deletions, changes, change_type) VALUES ('c2', 'src/auth/auth.ts', 50, 0, 50, 'MODIFY');
        `);

        await rebuildCleanly();
        expect(() => diagnostics.runDiagnostics()).not.toThrow();

        // Alice becomes the expert on the file, and through adr_code_links on ADR-1 itself.
        const expertise = db.prepare(`SELECT expertise_score FROM author_expertise WHERE author_email = 'alice@ex.com' AND entity_type = 'FILE' AND entity_id = 'src/auth/auth.ts'`).get() as any;
        expect(expertise).toBeDefined();
        expect(expertise.expertise_score).toBeGreaterThan(0);
        const adrExpertise = db.prepare(`SELECT author_email FROM author_expertise WHERE entity_type = 'ADR' AND entity_id = 'ADR-1'`).all() as any[];
        expect(adrExpertise.map(r => r.author_email)).toEqual(['alice@ex.com']);
        // No hotspot row yet: KnowledgeHotspotBuilder seeds hotspots from architectural_health, which
        // exists only for entities with active drift. Bus factor is asserted in T2, once drift exists.
        expect(db.prepare(`SELECT 1 FROM knowledge_hotspots WHERE entity_id = 'ADR-1'`).get()).toBeUndefined();
    });

    test('T2 Drift Introduction: Add violations, evaluate Health', async () => {
        // Introduce drift through a rule the real DriftRuleEngine actually has. The old version
        // inserted FORBIDDEN_IMPORT rows into an `adr_rules` table that no production code reads,
        // so it could never have produced drift. INTENT_MISMATCH fires when an ADR-governed file
        // has no extracted intent evidence.
        db.exec(`DELETE FROM intent_evidence WHERE source_id = 'src/auth/auth.ts';`);

        await rebuildCleanly();
        expect(() => diagnostics.runDiagnostics()).not.toThrow();

        const health = db.prepare(`SELECT health_score FROM architectural_health WHERE entity_id = 'ADR-1'`).get() as any;
        expect(health).toBeDefined();
        expect(health.health_score).toBeLessThan(100);

        // With drift, ADR-1 becomes a hotspot candidate -- and Alice (T1) is its single expert.
        const hotspot = db.prepare(`SELECT bus_factor, expert_count FROM knowledge_hotspots WHERE entity_id = 'ADR-1'`).get() as any;
        expect(hotspot).toBeDefined();
        expect(hotspot.bus_factor).toBe(1);
        expect(hotspot.expert_count).toBe(1);
    });

    test('T3 Review Failure: Add incidents, evaluate Validity', async () => {
        // Add a review outcome with incidents
        reviewStore.saveOutcome({
            reviewId: 'rev1',
            entityType: 'ADR',
            entityId: 'ADR-1',
            reviewerEmail: 'bob@ex.com',
            reviewerName: 'Bob',
            reviewerAccepted: true,
            defectsFound: 5,
            postMergeIncidents: 2,
            reviewDurationHours: 1,
            createdAt: new Date()
        });

        await rebuildCleanly();
        expect(() => diagnostics.runDiagnostics()).not.toThrow();

        const val = db.prepare(`SELECT validity_score FROM knowledge_validity WHERE entity_id = 'ADR-1'`).get() as any;
        expect(val.validity_score).toBeLessThan(100);
    });

    test('T4 Governance Recovery: Fix drift', async () => {
        // Restore the intent evidence whose absence caused the drift
        db.exec(`INSERT INTO intent_evidence (intent_id, source_type, source_id, snippet) VALUES ('INT-1', 'FILE', 'src/auth/auth.ts', 'Auth0 login flow');`);
        
        await rebuildCleanly();
        expect(() => diagnostics.runDiagnostics()).not.toThrow();

        expectHealthy('ADR-1');
    });
});
