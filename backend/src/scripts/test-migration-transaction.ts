import mongoose from "mongoose";

import assert from "node:assert/strict";

import { randomUUID } from "node:crypto";

import { mkdtemp, rm } from "node:fs/promises";

import { tmpdir } from "node:os";

import { join } from "node:path";

import {
  createMigrationBackup,
  createMigrationPlanChecksum,
  executeMigrationTransaction,
  executeMigrationRollback,
  areMigrationDocumentsEqual,
  areMigrationValuesEqual,
  buildExpectedMigrationDocument,
  hasOwnField,
} from "../common/migration/index.js";

import type {
  MigrationDocument,
  MigrationPlan,
  MigrationPlanItem,
  MigrationTransactionOptions,
} from "../common/migration/index.js";

/* ========================================================================== */
/* TEST CONFIGURATION                                                         */
/* ========================================================================== */

const TEST_PORT = 27018;

const TEST_REPLICA_SET = "onehubTestRS";

const TEST_DATABASE = "onehub_migration_test_" + randomUUID().replace(/-/g, "");

const TEST_URI =
  `mongodb://127.0.0.1:${TEST_PORT}/` +
  `${TEST_DATABASE}` +
  `?replicaSet=${TEST_REPLICA_SET}` +
  "&directConnection=true";

const COLLECTION = "purchases";

const { Int32, Double, Long, Decimal128 } = mongoose.mongo.BSON;

const businessId = new mongoose.Types.ObjectId();

const ownerId = new mongoose.Types.ObjectId();

let passed = 0;

let failed = 0;

let safeEnvironment = false;

/* ========================================================================== */
/* DATABASE HELPERS                                                           */
/* ========================================================================== */

function getDatabase() {
  const database = mongoose.connection.db;

  if (!safeEnvironment || !database) {
    throw new Error("Test database has not been verified.");
  }

  if (
    database.databaseName !== TEST_DATABASE ||
    !database.databaseName.startsWith("onehub_migration_test_")
  ) {
    throw new Error("Unsafe test database identity.");
  }

  return database;
}

function getCollection() {
  return getDatabase().collection<MigrationDocument>(COLLECTION);
}

/* ========================================================================== */
/* CONNECT TO ISOLATED DATABASE                                               */
/* ========================================================================== */

async function connectTestDatabase(): Promise<void> {
  await mongoose.connect(TEST_URI, {
    autoIndex: false,

    autoCreate: false,

    serverSelectionTimeoutMS: 10000,
  });

  const database = mongoose.connection.db;

  if (!database) {
    throw new Error("Test database connection unavailable.");
  }

  const hello = await database.admin().command({
    hello: 1,
  });

  if (
    database.databaseName !== TEST_DATABASE ||
    mongoose.connection.host !== "127.0.0.1" ||
    mongoose.connection.port !== TEST_PORT ||
    hello.setName !== TEST_REPLICA_SET ||
    hello.isWritablePrimary !== true ||
    hello.me !== "127.0.0.1:27018" ||
    hello.logicalSessionTimeoutMinutes == null
  ) {
    throw new Error("Unsafe MongoDB test environment.");
  }

  const existingCollections = await database.listCollections().toArray();

  if (existingCollections.length !== 0) {
    throw new Error("Test database must be empty.");
  }

  safeEnvironment = true;

  await database.createCollection(COLLECTION);

  console.log("TEST DATABASE:", TEST_DATABASE);

  console.log("TEST PORT:", TEST_PORT);

  console.log("REPLICA SET:", TEST_REPLICA_SET);

  console.log("ENVIRONMENT VERIFICATION: PASSED");
}

/* ========================================================================== */
/* TEST RUNNER                                                                */
/* ========================================================================== */

async function test(
  name: string,
  callback: () => Promise<void>,
): Promise<void> {
  try {
    await callback();

    passed++;

    console.log(`[PASS] ${name}`);
  } catch (error: unknown) {
    failed++;

    console.error(`[FAIL] ${name}`);

    console.error(error instanceof Error ? error.message : String(error));
  }
}

