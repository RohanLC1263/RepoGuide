import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { RepositoryBrainStore } from '../../query/repositoryBrainStore';
import { RepositoryBrain } from '../../query/repositoryBrain';
import { RepositoryBrainOrchestrator } from '../../orchestrator/repositoryBrainOrchestrator';
import { OrchestratorStore } from '../../orchestrator/orchestratorStore';
import { AuthorExpertiseBuilder } from '../../ownership/authorExpertiseBuilder';
import { AuthorExpertiseStore } from '../../ownership/authorExpertiseStore';
import { LogicalCouplingBuilder } from '../../evolution/logicalCouplingBuilder';
import { LogicalCouplingStore } from '../../evolution/logicalCouplingStore';
import { DriftBuilder } from '../../drift/driftBuilder';
import { KnowledgeHotspotBuilder } from '../../hotspots/knowledgeHotspotBuilder';
import { KnowledgeValidityBuilder } from '../../validity/knowledgeValidityBuilder';
import { KnowledgeValidityStore } from '../../validity/knowledgeValidityStore';
import { EvolutionBuilder } from '../../evolution/evolutionBuilder';
import { EvolutionStore } from '../../evolution/evolutionStore';
import { TestCoverageBuilder } from '../../coverage/testCoverageBuilder';
import { TestCoverageStore } from '../../coverage/testCoverageStore';
import { DecisionOutcomeBuilder } from '../../outcomes/decisionOutcomeBuilder';
import { DecisionOutcomeStore } from '../../outcomes/decisionOutcomeStore';
import { CausalReasoningBuilder } from '../../causal/causalReasoningBuilder';
import { CausalReasoningStore } from '../../causal/causalReasoningStore';
import { IncidentBuilder } from '../../incidents/incidentBuilder';
import { IncidentEventStore } from '../../incidents/incidentEventStore';
import { IncidentIntelligenceBuilder } from '../../incidents/incidentIntelligenceBuilder';
import { IncidentIntelligenceStore } from '../../incidents/incidentIntelligenceStore';
import { ChangeImpactBuilder } from '../../changeImpact/changeImpactBuilder';
import { ChangeImpactStore } from '../../changeImpact/changeImpactStore';
import { PredictionAccountabilityBuilder } from '../../accountability/predictionAccountabilityBuilder';
import { PredictionAccountabilityStore } from '../../accountability/predictionAccountabilityStore';
import { createProductionRepositoryBrainSchema } from '../helpers/productionRepositoryBrainSchema';

/**
 * Ledger #53: the four rebuild failures exposed once the RepositoryBrain rebuild could finally
 * complete (docs/engineering-log/SAVEPOINT_FIX_AND_KNOWLEDGE_QUALITY_EXPERIMENT_2026-09-13.md §3.1).
 *
 * WHY THE FIXTURE IS BUILT THIS WAY. Every builder's own test creates the tables it reads, with
 * whatever schema that test's author assumed -- `review_outcomes` exists in three mutually
 * incompatible shapes across three test files. That is precisely why none of them caught these
 * failures. This file instead builds a database containing ONLY what production code creates:
 * the same stores `extension.ts` constructs, and nothing else. Tables no production code creates
 * (`review_outcomes`, `adr_file_links`) are therefore genuinely absent, as they are on every real
 * repository.
 */

interface Fixture { db: DatabaseSync; dir: string }

function productionSchemaDb(): Fixture {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-rebuild-orphans-'));
    const db = new DatabaseSync(path.join(dir, 'repository_brain.sqlite'));
    // Exactly the store set extension.ts constructs against repositoryBrainDb (shared helper).
    createProductionRepositoryBrainSchema(db);
    return { db, dir };
}

function cleanup({ db, dir }: Fixture): void {
    try { db.close(); } catch { /* already closed */ }
    fs.rmSync(dir, { recursive: true, force: true });
}

function tableExists(db: DatabaseSync, name: string): boolean {
    return Boolean(db.prepare("SELECT 1 AS p FROM sqlite_master WHERE type='table' AND name=?").get(name));
}

test('precondition: production code creates neither review_outcomes nor adr_file_links', () => {
    const f = productionSchemaDb();
    try {
        assert.equal(tableExists(f.db, 'review_outcomes'), false);
        assert.equal(tableExists(f.db, 'adr_file_links'), false);
    } finally {
        cleanup(f);
    }
});

