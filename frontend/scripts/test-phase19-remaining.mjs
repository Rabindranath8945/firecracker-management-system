import assert from "node:assert/strict";
import {
  validateModule,
  prepareModule,
  requiredSnapshots,
  minor,
  isModuleWrite,
} from "../libs/offline/v2/module-contract.ts";
const ids = {
  p: "a".repeat(24),
  c: "b".repeat(24),
  s: "c".repeat(24),
  cat: "d".repeat(24),
  sub: "e".repeat(24),
  purchase: "1".repeat(24),
  sale: "2".repeat(24),
  foreign: "f".repeat(24),
};
const rev = "0".repeat(64);
const row = (entity, serverId, fields) => ({
  entity,
  serverId,
  revision: rev,
  fields: { isActive: true, ...fields },
});
const views = {
  PRODUCT: [
    row("PRODUCT", ids.p, {
      name: "Fixture",
      barcode: "barcode",
      unit: "PCS",
      category: ids.cat,
      subCategory: ids.sub,
      sellingPrice: 10,
      purchasePrice: 5,
      stock: 10,
      isDeleted: false,
    }),
  ],
  CATEGORY: [row("CATEGORY", ids.cat, { name: "Test" })],
  SUB_CATEGORY: [
    row("SUB_CATEGORY", ids.sub, { name: "Test child", category: ids.cat }),
  ],
  CUSTOMER: [
    row("CUSTOMER", ids.c, {
      name: "Buyer",
      mobile: "1234567890",
      openingBalance: 40,
    }),
  ],
  SUPPLIER: [
    row("SUPPLIER", ids.s, {
      name: "Seller",
      mobile: "1234567891",
      currentDue: 40,
    }),
  ],
  SALE: [row("SALE", ids.sale, { customer: ids.c, grandTotal: 40 })],
  PURCHASE: [
    row("PURCHASE", ids.purchase, { supplier: ids.s, grandTotal: 40 }),
  ],
  CUSTOMER_PAYMENT: [],
  SUPPLIER_PAYMENT: [],
  EXPENSE: [],
  STOCK: [],
  SETTINGS: [],
};
const change = (entity, data, operation = "CREATE") => ({
  id: crypto.randomUUID(),
  entity,
  data,
  operation,
  createdAt: new Date().toISOString(),
});
const check = (entity, data, operation = "CREATE", ledger = [], v = views) =>
  validateModule(change(entity, data, operation), v, ledger);