/* ========================================================================== */
/* SYNTHETIC DOCUMENT                                                         */
/* ========================================================================== */

function createDocument(
  index: number,

  nullBusinessId = false,
): MigrationDocument {
  return {
    _id: new mongoose.Types.ObjectId(),

    purchaseNo: `TEST-PUR-${index}`,

    invoiceNo: `TEST-INV-${index}`,

    supplier: new mongoose.Types.ObjectId(),

    subtotal: new Double(1000),

    taxAmount: new Double(180),

    grandTotal: new Double(1180),

    paidAmount: new Double(1000),

    dueAmount: new Double(180),

    quantity: new Int32(10),

    largeCounter: Long.fromString("9007199254740993"),

    decimalValue: Decimal128.fromString("123456789.123456789"),

    paymentStatus: "PARTIAL",

    isActive: true,

    notes: null,

    items: [
      {
        quantity: new Int32(10),

        purchasePrice: new Double(100),
      },
    ],

    createdBy: ownerId,

    createdAt: new Date("2026-01-01T10:00:00.000Z"),

    updatedAt: new Date("2026-01-02T10:00:00.000Z"),

    ...(nullBusinessId ? { businessId: null } : {}),
  };
}

/* ========================================================================== */
/* READ RAW BSON DOCUMENT                                                     */
/* ========================================================================== */

async function readDocument(
  id: mongoose.Types.ObjectId,

  session?: mongoose.ClientSession,
): Promise<MigrationDocument> {
  const document = await getCollection().findOne(
    {
      _id: id,
    },
    {
      ...(session ? { session } : {}),

      promoteValues: false,

      promoteLongs: false,
    },
  );

  if (!document) {
    throw new Error("Synthetic test document not found.");
  }

  return document;
}

/* ========================================================================== */
/* BUILD MIGRATION PLAN                                                       */
/* ========================================================================== */

async function createPlan(nullBusinessId = false): Promise<MigrationPlan> {
  const collection = getCollection();

  await collection.deleteMany({});

  const documents = [
    createDocument(1, nullBusinessId),

    createDocument(2, nullBusinessId),
  ];

  await collection.insertMany(documents);

  const records: MigrationPlanItem[] = [];

  for (const document of documents) {
    const previous = await readDocument(document._id);

    records.push({
      collection: COLLECTION,

      documentId: previous._id,

      identifier: String(previous.purchaseNo),

      action: "UPDATE",

      previous,

      changes: {
        set: {
          businessId,
        },

        unset: [],
      },

      allowedFields: ["businessId"],

      missingFields: hasOwnField(previous, "businessId") ? [] : ["businessId"],

      reasons: ["Synthetic integration test"],
    });
  }

  return {
    version: 1,

    migrationId: randomUUID(),

    migrationName: "test-migration-transaction",

    createdAt: new Date(),

    databaseName: TEST_DATABASE,

    target: {
      businessId,

      businessName: "Synthetic Test Business",

      ownerId,
    },

    collections: [
      {
        collection: COLLECTION,

        inspected: records.length,

        pending: records.length,

        alreadyMigrated: 0,

        skipped: 0,

        conflicts: 0,
      },
    ],

    records,
  };
}

/* ========================================================================== */
/* INDEPENDENT AUTHORIZATION POLICY                                           */
/* ========================================================================== */

async function validateAuthorization(
  plan: MigrationPlan,

  session: mongoose.ClientSession,
): Promise<void> {
  if (!session.inTransaction()) {
    throw new Error("Authorization requires a transaction.");
  }

  if (
    plan.databaseName !== TEST_DATABASE ||
    !plan.target.businessId.equals(businessId) ||
    !plan.target.ownerId.equals(ownerId)
  ) {
    throw new Error("Unauthorized test migration target.");
  }

  for (const item of plan.records) {
    if (item.collection !== COLLECTION || item.action !== "UPDATE") {
      throw new Error("Unauthorized migration item.");
    }

    const fields = Object.keys(item.changes.set);

    if (
      fields.length !== 1 ||
      fields[0] !== "businessId" ||
      item.changes.unset.length !== 0 ||
      item.allowedFields.length !== 1 ||
      item.allowedFields[0] !== "businessId"
    ) {
      throw new Error("Unauthorized migration fields.");
    }

    if (!areMigrationValuesEqual(item.changes.set.businessId, businessId)) {
      throw new Error("Unauthorized business assignment.");
    }

    if (
      hasOwnField(item.previous, "businessId") &&
      item.previous.businessId !== null
    ) {
      throw new Error("Existing ownership cannot be replaced.");
    }

    if (!areMigrationValuesEqual(item.previous.createdBy, ownerId)) {
      throw new Error("Unauthorized document owner.");
    }
  }
}

