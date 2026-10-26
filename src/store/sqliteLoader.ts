import { DatabaseSync } from 'node:sqlite';
import * as fs from 'fs';

export type Database = DatabaseSync;

export function openDatabase(
  dbPath: string, 
  options?: { readonly?: boolean; [key: string]: any }
): DatabaseSync {
  const isReadOnly = options?.readonly === true;
  if (!isReadOnly && isZeroByteDatabase(dbPath)) {
    removeSqliteSidecars(dbPath);
  }
  try {
    return new DatabaseSync(dbPath, { open: true, readOnly: isReadOnly });
  } catch (error) {
    if (isReadOnly || !isRecoverableOpenError(error)) {
      throw error;
    }
    removeSqliteSidecars(dbPath);
    return new DatabaseSync(dbPath, { open: true, readOnly: isReadOnly });
  }
}

let savepointId = 0;

/**
 * Helper to replicate better-sqlite3's db.transaction(fn) behavior,
 * utilizing SAVEPOINTs to safely allow nested transactions.
 *
 * THE ERROR PATH MUST RELEASE, NOT JUST ROLL BACK (fixed 2026-09-13).
 * In SQLite, `ROLLBACK TO SAVEPOINT` undoes the savepoint's work but leaves the savepoint --
 * and therefore the enclosing implicit transaction -- OPEN. Until 2026-09-13 the catch block
 * rolled back and rethrew without releasing, so after ANY failure inside a transactional call
 * the connection was left mid-transaction and every subsequent write on it became part of an
 * uncommitted transaction that SQLite discarded at process exit. Nothing warned: the writing
 * code read its own writes back successfully and only lost them on close.
 *
 * Root-caused and reproduced live in docs/engineering-log/JUDGMENT_GAP_DEEP_DIVE_2026-09-12.md.
 * Real observed damage: RepositoryBrain's rebuild wrote `status: COMPLETED` at the end of a run
 * and the row persisted as `RUNNING` with `diagnostics: null` on two separate repos seven weeks
 * apart, because `KnowledgeHotspotBuilder` threw 4ms in and leaked the savepoint. This helper is
 * used at 31 call sites across 28 production modules, including FactStore and LogicalUnitStore,
 * so the leak was a general data-integrity hazard rather than a RepositoryBrain-specific one.
 *
 * `RELEASE` after `ROLLBACK TO` is the correct pairing: the rollback discards the failed work,
 * the release pops the savepoint so the connection returns to exactly the nesting depth it had
 * on entry -- whether `fn` succeeded or threw.
 */
export function executeTransaction<T>(db: DatabaseSync, fn: (...args: any[]) => T): (...args: any[]) => T {
    return (...args: any[]): T => {
        const id = `tx_${++savepointId}`;
        db.exec(`SAVEPOINT ${id}`);
        try {
            const result = fn(...args);
            db.exec(`RELEASE SAVEPOINT ${id}`);
            return result;
        } catch (err) {
            // Roll back the failed work, then POP the savepoint. If the release itself fails the
            // original error is still what callers need to see, so it is deliberately swallowed
            // -- masking a builder's real exception with a cleanup error would make this bug
            // class harder to diagnose, not easier.
            db.exec(`ROLLBACK TO SAVEPOINT ${id}`);
            try {
                db.exec(`RELEASE SAVEPOINT ${id}`);
            } catch {
                // Intentionally ignored -- see above.
            }
            throw err;
        }
    };
}

/**
 * Whether `name` exists as a table in this database.
 *
 * Exists because a live, wired rebuild step can depend on a table that only an ORPHANED
 * subsystem creates. `KnowledgeHotspotBuilder` and `TestCoverageBuilder` both query
 * `intent_aware_impacts`, which is created solely by `IntentAwareBlastRadiusStore`, whose owning
 * engine is constructed nowhere in `src/` -- so on every real repo the table is simply absent and
 * the builders threw `no such table` (docs/engineering-log/JUDGMENT_GAP_DEEP_DIVE_2026-09-12.md
 * §1.2). Callers use this to treat an absent optional input as "no data" rather than as an error.
 */
export function tableExists(db: DatabaseSync, name: string): boolean {
    try {
        const row = db
            .prepare("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ?")
            .get(name) as { present?: number } | undefined;
        return Boolean(row && row.present);
    } catch {
        return false;
    }
}

function isZeroByteDatabase(dbPath: string): boolean {
    try {
        return fs.existsSync(dbPath) && fs.statSync(dbPath).size === 0;
    } catch {
        return false;
    }
}

function isRecoverableOpenError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return /disk I\/O error/i.test(message);
}

function removeSqliteSidecars(dbPath: string): void {
    for (const suffix of ['-journal', '-wal', '-shm']) {
        try {
            fs.rmSync(`${dbPath}${suffix}`, { force: true });
        } catch {
            // Recovery is best-effort; the second open will surface persistent problems.
        }
    }
}
