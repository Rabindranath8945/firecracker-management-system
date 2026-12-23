import mongoose from "mongoose";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createMigrationBackup,
  loadMigrationBackup,
  createMigrationPlanChecksum,
  createMigrationChecksum,
  serializeMigrationData,
  getMigrationBackupSummary,
  assertValidMigrationPlan,
} from "../common/migration/index.js";

import type {
  MigrationPlan,
  MigrationIndexSnapshot,
} from "../common/migration/index.js";

/* ========================================================================== */
/* CONFIGURATION                                                              */
/* ========================================================================== */

const BSON = mongoose.mongo.BSON;

const businessId = new mongoose.Types.ObjectId();
const ownerId = new mongoose.Types.ObjectId();
const documentId = new mongoose.Types.ObjectId();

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
  } catch (error) {
    failed++;

    console.error(`[FAIL] ${name}`);

    console.error(error instanceof Error ? error.message : error);
  }
}

/* ========================================================================== */
/* SYNTHETIC MIGRATION PLAN                                                   */
/* ========================================================================== */

function createPlan(): MigrationPlan {
  return {
    version: 1,

    migrationId: randomUUID(),

    migrationName: "test-migration-indexes",

    createdAt: new Date("2026-01-01T10:00:00.000Z"),

    databaseName: "onehub_synthetic_index_test",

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

    records: [
      {
        collection: "purchases",

        documentId,

        identifier: "TEST-PUR-001",

        action: "UPDATE",

        previous: {
          _id: documentId,

          purchaseNo: "TEST-PUR-001",

          grandTotal: new BSON.Double(1180),

          paidAmount: new BSON.Double(1000),

          dueAmount: new BSON.Double(180),

          createdBy: ownerId,

          createdAt: new Date("2026-01-01T10:00:00.000Z"),

          updatedAt: new Date("2026-01-02T10:00:00.000Z"),
        },

        changes: {
          set: { businessId },
          unset: [],
        },

        allowedFields: ["businessId"],

        missingFields: ["businessId"],

        reasons: ["Synthetic index preservation test"],
      },
    ],
  };
}

/* ========================================================================== */
/* SYNTHETIC INDEX SNAPSHOTS                                                  */
/* ========================================================================== */

function createIndexes(): MigrationIndexSnapshot[] {
  return [
    {
      collection: "purchases",

      indexes: [
        {
          v: new BSON.Int32(2),

          key: {
            _id: new BSON.Int32(1),
          },

          name: "_id_",
        },

        {
          v: new BSON.Int32(2),

          key: {
            businessId: new BSON.Int32(1),
            purchaseNo: new BSON.Int32(1),
          },

          name: "businessId_1_purchaseNo_1",

          unique: true,
        },

        {
          v: new BSON.Int32(2),

          key: {
            businessId: new BSON.Int32(1),
            createdAt: new BSON.Int32(-1),
          },

          name: "businessId_1_createdAt_-1",

          hidden: true,
        },

        {
          v: new BSON.Int32(2),

          key: {
            invoiceNo: new BSON.Int32(1),
          },

          name: "invoiceNo_1",

          sparse: true,
        },
      ],
    },

    {
      collection: "sales",

      indexes: [
        {
          v: new BSON.Int32(2),

          key: {
            saleNo: new BSON.Int32(1),
          },

          name: "saleNo_1",

          unique: true,
        },
      ],
    },
  ];
}

/* ========================================================================== */
/* MAIN TEST SUITE                                                            */
/* ========================================================================== */

