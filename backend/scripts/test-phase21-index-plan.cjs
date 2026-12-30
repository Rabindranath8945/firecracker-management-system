"use strict";
const assert = require("node:assert/strict");
const {
  verifyIndexPlan,
  assertFinal,
  RETIRE,
  REQUIRED,
  COUNTS,
} = require("./phase21-live-readiness.cjs");
const indexes = {};
for (const [name, fields] of Object.entries(REQUIRED)) {
  indexes[name] = fields.map((keys) => ({
    name: keys.map((k) => k + "_1").join("_"),
    key: Object.fromEntries(keys.map((k) => [k, 1])),
    unique: true,
    ...(name === "products" && keys.includes("barcode")
      ? { partialFilterExpression: { barcode: { $type: "string", $gt: "" } } }
      : {}),
  }));
}
for (const [name, retired] of Object.entries(RETIRE))
  for (const [id, key] of Object.entries(retired)) {
    indexes[name].push({
      name: id,
      key,
      unique: true,
      ...(name === "products" && id === "barcode_1" ? { sparse: true } : {}),
    });
  }
assert.equal(
  Object.values(RETIRE).reduce((n, r) => n + Object.keys(r).length, 0),
  8,
);
assert.equal(
  Object.values(COUNTS).reduce((a, b) => a + b, 0),
  225,
);
verifyIndexPlan(indexes, true);
assert.throws(() => assertFinal(indexes), /Legacy index still present/);
const bad = structuredClone(indexes);
bad.products.find((i) => i.name === "barcode_1").sparse = false;
assert.throws(() => verifyIndexPlan(bad, true), /Unexpected definition/);
const missing = structuredClone(indexes);
missing.sales = missing.sales.filter(
  (i) => i.name !== "businessId_1_invoiceNo_1",
);
assert.throws(() => verifyIndexPlan(missing, true), /Required business-scoped/);
const barcode = structuredClone(indexes);
barcode.products.find(
  (i) => i.name === "businessId_1_barcode_1",
).partialFilterExpression.barcode.$gt = "x";
assert.throws(() => verifyIndexPlan(barcode, true), /Required business-scoped/);
for (const [name, retire] of Object.entries(RETIRE))
  indexes[name] = indexes[name].filter((i) => !(i.name in retire));
assertFinal(indexes);
indexes.products.push({
  name: "unexpected",
  key: { productCode: 1 },
  unique: true,
});
assert.throws(() => assertFinal(indexes), /Another global unique/);
console.log(
  "PHASE 21 EXACT INDEX PLAN CONTRACT TESTS PASSED — NO DATABASE CONNECTION",
);
