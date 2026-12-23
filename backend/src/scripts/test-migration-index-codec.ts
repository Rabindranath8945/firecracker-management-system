import assert from "node:assert/strict";
import mongoose from "mongoose";

import {
  assertSafeMigrationBson,
  serializeMigrationIndexExpression,
  deserializeMigrationIndexExpression,
} from "../common/migration/index.js";

const BSON = mongoose.mongo.BSON;

let passed = 0;
let failed = 0;

function test(name: string, callback: () => void): void {
  try {
    callback();
    passed++;
    console.log(`[PASS] ${name}`);
  } catch (error) {
    failed++;
    console.error(`[FAIL] ${name}`);
    console.error(error);
  }
}

function roundTrip(expression: unknown) {
  const serialized = serializeMigrationIndexExpression(expression);

  const restored = deserializeMigrationIndexExpression(serialized);

  assert.equal(serializeMigrationIndexExpression(restored), serialized);

  return restored;
}

console.log("\nONEHUB INDEX CODEC SMOKE TESTS\n");

test("01 - Exists operator preserved", () => {
  const restored = roundTrip({
    purchaseNo: { $exists: true },
  });

  assert.equal((restored.purchaseNo as Record<string, unknown>).$exists, true);
});

test("02 - Comparison operators preserved", () => {
  const restored = roundTrip({
    quantity: {
      $gte: new BSON.Int32(1),
      $lte: new BSON.Int32(100),
    },
  });

  const quantity = restored.quantity as Record<string, unknown>;

  assert.ok(quantity.$gte instanceof BSON.Int32);
  assert.equal(quantity.$gte.value, 1);

  assert.ok(quantity.$lte instanceof BSON.Int32);
  assert.equal(quantity.$lte.value, 100);
});

test("03 - Logical operators preserved", () => {
  const restored = roundTrip({
    $and: [
      { isActive: true },
      {
        $or: [{ status: "ACTIVE" }, { status: "PENDING" }],
      },
    ],
  });

  assert.ok(Array.isArray(restored.$and));
  assert.equal(restored.$and.length, 2);
});

test("04 - BSON type operator preserved", () => {
  const restored = roundTrip({
    purchaseNo: { $type: "string" },
  });

  assert.equal(
    (restored.purchaseNo as Record<string, unknown>).$type,
    "string",
  );
});

test("05 - ObjectId preserved", () => {
  const businessId = new mongoose.Types.ObjectId();

  const restored = roundTrip({
    businessId: { $eq: businessId },
  });

  const filter = restored.businessId as Record<string, unknown>;

  assert.ok(filter.$eq instanceof BSON.ObjectId);
  assert.ok(filter.$eq.equals(businessId));
});

test("06 - Nested field path preserved", () => {
  const restored = roundTrip({
    "items.productId": { $exists: true },
  });

  assert.ok(Object.hasOwn(restored, "items.productId"));
});

test("07 - Encoded-looking field name preserved", () => {
  const restored = roundTrip({
    k_24657869737473: true,
  });

  assert.equal(restored.k_24657869737473, true);
});

test("08 - Unsupported where operator rejected", () => {
  assert.throws(() =>
    serializeMigrationIndexExpression({
      $where: "return true",
    }),
  );
});

test("09 - Unsupported expr operator rejected", () => {
  assert.throws(() =>
    serializeMigrationIndexExpression({
      $expr: { $eq: [1, 1] },
    }),
  );
});

test("10 - Prototype property rejected", () => {
  const expression = JSON.parse('{"__proto__":{"polluted":true}}');

  assert.throws(() => serializeMigrationIndexExpression(expression));
});

test("11 - Undefined value rejected", () => {
  assert.throws(() =>
    serializeMigrationIndexExpression({
      purchaseNo: undefined,
    }),
  );
});

test("12 - Circular expression rejected", () => {
  const expression: Record<string, unknown> = {};

  expression.self = expression;

  assert.throws(() => serializeMigrationIndexExpression(expression));
});

test("13 - Getter rejected without execution", () => {
  let executed = false;

  const expression = Object.defineProperty({}, "purchaseNo", {
    enumerable: true,
    get() {
      executed = true;
      return "TEST";
    },
  });

  assert.throws(() => serializeMigrationIndexExpression(expression));

  assert.equal(executed, false);
});

test("14 - Global BSON operator protection unchanged", () => {
  assert.throws(
    () =>
      assertSafeMigrationBson({
        purchaseNo: { $exists: true },
      }),
    /unsafe migration BSON/i,
  );
});

test("15 - Invalid encoded expression rejected", () => {
  assert.throws(() =>
    deserializeMigrationIndexExpression('{"invalid_key":true}'),
  );
});

console.log("\n========== TEST SUMMARY ==========\n");

console.table({
  totalTests: passed + failed,
  passed,
  failed,
  successRate: `${((passed / (passed + failed)) * 100).toFixed(2)}%`,
  databaseConnections: 0,
  databaseModifications: 0,
});

if (failed > 0 || passed !== 15) {
  console.error("\nINDEX CODEC TESTS FAILED");
  process.exitCode = 1;
} else {
  console.log("\nALL INDEX CODEC TESTS PASSED");
}