async function main(): Promise<void> {
  console.log("\nONEHUB MIGRATION INDEX PRESERVATION TESTS");

  console.log("MODE: SYNTHETIC DATA ONLY");

  console.log("DATABASE CONNECTION: NOT REQUIRED");

  const directory = await mkdtemp(join(tmpdir(), "onehub-index-test-"));

  try {
    const plan = createPlan();

    const indexes = createIndexes();

    assertValidMigrationPlan(plan);

    const backup = await createMigrationBackup(plan, indexes, directory);

    const loaded = await loadMigrationBackup(backup.backupPath);

    const purchaseIndexes = loaded.payload.indexes[0]!.indexes;

    /* ====================================================================== */
    /* METADATA PRESERVATION                                                  */
    /* ====================================================================== */

    console.log("\n========== METADATA PRESERVATION ==========\n");

    await test("01 - Backup verified", () => {
      assert.equal(backup.verified, true);
    });

    await test("02 - Format version preserved", () => {
      assert.equal(loaded.payload.formatVersion, 1);

      assert.equal(typeof loaded.payload.formatVersion, "number");
    });

    await test("03 - Migration ID preserved", () => {
      assert.equal(loaded.payload.migrationId, plan.migrationId);
    });

    await test("04 - Migration name preserved", () => {
      assert.equal(loaded.payload.migrationName, plan.migrationName);
    });

    await test("05 - Database name preserved", () => {
      assert.equal(loaded.payload.databaseName, plan.databaseName);
    });

    await test("06 - Target ownership preserved", () => {
      assert.ok(loaded.payload.plan.target.businessId.equals(businessId));

      assert.ok(loaded.payload.plan.target.ownerId.equals(ownerId));
    });

    await test("07 - Plan timestamp preserved", () => {
      assert.equal(
        loaded.payload.plan.createdAt.getTime(),
        plan.createdAt.getTime(),
      );
    });

    await test("08 - Collection counts remain numbers", () => {
      const summary = loaded.payload.plan.collections[0]!;

      assert.equal(summary.inspected, 1);

      assert.equal(summary.pending, 1);

      assert.equal(typeof summary.inspected, "number");

      assert.equal(typeof summary.pending, "number");
    });

    await test("09 - Plan checksum preserved", () => {
      assert.equal(
        loaded.payload.planChecksum,
        createMigrationPlanChecksum(plan),
      );

      assert.equal(
        createMigrationPlanChecksum(loaded.payload.plan),
        createMigrationPlanChecksum(plan),
      );
    });

    await test("10 - Loaded migration plan remains valid", () => {
      assertValidMigrationPlan(loaded.payload.plan);
    });

    /* ====================================================================== */
    /* INDEX PRESERVATION                                                     */
    /* ====================================================================== */

    console.log("\n========== INDEX PRESERVATION ==========\n");

    await test("11 - Snapshot count preserved", () => {
      assert.equal(loaded.payload.indexes.length, 2);
    });

    await test("12 - Collection names preserved", () => {
      assert.deepEqual(
        loaded.payload.indexes.map((snapshot) => snapshot.collection),
        ["purchases", "sales"],
      );
    });

    await test("13 - Index count preserved", () => {
      assert.equal(purchaseIndexes.length, 4);

      assert.equal(loaded.payload.indexes[1]!.indexes.length, 1);
    });

    await test("14 - BSON index version preserved", () => {
      const version = purchaseIndexes[0]!.v;

      assert.ok(version instanceof BSON.Int32);

      assert.equal(version.value, 2);
    });

    await test("15 - Compound index key order preserved", () => {
      const key = purchaseIndexes[1]!.key as Record<string, unknown>;

      assert.deepEqual(Object.keys(key), ["businessId", "purchaseNo"]);
    });

    await test("16 - Ascending index direction preserved", () => {
      const key = purchaseIndexes[1]!.key as Record<string, unknown>;

      assert.ok(key.businessId instanceof BSON.Int32);

      assert.equal(key.businessId.value, 1);
    });

    await test("17 - Descending index direction preserved", () => {
      const key = purchaseIndexes[2]!.key as Record<string, unknown>;

      assert.ok(key.createdAt instanceof BSON.Int32);

      assert.equal(key.createdAt.value, -1);
    });

    await test("18 - Unique index option preserved", () => {
      assert.equal(purchaseIndexes[1]!.unique, true);
    });

    await test("19 - Hidden index option preserved", () => {
      assert.equal(purchaseIndexes[2]!.hidden, true);
    });

    await test("20 - Sparse index option preserved", () => {
      assert.equal(purchaseIndexes[3]!.sparse, true);
    });

    await test("21 - Complete canonical snapshots preserved", () => {
      assert.equal(
        serializeMigrationData(loaded.payload.indexes),
        serializeMigrationData(indexes),
      );
    });

    await test("22 - Backup summary index count correct", async () => {
      const summary = await getMigrationBackupSummary(backup.backupPath);

      assert.equal(summary.indexSnapshotCount, 2);
    });

    await test("23 - Empty snapshot array supported", async () => {
      const result = await createMigrationBackup(plan, [], directory);

      const restored = await loadMigrationBackup(result.backupPath);

      assert.deepEqual(restored.payload.indexes, []);
    });

    /* ====================================================================== */
    /* INVALID SNAPSHOT REJECTION                                             */
    /* ====================================================================== */

    console.log("\n========== INVALID SNAPSHOT REJECTION ==========\n");

    async function assertRejected(
      invalidIndexes: unknown,
      expectedError: RegExp,
    ): Promise<void> {
      const before = (await readdir(directory)).sort();

      await assert.rejects(
        () =>
          createMigrationBackup(
            plan,
            invalidIndexes as MigrationIndexSnapshot[],
            directory,
          ),
        expectedError,
      );

      const after = (await readdir(directory)).sort();

      assert.deepEqual(after, before);
    }

    await test("24 - Invalid snapshot array rejected", async () => {
      await assertRejected(null, /index snapshots/i);
    });

    await test("25 - Duplicate collection snapshot rejected", async () => {
      await assertRejected(
        [
          {
            collection: "purchases",
            indexes: [],
          },
          {
            collection: "purchases",
            indexes: [],
          },
        ],
        /duplicate index snapshot/i,
      );
    });

    await test("26 - Invalid collection name rejected", async () => {
      await assertRejected(
        [
          {
            collection: "invalid.collection",
            indexes: [],
          },
        ],
        /invalid index snapshot collection/i,
      );
    });

    await test("27 - Prototype collection rejected", async () => {
      await assertRejected(
        [
          {
            collection: "constructor",
            indexes: [],
          },
        ],
        /invalid index snapshot collection/i,
      );
    });

    await test("28 - Invalid indexes property rejected", async () => {
      await assertRejected(
        [
          {
            collection: "purchases",
            indexes: {},
          },
        ],
        /invalid indexes property|invalid index snapshots or indexes array/i,
      );
    });

    await test("29 - Null index definition rejected", async () => {
      await assertRejected(
        [
          {
            collection: "purchases",
            indexes: [null],
          },
        ],
        /invalid index definition/i,
      );
    });

    await test("30 - Unsafe nested index value rejected", async () => {
      await assertRejected(
        [
          {
            collection: "purchases",

            indexes: [
              {
                name: "unsafe_index",

                key: {
                  purchaseNo: undefined,
                },
              },
            ],
          },
        ],
        /unsafe migration BSON/i,
      );
    });

    /* ====================================================================== */
    /* BACKUP CODEC INTEGRATION                                               */
    /* ====================================================================== */

    console.log("\n========== BACKUP CODEC INTEGRATION ==========\n");

    await test("31 - Partial filter backup round-trip", async () => {
      const partialIndexes: MigrationIndexSnapshot[] = [
        {
          collection: "purchases",
          indexes: [
            {
              name: "partial_index",
              key: { purchaseNo: new BSON.Int32(1) },
              partialFilterExpression: {
                purchaseNo: { $exists: true },
                grandTotal: { $gte: new BSON.Int32(100) },
              },
            },
          ],
        },
      ];

      const result = await createMigrationBackup(
        plan,
        partialIndexes,
        directory,
      );
      const restored = await loadMigrationBackup(result.backupPath);

      assert.equal(result.verified, true);
      assert.equal(restored.payload.formatVersion, 2);

      const index = restored.payload.indexes[0]!.indexes[0]!;
      assert.equal(index.name, "partial_index");

      const key = index.key as Record<string, unknown>;
      assert.ok(key.purchaseNo instanceof BSON.Int32);
      assert.equal(key.purchaseNo.value, 1);

      const expression = index.partialFilterExpression as Record<
        string,
        Record<string, unknown>
      >;

      assert.equal(expression.purchaseNo!.$exists, true);

      const amount = expression.grandTotal!.$gte;
      assert.ok(amount instanceof BSON.Int32);
      assert.equal(amount.value, 100);

      assert.equal(
        restored.payload.planChecksum,
        createMigrationPlanChecksum(plan),
      );
      assertValidMigrationPlan(restored.payload.plan);
    });

    await test("32 - Unsupported partial filter operator rejected", async () => {
      await assertRejected(
        [
          {
            collection: "purchases",
            indexes: [
              {
                name: "unsupported_partial_index",
                key: { purchaseNo: new BSON.Int32(1) },
                partialFilterExpression: { $where: true },
              },
            ],
          },
        ],
        /operator|\$where|unsupported|unsafe/i,
      );
    });

    await test("33 - Global BSON operator protection unchanged", () => {
      assert.throws(
        () => serializeMigrationData({ purchaseNo: { $exists: true } }),
        /unsafe migration BSON/i,
      );
    });

    /*
     * Construct checksum-valid synthetic fixtures directly to exercise the
     * reader's version and codec validation, not just writer validation.
     */

    async function writeFixture(
      fileName: string,
      envelopeVersion: 1 | 2,
      payloadVersion: 1 | 2,
      fixtureIndexes: MigrationIndexSnapshot[],
    ): Promise<string> {
      const payload = serializeMigrationData({
        formatVersion: payloadVersion,
        createdAt: backup.createdAt,
        migrationId: plan.migrationId,
        migrationName: plan.migrationName,
        databaseName: plan.databaseName,
        planChecksum: createMigrationPlanChecksum(plan),
        plan,
        indexes: fixtureIndexes,
      });

      const path = join(directory, fileName);

      await writeFile(
        path,
        JSON.stringify({
          format: "ONEHUB_MIGRATION_BACKUP",
          formatVersion: envelopeVersion,
          encoding: "CANONICAL_EXTENDED_JSON",
          checksumAlgorithm: "SHA-256",
          checksum: createMigrationChecksum(payload),
          payload,
        }),
        { encoding: "utf8", flag: "wx" },
      );

      return path;
    }

    await test("34 - Envelope and payload version mismatch rejected", async () => {
      const path = await writeFixture("mismatch.json", 2, 1, indexes);

      await assert.rejects(
        () => loadMigrationBackup(path),
        /backup format version mismatch/i,
      );
    });

    await test("35 - Legacy V1 equality filter remains readable", async () => {
      const legacyIndexes: MigrationIndexSnapshot[] = [
        {
          collection: "purchases",
          indexes: [
            {
              name: "legacy_partial_index",
              key: { purchaseNo: new BSON.Int32(1) },
              partialFilterExpression: { isActive: true },
            },
          ],
        },
      ];

      const path = await writeFixture(
        "legacy-partial.json",
        1,
        1,
        legacyIndexes,
      );
      const restored = await loadMigrationBackup(path);

      assert.equal(restored.payload.formatVersion, 1);
      assert.equal(
        serializeMigrationData(restored.payload.indexes),
        serializeMigrationData(legacyIndexes),
      );
    });

    await test("36 - Invalid encoded index filter rejected with valid checksum", async () => {
      const path = await writeFixture("invalid-codec.json", 2, 2, [
        {
          collection: "purchases",
          indexes: [
            {
              name: "invalid_codec_index",
              key: { purchaseNo: new BSON.Int32(1) },
              // This is raw metadata, not a codec-encoded expression.
              partialFilterExpression: { unencoded: true },
            },
          ],
        },
      ]);

      await assert.rejects(
        () => loadMigrationBackup(path),
        /encoded|codec|expression|invalid|unsafe/i,
      );
    });

    /* ====================================================================== */
    /* TEST SUMMARY                                                           */
    /* ====================================================================== */

    const totalTests = passed + failed;

    console.log("\n========== TEST SUMMARY ==========\n");

    console.table({
      totalTests,

      passed,

      failed,

      successRate: `${((passed / totalTests) * 100).toFixed(2)}%`,

      databaseConnections: 0,

      databaseModifications: 0,

      indexesCreated: 0,

      indexesDropped: 0,
    });

    if (failed > 0 || passed !== 36 || totalTests !== 36) {
      console.error("\nINDEX PRESERVATION TESTS FAILED");

      process.exitCode = 1;

      return;
    }

    console.log("\nALL INDEX PRESERVATION TESTS PASSED");
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });

    console.log("\nTemporary test backup files removed.");
  }
}

main().catch((error: unknown) => {
  console.error("\nINDEX TEST EXECUTION FAILED");

  console.error(error instanceof Error ? error.message : error);

  process.exitCode = 1;
});