/* ========================================================================== */
/* VERIFY BUSINESS INTEGRITY                                                  */
/* ========================================================================== */

async function verifyBusinessIntegrity(
  plan: MigrationPlan,

  session: mongoose.ClientSession,

  _phase: "BEFORE" | "AFTER",
): Promise<void> {
  const collection = getCollection();

  const count = await collection.countDocuments({}, { session });

  assert.equal(count, plan.records.length, "Unexpected document count.");

  for (const item of plan.records) {
    const actual = await readDocument(item.documentId, session);

    const expected = {
      ...item.previous,
    };

    const current = {
      ...actual,
    };

    delete expected.businessId;

    delete current.businessId;

    assert.ok(
      areMigrationDocumentsEqual(expected, current),
      "Historical document data changed.",
    );
  }
}

/* ========================================================================== */
/* CREATE APPROVED TEST BACKUP                                                */
/* ========================================================================== */

async function prepareTest(
  directory: string,

  nullBusinessId = false,
): Promise<{
  plan: MigrationPlan;

  options: MigrationTransactionOptions;
}> {
  const plan = await createPlan(nullBusinessId);

  const backup = await createMigrationBackup(plan, [], directory);

  assert.equal(backup.verified, true);

  return {
    plan,

    options: {
      backupPath: backup.backupPath,

      approvedBackupChecksum: backup.checksum,

      approvedPlanChecksum: createMigrationPlanChecksum(plan),

      expectedDatabaseName: TEST_DATABASE,

      allowedCollections: [COLLECTION],

      validateAuthorization,

      verifyBusinessIntegrity,
    },
  };
}

/* ========================================================================== */
/* ASSERT DATABASE STATE                                                      */
/* ========================================================================== */

async function assertOriginalState(plan: MigrationPlan): Promise<void> {
  for (const item of plan.records) {
    const actual = await readDocument(item.documentId);

    assert.ok(
      areMigrationDocumentsEqual(item.previous, actual),
      `Original state mismatch: ${item.identifier}`,
    );
  }
}

async function assertMigratedState(plan: MigrationPlan): Promise<void> {
  for (const item of plan.records) {
    const actual = await readDocument(item.documentId);

    const expected = buildExpectedMigrationDocument(item);

    assert.ok(
      areMigrationDocumentsEqual(expected, actual),
      `Migrated state mismatch: ${item.identifier}`,
    );
  }
}

/* ========================================================================== */
/* TRANSACTION INTEGRATION TESTS                                              */
/* ========================================================================== */

