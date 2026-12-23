import mongoose from "mongoose";

import assert from "node:assert/strict";

import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";

import { tmpdir } from "node:os";

import { join } from "node:path";

import {
  serializeMigrationData,
  deserializeMigrationData,
  createMigrationChecksum,
  verifyMigrationChecksum,
  createMigrationPlanChecksum,
  createMigrationBackup,
  loadMigrationBackup,
  getMigrationBackupSummary,
  hasOwnField,
  areMigrationValuesEqual,
  areMigrationDocumentsEqual,
  validateMigrationPlanItem,
  validateMigrationIntegrity,
  buildExpectedMigrationDocument,
  verifyMigratedDocument,
  buildRollbackChanges,
  verifyRestoredDocument,
} from "../common/migration/index.js";

import type {
  MigrationDocument,
  MigrationPlan,
  MigrationPlanItem,
} from "../common/migration/index.js";

/* ========================================================================== */
/* CONFIGURATION                                                              */
/* ========================================================================== */

const { Int32, Double, Long, Decimal128 } = mongoose.mongo.BSON;

let passed = 0;

let failed = 0;

/* ========================================================================== */
/* TEST RUNNER                                                                */
/* ========================================================================== */

async function test(
  name: string,
  callback: () => void | Promise<void>,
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
/* SYNTHETIC IDENTIFIERS                                                      */
/* ========================================================================== */

const businessId = new mongoose.Types.ObjectId();

const ownerId = new mongoose.Types.ObjectId();

const documentId = new mongoose.Types.ObjectId();

/* ========================================================================== */
/* SYNTHETIC PURCHASE DOCUMENT                                                */
/* ========================================================================== */

function createOriginalDocument(): MigrationDocument {
  return {
    _id: documentId,

    purchaseNo: "TEST-PUR-001",

    invoiceNo: "TEST-INV-001",

    supplier: new mongoose.Types.ObjectId("000000000000000000000001"),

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

        tax: new Double(180),
      },
    ],

    createdBy: ownerId,

    createdAt: new Date("2026-01-01T10:00:00.000Z"),

    updatedAt: new Date("2026-01-02T10:00:00.000Z"),
  };
}

/* ========================================================================== */
/* SYNTHETIC MIGRATION ITEM                                                   */
/* ========================================================================== */

function createPlanItem(): MigrationPlanItem {
  return {
    collection: "purchases",

    documentId,

    identifier: "TEST-PUR-001",

    action: "UPDATE",

    previous: createOriginalDocument(),

    changes: {
      set: {
        businessId,
      },

      unset: [],
    },

    allowedFields: ["businessId"],

    missingFields: ["businessId"],

    reasons: ["Synthetic ownership migration test"],
  };
}

/* ========================================================================== */
/* SYNTHETIC MIGRATION PLAN                                                   */
/* ========================================================================== */

function createPlan(): MigrationPlan {
  return {
    version: 1,

    migrationId: "TEST-MIGRATION-001",

    migrationName: "test-migration-engine",

    createdAt: new Date("2026-01-03T10:00:00.000Z"),

    databaseName: "onehub_synthetic_test",

    target: {
      businessId,

      businessName: "Synthetic Test Business",

      ownerId,
    },

    collections: [
      {
        collection: "purchases",

        inspected: 1,

        pending: 1,

        alreadyMigrated: 0,

        skipped: 0,

        conflicts: 0,
      },
    ],

    records: [createPlanItem()],
  };
}

/* ========================================================================== */
/* BSON SERIALIZATION TESTS                                                   */
/* ========================================================================== */

