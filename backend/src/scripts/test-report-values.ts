import assert from "node:assert/strict";
import {
  reportRange,
  reportDateRange,
  reportMonth,
  reportMoney,
  moneyCents,
  addCents,
  customerBalance,
  supplierBalance,
  saleFinancials,
  gstLine,
} from "../modules/reports/helpers/report-values.js";

const range = reportRange("2026-01-01", "2026-01-31");
assert.equal(range.from.toISOString(), "2025-12-31T18:30:00.000Z");
assert.equal(range.to.toISOString(), "2026-01-31T18:30:00.000Z");
assert.equal(reportMonth(range.from), "2026-01");
assert.equal(reportMonth(new Date(range.to.getTime() - 1)), "2026-01");
assert.equal(reportMonth(range.to), "2026-02");
assert.equal(reportDateRange(range), "1/1/2026 - 31/1/2026");
const same = reportRange("2026-02-28", "2026-02-28");
assert.equal(same.to.getTime() - same.from.getTime(), 86400000);
assert.ok(reportRange("2024-02-29", "2024-02-29"));
assert.throws(() => reportRange("2026-02-29", "2026-03-01"));
assert.throws(() => reportRange("2026-04-31", "2026-05-01"));
assert.throws(() => reportRange("2026-01-02", "2026-01-01"));
assert.throws(() => reportRange(["2026-01-01"], undefined));
assert.throws(() => reportRange("2026-01-01T25:00:00Z", undefined));
assert.throws(() => reportRange("2026-01-01T12:00:00", undefined));
const exact = reportRange("2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z");
assert.equal(exact.to.getTime() - exact.from.getTime(), 1);
assert.equal(reportMoney(197.0600000000004), 197.06);
assert.equal(addCents(moneyCents(1.1), moneyCents(0.2)), 130);
assert.throws(() => moneyCents(Infinity));
assert.equal(customerBalance(50), 50);
assert.equal(customerBalance(0), 0);
assert.equal(supplierBalance(5000, 34515, 39515), 0);
assert.equal(supplierBalance(0, 197.06, 197.0600000000004), 0);
assert.equal(supplierBalance(100, 50, 110), 40);
assert.deepEqual(
  saleFinancials({
    grandTotal: 118,
    taxAmount: 18,
    items: [{ quantity: 2, purchasePrice: 30 }],
  }),
  { billed: 11800, tax: 1800, netSales: 10000, cost: 6000, grossProfit: 4000 },
);
assert.equal(
  saleFinancials({
    grandTotal: 90,
    taxAmount: 0,
    items: [{ quantity: 1, purchasePrice: 100 }],
  }).grossProfit,
  -1000,
);
assert.throws(() =>
  saleFinancials({ grandTotal: 100, taxAmount: 0, items: [] }),
);
assert.deepEqual(
  gstLine({ quantity: 2, sellingPrice: 60, discount: 20, tax: 18 }),
  {
    rate: 18,
    taxableAmount: 10000,
    gstAmount: 1800,
  },
);
assert.equal(
  gstLine({ quantity: 1, sellingPrice: 10, discount: 2, tax: 0 }).gstAmount,
  0,
);
assert.throws(() =>
  gstLine({ quantity: 1, sellingPrice: 10, discount: 11, tax: 18 }),
);
console.log("ALL REPORT VALUE TESTS PASSED — NO DATABASE CONNECTION");