async function runTests(directory: string): Promise<void> {
  console.log("\n========== TRANSACTION TESTS ==========\n");

  await test("01 - Valid migration transaction commits", async () => {
    const { plan, options } = await prepareTest(directory);

    const result = await executeMigrationTransaction(options);

    assert.equal(result.status, "VERIFIED");

    assert.equal(result.modifiedRecords, 2);

    await assertMigratedState(plan);
  });

  await test("02 - Correct business ownership assigned", async () => {
    const { plan, options } = await prepareTest(directory);

    await executeMigrationTransaction(options);

    for (const item of plan.records) {
      const actual = await readDocument(item.documentId);

      assert.ok(areMigrationValuesEqual(actual.businessId, businessId));
    }
  });

  await test("03 - Financial data remains unchanged", async () => {
    const { plan, options } = await prepareTest(directory);

    await executeMigrationTransaction(options);

    const fields = [
      "subtotal",
      "taxAmount",
      "grandTotal",
      "paidAmount",
      "dueAmount",
      "paymentStatus",
      "items",
    ];

    for (const item of plan.records) {
      const actual = await readDocument(item.documentId);

      for (const field of fields) {
        assert.ok(
          areMigrationValuesEqual(item.previous[field], actual[field]),
          `Financial field changed: ${field}`,
        );
      }
    }
  });

  await test("04 - Historical timestamps remain unchanged", async () => {
    const { plan, options } = await prepareTest(directory);

    await executeMigrationTransaction(options);

    for (const item of plan.records) {
      const actual = await readDocument(item.documentId);

      assert.ok(
        areMigrationValuesEqual(actual.createdAt, item.previous.createdAt),
      );

      assert.ok(
        areMigrationValuesEqual(actual.updatedAt, item.previous.updatedAt),
      );
    }
  });

  await test("05 - Incorrect backup checksum rejected", async () => {
    const { plan, options } = await prepareTest(directory);

    await assert.rejects(
      () =>
        executeMigrationTransaction({
          ...options,

          approvedBackupChecksum: "0".repeat(64),
        }),

      /checksum/i,
    );

    await assertOriginalState(plan);
  });

  await test("06 - Incorrect plan checksum rejected", async () => {
    const { plan, options } = await prepareTest(directory);

    await assert.rejects(
      () =>
        executeMigrationTransaction({
          ...options,

          approvedPlanChecksum: "0".repeat(64),
        }),

      /plan|checksum/i,
    );

    await assertOriginalState(plan);
  });

  await test("07 - Incorrect database identity rejected", async () => {
    const { plan, options } = await prepareTest(directory);

    await assert.rejects(
      () =>
        executeMigrationTransaction({
          ...options,

          expectedDatabaseName: "incorrect_test_database",
        }),

      /database/i,
    );

    await assertOriginalState(plan);
  });

  await test("08 - Unauthorized collection rejected", async () => {
    const { plan, options } = await prepareTest(directory);

    await assert.rejects(
      () =>
        executeMigrationTransaction({
          ...options,

          allowedCollections: ["unauthorized_collection"],
        }),

      /collection/i,
    );

    await assertOriginalState(plan);
  });

  await test("09 - Authorization failure aborts migration", async () => {
    const { plan, options } = await prepareTest(directory);

    await assert.rejects(
      () =>
        executeMigrationTransaction({
          ...options,

          validateAuthorization: async () => {
            throw new Error("TEST_AUTHORIZATION_FAILURE");
          },
        }),

      /TEST_AUTHORIZATION_FAILURE/,
    );

    await assertOriginalState(plan);
  });

  await test("10 - Document changed after backup rejected", async () => {
    const { plan, options } = await prepareTest(directory);

    const item = plan.records[0]!;

    await getCollection().updateOne(
      {
        _id: item.documentId,
      },
      {
        $set: {
          notes: "Changed after backup",
        },
      },
    );

    await assert.rejects(
      () => executeMigrationTransaction(options),

      /changed after backup/i,
    );

    const actual = await readDocument(item.documentId);

    assert.equal(actual.notes, "Changed after backup");

    assert.equal(hasOwnField(actual, "businessId"), false);

    const second = await readDocument(plan.records[1]!.documentId);

    assert.ok(areMigrationDocumentsEqual(second, plan.records[1]!.previous));
  });

  await test("11 - Partial transaction failure restores all records", async () => {
    const { plan, options } = await prepareTest(directory);

    // A unique sparse index permits both
    // original missing businessId fields,
    // but rejects assigning the same ID
    // to the second document.

    const indexName = "test_unique_businessId";

    await getCollection().createIndex(
      {
        businessId: 1,
      },
      {
        name: indexName,

        unique: true,

        sparse: true,
      },
    );

    try {
      await assert.rejects(
        () => executeMigrationTransaction(options),

        /duplicate key|E11000/i,
      );

      await assertOriginalState(plan);
    } finally {
      await getCollection().dropIndex(indexName);
    }
  });

  await test("12 - Post-update integrity failure aborts transaction", async () => {
    const { plan, options } = await prepareTest(directory);

    let observedUpdates = false;

    await assert.rejects(
      () =>
        executeMigrationTransaction({
          ...options,

          verifyBusinessIntegrity: async (currentPlan, session, phase) => {
            await verifyBusinessIntegrity(currentPlan, session, phase);

            if (phase === "AFTER") {
              for (const item of currentPlan.records) {
                const actual = await readDocument(item.documentId, session);

                assert.ok(
                  areMigrationValuesEqual(actual.businessId, businessId),
                );
              }

              observedUpdates = true;

              throw new Error("TEST_POST_UPDATE_FAILURE");
            }
          },
        }),

      /TEST_POST_UPDATE_FAILURE/,
    );

    assert.equal(observedUpdates, true);

    await assertOriginalState(plan);
  });

  await test("13 - Approved rollback restores original documents", async () => {
    const { plan, options } = await prepareTest(directory);

    await executeMigrationTransaction(options);

    const result = await executeMigrationRollback({
      ...options,

      rollbackApproved: true,
    });

    assert.equal(result.verified, true);

    assert.equal(result.restoredRecords, 2);

    await assertOriginalState(plan);
  });

  await test("14 - Originally missing businessId is removed", async () => {
    const { plan, options } = await prepareTest(directory);

    await executeMigrationTransaction(options);

    await executeMigrationRollback({
      ...options,

      rollbackApproved: true,
    });

    for (const item of plan.records) {
      const actual = await readDocument(item.documentId);

      assert.equal(hasOwnField(actual, "businessId"), false);
    }

    await assertOriginalState(plan);
  });

  await test("15 - Originally null businessId is restored", async () => {
    const { plan, options } = await prepareTest(directory, true);

    await executeMigrationTransaction(options);

    await executeMigrationRollback({
      ...options,

      rollbackApproved: true,
    });

    for (const item of plan.records) {
      const actual = await readDocument(item.documentId);

      assert.equal(hasOwnField(actual, "businessId"), true);

      assert.equal(actual.businessId, null);
    }

    await assertOriginalState(plan);
  });

  await test("16 - Rollback without approval rejected", async () => {
    const { plan, options } = await prepareTest(directory);

    await executeMigrationTransaction(options);

    // Intentionally bypass the compile-time
    // literal restriction to test runtime
    // rejection of an invalid approval.

    await assert.rejects(
      () =>
        executeMigrationRollback({
          ...options,

          rollbackApproved: false as unknown as true,
        }),

      /approval/i,
    );

    await assertMigratedState(plan);
  });

  await test("17 - Rollback after legitimate edit rejected", async () => {
    const { plan, options } = await prepareTest(directory);

    await executeMigrationTransaction(options);

    const item = plan.records[0]!;

    await getCollection().updateOne(
      {
        _id: item.documentId,
      },
      {
        $set: {
          paidAmount: new Double(1100),

          dueAmount: new Double(80),
        },
      },
    );

    await assert.rejects(
      () =>
        executeMigrationRollback({
          ...options,

          rollbackApproved: true,
        }),

      /rollback conflict/i,
    );

    const actual = await readDocument(item.documentId);

    assert.ok(areMigrationValuesEqual(actual.paidAmount, new Double(1100)));

    assert.ok(areMigrationValuesEqual(actual.dueAmount, new Double(80)));

    assert.ok(areMigrationValuesEqual(actual.businessId, businessId));

    const second = await readDocument(plan.records[1]!.documentId);

    assert.ok(
      areMigrationDocumentsEqual(
        second,
        buildExpectedMigrationDocument(plan.records[1]!),
      ),
    );
  });

  await test("18 - BSON types preserved after migration and rollback", async () => {
    const { plan, options } = await prepareTest(directory);

    await executeMigrationTransaction(options);

    for (const item of plan.records) {
      const actual = await readDocument(item.documentId);

      assert.ok(actual.grandTotal instanceof Double);

      assert.ok(actual.quantity instanceof Int32);

      assert.ok(actual.largeCounter instanceof Long);

      assert.ok(actual.decimalValue instanceof Decimal128);
    }

    await assertMigratedState(plan);

    await executeMigrationRollback({
      ...options,

      rollbackApproved: true,
    });

    await assertOriginalState(plan);
  });

  await test("19 - Concurrent write conflict safely rejected", async () => {
    const { plan, options } = await prepareTest(directory);

    const item = plan.records[0]!;

    let externalWriteCompleted = false;

    await assert.rejects(
      () =>
        executeMigrationTransaction({
          ...options,

          verifyBusinessIntegrity: async (currentPlan, session, phase) => {
            await verifyBusinessIntegrity(currentPlan, session, phase);

            if (phase === "BEFORE" && !externalWriteCompleted) {
              // Deliberately outside the
              // transaction session.

              const result = await getCollection().updateOne(
                {
                  _id: item.documentId,
                },
                {
                  $set: {
                    notes: "Concurrent external edit",
                  },
                },
              );

              assert.equal(result.modifiedCount, 1);

              externalWriteCompleted = true;
            }
          },
        }),

      /changed after backup|conflict/i,
    );

    assert.equal(externalWriteCompleted, true);

    const actual = await readDocument(item.documentId);

    assert.equal(actual.notes, "Concurrent external edit");

    assert.equal(hasOwnField(actual, "businessId"), false);

    const second = await readDocument(plan.records[1]!.documentId);

    assert.ok(areMigrationDocumentsEqual(second, plan.records[1]!.previous));
  });
}

