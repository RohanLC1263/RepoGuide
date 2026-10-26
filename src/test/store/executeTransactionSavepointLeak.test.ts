import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { executeTransaction } from '../../store/sqliteLoader';

/**
 * Regression tests for the SAVEPOINT leak in `executeTransaction`
 * (docs/engineering-log/JUDGMENT_GAP_DEEP_DIVE_2026-09-12.md §1.3, fixed 2026-09-13).
 *
 * The bug: the error path ran `ROLLBACK TO SAVEPOINT id` and rethrew, but never
 * `RELEASE SAVEPOINT id`. In SQLite that leaves the savepoint -- and the enclosing implicit
 * transaction -- OPEN, so every subsequent write on the same connection joined an uncommitted
 * transaction and was silently discarded when the process exited. The writing code could read
 * its own writes back the whole time, which is why this went unnoticed: it only lost data at
 * close.
 *
 * Observed damage before the fix: RepositoryBrain's rebuild ran to completion and wrote
 * `status: COMPLETED`, yet the row persisted as `RUNNING` with `diagnostics: null` on two real
 * repos seven weeks apart -- because one builder threw 4ms in and leaked the savepoint.
 *
 * These tests are adapted from `scripts/repro_orchestrator_state_rollback.js`, which reproduced
 * the failure end to end against a copy of a real database.
 */

function tempDb(): { db: DatabaseSync; dir: string; file: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-savepoint-test-'));
    const file = path.join(dir, 'test.sqlite');
    const db = new DatabaseSync(file);
    db.exec('CREATE TABLE state (id TEXT PRIMARY KEY, value TEXT)');
    db.exec("INSERT INTO state (id, value) VALUES ('GLOBAL', 'initial')");
    return { db, dir, file };
}

function cleanup(db: DatabaseSync, dir: string): void {
    try { db.close(); } catch { /* already closed */ }
    fs.rmSync(dir, { recursive: true, force: true });
}

/**
 * True when a transaction is currently open on this connection. A plain `BEGIN` fails with
 * "cannot start a transaction within a transaction" if one already is; otherwise it succeeds
 * and is immediately undone.
 */
function inTransaction(db: DatabaseSync): boolean {
    try {
        db.exec('BEGIN');
        db.exec('ROLLBACK');
        return false;
    } catch (e) {
        if (/within a transaction/i.test((e as Error).message)) {
            return true;
        }
        throw e;
    }
}

test('executeTransaction leaves NO open transaction after the wrapped function throws', () => {
    const { db, dir } = tempDb();
    try {
        assert.equal(inTransaction(db), false, 'precondition: no transaction open before the call');

        const failing = executeTransaction(db, () => {
            db.exec("UPDATE state SET value = 'doomed' WHERE id = 'GLOBAL'");
            throw new Error('builder blew up');
        });

        assert.throws(() => failing(), /builder blew up/, 'the original error must still propagate');

        // THE REGRESSION: before the fix this was `true` and every later write was uncommitted.
        assert.equal(inTransaction(db), false,
            'a failed transactional call must not leave the connection mid-transaction');
    } finally {
        cleanup(db, dir);
    }
});

test('executeTransaction leaves NO open transaction after the wrapped function succeeds', () => {
    const { db, dir } = tempDb();
    try {
        const ok = executeTransaction(db, () => {
            db.exec("UPDATE state SET value = 'fine' WHERE id = 'GLOBAL'");
            return 'done';
        });
        assert.equal(ok(), 'done');
        assert.equal(inTransaction(db), false, 'the success path must also pop its savepoint');
    } finally {
        cleanup(db, dir);
    }
});

test('writes made AFTER a failed transactional call survive close/reopen (the real-world symptom)', () => {
    const { db, dir, file } = tempDb();
    try {
        const failing = executeTransaction(db, () => {
            throw new Error('step failed non-fatally, caller continues');
        });
        assert.throws(() => failing());

        // Exactly the RepositoryBrain orchestrator's shape: a step fails, is caught non-fatally,
        // the run continues, and the final state is written afterwards.
        db.exec("UPDATE state SET value = 'COMPLETED' WHERE id = 'GLOBAL'");
        db.close();

        const reopened = new DatabaseSync(file);
        const row = reopened.prepare("SELECT value FROM state WHERE id = 'GLOBAL'").get() as { value: string };
        reopened.close();

        // Before the fix this read back 'initial' -- the post-failure write was rolled back on
        // close, which is exactly how `status: COMPLETED` kept persisting as `RUNNING`.
        assert.equal(row.value, 'COMPLETED',
            'a write made after a failed transactional call must be durable');
    } finally {
        cleanup(db, dir);
    }
});

test('the failed transaction\'s OWN work is still rolled back (the fix must not commit bad data)', () => {
    const { db, dir, file } = tempDb();
    try {
        const failing = executeTransaction(db, () => {
            db.exec("UPDATE state SET value = 'should-not-persist' WHERE id = 'GLOBAL'");
            throw new Error('boom');
        });
        assert.throws(() => failing());
        db.close();

        const reopened = new DatabaseSync(file);
        const row = reopened.prepare("SELECT value FROM state WHERE id = 'GLOBAL'").get() as { value: string };
        reopened.close();

        assert.equal(row.value, 'initial',
            'releasing the savepoint must not resurrect the rolled-back work');
    } finally {
        cleanup(db, dir);
    }
});

test('nested executeTransaction calls still unwind correctly when the inner one throws', () => {
    const { db, dir } = tempDb();
    try {
        const outer = executeTransaction(db, () => {
            db.exec("UPDATE state SET value = 'outer' WHERE id = 'GLOBAL'");
            const inner = executeTransaction(db, () => {
                throw new Error('inner failed');
            });
            try {
                inner();
            } catch {
                // Swallowed, mirroring RepositoryBrainOrchestrator.executeStep's non-fatal catch.
            }
            return 'outer-finished';
        });

        assert.equal(outer(), 'outer-finished');
        assert.equal(inTransaction(db), false,
            'a swallowed inner failure must not leave the outer transaction dangling');

        const row = db.prepare("SELECT value FROM state WHERE id = 'GLOBAL'").get() as { value: string };
        assert.equal(row.value, 'outer', 'the outer transaction\'s own work must still commit');
    } finally {
        cleanup(db, dir);
    }
});