async function testBsonSerialization(): Promise<void> {
  console.log("\n========== BSON SERIALIZATION ==========\n");

  await test("ObjectId round-trip", () => {
    const decoded = deserializeMigrationData(
      serializeMigrationData(documentId),
    );

    assert.ok(decoded instanceof mongoose.Types.ObjectId);

    assert.ok(decoded.equals(documentId));
  });

  await test("Date round-trip", () => {
    const original = new Date("2026-01-01T10:00:00.000Z");

    const decoded = deserializeMigrationData(serializeMigrationData(original));

    assert.ok(decoded instanceof Date);

    assert.equal(decoded.getTime(), original.getTime());
  });

  await test("BSON Int32 preservation", () => {
    const decoded = deserializeMigrationData(
      serializeMigrationData(new Int32(123)),
    );

    assert.ok(decoded instanceof Int32);

    assert.equal(decoded.valueOf(), 123);
  });

  await test("BSON Double preservation", () => {
    const decoded = deserializeMigrationData(
      serializeMigrationData(new Double(123.45)),
    );

    assert.ok(decoded instanceof Double);

    assert.equal(decoded.valueOf(), 123.45);
  });

  await test("Integral BSON Double remains Double", () => {
    const decoded = deserializeMigrationData(
      serializeMigrationData(new Double(1000)),
    );

    assert.ok(decoded instanceof Double);

    assert.equal(decoded.valueOf(), 1000);
  });

  await test("BSON Long precision preservation", () => {
    const original = Long.fromString("9007199254740993");

    const decoded = deserializeMigrationData(serializeMigrationData(original));

    assert.ok(decoded instanceof Long);

    assert.equal(decoded.toString(), original.toString());
  });

  await test("BSON Decimal128 preservation", () => {
    const original = Decimal128.fromString("123456789.123456789");

    const decoded = deserializeMigrationData(serializeMigrationData(original));

    assert.ok(decoded instanceof Decimal128);

    assert.equal(decoded.toString(), original.toString());
  });

  await test("Missing and null remain different", () => {
    const original = {
      notes: null,
    };

    const decoded = deserializeMigrationData(serializeMigrationData(original));

    assert.ok(typeof decoded === "object" && decoded !== null);

    assert.equal(hasOwnField(decoded, "notes"), true);

    assert.equal(hasOwnField(decoded, "businessId"), false);

    assert.equal(Reflect.get(decoded, "notes"), null);
  });

  await test("BSON numeric types are distinguished", () => {
    assert.equal(
      areMigrationValuesEqual(new Int32(100), new Double(100)),
      false,
    );
  });
}

/* ========================================================================== */
/* CHECKSUM TESTS                                                             */
/* ========================================================================== */

async function testChecksums(): Promise<void> {
  console.log("\n========== CHECKSUM TESTS ==========\n");

  await test("SHA-256 checksum generation", () => {
    const checksum = createMigrationChecksum("onehub-migration-test");

    assert.match(checksum, /^[a-f0-9]{64}$/);
  });

  await test("Valid checksum verification", () => {
    const content = "original-content";

    const checksum = createMigrationChecksum(content);

    assert.equal(verifyMigrationChecksum(content, checksum), true);
  });

  await test("Modified content rejection", () => {
    const checksum = createMigrationChecksum("original-content");

    assert.equal(verifyMigrationChecksum("modified-content", checksum), false);
  });

  await test("Invalid checksum format rejection", () => {
    assert.equal(verifyMigrationChecksum("content", "invalid-checksum"), false);
  });

  await test("Plan checksum changes after modification", () => {
    const plan = createPlan();

    const before = createMigrationPlanChecksum(plan);

    plan.migrationName = "modified-migration";

    const after = createMigrationPlanChecksum(plan);

    assert.notEqual(before, after);
  });
}

/* ========================================================================== */
/* MIGRATION INTEGRITY TESTS                                                  */
/* ========================================================================== */