/* ========================================================================== */
/* SAFE TEST DATABASE CLEANUP                                                 */
/* ========================================================================== */

async function cleanupTestDatabase(): Promise<void> {
  const database = getDatabase();

  const hello = await database.admin().command({
    hello: 1,
  });

  if (
    mongoose.connection.port !== TEST_PORT ||
    hello.setName !== TEST_REPLICA_SET ||
    hello.me !== "127.0.0.1:27018" ||
    database.databaseName !== TEST_DATABASE
  ) {
    throw new Error("Unsafe cleanup environment.");
  }

  const result = await database.dropDatabase();

  assert.equal(result, true, "Temporary test database cleanup failed.");

  const collections = await database.listCollections().toArray();

  assert.equal(collections.length, 0);

  safeEnvironment = false;

  console.log("Temporary test database removed.");
}

/* ========================================================================== */
/* MAIN                                                                       */
/* ========================================================================== */

async function main(): Promise<void> {
  console.log("\nONEHUB MIGRATION TRANSACTION TESTS");

  console.log("MODE: ISOLATED LOCAL TEST DATABASE");

  console.log("PRODUCTION CONNECTION: DISABLED");

  const directory = await mkdtemp(join(tmpdir(), "onehub-transaction-test-"));

  try {
    await connectTestDatabase();

    await runTests(directory);
  } finally {
    try {
      if (safeEnvironment) {
        await test("20 - Temporary test database cleanup", cleanupTestDatabase);
      }
    } finally {
      try {
        await mongoose.disconnect();
      } finally {
        await rm(directory, {
          recursive: true,

          force: true,
        });

        console.log("Temporary backup files removed.");
      }
    }
  }

  console.log("\n========== TEST SUMMARY ==========\n");

  console.table({
    totalTests: passed + failed,

    passed,

    failed,

    successRate: `${((passed / (passed + failed)) * 100).toFixed(2)}%`,

    testPort: TEST_PORT,

    productionDatabaseConnections: 0,

    productionDatabaseModifications: 0,
  });

  if (failed > 0 || passed !== 20) {
    console.error("\nMIGRATION TRANSACTION TESTS FAILED");

    process.exitCode = 1;
  } else {
    console.log("\nALL MIGRATION TRANSACTION TESTS PASSED");
  }
}

main().catch((error: unknown) => {
  console.error("\nTRANSACTION TEST EXECUTION FAILED");

  console.error(error instanceof Error ? error.message : String(error));

  process.exitCode = 1;
});
