import mongoose from "mongoose";
import { assertOwnershipMigrationPolicy } from "./migration-policy.js";
import {
  createMigrationPlanChecksum,
  loadMigrationBackup,
} from "./migration-backup.js";

import {
  assertValidMigrationPlan,
  assertMigratedDocument,
  assertRestoredDocument,
  areMigrationDocumentsEqual,
  buildExpectedMigrationDocument,
  buildRollbackChanges,
} from "./migration-integrity.js";

import type {
  MigrationPlan,
  MigrationPlanItem,
  MigrationDocument,
  MigrationChanges,
  MigrationExecutionResult,
  MigrationRollbackResult,
  VerifiedMigrationBackup,
} from "./migration.types.js";

/* ========================================================================== */
/* TYPES                                                                      */
/* ========================================================================== */

export interface MigrationTransactionOptions {
  backupPath: string;

  approvedBackupChecksum: string;

  approvedPlanChecksum: string;

  expectedDatabaseName: string;

  allowedCollections: readonly string[];

  validateAuthorization: (
    plan: MigrationPlan,
    session: mongoose.ClientSession,
  ) => Promise<void>;

  verifyBusinessIntegrity: (
    plan: MigrationPlan,
    session: mongoose.ClientSession,
    phase: "BEFORE" | "AFTER",
  ) => Promise<void>;
}

export interface MigrationRollbackOptions extends MigrationTransactionOptions {
  rollbackApproved: true;
}

/* ========================================================================== */
/* CONFIGURATION                                                              */
/* ========================================================================== */

const MAX_TRANSACTION_RECORDS = 1000;

const TRANSACTION_OPTIONS = {
  readConcern: {
    level: "snapshot" as const,
  },

  writeConcern: {
    w: "majority" as const,
  },

  readPreference: "primary" as const,

  maxCommitTimeMS: 15000,
};

/* ========================================================================== */
/* DATABASE CONNECTION                                                        */
/* ========================================================================== */

function getDatabase() {
  if (mongoose.connection.readyState !== 1) {
    throw new Error("Migration requires an active database connection.");
  }

  const database = mongoose.connection.db;

  if (!database) {
    throw new Error("Migration database is unavailable.");
  }

  return database;
}

/* ========================================================================== */
/* CHECKSUM VALIDATION                                                        */
/* ========================================================================== */

function validateChecksum(checksum: string, field: string): void {
  if (typeof checksum !== "string" || !/^[a-f0-9]{64}$/.test(checksum)) {
    throw new Error(`Invalid migration checksum: ${field}`);
  }
}

/* ========================================================================== */
/* VALIDATE EXECUTION OPTIONS                                                 */
/* ========================================================================== */

function validateExecutionOptions(options: MigrationTransactionOptions): void {
  if (typeof options.backupPath !== "string" || !options.backupPath.trim()) {
    throw new Error("A verified migration backup is required.");
  }

  validateChecksum(options.approvedBackupChecksum, "approvedBackupChecksum");

  validateChecksum(options.approvedPlanChecksum, "approvedPlanChecksum");

  if (
    typeof options.expectedDatabaseName !== "string" ||
    !options.expectedDatabaseName.trim()
  ) {
    throw new Error("Expected database name is required.");
  }

  if (
    !Array.isArray(options.allowedCollections) ||
    options.allowedCollections.length === 0
  ) {
    throw new Error("Allowed migration collections are required.");
  }

  if (
    typeof options.validateAuthorization !== "function" ||
    typeof options.verifyBusinessIntegrity !== "function"
  ) {
    throw new Error(
      "Migration authorization and integrity callbacks are required.",
    );
  }
}

/* ========================================================================== */
/* VERIFY APPROVED BACKUP                                                     */
/* ========================================================================== */