const product = {
  name: "Other",
  unit: "PCS",
  purchasePrice: 5,
  sellingPrice: 10,
  category: ids.cat,
  subCategory: ids.sub,
  barcode: "new",
};
check("PRODUCT", product);
assert.throws(() => check("PRODUCT", { ...product, stock: 2 }), /Unsupported/);
assert.throws(
  () => check("PRODUCT", { ...product, productCode: "X" }),
  /Unsupported/,
);
assert.throws(
  () => check("PRODUCT", { ...product, barcode: "barcode" }),
  /Duplicate/,
);
assert.throws(
  () => check("PRODUCT", { ...product, name: "FIXTURE" }),
  /Duplicate/,
);
assert.throws(
  () => check("PRODUCT", { ...product, category: ids.foreign }),
  /unavailable/,
);
assert.throws(() => check("PRODUCT", { ...product, category: null }), /parent/);
const edit = prepareModule(
  "PRODUCT",
  "UPDATE",
  { name: "Edit" },
  views.PRODUCT[0],
);
check("PRODUCT", edit, "UPDATE");
assert.throws(
  () =>
    check("PRODUCT", { ...edit, expectedRevision: "1".repeat(64) }, "UPDATE"),
  /Stale/,
);
assert.throws(
  () =>
    check(
      "PRODUCT",
      prepareModule("PRODUCT", "DELETE", {}, views.PRODUCT[0]),
      "DELETE",
    ),
  /zero stock/,
);
assert.throws(
  () =>
    check("PRODUCT", edit, "UPDATE", [
      {
        change: change("PRODUCT", edit, "UPDATE"),
        state: "DRAFT",
        receipt: null,
      },
    ]),
  /Existing draft/,
);
assert.throws(
  () =>
    check("PRODUCT", product, "CREATE", [
      { change: change("PRODUCT", product), state: "DRAFT", receipt: null },
    ]),
  /Matching pending/,
);
check("CUSTOMER", { name: "New Customer", mobile: "1234567892" });
check("SUPPLIER", { name: "New Supplier", mobile: "1234567893" });
assert.throws(
  () => check("CUSTOMER", { name: "New", mobile: "1234567890" }),
  /Duplicate/,
);
assert.throws(
  () => check("SUPPLIER", { name: "New", mobile: "1234567891" }),
  /Duplicate/,
);
assert.throws(
  () =>
    check("CUSTOMER", { name: "New", mobile: "1234567892", openingBalance: 4 }),
  /Unsupported/,
);
assert.throws(
  () => check("SUPPLIER", { name: "New", mobile: "1234567893", currentDue: 4 }),
  /Unsupported/,
);
const total = { subtotal: 20, taxAmount: 0, discount: 0, grandTotal: 20 };
const sale = {
  customer: ids.c,
  items: [{ product: ids.p, quantity: 2, price: 10 }],
  paymentMethod: "CASH",
  discount: 0,
  paidAmount: 20,
  expected: total,
};
const purchase = {
  supplier: ids.s,
  purchaseDate: "2026-12-26",
  items: [
    {
      product: ids.p,
      quantity: 4,
      purchasePrice: 5,
      sellingPrice: 10,
      discount: 0,
    },
  ],
  transportCharge: 0,
  paidAmount: 20,
  paymentMethod: "CASH",
  expected: total,
};
check("SALE", sale);
check("PURCHASE", purchase);
assert.throws(
  () =>
    check("SALE", {
      ...sale,
      items: [{ product: ids.p, quantity: 11, price: 10 }],
    }),
  /cached stock/,
);
assert.throws(
  () =>
    check("SALE", {
      ...sale,
      items: [{ product: ids.p, quantity: 2, price: 11 }],
    }),
  /Price/,
);
assert.throws(() => check("SALE", { ...sale, paidAmount: 21 }), /exceeds/);
assert.throws(
  () => check("SALE", { ...sale, customer: undefined }),
  /Invalid|Select/,
);
assert.throws(
  () => check("SALE", { ...sale, items: [...sale.items, ...sale.items] }),
  /one line/,
);
assert.throws(
  () =>
    check("SALE", sale, "CREATE", [
      {
        change: change("SALE", {
          ...sale,
          items: [{ product: ids.p, quantity: 9, price: 10 }],
        }),
        state: "ATTEMPTED",
        receipt: null,
      },
    ]),
  /Outstanding/,
);
assert.throws(
  () => check("PURCHASE", { ...purchase, purchaseDate: "2026-02-30" }),
  /Invalid Purchase date/,
);
assert.throws(
  () => check("PURCHASE", { ...purchase, supplier: ids.foreign }),
  /unavailable/,
);
const cp = {
  customerId: ids.c,
  amount: 10,
  paymentMethod: "CASH",
  referenceSale: ids.sale,
};
const sp = {
  supplier: ids.s,
  amount: 10,
  paymentMethod: "CASH",
  paymentType: "CURRENT_PURCHASE",
  referencePurchase: ids.purchase,
  paymentDate: "2026-12-26",
};
check("CUSTOMER_PAYMENT", cp);
check("SUPPLIER_PAYMENT", sp);
assert.throws(
  () =>
    check("CUSTOMER_PAYMENT", cp, "CREATE", [], {
      ...views,
      SALE: [row("SALE", ids.sale, { customer: ids.foreign })],
    }),
  /another customer/,
);
assert.throws(
  () =>
    check("SUPPLIER_PAYMENT", sp, "CREATE", [], {
      ...views,
      PURCHASE: [row("PURCHASE", ids.purchase, { supplier: ids.foreign })],
    }),
  /another supplier/,
);
assert.throws(
  () =>
    check("SUPPLIER_PAYMENT", {
      ...sp,
      paymentType: "CURRENT_PURCHASE",
      referencePurchase: undefined,
    }),
  /Invalid|Select/,
);
assert.throws(
  () => check("CUSTOMER_PAYMENT", { ...cp, amount: 1.001 }),
  /two decimal/,
);
assert.throws(
  () =>
    check("CUSTOMER_PAYMENT", cp, "CREATE", [
      { change: change("CUSTOMER_PAYMENT", cp), state: "DRAFT", receipt: null },
    ]),
  /Identical/,
);
const expense = {
  title: "Fixture expense",
  category: "Rent",
  amount: 20,
  paymentMethod: "CASH",
  expenseDate: "2026-12-26",
};
check("EXPENSE", expense);
assert.throws(
  () => check("EXPENSE", { ...expense, expenseNo: "X" }),
  /Unsupported/,
);
assert.throws(() => check("EXPENSE", expense, "UPDATE"), /immutable/);
assert.throws(
  () => check("SALE", sale, "CREATE", [], { ...views, SALE: undefined }),
  /Download/,
);
assert.equal(isModuleWrite("STOCK"), false);
assert.equal(isModuleWrite("SETTINGS"), false);
assert.deepEqual(requiredSnapshots("SALE"), ["SALE", "CUSTOMER", "PRODUCT"]);
assert.equal(minor(90.5), 9050);
assert.equal(views.PRODUCT[0].fields.stock, 10);
assert.equal(views.CUSTOMER[0].fields.openingBalance, 40);
console.log(
  "ALL PHASE 19.2–19.14 MODULE DRAFT PREFLIGHT ASSERTIONS PASSED — NO DATABASE CONNECTION",
);