test('TEST_COVERAGE: aggregating ADR coverage without adr_file_links reads as no data, not an error', () => {
    const f = productionSchemaDb();
    try {
        const builder = new TestCoverageBuilder(f.db, new TestCoverageStore(f.db));
        // Before the fix: `no such table: adr_file_links`.
        assert.doesNotThrow(() => (builder as unknown as { aggregateAdrCoverage(): void }).aggregateAdrCoverage());
        const adrRows = f.db.prepare("SELECT COUNT(*) AS n FROM coverage_entities WHERE entity_type = 'ADR'").get() as { n: number };
        assert.equal(adrRows.n, 0, 'no ADR links means no ADR coverage rows');
    } finally {
        cleanup(f);
    }
});

test('DECISION_OUTCOMES: review signals without review_outcomes are an empty map, not an error', () => {
    const f = productionSchemaDb();
    try {
        const builder = new DecisionOutcomeBuilder(f.db, new DecisionOutcomeStore(f.db));
        // Before the fix: `no such table: review_outcomes`.
        const signals = (builder as unknown as { getReviewSignals(): Map<string, unknown> }).getReviewSignals();
        assert.equal(signals.size, 0);
    } finally {
        cleanup(f);
    }
});

test('CAUSAL_REASONING: completes without review_outcomes AND with a real incident_events row (created_at drift)', async () => {
    const f = productionSchemaDb();
    try {
        // A real incident row forces the incidents query to execute. It selected a nonexistent
        // `timestamp` column -- hidden until 2026-09-13 because the review_outcomes query above it
        // threw first.
        new IncidentEventStore(f.db);
        f.db.exec(`INSERT INTO incident_events
            (id, entity_type, entity_id, incident_type, severity, trigger_metric, trigger_value, created_at)
            VALUES ('inc-1', 'FILE', 'lib/core/settle.js', 'HEALTH_DROP', 'HIGH', 'health', '40', '2026-09-01T00:00:00.000Z')`);

        const builder = new CausalReasoningBuilder(f.db, new CausalReasoningStore(f.db));
        await assert.doesNotReject(() => builder.build());
    } finally {
        cleanup(f);
    }
});

test('PREDICTION_ACCOUNTABILITY: an ISO created_at incident inside the 30-day window is actually matched', () => {
    const f = productionSchemaDb();
    try {
        const snapshotMs = Date.parse('2026-06-01T00:00:00.000Z');
        const store = new PredictionAccountabilityStore(f.db);
        // Fill every column from the REAL schema, so this fixture cannot drift from production the
        // way the builders' own fixtures did.
        const known: Record<string, string | number> = {
            prediction_hash: 'p-1', commit_hash: 'abc', prediction_engine_version: '1', captured_from_event: 'test',
            timestamp: snapshotMs, author: 'a', failure_probability: 0.9, severity: 'HIGH',
            expected_incident_types: '["HEALTH_DROP"]'
        };
        const snapCols = f.db.prepare('PRAGMA table_info(prediction_snapshots)').all() as Array<{ name: string; type: string; notnull: number }>;
        const used = snapCols.filter(c => known[c.name] !== undefined || c.notnull);
        const placeholders = used.map(() => '?').join(', ');
        const params = used.map(c => known[c.name] ?? (/INT|REAL/i.test(c.type) ? 0 : ''));
        f.db.prepare(`INSERT INTO prediction_snapshots (${used.map(c => c.name).join(', ')}) VALUES (${placeholders})`).run(...params);
        f.db.exec(`INSERT INTO incident_events
            (id, entity_type, entity_id, incident_type, severity, trigger_metric, trigger_value, created_at)
            VALUES ('inc-1', 'FILE', 'x.js', 'HEALTH_DROP', 'HIGH', 'health', '40', '2026-06-10T12:00:00.000Z')`);

        // buildOutcomes is tested directly: build() swallows every error by design, so a test on
        // build() would pass even with the drift still present.
        const builder = new PredictionAccountabilityBuilder(store);
        assert.doesNotThrow(() => (builder as unknown as { buildOutcomes(): void }).buildOutcomes());

        const row = f.db.prepare("SELECT incident_occurred, resolution_state FROM prediction_outcomes WHERE prediction_hash = 'p-1'").get() as
            { incident_occurred: number; resolution_state: string } | undefined;
        assert.ok(row, 'a mature prediction should produce an outcome row');
        // A no-throw fix that renamed the column without converting ISO text to epoch-ms would
        // compare a string to an integer and silently find nothing -- this pins the conversion.
        assert.equal(row.incident_occurred, 1, 'the incident 9 days after the snapshot must be matched');
        assert.equal(row.resolution_state, 'TRUE_POSITIVE');
    } finally {
        cleanup(f);
    }
});

