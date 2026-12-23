import mongoose, { Types } from "mongoose";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

import {
  areMigrationDocumentsEqual,
  assertOwnershipMigrationPolicy,
  assertValidMigrationPlan,
  buildExpectedMigrationDocument,
  createMigrationBackup,
  createMigrationChecksum,
  createMigrationPlanChecksum,
  executeMigrationRollback,
  executeMigrationTransaction,
  loadMigrationBackup,
  serializeMigrationData,
} from "../common/migration/index.js";

import { encodeMigrationIndexSnapshots } from "../common/migration/migration-index.js";

import type {
  MigrationDocument,
  MigrationIndexSnapshot,
  MigrationPlan,
  MigrationTransactionOptions,
} from "../common/migration/index.js";

/* ========================================================================== */
/* REHEARSAL ONLY — NEVER LOAD .env OR AN ATLAS URI                            */
/* ========================================================================== */

const REHEARSAL_DATABASE = "onehub_ownership_rehearsal_20261223";
const REHEARSAL_URI =
  "mongodb://127.0.0.1:27018/" +
  REHEARSAL_DATABASE +
  "?replicaSet=onehubTestRS";

const SOURCE_DATABASE = "firecracker_management";
const BUSINESS_ID = "6a64e270d5255ec23faeec6c";
const OWNER_ID = "6a4e039ddb52c4dba3b0dcd1";

const SOURCE_MIGRATION_ID = "8257988a-f108-4dc4-a4b1-873b08b21927";

const SOURCE_BACKUP_CHECKSUM =
  "dfc850cf66c16a1332634ebbc0b98731eb97e69236b73d6cbcb007b572d6143b";

const SOURCE_PLAN_CHECKSUM =
  "cdabcec787a09ada43a012d76c5ee56b350fbc6f0c508abbd0a1e6797de7990a";

const REVIEWED_MANIFEST_CHECKSUM =
  "2dc9908585e9042226d86ec8c5038fa0b4f0b5be21859011165da09e945889df";

const EXPECTED_COUNTS = {
  suppliers: 4,
  supplierpayments: 3,
  purchases: 8,
  sales: 31,
  stocktransactions: 81,
} as const;

const COLLECTIONS = [
  "suppliers",
  "supplierpayments",
  "purchases",
  "sales",
  "stocktransactions",
] as const;

const EXPECTED_RECORDS = 127;
const EXPECTED_INDEXES = 30;

const REHEARSAL_BACKUP_DIRECTORY = resolve(
  process.cwd(),
  "migration-backups",
  "rehearsal",
);

type State = "ORIGINAL" | "MIGRATED";

function assertReviewedScope(plan: MigrationPlan, databaseName: string): void {
  assertValidMigrationPlan(plan);
  assertOwnershipMigrationPolicy(plan);

  if (
    plan.databaseName !== databaseName ||
    plan.target.businessId.toHexString() !== BUSINESS_ID ||
    plan.target.ownerId.toHexString() !== OWNER_ID ||
    plan.records.length !== EXPECTED_RECORDS ||
    plan.collections.length !== COLLECTIONS.length
  ) {
    throw new Error(
      "Migration plan differs from the reviewed ownership scope.",
    );
  }

  for (const collection of COLLECTIONS) {
    const group = plan.records.filter((item) => item.collection === collection);

    if (
      group.length !== EXPECTED_COUNTS[collection] ||
      group.some((item) => item.action !== "UPDATE")
    ) {
      throw new Error("Unexpected migration collection scope: " + collection);
    }
  }

  // Bind the rehearsal to the exact reviewed record IDs and changes.
  const manifest = plan.records
    .map((item) => {
      const set = item.changes.set;
      const assignment = set.businessId;
      const direction = set.direction;

      if (
        !(assignment instanceof Types.ObjectId) ||
        assignment.toHexString() !== BUSINESS_ID ||
        item.changes.unset.length !== 0
      ) {
        throw new Error("Unexpected ownership assignment: " + item.identifier);
      }

      if (item.collection === "stocktransactions") {
        if (direction !== "IN" && direction !== "OUT") {
          throw new Error("Missing reviewed stock direction.");
        }

        if (Object.keys(set).length !== 2) {
          throw new Error("Unexpected stock change fields.");
        }
      } else if (Object.keys(set).length !== 1) {
        throw new Error("Unexpected non-stock change fields.");
      }

      return [
        item.collection,
        item.documentId.toHexString(),
        item.identifier,
        BUSINESS_ID,
        item.action,
        "ASSIGN",
        direction ?? "UNCHANGED",
      ].join("|");
    })
    .sort()
    .join("\n");

  if (createMigrationChecksum(manifest) !== REVIEWED_MANIFEST_CHECKSUM) {
    throw new Error("Reviewed migration manifest checksum mismatch.");
  }

  if (
    plan.records.filter((item) => item.changes.set.direction === "IN")
      .length !== 15 ||
    plan.records.filter((item) => item.changes.set.direction === "OUT")
      .length !== 66
  ) {
    throw new Error("Reviewed stock direction counts changed.");
  }
}

