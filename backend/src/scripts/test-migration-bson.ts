import mongoose from "mongoose";

import assert from "node:assert/strict";

import {
  assertSafeMigrationBson,
  serializeSafeMigrationBson,
  deserializeSafeMigrationBson,
  cloneMigrationBson,
  areMigrationValuesEqual,
  buildExpectedMigrationDocument,
  buildRollbackChanges,
  validateMigrationPlanItem,
} from "../common/migration/index.js";

import type {
  MigrationDocument,
  MigrationPlanItem,
} from "../common/migration/index.js";

/* ========================================================================== */
/* CONFIGURATION                                                              */
/* ========================================================================== */

const BSON = mongoose.mongo.BSON;

let passed = 0;
let failed = 0;

const documentId = new mongoose.Types.ObjectId();

const businessId = new mongoose.Types.ObjectId();

/* ========================================================================== */
/* TEST RUNNER                                                                */
/* ========================================================================== */

function test(name: string, callback: () => void): void {
  try {
    callback();

    passed++;

    console.log(`[PASS] ${name}`);
  } catch (error) {
    failed++;

    console.error(`[FAIL] ${name}`);

    console.error(error instanceof Error ? error.message : error);
  }
}

function assertRejected(value: unknown): void {
  assert.throws(() => assertSafeMigrationBson(value), /Unsafe migration BSON/);

  assert.throws(() => serializeSafeMigrationBson(value));
}

function assertRoundTrip(value: unknown): void {
  const serialized = serializeSafeMigrationBson(value);

  const restored = deserializeSafeMigrationBson(serialized);

  assert.equal(serializeSafeMigrationBson(restored), serialized);
}

/* ========================================================================== */
/* SYNTHETIC DOCUMENT                                                         */
/* ========================================================================== */

function createDocument(): MigrationDocument {
  return {
    _id: documentId,

    purchaseNo: "TEST-PUR-001",

    grandTotal: new BSON.Double(1180),

    paidAmount: new BSON.Double(1000),

    dueAmount: new BSON.Double(180),

    createdAt: new Date("2026-01-01T10:00:00.000Z"),

    notes: null,

    items: [
      {
        quantity: new BSON.Int32(10),

        purchasePrice: new BSON.Double(100),
      },
    ],

    details: {
      remarks: "Original document",

      tags: ["purchase", "test"],
    },
  };
}

function createPlanItem(): MigrationPlanItem {
  return {
    collection: "purchases",

    documentId,

    identifier: "TEST-PUR-001",

    action: "UPDATE",

    previous: createDocument(),

    changes: {
      set: {
        businessId,
      },

      unset: [],
    },

    allowedFields: ["businessId"],

    missingFields: ["businessId"],

    reasons: ["Synthetic BSON safety test"],
  };
}

/* ========================================================================== */
/* MAIN TEST SUITE                                                            */
/* ========================================================================== */