async function testIntegrity(): Promise<void> {
  console.log("\n========== MIGRATION INTEGRITY ==========\n");

  await test("Valid migration item accepted", () => {
    const result = validateMigrationPlanItem(createPlanItem());

    assert.equal(result.valid, true, JSON.stringify(result.issues));
  });

  await test("Valid migration plan accepted", () => {
    const result = validateMigrationIntegrity(createPlan());

    assert.equal(result.valid, true, JSON.stringify(result.issues));
  });

  await test("Duplicate migration record rejected", () => {
    const plan = createPlan();

    plan.records.push(createPlanItem());

    const result = validateMigrationIntegrity(plan);

    assert.equal(result.valid, false);

    assert.ok(
      result.issues.some(
        (issue) => issue.code === "DUPLICATE_MIGRATION_RECORD",
      ),
    );
  });

  await test("Unauthorized financial change rejected", () => {
    const item = createPlanItem();

    item.changes.set.grandTotal = new Double(9999);

    const result = validateMigrationPlanItem(item);

    assert.equal(result.valid, false);

    assert.ok(
      result.issues.some(
        (issue) => issue.code === "UNAUTHORIZED_FIELD_MODIFICATION",
      ),
    );
  });

  await test("Protected timestamp change rejected", () => {
    const item = createPlanItem();

    item.allowedFields.push("updatedAt");

    item.changes.set.updatedAt = new Date();

    const result = validateMigrationPlanItem(item);

    assert.equal(result.valid, false);

    assert.ok(
      result.issues.some(
        (issue) => issue.code === "PROTECTED_FIELD_MODIFICATION",
      ),
    );
  });

  await test("Unsafe nested field rejected", () => {
    const item = createPlanItem();

    item.allowedFields.push("items.0.quantity");

    item.changes.set["items.0.quantity"] = 999;

    const result = validateMigrationPlanItem(item);

    assert.equal(result.valid, false);
  });

  await test("Conflicting set and unset rejected", () => {
    const item = createPlanItem();

    item.changes.unset.push("businessId");

    const result = validateMigrationPlanItem(item);

    assert.equal(result.valid, false);

    assert.ok(
      result.issues.some((issue) => issue.code === "DUPLICATE_CHANGE_FIELDS"),
    );
  });

  await test("Undefined set value rejected", () => {
    const item = createPlanItem();

    item.changes.set.businessId = undefined;

    const result = validateMigrationPlanItem(item);

    assert.equal(result.valid, false);
  });

  await test("Incorrect missing-field metadata rejected", () => {
    const item = createPlanItem();

    item.missingFields = [];

    const result = validateMigrationPlanItem(item);

    assert.equal(result.valid, false);
  });

  await test("Incorrect collection counts rejected", () => {
    const plan = createPlan();

    plan.collections[0]!.pending = 99;

    const result = validateMigrationIntegrity(plan);

    assert.equal(result.valid, false);
  });

  await test("Expected document generation", () => {
    const item = createPlanItem();

    const expected = buildExpectedMigrationDocument(item);

    assert.ok(areMigrationValuesEqual(expected.businessId, businessId));

    assert.equal(hasOwnField(item.previous, "businessId"), false);

    assert.equal(verifyMigratedDocument(item, expected).valid, true);
  });

  await test("Unexpected financial modification detected", () => {
    const item = createPlanItem();

    const expected = buildExpectedMigrationDocument(item);

    expected.grandTotal = new Double(9999);

    const result = verifyMigratedDocument(item, expected);

    assert.equal(result.valid, false);

    assert.ok(
      result.issues.some(
        (issue) =>
          issue.code === "PROTECTED_DATA_CHANGED" &&
          issue.field === "grandTotal",
      ),
    );
  });

  await test("Unexpected field removal detected", () => {
    const item = createPlanItem();

    const expected = buildExpectedMigrationDocument(item);

    delete expected.notes;

    assert.equal(verifyMigratedDocument(item, expected).valid, false);
  });

  await test("Unexpected timestamp modification detected", () => {
    const item = createPlanItem();

    const expected = buildExpectedMigrationDocument(item);

    expected.updatedAt = new Date();

    assert.equal(verifyMigratedDocument(item, expected).valid, false);
  });
}

/* ========================================================================== */
/* ROLLBACK TESTS                                                             */
/* ========================================================================== */

async function testRollback(): Promise<void> {
  console.log("\n========== ROLLBACK TESTS ==========\n");

  await test("Originally missing field generates unset", () => {
    const item = createPlanItem();

    const rollback = buildRollbackChanges(item);

    assert.deepEqual(rollback.unset, ["businessId"]);

    assert.deepEqual(rollback.set, {});
  });

  await test("Originally null field restores null", () => {
    const item = createPlanItem();

    item.previous.businessId = null;

    item.missingFields = [];

    const rollback = buildRollbackChanges(item);

    assert.equal(rollback.set.businessId, null);

    assert.deepEqual(rollback.unset, []);
  });

  await test("Rollback restores original document", () => {
    const item = createPlanItem();

    const migrated = buildExpectedMigrationDocument(item);

    const rollback = buildRollbackChanges(item);

    for (const [field, value] of Object.entries(rollback.set)) {
      migrated[field] = value;
    }

    for (const field of rollback.unset) {
      delete migrated[field];
    }

    assert.equal(verifyRestoredDocument(item, migrated).valid, true);

    assert.equal(areMigrationDocumentsEqual(item.previous, migrated), true);
  });

  await test("Incorrect rollback rejected", () => {
    const item = createPlanItem();

    const restored = {
      ...item.previous,

      dueAmount: new Double(0),
    };

    assert.equal(verifyRestoredDocument(item, restored).valid, false);
  });
}

/* ========================================================================== */
/* BACKUP TESTS                                                               */
/* ========================================================================== */

