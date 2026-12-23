import mongoose from "mongoose";

import assert from "node:assert/strict";

import { randomUUID } from "node:crypto";

import {
  assertOwnershipMigrationPolicy,
  assertValidMigrationPlan,
  hasOwnField,
} from "../common/migration/index.js";

import type {
  MigrationDocument,
  MigrationPlan,
  MigrationPlanItem,
} from "../common/migration/index.js";

/* ========================================================================== */
/* TEST CONFIGURATION                                                         */
/* ========================================================================== */

const businessId = new mongoose.Types.ObjectId();

const ownerId = new mongoose.Types.ObjectId();

const otherBusinessId = new mongoose.Types.ObjectId();

let passed = 0;

let failed = 0;

/* ========================================================================== */
/* TEST RUNNER                                                                */
/* ========================================================================== */

function test(name: string, callback: () => void): void {
  try {
    callback();

    passed++;

    console.log(`[PASS] ${name}`);
  } catch (error: unknown) {
    failed++;

    console.error(`[FAIL] ${name}`);

    console.error(error instanceof Error ? error.message : String(error));
  }
}

/* ========================================================================== */
/* SYNTHETIC MIGRATION PLAN                                                   */
/* ========================================================================== */

function createPlan(
  collection = "purchases",

  previousFields: Record<string, unknown> = {},

  setFields: Record<string, unknown> = {
    businessId,
  },
): MigrationPlan {
  const previous: MigrationDocument = {
    _id: new mongoose.Types.ObjectId(),

    createdBy: ownerId,

    createdAt: new Date("2026-01-01T10:00:00.000Z"),

    updatedAt: new Date("2026-01-02T10:00:00.000Z"),

    grandTotal: 1180,

    paidAmount: 1000,

    dueAmount: 180,

    ...previousFields,
  };

  const allowedFields = Object.keys(setFields);

  const item: MigrationPlanItem = {
    collection,

    documentId: previous._id,

    identifier: "TEST-001",

    action: "UPDATE",

    previous,

    changes: {
      set: setFields,

      unset: [],
    },

    allowedFields,

    missingFields: allowedFields.filter(
      (field) => !hasOwnField(previous, field),
    ),

    reasons: ["Synthetic authorization test"],
  };

  return {
    version: 1,

    migrationId: randomUUID(),

    migrationName: "test-migration-policy",

    createdAt: new Date(),

    databaseName: "onehub_synthetic_policy_test",

    target: {
      businessId,

      businessName: "Synthetic Test Business",

      ownerId,
    },

    collections: [
      {
        collection,

        inspected: 1,

        pending: 1,

        alreadyMigrated: 0,

        skipped: 0,

        conflicts: 0,
      },
    ],

    records: [item],
  };
}

/* ========================================================================== */
/* ASSERTION HELPERS                                                          */
/* ========================================================================== */

function assertAccepted(plan: MigrationPlan): void {
  assert.doesNotThrow(() => {
    assertValidMigrationPlan(plan);

    assertOwnershipMigrationPolicy(plan);
  });
}

function assertRejected(plan: MigrationPlan, expectedError: RegExp): void {
  assert.throws(
    () => assertOwnershipMigrationPolicy(plan),

    expectedError,
  );
}

/* ========================================================================== */
/* POSITIVE AUTHORIZATION TESTS                                               */
/* ========================================================================== */

console.log("\nONEHUB MIGRATION POLICY TESTS");

console.log("MODE: SYNTHETIC DATA ONLY");

console.log("DATABASE CONNECTION: NOT REQUIRED");

console.log("\n========== AUTHORIZED OPERATIONS ==========\n");

test("01 - Supplier ownership assignment accepted", () => {
  assertAccepted(createPlan("suppliers"));
});

test("02 - Supplier payment ownership accepted", () => {
  assertAccepted(createPlan("supplierpayments"));
});

test("03 - Purchase ownership assignment accepted", () => {
  assertAccepted(createPlan("purchases"));
});

test("04 - Sale ownership assignment accepted", () => {
  assertAccepted(createPlan("sales"));
});

test("05 - Stock transaction ownership accepted", () => {
  assertAccepted(createPlan("stocktransactions"));
});

test("06 - Originally null ownership accepted", () => {
  assertAccepted(
    createPlan(
      "purchases",

      { businessId: null },
    ),
  );
});

test("07 - Purchase stock direction IN accepted", () => {
  assertAccepted(
    createPlan(
      "stocktransactions",

      { type: "PURCHASE" },

      {
        businessId,

        direction: "IN",
      },
    ),
  );
});

test("08 - Sale stock direction OUT accepted", () => {
  assertAccepted(
    createPlan(
      "stocktransactions",

      { type: "SALE" },

      {
        businessId,

        direction: "OUT",
      },
    ),
  );
});