async function getApprovedBackup(
  options: MigrationTransactionOptions,
): Promise<VerifiedMigrationBackup> {
  validateExecutionOptions(options);

  const database = getDatabase();

  const backup = await loadMigrationBackup(options.backupPath);

  const plan = backup.payload.plan;

  if (backup.checksum !== options.approvedBackupChecksum) {
    throw new Error("Backup checksum differs from approved checksum.");
  }

  if (backup.payload.planChecksum !== options.approvedPlanChecksum) {
    throw new Error("Migration plan differs from approved plan.");
  }

  if (createMigrationPlanChecksum(plan) !== options.approvedPlanChecksum) {
    throw new Error("Loaded migration plan checksum mismatch.");
  }

  if (
    database.databaseName !== options.expectedDatabaseName ||
    plan.databaseName !== options.expectedDatabaseName ||
    backup.payload.databaseName !== options.expectedDatabaseName
  ) {
    throw new Error("Migration database identity mismatch.");
  }

  assertValidMigrationPlan(plan);

  assertOwnershipMigrationPolicy(plan);

  if (plan.records.length > MAX_TRANSACTION_RECORDS) {
    throw new Error("Migration exceeds the transaction record limit.");
  }

  const allowedCollections = new Set(options.allowedCollections);

  for (const item of plan.records) {
    if (!allowedCollections.has(item.collection)) {
      throw new Error(`Unauthorized migration collection: ${item.collection}`);
    }
  }

  for (const summary of plan.collections) {
    if (!allowedCollections.has(summary.collection)) {
      throw new Error(`Unauthorized collection summary: ${summary.collection}`);
    }
  }

  return backup;
}

/* ========================================================================== */
/* VERIFY COLLECTION EXISTENCE                                                */
/* ========================================================================== */

async function verifyCollections(plan: MigrationPlan): Promise<void> {
  const database = getDatabase();

  const collections = await database
    .listCollections(
      {},
      {
        nameOnly: true,
      },
    )
    .toArray();

  const existingCollections = new Set(
    collections.map((collection) => collection.name),
  );

  for (const summary of plan.collections) {
    if (!existingCollections.has(summary.collection)) {
      throw new Error(
        `Migration collection does not exist: ${summary.collection}`,
      );
    }
  }
}

/* ========================================================================== */
/* READ DOCUMENT WITH BSON TYPE PRESERVATION                                   */
/* ========================================================================== */

async function readMigrationDocument(
  item: MigrationPlanItem,

  session: mongoose.ClientSession,
): Promise<MigrationDocument> {
  const database = getDatabase();

  const document = await database
    .collection<MigrationDocument>(item.collection)
    .findOne(
      {
        _id: item.documentId,
      },
      {
        session,

        promoteValues: false,

        promoteLongs: false,
      },
    );

  if (!document) {
    throw new Error(
      `Migration document not found: ` +
        `${item.collection}/${item.identifier}`,
    );
  }

  return document;
}

/* ========================================================================== */
/* BUILD MONGODB UPDATE                                                       */
/* ========================================================================== */

function buildMongoUpdate(changes: MigrationChanges) {
  const update: {
    $set?: Record<string, unknown>;

    $unset?: Record<string, "">;
  } = {};

  if (Object.keys(changes.set).length > 0) {
    update.$set = {
      ...changes.set,
    };
  }

  if (changes.unset.length > 0) {
    const unset: Record<string, ""> = {};

    for (const field of changes.unset) {
      unset[field] = "";
    }

    update.$unset = unset;
  }

  if (Object.keys(update).length === 0) {
    throw new Error("Migration update cannot be empty.");
  }

  return update;
}

/* ========================================================================== */
/* VERIFY ORIGINAL DOCUMENTS                                                  */
/* ========================================================================== */

async function verifyOriginalDocuments(
  plan: MigrationPlan,

  session: mongoose.ClientSession,
): Promise<void> {
  for (const item of plan.records) {
    const current = await readMigrationDocument(item, session);

    if (!areMigrationDocumentsEqual(item.previous, current)) {
      throw new Error(
        `Document changed after backup: ` +
          `${item.collection}/${item.identifier}. ` +
          `Migration aborted.`,
      );
    }
  }
}

/* ========================================================================== */
/* VERIFY CURRENT MIGRATED DOCUMENTS                                          */
/* ========================================================================== */

async function verifyCurrentMigratedDocuments(
  plan: MigrationPlan,

  session: mongoose.ClientSession,
): Promise<void> {
  for (const item of plan.records) {
    const current = await readMigrationDocument(item, session);

    const expected = buildExpectedMigrationDocument(item);

    if (!areMigrationDocumentsEqual(expected, current)) {
      throw new Error(
        `Rollback conflict: ` +
          `${item.collection}/${item.identifier}. ` +
          `Current document differs from migrated state.`,
      );
    }
  }
}