async function testBackups(directory: string): Promise<void> {
  console.log("\n========== BACKUP TESTS ==========\n");

  await test("Backup creation and read-back verification", async () => {
    const plan = createPlan();

    const backup = await createMigrationBackup(plan, [], directory);

    assert.equal(backup.verified, true);

    assert.equal(backup.recordCount, 1);

    assert.ok(backup.sizeBytes > 0);
  });

  await test("Backup preserves complete BSON document", async () => {
    const plan = createPlan();

    const backup = await createMigrationBackup(plan, [], directory);

    const loaded = await loadMigrationBackup(backup.backupPath);

    const original = plan.records[0]!.previous;

    const restored = loaded.payload.plan.records[0]!.previous;

    assert.equal(areMigrationDocumentsEqual(original, restored), true);

    assert.ok(restored.grandTotal instanceof Double);

    assert.ok(restored.quantity instanceof Int32);

    assert.ok(restored.largeCounter instanceof Long);

    assert.ok(restored.decimalValue instanceof Decimal128);

    assert.equal(hasOwnField(restored, "businessId"), false);
  });

  await test("Loaded plan checksum remains identical", async () => {
    const plan = createPlan();

    const checksum = createMigrationPlanChecksum(plan);

    const backup = await createMigrationBackup(plan, [], directory);

    const loaded = await loadMigrationBackup(backup.backupPath);

    assert.equal(loaded.payload.planChecksum, checksum);

    assert.equal(createMigrationPlanChecksum(loaded.payload.plan), checksum);
  });

  await test("Loaded plan passes integrity validation", async () => {
    const backup = await createMigrationBackup(createPlan(), [], directory);

    const loaded = await loadMigrationBackup(backup.backupPath);

    const result = validateMigrationIntegrity(loaded.payload.plan);

    assert.equal(result.valid, true, JSON.stringify(result.issues));
  });

  await test("Backup filenames are unique", async () => {
    const plan = createPlan();

    const first = await createMigrationBackup(plan, [], directory);

    const second = await createMigrationBackup(plan, [], directory);

    assert.notEqual(first.backupPath, second.backupPath);
  });

  await test("Backup summary is correct", async () => {
    const backup = await createMigrationBackup(createPlan(), [], directory);

    const summary = await getMigrationBackupSummary(backup.backupPath);

    assert.equal(summary.recordCount, 1);

    assert.equal(summary.collectionCount, 1);

    assert.equal(summary.verified, true);
  });

  await test("Corrupted backup payload rejected", async () => {
    const backup = await createMigrationBackup(createPlan(), [], directory);

    const content = await readFile(backup.backupPath, "utf8");

    const envelope = JSON.parse(content);

    envelope.payload += "CORRUPTED";

    const corruptedPath = join(directory, "corrupted-backup.json");

    await writeFile(corruptedPath, JSON.stringify(envelope), "utf8");

    await assert.rejects(
      () => loadMigrationBackup(corruptedPath),

      /checksum/i,
    );
  });

  await test("Malformed backup JSON rejected", async () => {
    const invalidPath = join(directory, "invalid-backup.json");

    await writeFile(invalidPath, "{invalid-json", "utf8");

    await assert.rejects(
      () => loadMigrationBackup(invalidPath),

      /JSON/i,
    );
  });

  await test("Unsupported backup format rejected", async () => {
    const invalidPath = join(directory, "unsupported-backup.json");

    await writeFile(
      invalidPath,
      JSON.stringify({
        format: "UNKNOWN_FORMAT",

        formatVersion: 999,

        checksumAlgorithm: "SHA-256",

        checksum: "a".repeat(64),

        payload: "{}",
      }),
      "utf8",
    );

    await assert.rejects(
      () => loadMigrationBackup(invalidPath),

      /format/i,
    );
  });

  await test("Missing backup file rejected", async () => {
    await assert.rejects(() =>
      loadMigrationBackup(join(directory, "missing-backup.json")),
    );
  });
}

/* ========================================================================== */
/* MAIN TEST EXECUTION                                                        */
/* ========================================================================== */

async function main(): Promise<void> {
  console.log("\nONEHUB COMMON MIGRATION ENGINE TESTS");

  console.log("MODE: SYNTHETIC DATA ONLY");

  console.log("DATABASE CONNECTION: NOT REQUIRED");

  const directory = await mkdtemp(join(tmpdir(), "onehub-migration-test-"));

  try {
    await testBsonSerialization();

    await testChecksums();

    await testIntegrity();

    await testRollback();

    await testBackups(directory);

    console.log("\n========== TEST SUMMARY ==========\n");

    console.table({
      totalTests: passed + failed,

      passed,

      failed,

      successRate: `${((passed / (passed + failed)) * 100).toFixed(2)}%`,

      databaseConnections: 0,

      databaseModifications: 0,
    });

    if (failed > 0) {
      console.error("\nMIGRATION ENGINE TESTS FAILED");

      process.exitCode = 1;
    } else {
      console.log("\nALL SYNTHETIC MIGRATION TESTS PASSED");
    }
  } finally {
    await rm(directory, {
      recursive: true,

      force: true,
    });

    console.log("\nTemporary test files removed.");
  }
}

/* ========================================================================== */
/* EXECUTION                                                                  */
/* ========================================================================== */

main().catch((error: unknown) => {
  console.error("\nMIGRATION ENGINE TEST EXECUTION FAILED");

  console.error(error instanceof Error ? error.message : String(error));

  process.exitCode = 1;
});
