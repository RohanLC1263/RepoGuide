import { describe, test, expect, beforeEach, jest } from '@jest/globals';
import { DatabaseSync } from 'node:sqlite';
import { TestCoverageStore } from './testCoverageStore';
import { TestCoverageBuilder } from './testCoverageBuilder';
import { TestCoverageQueryEngine } from './testCoverageQueryEngine';
import * as fs from 'fs';
import * as path from 'path';
import { IntentAwareBlastRadiusStore } from '../impact/intentAwareBlastRadiusStore';
import { createProductionRepositoryBrainSchema } from '../test/helpers/productionRepositoryBrainSchema';

jest.mock('fs', () => {
    return {
        existsSync: jest.fn(),
        promises: {
            readFile: jest.fn()
        }
    };
});

const MOCK_ROOT = path.resolve('/mock/root');

describe('Test Coverage Component', () => {
    let db: DatabaseSync;
    let store: TestCoverageStore;
    let builder: TestCoverageBuilder;
    let engine: TestCoverageQueryEngine;

    beforeEach(() => {
        db = new DatabaseSync(':memory:');
        
        // Production schema (ledger #24), not hand-written tables. The old fixture invented
        // `intent_aware_impacts(target_entity_id, impact_score)` -- columns the real store never
        // had -- so the builder's matching query passed here and threw everywhere else.
        createProductionRepositoryBrainSchema(db);
        // Real schema of the one store that creates intent_aware_impacts. Its engine is unwired
        // in production, so the table is normally absent (covered by
        // missingIntentAwareImpactsTable.test.ts); created here to exercise the present case.
        new IntentAwareBlastRadiusStore(db);
        // TEST-ONLY TABLE: no production code creates adr_file_links (ADR tracking is ledger #23),
        // so the builder treats it as optional. Created here only to exercise the ADR roll-up
        // branch; its absence is covered by rebuildOrphanedTables.test.ts.
        db.exec(`CREATE TABLE adr_file_links (adr_id TEXT, file_path TEXT);`);

        db.exec(`
            INSERT INTO adr_file_links (adr_id, file_path) VALUES 
            ('ADR-1', 'src/auth/authService.ts'),
            ('ADR-1', 'src/auth/authController.ts'),
            ('ADR-2', 'src/billing/billingService.ts');
            
            INSERT INTO knowledge_hotspots (id, entity_type, entity_id, hotspot_score) VALUES
            ('H1', 'FILE', 'src/auth/authService.ts', 80),
            ('H2', 'ADR', 'ADR-1', 90);
            
            INSERT INTO intent_aware_impacts (id, root_node_id, governance_score) VALUES
            ('I1', 'src/auth/authService.ts', 50);
        `);

        store = new TestCoverageStore(db);
        builder = new TestCoverageBuilder(db, store, MOCK_ROOT);
        engine = new TestCoverageQueryEngine(db);
    });

    test('should insert and query coverage risk bounded correctly', async () => {
        const mockFs = (jest as any).requireMock('fs') as any;
        mockFs.existsSync.mockReturnValue(true);
        // Real Istanbul coverage-final.json keys are ABSOLUTE paths, in the platform's own
        // separator; the old fixture used repo-relative keys, which path.relative() resolves
        // against the process cwd instead of the repo root.
        const abs = (rel: string) => path.join(MOCK_ROOT, rel);
        mockFs.promises.readFile.mockResolvedValue(JSON.stringify({
            [abs('src/auth/authService.ts')]: { s: { '0': 1, '1': 1, '2': 0 } }, // 66% coverage
            [abs('src/auth/authController.ts')]: { s: { '0': 1, '1': 1 } }, // 100% coverage
            [abs('src/billing/billingService.ts')]: { s: { '0': 0, '1': 0 } } // 0% coverage
        }));

        await builder.build();

        // Check ADR aggregation (authService=2/3, authController=2/2 -> ADR-1=4/5 = 80%)
        const adr1 = engine.getCoverage('ADR', 'ADR-1');
        expect(adr1).not.toBeNull();
        expect(adr1?.coveragePercent).toBe(80);
        expect(adr1?.coverageStatus).toBe('GOOD');

        // Check Subsystem aggregation. The builder documents and implements subsystem = TOP-LEVEL
        // directory (aggregateSubsystemCoverage: "infer subsystem from top-level directory"), so
        // all three files roll up into 'src' = (2+2+0)/(3+2+2) = 4/7. This asserted a 'src/auth'
        // subsystem, which this builder has never produced -- hidden until 2026-09-13 because the
        // ADR assertion above failed first (ledger #24).
        const srcSubsystem = engine.getCoverage('SUBSYSTEM', 'src');
        expect(srcSubsystem).not.toBeNull();
        expect(srcSubsystem?.coveragePercent).toBeCloseTo(400 / 7);
        expect(engine.getCoverage('SUBSYSTEM', 'src/auth')).toBeNull();

        // Check Risk Calculation
        // src/auth/authService.ts: Cov=2/3 (66.67), Hotspot=80, Blast=50 (governance_score)
        // Penalty: (100-66.67)*0.5 + 80*0.25 + 50*0.25 = 16.67 + 20 + 12.5 = 49.17 -> MEDIUM risk.
        // (Was 49.5 from rounding coverage to 66; never checked, since earlier assertions failed.)
        const risk = engine.getCoverageRisk('FILE', 'src/auth/authService.ts');
        expect(risk).not.toBeNull();
        expect(risk?.riskScore).toBeCloseTo((100 - 200 / 3) * 0.5 + 20 + 12.5);
        expect(risk?.riskLevel).toBe('MEDIUM');
    });

    test('should handle graceful skip when coverage-final.json is missing', async () => {
        const mockFs = (jest as any).requireMock('fs') as any;
        mockFs.existsSync.mockReturnValue(false); // No coverage file

        await builder.build();

        // Shouldn't crash, and should yield no entries if DB was empty
        const weak = engine.getWeakCoverage();
        expect(weak.length).toBe(0);
    });
});