/* ========================================================================== */
/* APPLY SINGLE MIGRATION ITEM                                                */
/* ========================================================================== */

async function applyMigrationItem(
  item: MigrationPlanItem,

  session: mongoose.ClientSession,
): Promise<void> {
  if (item.action !== "UPDATE") {
    return;
  }

  const database = getDatabase();

  const current = await readMigrationDocument(item, session);

  if (!areMigrationDocumentsEqual(item.previous, current)) {
    throw new Error(
      `Concurrent migration conflict: ` +
        `${item.collection}/${item.identifier}`,
    );
  }

  const result = await database
    .collection<MigrationDocument>(item.collection)
    .updateOne(
      {
        _id: item.documentId,
      },
      buildMongoUpdate(item.changes),
      {
        session,

        upsert: false,
      },
    );

  if (result.matchedCount !== 1 || result.modifiedCount !== 1) {
    throw new Error(
      `Migration update failed: ` + `${item.collection}/${item.identifier}`,
    );
  }

  const migrated = await readMigrationDocument(item, session);

  assertMigratedDocument(item, migrated);
}

/* ========================================================================== */
/* ROLLBACK SINGLE MIGRATION ITEM                                             */
/* ========================================================================== */

async function rollbackMigrationItem(
  item: MigrationPlanItem,

  session: mongoose.ClientSession,
): Promise<void> {
  if (item.action !== "UPDATE") {
    return;
  }

  const database = getDatabase();

  const current = await readMigrationDocument(item, session);

  const expected = buildExpectedMigrationDocument(item);

  if (!areMigrationDocumentsEqual(expected, current)) {
    throw new Error(
      `Concurrent rollback conflict: ` +
        `${item.collection}/${item.identifier}`,
    );
  }

  const rollbackChanges = buildRollbackChanges(item);

  const result = await database
    .collection<MigrationDocument>(item.collection)
    .updateOne(
      {
        _id: item.documentId,
      },
      buildMongoUpdate(rollbackChanges),
      {
        session,

        upsert: false,
      },
    );

  if (result.matchedCount !== 1 || result.modifiedCount !== 1) {
    throw new Error(
      `Rollback update failed: ` + `${item.collection}/${item.identifier}`,
    );
  }

  const restored = await readMigrationDocument(item, session);

  assertRestoredDocument(item, restored);
}

/* ========================================================================== */
/* EXECUTE APPROVED MIGRATION                                                 */
/* ========================================================================== */

export async function executeMigrationTransaction(
  options: MigrationTransactionOptions,
): Promise<MigrationExecutionResult> {
  const startedAt = new Date();

  const backup = await getApprovedBackup(options);

  const plan = backup.payload.plan;

  await verifyCollections(plan);

  const pending = plan.records.filter((item) => item.action === "UPDATE");

  if (pending.length === 0) {
    throw new Error("Migration plan contains no pending updates.");
  }

  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      /* -------------------------------------------------------------- */
      /* REVALIDATE APPROVED PLAN                                       */
      /* -------------------------------------------------------------- */

      assertValidMigrationPlan(plan);

      if (createMigrationPlanChecksum(plan) !== options.approvedPlanChecksum) {
        throw new Error("Approved migration plan changed.");
      }

      /* -------------------------------------------------------------- */
      /* VERIFY MODULE-SPECIFIC AUTHORIZATION                           */
      /* -------------------------------------------------------------- */

      await options.validateAuthorization(plan, session);

      /* -------------------------------------------------------------- */
      /* VERIFY ORIGINAL DOCUMENTS                                      */
      /* -------------------------------------------------------------- */

      await verifyOriginalDocuments(plan, session);

      /* -------------------------------------------------------------- */
      /* VERIFY PRE-MIGRATION BUSINESS INTEGRITY                        */
      /* -------------------------------------------------------------- */

      await options.verifyBusinessIntegrity(plan, session, "BEFORE");

      assertOwnershipMigrationPolicy(plan);

      if (createMigrationPlanChecksum(plan) !== options.approvedPlanChecksum) {
        throw new Error("Migration plan changed during preflight.");
      }

      /* -------------------------------------------------------------- */
      /* APPLY APPROVED UPDATES SEQUENTIALLY                            */
      /* -------------------------------------------------------------- */

      for (const item of pending) {
        await applyMigrationItem(item, session);
      }

      /* -------------------------------------------------------------- */
      /* VERIFY ALL RECORDS BEFORE COMMIT                              */
      /* -------------------------------------------------------------- */

      for (const item of plan.records) {
        const actual = await readMigrationDocument(item, session);

        assertMigratedDocument(item, actual);
      }

      /* -------------------------------------------------------------- */
      /* VERIFY POST-MIGRATION BUSINESS INTEGRITY                       */
      /* -------------------------------------------------------------- */

      await options.verifyBusinessIntegrity(plan, session, "AFTER");

      if (createMigrationPlanChecksum(plan) !== options.approvedPlanChecksum) {
        throw new Error("Migration plan changed before commit.");
      }
    }, TRANSACTION_OPTIONS);

    return {
      migrationId: plan.migrationId,

      mode: "APPLY",

      status: "VERIFIED",

      inspectedRecords: plan.records.length,

      modifiedRecords: pending.length,

      unchangedRecords: plan.records.filter(
        (item) => item.action === "ALREADY_MIGRATED",
      ).length,

      skippedRecords: plan.records.filter((item) => item.action === "SKIP")
        .length,

      conflictRecords: 0,

      startedAt,

      completedAt: new Date(),

      backupPath: backup.backupPath,

      backupChecksum: backup.checksum,
    };
  } finally {
    await session.endSession();
  }
}

