import { DatabaseSync } from 'node:sqlite';
import { RepositoryBrainStore } from '../../query/repositoryBrainStore';
import { OrchestratorStore } from '../../orchestrator/orchestratorStore';
import { DriftStore } from '../../drift/driftStore';
import { KnowledgeHotspotStore } from '../../hotspots/knowledgeHotspotStore';
import { AuthorExpertiseStore } from '../../ownership/authorExpertiseStore';
import { LogicalCouplingStore } from '../../evolution/logicalCouplingStore';
import { KnowledgeValidityStore } from '../../validity/knowledgeValidityStore';
import { EvolutionStore } from '../../evolution/evolutionStore';
import { TestCoverageStore } from '../../coverage/testCoverageStore';
import { DecisionOutcomeStore } from '../../outcomes/decisionOutcomeStore';
import { CausalReasoningStore } from '../../causal/causalReasoningStore';
import { IncidentEventStore } from '../../incidents/incidentEventStore';
import { IncidentIntelligenceStore } from '../../incidents/incidentIntelligenceStore';
import { ChangeImpactStore } from '../../changeImpact/changeImpactStore';
import { PredictionAccountabilityStore } from '../../accountability/predictionAccountabilityStore';
import { CommitStore } from '../../intent/commit/commitStore';
import { ADRStore } from '../../intent/adr/adrStore';
import { ADRCodeLinkStore } from '../../intent/linking/adrCodeLinkStore';
import { IntentStore } from '../../intent/extraction/intentStore';

/**
 * Creates the RepositoryBrain schema on `db` by constructing EXACTLY the stores `extension.ts`
 * constructs on the repository_brain database -- so a fixture gets production's real CREATE
 * TABLE statements rather than a hand-written copy.
 *
 * Why this exists (ledger #24, #53): hand-written fixture schemas drifted from production in both
 * directions. Tests created tables no production code creates (`review_outcomes`,
 * `adr_file_links`, `intent_aware_impacts`), which hid `no such table` crashes that fired on
 * every real repository, and they kept columns production had renamed (`incident_events.timestamp`
 * vs the real `created_at`), so seven jest suites failed against the real builders. A store
 * change now reaches every fixture automatically.
 *
 * Deliberately NOT created: tables only a test or an unwired store creates. A test that needs
 * one must create it itself and say why.
 */
export function createProductionRepositoryBrainSchema(db: DatabaseSync): DatabaseSync {
    new RepositoryBrainStore(db);
    new OrchestratorStore(db);
    new DriftStore(db);
    new KnowledgeHotspotStore(db);
    new AuthorExpertiseStore(db);
    new LogicalCouplingStore(db);
    new KnowledgeValidityStore(db);
    new EvolutionStore(db);
    new TestCoverageStore(db);
    new DecisionOutcomeStore(db);
    new CausalReasoningStore(db);
    new IncidentEventStore(db);
    new IncidentIntelligenceStore(db);
    new ChangeImpactStore(db);
    new PredictionAccountabilityStore(db);
    new CommitStore(db);
    new ADRStore(db);
    new ADRCodeLinkStore(db);
    new IntentStore(db);
    return db;
}