/*
 * Ignore list-index ordering and the order of option properties.
 * Preserve index key field order, BSON values, and option values.
 */
function indexSignature(snapshots: MigrationIndexSnapshot[]): string {
  const normalized = encodeMigrationIndexSnapshots(snapshots)
    .map((snapshot) => ({
      collection: snapshot.collection,
      indexes: snapshot.indexes
        .map((index) =>
          Object.fromEntries(
            Object.keys(index)
              .sort()
              .map((key) => [key, index[key]]),
          ),
        )
        .sort((first, second) =>
          String(first.name).localeCompare(String(second.name)),
        ),
    }))
    .sort((first, second) => first.collection.localeCompare(second.collection));

  return serializeMigrationData(normalized);
}

function assertLocalConnection(): void {
  if (
    mongoose.connection.readyState !== 1 ||
    mongoose.connection.host !== "127.0.0.1" ||
    mongoose.connection.port !== 27018 ||
    mongoose.connection.db?.databaseName !== REHEARSAL_DATABASE
  ) {
    throw new Error("Unsafe database connection: local rehearsal only.");
  }
}

async function main(): Promise<void> {
  const backupPath = process.argv[2];

  if (
    process.argv.length !== 4 ||
    !backupPath ||
    process.argv[3] !== "--run-rehearsal"
  ) {
    throw new Error(
      "Usage: npx tsx src/scripts/rehearse-business-ownership-migration.ts <verified-backup-path> --run-rehearsal",
    );
  }

  console.log("\nONEHUB BUSINESS OWNERSHIP MIGRATION REHEARSAL");
  console.log("ATLAS CONNECTION: DISABLED");
  console.log("DATABASE: " + REHEARSAL_DATABASE);
  console.log("PORT: 27018");
  console.log("OPERATIONS: LOCAL APPLY, VERIFY, LOCAL ROLLBACK, VERIFY");

  // Read and authenticate the source backup before connecting.
  const source = await loadMigrationBackup(backupPath);
  const sourcePlan = source.payload.plan;

  if (
    source.checksum !== SOURCE_BACKUP_CHECKSUM ||
    source.payload.planChecksum !== SOURCE_PLAN_CHECKSUM ||
    createMigrationPlanChecksum(sourcePlan) !== SOURCE_PLAN_CHECKSUM ||
    sourcePlan.migrationId !== SOURCE_MIGRATION_ID ||
    source.payload.databaseName !== SOURCE_DATABASE
  ) {
    throw new Error(
      "Source backup does not match the reviewed migration backup.",
    );
  }

  assertReviewedScope(sourcePlan, SOURCE_DATABASE);

  if (
    source.payload.indexes.length !== COLLECTIONS.length ||
    source.payload.indexes.reduce(
      (total, snapshot) => total + snapshot.indexes.length,
      0,
    ) !== EXPECTED_INDEXES
  ) {
    throw new Error("Source index snapshot differs from the reviewed backup.");
  }

  const sourceIndexSignature = indexSignature(source.payload.indexes);

  try {
    await mongoose.connect(REHEARSAL_URI, {
      autoCreate: false,
      autoIndex: false,
      readPreference: "primary",
      serverSelectionTimeoutMS: 10000,
    });

    assertLocalConnection();

    const database = mongoose.connection.db;

    if (!database) {
      throw new Error("Rehearsal database unavailable.");
    }

    const hello = await database.admin().command({ hello: 1 });

    if (
      hello.setName !== "onehubTestRS" ||
      hello.isWritablePrimary !== true ||
      !Array.isArray(hello.hosts) ||
      hello.hosts.length !== 1 ||
      hello.hosts[0] !== "127.0.0.1:27018"
    ) {
      throw new Error("Unexpected rehearsal replica set topology.");
    }

    async function captureIndexes(): Promise<MigrationIndexSnapshot[]> {
      assertLocalConnection();

      return Promise.all(
        COLLECTIONS.map(async (collection) => ({
          collection,
          indexes: await database!
            .collection(collection)
            .listIndexes({
              promoteValues: false,
              promoteLongs: false,
              bsonRegExp: true,
            })
            .toArray(),
        })),
      );
    }

    function assertIndexes(snapshot: MigrationIndexSnapshot[]): void {
      if (indexSignature(snapshot) !== sourceIndexSignature) {
        throw new Error(
          "Restored index definitions differ from the source backup.",
        );
      }
    }

    async function verifyState(
      plan: MigrationPlan,
      state: State,
      session?: mongoose.ClientSession,
    ): Promise<void> {
      assertLocalConnection();

      for (const collection of COLLECTIONS) {
        const items = plan.records.filter(
          (item) => item.collection === collection,
        );

        const actual = await database!
          .collection<MigrationDocument>(collection)
          .find(
            {},
            {
              ...(session ? { session } : {}),
              promoteValues: false,
              promoteLongs: false,
              bsonRegExp: true,
            },
          )
          .toArray();

        if (
          actual.length !== EXPECTED_COUNTS[collection] ||
          actual.length !== items.length
        ) {
          throw new Error(
            "Rehearsal collection record count mismatch: " + collection,
          );
        }

        const byId = new Map(actual.map((doc) => [doc._id.toHexString(), doc]));

        for (const item of items) {
          const expected =
            state === "ORIGINAL"
              ? item.previous
              : buildExpectedMigrationDocument(item);

          const document = byId.get(item.documentId.toHexString());

          if (!document || !areMigrationDocumentsEqual(expected, document)) {
            throw new Error(
              `Rehearsal ${state} verification failed: ${collection}/${item.identifier}`,
            );
          }
        }
      }
    }

    async function verifyOwner(
      plan: MigrationPlan,
      session?: mongoose.ClientSession,
    ): Promise<void> {
      assertLocalConnection();

      const options = session ? { session } : {};

      const business = await database!
        .collection("businesses")
        .findOne({ _id: plan.target.businessId }, options);

      const owner = await database!
        .collection("users")
        .findOne({ _id: plan.target.ownerId }, options);

      if (
        !business ||
        business.name !== plan.target.businessName ||
        business.isActive === false ||
        (typeof business.status === "string" && business.status !== "ACTIVE") ||
        !(business.owner instanceof Types.ObjectId) ||
        !business.owner.equals(plan.target.ownerId) ||
        !owner ||
        owner.role !== "OWNER" ||
        owner.isActive === false
      ) {
        throw new Error(
          "Authorized business owner could not be verified in rehearsal.",
        );
      }

      const owned = await database!
        .collection("businesses")
        .countDocuments({ owner: plan.target.ownerId }, options);

      if (owned !== 1) {
        throw new Error("Reviewed sole-business ownership no longer matches.");
      }
    }

    const initialIndexes = await captureIndexes();
    assertIndexes(initialIndexes);

    await verifyOwner(sourcePlan);
    await verifyState(sourcePlan, "ORIGINAL");

    console.log(
      "[PASS] Restored documents match all 127 source backup originals",
    );
    console.log(
      "[PASS] Restored index definitions match all 30 source indexes",
    );

    // Rebind only the database identity and rehearsal bookkeeping.
    // Original documents, record IDs, field changes, and target stay intact.
    const plan: MigrationPlan = {
      ...sourcePlan,
      databaseName: REHEARSAL_DATABASE,
      migrationId: randomUUID(),
      migrationName: "rehearsal-transaction-business-ownership",
      createdAt: new Date(),
    };

    assertReviewedScope(plan, REHEARSAL_DATABASE);

    const rehearsalBackup = await createMigrationBackup(
      plan,
      initialIndexes,
      REHEARSAL_BACKUP_DIRECTORY,
    );

    const rehearsalPlanChecksum = createMigrationPlanChecksum(plan);

    if (!rehearsalBackup.verified) {
      throw new Error("Rehearsal backup was not verified.");
    }

    let operation: "APPLY" | "ROLLBACK" = "APPLY";

    const options: MigrationTransactionOptions = {
      backupPath: rehearsalBackup.backupPath,
      approvedBackupChecksum: rehearsalBackup.checksum,
      approvedPlanChecksum: rehearsalPlanChecksum,
      expectedDatabaseName: REHEARSAL_DATABASE,
      allowedCollections: COLLECTIONS,

      async validateAuthorization(approvedPlan, session) {
        assertLocalConnection();
        assertReviewedScope(approvedPlan, REHEARSAL_DATABASE);

        if (
          createMigrationPlanChecksum(approvedPlan) !== rehearsalPlanChecksum
        ) {
          throw new Error("Rehearsal authorization plan checksum mismatch.");
        }

        await verifyOwner(approvedPlan, session);
      },

      async verifyBusinessIntegrity(approvedPlan, session, phase) {
        const state: State =
          (operation === "APPLY" && phase === "BEFORE") ||
          (operation === "ROLLBACK" && phase === "AFTER")
            ? "ORIGINAL"
            : "MIGRATED";

        await verifyOwner(approvedPlan, session);
        await verifyState(approvedPlan, state, session);
      },
    };

    console.log("[PASS] Rehearsal backup created and authorized");

    /* ====================================================================== */
    /* APPLY IN LOCAL REHEARSAL DATABASE                                      */
    /* ====================================================================== */

    assertLocalConnection();

    const applied = await executeMigrationTransaction(options);

    if (
      applied.status !== "VERIFIED" ||
      applied.modifiedRecords !== EXPECTED_RECORDS ||
      applied.conflictRecords !== 0
    ) {
      throw new Error(
        "Rehearsal transaction did not verify all expected updates.",
      );
    }

    await verifyState(plan, "MIGRATED");
    assertIndexes(await captureIndexes());

    console.log("[PASS] Local migration committed: 127 records");
    console.log("[PASS] All non-migration document fields unchanged");
    console.log("[PASS] Local indexes unchanged after apply");

    /* ====================================================================== */
    /* ROLLBACK ONLY THE LOCAL REHEARSAL MIGRATION                             */
    /* ====================================================================== */

    operation = "ROLLBACK";
    assertLocalConnection();

    const rolledBack = await executeMigrationRollback({
      ...options,
      rollbackApproved: true,
    });

    if (
      !rolledBack.verified ||
      rolledBack.restoredRecords !== EXPECTED_RECORDS
    ) {
      throw new Error(
        "Rehearsal rollback did not restore all expected records.",
      );
    }

    await verifyState(plan, "ORIGINAL");
    assertIndexes(await captureIndexes());

    console.log("[PASS] Local rollback committed: 127 records");
    console.log("[PASS] Original document BSON values completely restored");
    console.log("[PASS] Local indexes unchanged after rollback");

    console.log("\nREHEARSAL SUMMARY\n");

    console.table({
      database: REHEARSAL_DATABASE,
      recordsVerifiedBefore: EXPECTED_RECORDS,
      recordsMigratedLocally: applied.modifiedRecords,
      recordsRestoredLocally: rolledBack.restoredRecords,
      indexDefinitionsVerified: EXPECTED_INDEXES,
      financialAndHistoricalFields: "UNCHANGED",
      rollback: "VERIFIED",
      atlasConnections: 0,
      atlasModifications: 0,
      localBackupVerified: rehearsalBackup.verified,
    });

    console.log("Rehearsal backup path:", rehearsalBackup.backupPath);
    console.log("\nALL REAL-DATA MIGRATION REHEARSAL CHECKS PASSED");
    console.log("THE ATLAS MIGRATION HAS NOT BEEN APPLIED.");
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error: unknown) => {
  const message =
    error instanceof Error
      ? error.message.replace(
          /mongodb(?:\+srv)?:\/\/[^\s"']+/gi,
          "[REDACTED_MONGODB_URI]",
        )
      : "Unknown error";

  console.error("\nLOCAL REHEARSAL FAILED:", message);
  console.error(
    "Do not apply the Atlas migration. Inspect the local rehearsal state.",
  );
  process.exitCode = 1;
});