test("09 - Missing direction on assigned stock accepted", () => {
  assertAccepted(
    createPlan(
      "stocktransactions",

      {
        type: "SALE",

        businessId,
      },

      {
        direction: "OUT",
      },
    ),
  );
});

/* ========================================================================== */
/* NEGATIVE AUTHORIZATION TESTS                                               */
/* ========================================================================== */

console.log("\n========== UNAUTHORIZED OPERATIONS ==========\n");

test("10 - Self-authorized financial modification rejected", () => {
  const plan = createPlan(
    "purchases",

    {},

    {
      businessId,

      grandTotal: 0,
    },
  );

  // Demonstrate that generic integrity validation
  // alone does not enforce the trusted policy.

  assert.doesNotThrow(() => assertValidMigrationPlan(plan));

  assertRejected(
    plan,

    /unauthorized declared field/i,
  );
});

test("11 - Supplier opening balance modification rejected", () => {
  assertRejected(
    createPlan(
      "suppliers",

      { openingBalance: 1000 },

      {
        businessId,

        openingBalance: 0,
      },
    ),

    /unauthorized declared field/i,
  );
});

test("12 - Existing ownership replacement rejected", () => {
  assertRejected(
    createPlan(
      "purchases",

      {
        businessId: otherBusinessId,
      },
    ),

    /existing business ownership/i,
  );
});

test("13 - Different target business rejected", () => {
  assertRejected(
    createPlan(
      "purchases",

      {},

      {
        businessId: otherBusinessId,
      },
    ),

    /approved target/i,
  );
});

test("14 - String businessId rejected", () => {
  assertRejected(
    createPlan(
      "purchases",

      {},

      {
        businessId: businessId.toHexString(),
      },
    ),

    /valid ObjectId/i,
  );
});

test("15 - Null target assignment rejected", () => {
  assertRejected(
    createPlan(
      "purchases",

      {},

      {
        businessId: null,
      },
    ),

    /valid ObjectId/i,
  );
});

test("16 - Purchase direction OUT rejected", () => {
  assertRejected(
    createPlan(
      "stocktransactions",

      { type: "PURCHASE" },

      {
        direction: "OUT",
      },
    ),

    /purchase direction must be IN/i,
  );
});

test("17 - Sale direction IN rejected", () => {
  assertRejected(
    createPlan(
      "stocktransactions",

      { type: "SALE" },

      {
        direction: "IN",
      },
    ),

    /sale direction must be OUT/i,
  );
});

test("18 - Existing direction replacement rejected", () => {
  assertRejected(
    createPlan(
      "stocktransactions",

      {
        type: "SALE",

        direction: "IN",
      },

      {
        direction: "OUT",
      },
    ),

    /existing stock direction/i,
  );
});

test("19 - Unsupported stock transaction type rejected", () => {
  assertRejected(
    createPlan(
      "stocktransactions",

      { type: "ADJUSTMENT" },

      {
        direction: "IN",
      },
    ),

    /unsupported stock transaction type/i,
  );
});

test("20 - Unauthorized collection rejected", () => {
  assertRejected(
    createPlan("products"),

    /unauthorized migration collection/i,
  );
});

test("21 - Unauthorized collection summary rejected", () => {
  const plan = createPlan();

  plan.collections.push({
    collection: "users",

    inspected: 0,

    pending: 0,

    alreadyMigrated: 0,

    skipped: 0,

    conflicts: 0,
  });

  assertRejected(
    plan,

    /unauthorized migration collection/i,
  );
});

test("22 - Field removal rejected", () => {
  const plan = createPlan(
    "purchases",

    { notes: "Historical record" },
  );

  plan.records[0]!.changes.unset = ["notes"];

  assertRejected(
    plan,

    /field removal is prohibited/i,
  );
});

test("23 - Unauthorized field omitted from allowlist rejected", () => {
  const plan = createPlan();

  plan.records[0]!.changes.set.grandTotal = 0;

  assertRejected(
    plan,

    /unauthorized update field/i,
  );
});

test("24 - Direction assignment outside stock rejected", () => {
  assertRejected(
    createPlan(
      "purchases",

      {},

      {
        direction: "IN",
      },
    ),

    /unauthorized declared field/i,
  );
});

test("25 - Prototype collection name rejected", () => {
  assertRejected(
    createPlan("constructor"),

    /unauthorized migration collection/i,
  );
});

/* ========================================================================== */
/* TEST SUMMARY                                                               */
/* ========================================================================== */

console.log("\n========== TEST SUMMARY ==========\n");

console.table({
  totalTests: passed + failed,

  passed,

  failed,

  successRate: `${((passed / (passed + failed)) * 100).toFixed(2)}%`,

  databaseConnections: 0,

  databaseModifications: 0,
});

if (failed > 0 || passed !== 25) {
  console.error("\nMIGRATION POLICY TESTS FAILED");

  process.exitCode = 1;
} else {
  console.log("\nALL MIGRATION POLICY TESTS PASSED");
}