function main(): void {
  console.log("\nONEHUB BSON SAFETY TESTS");

  console.log("MODE: SYNTHETIC DATA ONLY");

  console.log("DATABASE CONNECTION: NOT REQUIRED");

  /* ======================================================================== */
  /* VALID BSON VALUES                                                        */
  /* ======================================================================== */

  console.log("\n========== VALID BSON VALUES ==========\n");

  test("01 - Valid nested document accepted", () => {
    assertRoundTrip(createDocument());
  });

  test("02 - ObjectId preserved", () => {
    const restored = cloneMigrationBson(documentId);

    assert.ok(restored instanceof BSON.ObjectId);

    assert.equal(restored.toHexString(), documentId.toHexString());
  });

  test("03 - Date preserved", () => {
    const original = new Date("2026-01-01T10:00:00.000Z");

    const restored = cloneMigrationBson(original);

    assert.ok(restored instanceof Date);

    assert.equal(restored.getTime(), original.getTime());
  });

  test("04 - Int32 preserved", () => {
    const restored = cloneMigrationBson(new BSON.Int32(100));

    assert.ok(restored instanceof BSON.Int32);

    assert.equal(restored.value, 100);
  });

  test("05 - Integral Double preserved", () => {
    const restored = cloneMigrationBson(new BSON.Double(100));

    assert.ok(restored instanceof BSON.Double);

    assert.equal(restored.value, 100);
  });

  test("06 - Fractional Double preserved", () => {
    const restored = cloneMigrationBson(new BSON.Double(197.06));

    assert.ok(restored instanceof BSON.Double);

    assert.equal(restored.value, 197.06);
  });

  test("07 - Long precision preserved", () => {
    const original = BSON.Long.fromString("9007199254740993");

    const restored = cloneMigrationBson(original);

    assert.ok(restored instanceof BSON.Long);

    assert.equal(restored.toString(), original.toString());
  });

  test("08 - Decimal128 precision preserved", () => {
    const original = BSON.Decimal128.fromString("123456789.123456789");

    const restored = cloneMigrationBson(original);

    assert.ok(restored instanceof BSON.Decimal128);

    assert.equal(restored.toString(), original.toString());
  });

  test("09 - Null and boolean preserved", () => {
    assertRoundTrip({
      notes: null,
      isActive: true,
      isDeleted: false,
    });
  });

  test("10 - Valid multilingual Unicode accepted", () => {
    assertRoundTrip({
      english: "OneHub ERP",
      bengali: "বাংলা",
      hindi: "हिन्दी",
      emoji: "🚲",
    });
  });

  test("11 - Shared non-circular references accepted", () => {
    const shared = {
      name: "Synthetic",
    };

    assertRoundTrip({
      first: shared,
      second: shared,
    });
  });

  test("12 - Empty documents and arrays accepted", () => {
    assertRoundTrip({
      document: {},
      items: [],
    });
  });

  /* ======================================================================== */
  /* UNSAFE VALUES                                                            */
  /* ======================================================================== */

  console.log("\n========== UNSAFE BSON VALUES ==========\n");

  test("13 - Root undefined rejected", () => {
    assertRejected(undefined);
  });

  test("14 - Nested undefined rejected", () => {
    assertRejected({
      details: {
        value: undefined,
      },
    });
  });

  test("15 - Undefined array element rejected", () => {
    assertRejected([1, undefined, 3]);
  });

  test("16 - Sparse array rejected", () => {
    const values = new Array(3);

    values[0] = 1;
    values[2] = 3;

    assertRejected(values);
  });

  test("17 - Circular reference rejected", () => {
    const value: Record<string, unknown> = {};

    value.self = value;

    assertRejected(value);
  });

  test("18 - Nested circular reference rejected", () => {
    const first: Record<string, unknown> = {};

    const second = {
      parent: first,
    };

    first.child = second;

    assertRejected(first);
  });

  test("19 - NaN rejected", () => {
    assertRejected({
      value: NaN,
    });
  });

  test("20 - Positive Infinity rejected", () => {
    assertRejected(Infinity);
  });

  test("21 - Negative Infinity rejected", () => {
    assertRejected(-Infinity);
  });

  test("22 - Negative zero rejected", () => {
    assertRejected(-0);
  });

  test("23 - Unsafe JavaScript integer rejected", () => {
    assertRejected(Number.MAX_SAFE_INTEGER + 1);
  });

  test("24 - BigInt rejected", () => {
    assertRejected(BigInt("100"));
  });

  test("25 - Function rejected", () => {
    assertRejected({
      callback: () => true,
    });
  });

  test("26 - Symbol value rejected", () => {
    assertRejected(Symbol("test"));
  });

  test("27 - Symbol property rejected", () => {
    const value = {
      [Symbol("hidden")]: "secret",
    };

    assertRejected(value);
  });

  test("28 - Map rejected", () => {
    assertRejected(new Map([["key", "value"]]));
  });

  test("29 - Set rejected", () => {
    assertRejected(new Set([1, 2, 3]));
  });

  test("30 - Invalid Date rejected", () => {
    assertRejected(new Date(NaN));
  });

  test("31 - Non-finite BSON Double rejected", () => {
    assertRejected(new BSON.Double(Infinity));
  });

  test("32 - Non-finite Decimal128 rejected", () => {
    assertRejected(BSON.Decimal128.fromString("NaN"));
  });

  test("33 - Unsigned Long rejected", () => {
    assertRejected(BSON.Long.fromString("100", true));
  });

  test("34 - Reserved EJSON property rejected", () => {
    assertRejected({
      nested: {
        $numberLong: "100",
      },
    });
  });

  test("35 - Prototype property rejected", () => {
    const value = JSON.parse('{"__proto__":{"test":true}}');

    assertRejected(value);
  });

  test("36 - Constructor property rejected", () => {
    assertRejected({
      constructor: "unsafe",
    });
  });

  test("37 - Null character in property rejected", () => {
    assertRejected({
      ["invalid\0key"]: true,
    });
  });

  test("38 - Getter rejected without execution", () => {
    let executed = false;

    const value = {
      get amount() {
        executed = true;

        return 100;
      },
    };

    assertRejected(value);

    assert.equal(executed, false);
  });

  test("39 - Hidden property rejected", () => {
    const value = {};

    Object.defineProperty(value, "hidden", {
      value: 100,
      enumerable: false,
    });

    assertRejected(value);
  });

  test("40 - Extra array property rejected", () => {
    const value = [1, 2, 3];

    Object.assign(value, {
      extra: true,
    });

    assertRejected(value);
  });

  test("41 - Unsupported custom object rejected", () => {
    class CustomDocument {
      name = "Synthetic";
    }

    assertRejected(new CustomDocument());
  });

  test("42 - Unpaired high surrogate rejected", () => {
    assertRejected("\uD800");
  });

  test("43 - Unpaired low surrogate rejected", () => {
    assertRejected("\uDC00");
  });

  test("44 - Excessive nesting rejected", () => {
    let value: unknown = null;

    for (let index = 0; index < 105; index++) {
      value = {
        child: value,
      };
    }

    assertRejected(value);
  });

  /* ======================================================================== */
  /* DESERIALIZATION SAFETY                                                   */
  /* ======================================================================== */

  console.log("\n========== DESERIALIZATION SAFETY ==========\n");

  test("45 - Empty serialized value rejected", () => {
    assert.throws(() => deserializeSafeMigrationBson(""));
  });

  test("46 - Malformed JSON rejected", () => {
    assert.throws(() => deserializeSafeMigrationBson("{"));
  });

  test("47 - Non-canonical numeric JSON rejected", () => {
    assert.throws(() => deserializeSafeMigrationBson('{"amount":100}'));
  });

  test("48 - Duplicate JSON properties rejected", () => {
    assert.throws(() =>
      deserializeSafeMigrationBson('{"name":"first","name":"second"}'),
    );
  });

  /* ======================================================================== */
  /* INDEPENDENT CLONING                                                      */
  /* ======================================================================== */

  console.log("\n========== INDEPENDENT CLONING ==========\n");

  test("49 - Nested document clone is independent", () => {
    const original = {
      details: {
        name: "Original",
      },
    };

    const cloned = cloneMigrationBson(original) as typeof original;

    cloned.details.name = "Modified";

    assert.equal(original.details.name, "Original");

    assert.notEqual(cloned.details, original.details);
  });

  test("50 - Nested array clone is independent", () => {
    const original = {
      items: [
        {
          name: "Original",
        },
      ],
    };

    const cloned = cloneMigrationBson(original) as typeof original;

    cloned.items[0]!.name = "Modified";

    assert.equal(original.items[0]!.name, "Original");
  });

  test("51 - Date clone is independent", () => {
    const original = new Date("2026-01-01T10:00:00.000Z");

    const cloned = cloneMigrationBson(original) as Date;

    cloned.setUTCFullYear(2030);

    assert.equal(original.getUTCFullYear(), 2026);
  });

  test("52 - BSON Double clone is independent", () => {
    const original = new BSON.Double(1180);

    const cloned = cloneMigrationBson(original) as InstanceType<
      typeof BSON.Double
    >;

    cloned.value = 0;

    assert.equal(original.value, 1180);
  });

  test("53 - Expected document is independent", () => {
    const item = createPlanItem();

    const expected = buildExpectedMigrationDocument(item);

    const details = expected.details as {
      remarks: string;
    };

    details.remarks = "Modified";

    const original = item.previous.details as {
      remarks: string;
    };

    assert.equal(original.remarks, "Original document");
  });

  test("54 - Expected BSON value is independent", () => {
    const item = createPlanItem();

    const expected = buildExpectedMigrationDocument(item);

    const amount = expected.grandTotal as InstanceType<typeof BSON.Double>;

    amount.value = 0;

    assert.ok(
      areMigrationValuesEqual(item.previous.grandTotal, new BSON.Double(1180)),
    );
  });

  test("55 - Rollback value is independent", () => {
    const item = createPlanItem();

    item.allowedFields = ["details"];

    item.missingFields = [];

    item.changes.set = {
      details: {
        remarks: "Updated",
      },
    };

    const rollback = buildRollbackChanges(item);

    const details = rollback.set.details as {
      remarks: string;
    };

    details.remarks = "Modified rollback";

    const original = item.previous.details as {
      remarks: string;
    };

    assert.equal(original.remarks, "Original document");
  });

  /* ======================================================================== */
  /* MIGRATION INTEGRATION                                                    */
  /* ======================================================================== */

  console.log("\n========== MIGRATION INTEGRATION ==========\n");

  test("56 - Unsafe original document rejected", () => {
    const item = createPlanItem();

    item.previous.details = {
      nested: undefined,
    };

    const result = validateMigrationPlanItem(item);

    assert.equal(result.valid, false);

    assert.ok(
      result.issues.some((issue) => issue.code === "UNSAFE_ORIGINAL_BSON"),
    );
  });

  test("57 - Unsafe change value rejected", () => {
    const item = createPlanItem();

    item.changes.set.businessId = {
      nested: undefined,
    };

    const result = validateMigrationPlanItem(item);

    assert.equal(result.valid, false);

    assert.ok(
      result.issues.some((issue) => issue.code === "UNSAFE_CHANGE_BSON"),
    );
  });

  test("58 - Missing ownership rollback remains unset", () => {
    const item = createPlanItem();

    const rollback = buildRollbackChanges(item);

    assert.deepEqual(rollback.unset, ["businessId"]);

    assert.deepEqual(rollback.set, {});
  });

  test("59 - Null ownership rollback remains null", () => {
    const item = createPlanItem();

    item.previous.businessId = null;

    item.missingFields = [];

    const rollback = buildRollbackChanges(item);

    assert.equal(rollback.set.businessId, null);

    assert.deepEqual(rollback.unset, []);
  });

  test("60 - Valid ownership migration remains accepted", () => {
    const item = createPlanItem();

    const result = validateMigrationPlanItem(item);

    assert.equal(result.valid, true);

    const expected = buildExpectedMigrationDocument(item);

    assert.ok(areMigrationValuesEqual(expected.businessId, businessId));
  });

  /* ======================================================================== */
  /* TEST SUMMARY                                                             */
  /* ======================================================================== */

  const totalTests = passed + failed;

  console.log("\n========== TEST SUMMARY ==========\n");

  console.table({
    totalTests,

    passed,

    failed,

    successRate: `${((passed / totalTests) * 100).toFixed(2)}%`,

    databaseConnections: 0,

    databaseModifications: 0,
  });

  if (failed > 0 || passed !== 60 || totalTests !== 60) {
    console.error("\nBSON SAFETY TESTS FAILED");

    process.exitCode = 1;

    return;
  }

  console.log("\nALL BSON SAFETY TESTS PASSED");
}

main();