/* ========================================================================== */
/* EXECUTE APPROVED ROLLBACK                                                  */
/* ========================================================================== */

export async function executeMigrationRollback(
  options: MigrationRollbackOptions,
): Promise<MigrationRollbackResult> {
  if (options.rollbackApproved !== true) {
    throw new Error("Explicit rollback approval is required.");
  }

  const startedAt = new Date();

  const backup = await getApprovedBackup(options);

  const plan = backup.payload.plan;

  await verifyCollections(plan);

  const pending = plan.records.filter((item) => item.action === "UPDATE");

  if (pending.length === 0) {
    throw new Error("Backup contains no migration updates to restore.");
  }

  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      /* -------------------------------------------------------------- */
      /* VERIFY ROLLBACK AUTHORIZATION                                  */
      /* -------------------------------------------------------------- */

      assertValidMigrationPlan(plan);

      await options.validateAuthorization(plan, session);

      /* -------------------------------------------------------------- */
      /* VERIFY CURRENT MIGRATED STATE                                  */
      /* -------------------------------------------------------------- */

      await verifyCurrentMigratedDocuments(plan, session);

      await options.verifyBusinessIntegrity(plan, session, "BEFORE");

      if (createMigrationPlanChecksum(plan) !== options.approvedPlanChecksum) {
        throw new Error("Rollback plan changed during preflight.");
      }

      assertOwnershipMigrationPolicy(plan);

      /* -------------------------------------------------------------- */
      /* RESTORE RECORDS IN REVERSE ORDER                               */
      /* -------------------------------------------------------------- */

      for (const item of [...pending].reverse()) {
        await rollbackMigrationItem(item, session);
      }

      /* -------------------------------------------------------------- */
      /* VERIFY ORIGINAL RECORDS                                        */
      /* -------------------------------------------------------------- */

      for (const item of plan.records) {
        const restored = await readMigrationDocument(item, session);

        assertRestoredDocument(item, restored);
      }

      /* -------------------------------------------------------------- */
      /* VERIFY RESTORED BUSINESS INTEGRITY                             */
      /* -------------------------------------------------------------- */

      await options.verifyBusinessIntegrity(plan, session, "AFTER");

      if (createMigrationPlanChecksum(plan) !== options.approvedPlanChecksum) {
        throw new Error("Rollback plan changed before commit.");
      }
    }, TRANSACTION_OPTIONS);

    return {
      migrationId: plan.migrationId,

      backupPath: backup.backupPath,

      inspectedRecords: plan.records.length,

      restoredRecords: pending.length,

      unchangedRecords: plan.records.length - pending.length,

      conflictRecords: 0,

      startedAt,

      completedAt: new Date(),

      verified: true,
    };
  } finally {
    await session.endSession();
  }
}
