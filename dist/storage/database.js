import { chmodSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { MeetingRepositoryError } from "./errors.js";
import { MIGRATE_SCHEMA_V1_TO_V2_SQL, MIGRATE_SCHEMA_V2_TO_V3_SQL, MIGRATE_SCHEMA_V3_TO_V4_SQL, MIGRATE_SCHEMA_V4_TO_V5_SQL, MIGRATE_SCHEMA_V5_TO_V6_SQL, MIGRATE_SCHEMA_V6_TO_V7_SQL, MIGRATE_SCHEMA_V7_TO_V8_SQL, MIGRATE_SCHEMA_V8_TO_V9_SQL, SCHEMA_V9_SQL, SCHEMA_VERSION, } from "./schema.js";
function configureDatabase(database) {
    database.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA busy_timeout = 5000;
    PRAGMA trusted_schema = OFF;
  `);
}
function userVersion(database) {
    const row = database.prepare("PRAGMA user_version").get();
    const version = row.user_version;
    if (!Number.isSafeInteger(version))
        throw new Error("Invalid user_version");
    return version;
}
function rollbackQuietly(database) {
    try {
        database.exec("ROLLBACK");
    }
    catch {
        // Preserve the failure that caused the rollback.
    }
}
function executeSchemaTransaction(database, sql) {
    database.exec("BEGIN IMMEDIATE");
    try {
        database.exec(sql);
        database.exec("COMMIT");
    }
    catch (error) {
        rollbackQuietly(database);
        throw error;
    }
}
function migrateV1ToV2(database) {
    verifyDatabase(database);
    database.exec("PRAGMA foreign_keys = OFF");
    try {
        executeSchemaTransaction(database, MIGRATE_SCHEMA_V1_TO_V2_SQL);
    }
    finally {
        database.exec("PRAGMA foreign_keys = ON");
    }
}
/**
 * Rebuilds `meetings` with the widened duration bound. Foreign keys are
 * suspended for the rebuild exactly as in `migrateV1ToV2`: `DROP TABLE
 * meetings` must not cascade into the transcripts that reference it. `PRAGMA
 * foreign_keys` is a no-op inside a transaction, so it is toggled outside.
 */
function migrateV6ToV7(database) {
    database.exec("PRAGMA foreign_keys = OFF");
    try {
        executeSchemaTransaction(database, MIGRATE_SCHEMA_V6_TO_V7_SQL);
    }
    finally {
        database.exec("PRAGMA foreign_keys = ON");
    }
    // `verifyDatabase` runs quick_check and foreign_key_check with the
    // connection back in its normal mode.
    verifyDatabase(database);
}
function migrateV2ToV3(database) {
    executeSchemaTransaction(database, MIGRATE_SCHEMA_V2_TO_V3_SQL);
}
function initializeSchema(database) {
    let version = userVersion(database);
    if (version === 0) {
        executeSchemaTransaction(database, SCHEMA_V9_SQL);
        return;
    }
    if (version === 1) {
        migrateV1ToV2(database);
        verifyDatabase(database);
        version = userVersion(database);
    }
    if (version === 2) {
        migrateV2ToV3(database);
        version = userVersion(database);
    }
    if (version === 3) {
        executeSchemaTransaction(database, MIGRATE_SCHEMA_V3_TO_V4_SQL);
        version = userVersion(database);
    }
    if (version === 4) {
        executeSchemaTransaction(database, MIGRATE_SCHEMA_V4_TO_V5_SQL);
        version = userVersion(database);
    }
    if (version === 5) {
        executeSchemaTransaction(database, MIGRATE_SCHEMA_V5_TO_V6_SQL);
        version = userVersion(database);
    }
    // Every step runs in order, so a database from any shipped version lands on
    // the same table a fresh install builds.
    if (version === 6) {
        migrateV6ToV7(database);
        version = userVersion(database);
    }
    if (version === 7) {
        executeSchemaTransaction(database, MIGRATE_SCHEMA_V7_TO_V8_SQL);
        version = userVersion(database);
    }
    if (version === 8) {
        executeSchemaTransaction(database, MIGRATE_SCHEMA_V8_TO_V9_SQL);
        version = userVersion(database);
    }
    if (version === SCHEMA_VERSION)
        return;
    throw new MeetingRepositoryError("SCHEMA_VERSION_UNSUPPORTED", "Database schema version is unsupported by this plugin");
}
function pragmaValue(database, name) {
    const row = database.prepare(`PRAGMA ${name}`).get();
    if (typeof row !== "object" || row === null || Array.isArray(row))
        return undefined;
    return Object.values(row)[0];
}
function verifyDatabase(database) {
    try {
        const pragmas = [
            ["foreign_keys", 1],
            ["journal_mode", "wal"],
            ["synchronous", 2],
            ["busy_timeout", 5_000],
            ["trusted_schema", 0],
        ];
        if (pragmas.some(([name, expected]) => pragmaValue(database, name) !== expected)) {
            throw new Error("SQLite connection pragma mismatch");
        }
        const quickCheck = database.prepare("PRAGMA quick_check").all();
        if (quickCheck.length !== 1
            || quickCheck[0].quick_check !== "ok") {
            throw new Error("SQLite quick check failed");
        }
        if (database.prepare("PRAGMA foreign_key_check").get() !== undefined) {
            throw new Error("SQLite foreign key check failed");
        }
        database.exec(`
      INSERT INTO segments_fts(segments_fts, rank) VALUES('integrity-check', 1)
    `);
    }
    catch (error) {
        throw new MeetingRepositoryError("DATABASE_INTEGRITY_FAILED", "Meeting database integrity check failed", { cause: error });
    }
}
function closeQuietly(database) {
    try {
        database?.close();
    }
    catch {
        // Preserve the original open or verification failure.
    }
}
export function openMeetingDatabase(filename) {
    let database;
    try {
        database = new DatabaseSync(filename);
        chmodSync(filename, 0o600);
        configureDatabase(database);
        initializeSchema(database);
        verifyDatabase(database);
        return database;
    }
    catch (error) {
        closeQuietly(database);
        if (error instanceof MeetingRepositoryError)
            throw error;
        throw new MeetingRepositoryError("STORAGE_FAILURE", "Meeting database could not be opened", { cause: error });
    }
}
export function inWriteTransaction(database, operation) {
    let transactionStarted = false;
    try {
        database.exec("BEGIN IMMEDIATE");
        transactionStarted = true;
        const result = operation();
        database.exec("COMMIT");
        return result;
    }
    catch (error) {
        if (transactionStarted)
            rollbackQuietly(database);
        if (error instanceof MeetingRepositoryError)
            throw error;
        throw new MeetingRepositoryError("STORAGE_FAILURE", "Meeting storage write failed", {
            cause: error,
        });
    }
}
export function inReadOperation(operation) {
    try {
        return operation();
    }
    catch (error) {
        if (error instanceof MeetingRepositoryError)
            throw error;
        throw new MeetingRepositoryError("STORAGE_FAILURE", "Meeting storage read failed", {
            cause: error,
        });
    }
}
export function inReadTransaction(database, operation) {
    let transactionStarted = false;
    try {
        database.exec("BEGIN");
        transactionStarted = true;
        const result = operation();
        database.exec("COMMIT");
        return result;
    }
    catch (error) {
        if (transactionStarted)
            rollbackQuietly(database);
        if (error instanceof MeetingRepositoryError)
            throw error;
        throw new MeetingRepositoryError("STORAGE_FAILURE", "Meeting storage read failed", {
            cause: error,
        });
    }
}
//# sourceMappingURL=database.js.map