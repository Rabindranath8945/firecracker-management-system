import assert from "node:assert/strict";
import {
  calculateExpected,
  validateExpected,
  draftSnapshots,
  pendingSummary,
  draftDocument,
  nextApproved,
  needsFreshStock,
} from "../libs/offline/v2/financial-draft.ts";
const row = (entity, serverId, fields) => ({
  entity,
  serverId,
  revision: "0".repeat(64),
  fields,
});
const p = "a".repeat(24),
  q = "b".repeat(24);
const views = {
  SETTINGS: [row("SETTINGS", "s", { tax: { enabled: true, defaultGST: 12 } })],
  PRODUCT: [
    row("PRODUCT", p, {
      isActive: true,
      isDeleted: false,
      sellingPrice: 10,
      purchasePrice: 5,
      tax: 18,
      stock: 20,
    }),
    row("PRODUCT", q, {
      isActive: true,
      isDeleted: false,
      sellingPrice: 1.01,
      purchasePrice: 0.99,
      tax: 0,
      stock: 20,
    }),
  ],
};
const sale = {
  items: [
    { product: p, quantity: 2, price: 10 },
    { product: q, quantity: 0.5, price: 1.01 },
  ],
  discount: 1,
  paidAmount: 5,
};
const totals = calculateExpected("SALE", sale, views);
assert.deepEqual(totals, {
  subtotal: 20.51,
  discount: 1,
  taxAmount: 3.66,
  grandTotal: 23.17,
});
const purchase = {
  items: [
    {
      product: p,
      quantity: 3,
      purchasePrice: 5,
      sellingPrice: 10,
      discount: 10,
    },
    {
      product: q,
      quantity: 2,
      purchasePrice: 0.99,
      sellingPrice: 1.01,
      discount: 0,
    },
  ],
  transportCharge: 2,
  paidAmount: 2,
};
const pt = calculateExpected("PURCHASE", purchase, views);
assert.deepEqual(pt, {
  subtotal: 16.98,
  discount: 1.5,
  taxAmount: 2.67,
  grandTotal: 20.15,
});
const noGST = {
  ...views,
  SETTINGS: [row("SETTINGS", "s", { tax: { enabled: false } })],
};
assert.deepEqual(calculateExpected("SALE", sale, noGST), {
  subtotal: 20.51,
  discount: 1,
  taxAmount: 0,
  grandTotal: 19.51,
});
assert.throws(
  () => calculateExpected("SALE", sale, { ...views, SETTINGS: [] }),
  /settings/i,
);
assert.throws(
  () =>
    calculateExpected("SALE", sale, {
      ...views,
      SETTINGS: [...views.SETTINGS, ...views.SETTINGS],
    }),
  /settings/i,
);
assert.throws(
  () =>
    calculateExpected(
      "SALE",
      { ...sale, items: [{ product: "foreign", quantity: 1, price: 10 }] },
      views,
    ),
  /unavailable/,
);
assert.throws(
  () =>
    calculateExpected(
      "SALE",
      { ...sale, items: [{ product: p, quantity: 1, price: 9 }] },
      views,
    ),
  /price/,
);
assert.throws(
  () =>
    calculateExpected(
      "SALE",
      { ...sale, items: [sale.items[0], sale.items[0]] },
      views,
    ),
  /unique/,
);
assert.throws(
  () => calculateExpected("SALE", { ...sale, discount: 100 }, views),
  /Discount/,
);
assert.throws(() =>
  calculateExpected(
    "PURCHASE",
    { ...purchase, items: [{ ...purchase.items[0], discount: 101 }] },
    views,
  ),
);
assert.throws(
  () =>
    calculateExpected(
      "PURCHASE",
      { ...purchase, items: [{ ...purchase.items[0], purchasePrice: 1.001 }] },
      views,
    ),
  /precision/,
);
const change = (entity, data) => ({
  entity,
  data,
  operation: "CREATE",
  createdAt: new Date().toISOString(),
  id: crypto.randomUUID(),
});
const c = change("SALE", { ...sale, expected: totals }),
  b = change("PURCHASE", { ...purchase, expected: pt });
validateExpected(c, views);
validateExpected(b, views);
assert.throws(
  () =>
    validateExpected(
      { ...c, data: { ...c.data, expected: { ...totals, grandTotal: 1 } } },
      views,
    ),
  /does not match/,
);
assert.deepEqual(draftSnapshots("SALE", ["SALE", "PRODUCT"]), [
  "SALE",
  "PRODUCT",
  "SETTINGS",
]);
assert.deepEqual(draftSnapshots("CUSTOMER", ["CUSTOMER"]), ["CUSTOMER"]);
const entry = (change, state) => ({
  change,
  state,
  reason: null,
  receipt: null,
});
const draft = entry(c, "DRAFT"),
  ready = entry(b, "READY"),
  uncertain = entry(c, "ATTEMPTED"),
  committed = entry(c, "COMMITTED"),
  blocked = entry(b, "BLOCKED");
const projection = pendingSummary([
  draft,
  ready,
  committed,
  blocked,
  entry(change("EXPENSE", { amount: 1.25 }), "DRAFT"),
]);
assert.equal(projection.stock[p], 2);
assert.equal(projection.stock[q], 0.5);
assert.equal(projection.sales, 2317);
assert.equal(projection.purchases, 2015);
assert.equal(projection.expenses, 125);
assert.equal(projection.blocked, 1);
assert.equal(pendingSummary([uncertain]).uncertain, 1);
assert.equal(nextApproved([draft, committed, blocked]), null);
assert.deepEqual(nextApproved([ready, uncertain]), {
  id: c.id,
  action: "RECOVER",
});
assert.deepEqual(nextApproved([draft, ready]), { id: b.id, action: "SUBMIT" });
const doc = draftDocument(draft);
assert.match(doc, /NOT A TAX INVOICE/);
assert.match(doc, /INR 23.17/);
assert.match(doc, /INR 18.17/);
assert.match(draftDocument(committed), /NOT A TAX INVOICE/);
assert.equal(
  draftDocument(entry(change("EXPENSE", { amount: 1 }), "DRAFT")),
  null,
);
assert.equal(
  needsFreshStock("2026-01-02T00:00:00.000Z", "2026-01-01T00:00:00.000Z"),
  false,
);
assert.equal(
  needsFreshStock("2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z"),
  true,
);
assert.equal(needsFreshStock("invalid", "2026-01-01T00:00:00.000Z"), true);
assert.equal(needsFreshStock("2026-01-01T00:00:00.000Z", null), false);
console.log(
  "ALL PHASE 19.15–19.19 FINANCIAL CALCULATION, PROVISIONAL DOCUMENT AND APPROVED QUEUE CONTRACT ASSERTIONS PASSED — NO DATABASE CONNECTION",
);