test('CHANGE_IMPACT: one entity_id under several entity_types yields ONE prediction, and a second build still succeeds', async () => {
    const f = productionSchemaDb();
    try {
        // The measured real cause on axios: incident_predictions is keyed by (entity_id,
        // entity_type), so `UNGOVERNED_CLUSTER` appeared as both FILE and MODULE, while
        // change_risk_predictions.entity_id is a PRIMARY KEY.
        new IncidentIntelligenceStore(f.db);
        const cols = (f.db.prepare('PRAGMA table_info(incident_predictions)').all() as Array<{ name: string; notnull: number }>);
        const values: Record<string, string> = {
            entity_id: "'UNGOVERNED_CLUSTER'", risk_score: '40', severity: "'MEDIUM'", confidence: '50',
            primary_risk_driver: "'health'"
        };
        for (const [type, risk, driver] of [['FILE', 40, 'health'], ['MODULE', 75, 'coupling']] as const) {
            const row: Record<string, string> = { ...values, entity_type: `'${type}'`, risk_score: String(risk), primary_risk_driver: `'${driver}'` };
            const names = cols.filter(c => row[c.name] !== undefined || c.notnull).map(c => c.name);
            const vals = names.map(n => row[n] ?? "''");
            f.db.exec(`INSERT INTO incident_predictions (${names.join(', ')}) VALUES (${vals.join(', ')})`);
        }

        const builder = new ChangeImpactBuilder(f.db, new ChangeImpactStore(f.db));
        // Before the fix: `UNIQUE constraint failed: change_risk_predictions.entity_id` -- on the
        // FIRST run, not only on a re-run.
        await assert.doesNotReject(() => builder.build());
        await assert.doesNotReject(() => builder.build(), 'a second full build against the same database must also succeed');

        const rows = f.db.prepare('SELECT entity_id, base_failure_probability, primary_risk_driver FROM change_risk_predictions').all() as
            Array<{ entity_id: string; base_failure_probability: number; primary_risk_driver: string }>;
        assert.equal(rows.length, 1, 'exactly one prediction per entity_id');
        assert.equal(rows[0].base_failure_probability, 0.75, 'the highest-risk prediction wins');
        assert.equal(rows[0].primary_risk_driver, 'coupling', 'the driver must come from the same row as the max risk');
    } finally {
        cleanup(f);
    }
});

test('full orchestrator rebuild on a production-schema database completes with ZERO failed steps', async () => {
    const f = productionSchemaDb();
    try {
        const db = f.db;
        const brain = new RepositoryBrain(new RepositoryBrainStore(db));
        const orchestrator = new RepositoryBrainOrchestrator(new OrchestratorStore(db), {
            authorExpertise: new AuthorExpertiseBuilder(db, new AuthorExpertiseStore(db)),
            logicalCoupling: new LogicalCouplingBuilder(db, new LogicalCouplingStore(db)),
            driftEngine: new DriftBuilder(db),
            knowledgeHotspots: new KnowledgeHotspotBuilder(db),
            knowledgeValidity: new KnowledgeValidityBuilder(db, new KnowledgeValidityStore(db)),
            architecturalEvolution: new EvolutionBuilder(db, new EvolutionStore(db)),
            testCoverage: new TestCoverageBuilder(db, new TestCoverageStore(db)),
            decisionOutcomes: new DecisionOutcomeBuilder(db, new DecisionOutcomeStore(db), brain),
            causalReasoning: new CausalReasoningBuilder(db, new CausalReasoningStore(db), brain),
            incidentBuilder: new IncidentBuilder(db, new IncidentEventStore(db)),
            incidentIntelligence: new IncidentIntelligenceBuilder(db, new IncidentIntelligenceStore(db), brain),
            changeImpact: new ChangeImpactBuilder(db, new ChangeImpactStore(db)),
            predictionAccountability: new PredictionAccountabilityBuilder(new PredictionAccountabilityStore(db))
        });

        await orchestrator.runFullRebuild();

        const state = db.prepare("SELECT status, failed_at_step, diagnostics FROM orchestrator_state WHERE id = 'GLOBAL'").get() as
            { status: string; failed_at_step: string | null; diagnostics: string | null };
        assert.equal(state.status, 'COMPLETED');
        assert.equal(state.failed_at_step, null, `expected no failed steps, got: ${state.failed_at_step}`);
        assert.equal(state.diagnostics, null);
    } finally {
        cleanup(f);
    }
});
