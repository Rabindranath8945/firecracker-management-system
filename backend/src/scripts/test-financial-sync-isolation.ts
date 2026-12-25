// Local-only integration suite. No dotenv or configured URI is read.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { ApiError } from "../common/errors/ApiErrors.js";
import { serializeSafeMigrationBson } from "../common/migration/migration-bson.js";
import SyncService from "../modules/sync/services/sync.service.js";
import { readFinancialForSync } from "../modules/sync/services/financial-sync.service.js";
import { reconcileInventoryForSync } from "../modules/sync/services/inventory-reconciliation.service.js";
import {
  FINANCIAL_ENTITIES,
  financialFlag,
} from "../modules/sync/validator/financial-sync.validator.js";
import { SYNC_RECEIPT_COLLECTION } from "../modules/sync/repositories/sync-receipt.repository.js";
import Purchase from "../modules/purchase/models/purchase.model.js";
import Sale from "../modules/sales/models/sales.model.js";
import Customer from "../modules/customer/models/customer.model.js";
import Supplier from "../modules/supplier/models/supplier.model.js";
import Product from "../modules/product/models/product.model.js";
import Expense from "../modules/expense/models/expense.model.js";
import CustomerPayment from "../modules/customer/models/customer-payment.model.js";
import SupplierPayment from "../modules/supplier/models/supplier-payment.model.js";
import StockTransaction from "../modules/stock-transaction/models/stock-transaction.model.js";
import SupplierRepository from "../modules/supplier/repositories/supplier.repository.js";
import type {
  SyncChange,
  SyncResult,
} from "../modules/sync/types/sync.types.js";

const stages = ["4A", "4B", "4C", "4D", "4E", "4F", "4G"];
const requested = process.argv[2] ?? "4G";
const through = stages.indexOf(requested);
const dbName = "onehub_fsync_" + randomUUID().replace(/-/g, "");
const pattern = /^onehub_fsync_[a-f0-9]{32}$/;
const flags = FINANCIAL_ENTITIES.map(financialFlag);
const oldFlags = new Map(flags.map((flag) => [flag, process.env[flag]]));
let safeToDrop = false;
const oid = () => new Types.ObjectId();
const status = (n: number) => (error: unknown) =>
  error instanceof ApiError && error.statusCode === n;
function change(
  entity: SyncChange["entity"],
  data: Record<string, unknown>,
  operation: SyncChange["operation"] = "CREATE",
): SyncChange {
  return {
    id: randomUUID(),
    entity,
    operation,
    data,
    createdAt: new Date().toISOString(),
  };
}
function ack(result: SyncResult, expected = "APPLIED") {
  assert.equal(result.success, true, JSON.stringify(result.conflicts));
  assert.equal(result.syncedCount, 1);
  assert.equal(result.acknowledgements[0]?.status, expected);
  const record = result.acknowledgements[0]!;
  assert.match(record.serverId, /^[a-f0-9]{24}$/);
  assert.match(record.revision ?? "", /^[a-f0-9]{64}$/);
  return record;
}
function rejected(
  result: SyncResult,
  code?: SyncResult["conflicts"][number]["code"],
) {
  assert.equal(result.success, false);
  assert.equal(result.syncedCount, 0);
  assert.equal(result.acknowledgements.length, 0);
  if (code) assert.equal(result.conflicts[0]?.code, code);
}

async function main() {
  if (through < 0 || process.argv.length > 3)
    throw new Error("Use stage 4A through 4G.");
  await mongoose.connect(
    "mongodb://127.0.0.1:27018/" +
      dbName +
      "?replicaSet=onehubTestRS&directConnection=true",
    {
      autoIndex: false,
      autoCreate: false,
      serverSelectionTimeoutMS: 5000,
    },
  );
  const db = mongoose.connection.db;
  if (
    !db ||
    db.databaseName !== dbName ||
    !pattern.test(dbName) ||
    mongoose.connection.host !== "127.0.0.1" ||
    mongoose.connection.port !== 27018
  )
    throw new Error("Unsafe test database.");
  const hello = await db.admin().command({ hello: 1 });
  if (hello.setName !== "onehubTestRS" || !hello.isWritablePrimary)
    throw new Error("Expected local test replica set primary.");
  if ((await db.listCollections().toArray()).length)
    throw new Error("Test database must be empty.");
  safeToDrop = true;
  console.log("ONEHUB FINANCIAL SYNC TEST — LOCAL ONLY:", dbName, requested);

  const a = oid(),
    b = oid(),
    oa = oid(),
    ob = oid(),
    staff = oid();
  const sa = oid(),
    sb = oid(),
    ca = oid(),
    cb = oid(),
    pa = oid(),
    pb = oid();
  const wa = { businessId: String(a), ownerId: String(oa), userId: String(oa) };
  const wb = { businessId: String(b), ownerId: String(ob), userId: String(ob) };
  const ws = { ...wa, userId: String(staff) };
  const send = (
    workspace: typeof wa,
    item: SyncChange,
    businessId = workspace.businessId,
  ) => SyncService.sync(workspace, { businessId, changes: [item] });
  await db.collection("businesses").insertMany([
    { _id: a, businessId: "FS-A", owner: oa, status: "ACTIVE", isActive: true },
    { _id: b, businessId: "FS-B", owner: ob, status: "ACTIVE", isActive: true },
  ]);
  await db.collection("users").insertMany([
    {
      _id: oa,
      currentBusiness: a,
      role: "OWNER",
      status: "ACTIVE",
      isActive: true,
    },
    {
      _id: ob,
      currentBusiness: b,
      role: "OWNER",
      status: "ACTIVE",
      isActive: true,
    },
    {
      _id: staff,
      owner: oa,
      currentBusiness: a,
      role: "CUSTOM",
      permissions: [],
      status: "ACTIVE",
      isActive: true,
    },
  ]);
  for (const [code, owner] of [
    ["FS-A", oa],
    ["FS-B", ob],
  ] as const)
    await db.collection("settings").insertOne({
      users: { businessId: code },
      createdBy: owner,
      isActive: true,
      numbering: { purchase: "PUR", sale: "SAL", expense: "EXP" },
      invoice: { prefix: "SINV", nextNumber: 1 },
      tax: { enabled: false, defaultGST: 0 },
    });
  await db.createCollection(SYNC_RECEIPT_COLLECTION);
  const receipts = db.collection(SYNC_RECEIPT_COLLECTION);
  // All schema/index provisioning is restricted to this verified local DB.
  await Purchase.createCollection();
  await Purchase.createIndexes();
  await Sale.createCollection();
  await Sale.createIndexes();
  await Customer.createCollection();
  await Customer.createIndexes();
  await Supplier.createCollection();
  await Supplier.createIndexes();
  await Product.createCollection();
  await Product.createIndexes();
  await Expense.createCollection();
  await Expense.createIndexes();
  await CustomerPayment.createCollection();
  await CustomerPayment.createIndexes();
  await SupplierPayment.createCollection();
  await SupplierPayment.createIndexes();
  await StockTransaction.createCollection();
  await StockTransaction.createIndexes();
  await Supplier.collection.insertMany([
    {
      _id: sa,
      businessId: a,
      supplierCode: "SUP-1",
      name: "A Supplier",
      mobile: "9000000001",
      openingBalance: 20,
      isActive: true,
      createdBy: oa,
    },
    {
      _id: sb,
      businessId: b,
      supplierCode: "SUP-1",
      name: "B Supplier",
      mobile: "9000000001",
      openingBalance: 100,
      isActive: true,
      createdBy: ob,
    },
  ]);
  await Customer.collection.insertMany([
    {
      _id: ca,
      businessId: a,
      customerCode: "CUS-1",
      name: "A Customer",
      mobile: "9000000001",
      openingBalance: 40,
      creditLimit: 1000,
      isActive: true,
      createdBy: oa,
    },
    {
      _id: cb,
      businessId: b,
      customerCode: "CUS-1",
      name: "B Customer",
      mobile: "9000000001",
      openingBalance: 200,
      creditLimit: 1000,
      isActive: true,
      createdBy: ob,
    },
  ]);
  const product = (
    id: Types.ObjectId,
    biz: Types.ObjectId,
    owner: Types.ObjectId,
    stock: number,
  ) => ({
    _id: id,
    businessId: biz,
    productCode: "PRD-1",
    name: "Test product",
    unit: "PCS",
    purchasePrice: 10,
    sellingPrice: 15,
    stock,
    minimumStock: 0,
    tax: 0,
    isDeleted: false,
    isActive: true,
    createdBy: owner,
  });
  await Product.collection.insertMany([
    product(pa, a, oa, 5),
    product(pb, b, ob, 900),
  ]);
  const stock = async (id = pa) =>
    (await Product.findById(id).lean().orFail()).stock;
  const due = async () =>
    (await SupplierRepository.getBalance(String(sa), String(a))).currentDue;
  const receivable = async () =>
    (await Customer.findById(ca).lean().orFail()).openingBalance;
  const state = async () => {
    const result: Record<string, unknown> = {};
    for (const name of [
      "products",
      "suppliers",
      "customers",
      "purchases",
      "sales",
      "supplierpayments",
      "customerpayments",
      "expenses",
      "stocktransactions",
      "settings",
      SYNC_RECEIPT_COLLECTION,
    ])
      result[name] = await db
        .collection(name)
        .find({}, { promoteValues: false })
        .sort({ _id: 1 })
        .toArray();
    return serializeSafeMigrationBson(result);
  };
  const baseB = async () => {
    const result: Record<string, unknown> = {};
    for (const name of [
      "products",
      "suppliers",
      "customers",
      "purchases",
      "sales",
      "supplierpayments",
      "customerpayments",
      "expenses",
      "stocktransactions",
    ])
      result[name] = await db
        .collection(name)
        .find({ businessId: b }, { promoteValues: false })
        .sort({ _id: 1 })
        .toArray();
    return serializeSafeMigrationBson(result);
  };
  const originalB = await baseB();
  const unchanged = async (
    f: () => Promise<SyncResult>,
    code?: SyncResult["conflicts"][number]["code"],
  ) => {
    const before = await state();
    rejected(await f(), code);
    assert.equal(
      await state(),
      before,
      "Rejected transaction changed database state",
    );
  };
  const rollBack = async (item: SyncChange) => {
    await db.command({
      collMod: SYNC_RECEIPT_COLLECTION,
      validator: { $jsonSchema: { required: ["testOnlyField"] } },
    });
    try {
      await unchanged(() => send(wa, item), "RETRY_REQUIRED");
    } finally {
      await db.command({ collMod: SYNC_RECEIPT_COLLECTION, validator: {} });
    }
  };
  for (const flag of flags) delete process.env[flag];

  // 4A PURCHASE: same workflow as online; stock, payable, receipt atomic.
  const purchaseData = {
    supplier: String(sa),
    purchaseDate: "2026-12-01",
    items: [
      {
        product: String(pa),
        quantity: 2,
        purchasePrice: 10,
        sellingPrice: 15,
        discount: 0,
      },
    ],
    transportCharge: 0,
    paidAmount: 5,
    paymentMethod: "CASH",
    expected: { subtotal: 20, taxAmount: 0, discount: 0, grandTotal: 20 },
  };
  const purchase = change("PURCHASE", purchaseData);
  await unchanged(() => send(wa, purchase), "PENDING_IMPLEMENTATION");
  process.env.ONEHUB_SYNC_PURCHASE_ENABLED = "true";
  await unchanged(() => send(ws, purchase), "PERMISSION_DENIED");
  await assert.rejects(send(wa, purchase, String(b)), status(403));
  await unchanged(() =>
    send(wa, change("PURCHASE", { ...purchaseData, supplier: String(sb) })),
  );
  await unchanged(() =>
    send(
      wa,
      change("PURCHASE", {
        ...purchaseData,
        items: [{ ...purchaseData.items[0], product: String(pb) }],
      }),
    ),
  );
  await unchanged(
    () =>
      send(
        wa,
        change("PURCHASE", {
          ...purchaseData,
          expected: { ...purchaseData.expected, grandTotal: 21 },
        }),
      ),
    "CONFLICT",
  );
  await unchanged(
    () => send(wa, change("PURCHASE", { ...purchaseData, paidAmount: 5.001 })),
    "VALIDATION_FAILED",
  );
  await unchanged(
    () =>
      send(wa, change("PURCHASE", { ...purchaseData, purchaseNo: "CLIENT-1" })),
    "VALIDATION_FAILED",
  );
  await unchanged(
    () =>
      send(
        wa,
        change("PURCHASE", { ...purchaseData, purchaseDate: "2026-02-30" }),
      ),
    "VALIDATION_FAILED",
  );
  await unchanged(
    () => send(wa, change("PURCHASE", { ...purchaseData, paidAmount: 21 })),
    "CONFLICT",
  );
  await rollBack(purchase);
  const pur = ack(await send(wa, purchase));
  assert.equal(
    ack(await send(wa, purchase), "REPLAYED").serverId,
    pur.serverId,
  );
  await unchanged(
    () =>
      send(wa, { ...purchase, data: { ...purchaseData, notes: "changed" } }),
    "IDEMPOTENCY_CONFLICT",
  );
  await unchanged(
    () => send(wa, change("PURCHASE", { serverId: pur.serverId }, "DELETE")),
    "PENDING_IMPLEMENTATION",
  );
  assert.equal(await stock(), 7);
  assert.equal(await due(), 35);
  assert.equal(await Purchase.countDocuments({ businessId: a }), 1);
  assert.equal(
    await StockTransaction.countDocuments({
      businessId: a,
      referenceId: pur.serverId,
    }),
    1,
  );
  const purRead = await readFinancialForSync(
    wa,
    wa.businessId,
    "PURCHASE",
    pur.serverId,
  );
  assert.equal(purRead.revision, pur.revision);
  assert.equal(purRead.fields.dueAmount, 15);
  await assert.rejects(
    readFinancialForSync(wb, wb.businessId, "PURCHASE", pur.serverId),
    status(409),
  );
  await assert.rejects(
    readFinancialForSync(ws, ws.businessId, "PURCHASE", pur.serverId),
    status(403),
  );
  assert.equal(await baseB(), originalB);
  console.log("4A PURCHASE SYNC ASSERTIONS PASSED");
  if (through === 0) return;

  // 4B SUPPLIER PAYMENT: linked purchase due vs contextual previous payment.
  process.env.ONEHUB_SYNC_SUPPLIER_PAYMENT_ENABLED = "true";
  const supData = {
    supplier: String(sa),
    amount: 10,
    paymentMethod: "CASH",
    paymentType: "CURRENT_PURCHASE",
    paymentDate: "2026-12-01",
    referencePurchase: pur.serverId,
  };
  const sup = change("SUPPLIER_PAYMENT", supData);
  await unchanged(() => send(ws, sup), "PERMISSION_DENIED");
  await unchanged(() =>
    send(wa, change("SUPPLIER_PAYMENT", { ...supData, supplier: String(sb) })),
  );
  await unchanged(() =>
    send(wa, change("SUPPLIER_PAYMENT", { ...supData, amount: 16 })),
  );
  await unchanged(() =>
    send(
      wa,
      change("SUPPLIER_PAYMENT", { ...supData, paymentMethod: "CREDIT" }),
    ),
  );
  await rollBack(sup);
  const sp = ack(await send(wa, sup));
  assert.equal(ack(await send(wa, sup), "REPLAYED").serverId, sp.serverId);
  assert.equal(await due(), 25);
  assert.equal(
    (await Purchase.findById(pur.serverId).lean().orFail()).dueAmount,
    5,
  );
  const prev = change("SUPPLIER_PAYMENT", {
    ...supData,
    paymentType: "PREVIOUS_DUE",
    amount: 8,
  });
  ack(await send(wa, prev));
  assert.equal(await due(), 17);
  assert.equal(
    (await Purchase.findById(pur.serverId).lean().orFail()).dueAmount,
    5,
  );
  assert.equal(await SupplierPayment.countDocuments({ businessId: a }), 2);
  assert.equal(await stock(), 7);
  assert.equal(await baseB(), originalB);
  console.log("4B SUPPLIER PAYMENT SYNC ASSERTIONS PASSED");
  if (through === 1) return;

  // 4C SALE: authoritative pricing, event date, stock, receivable and invoice sequence.
  process.env.ONEHUB_SYNC_SALE_ENABLED = "true";
  const saleData = {
    customer: String(ca),
    items: [{ product: String(pa), quantity: 2, price: 15 }],
    paymentMethod: "CREDIT",
    discount: 0,
    paidAmount: 0,
    expected: { subtotal: 30, taxAmount: 0, discount: 0, grandTotal: 30 },
  };
  const sale = {
    ...change("SALE", saleData),
    createdAt: "2026-12-01T12:00:00.000Z",
  };
  await unchanged(() => send(ws, sale), "PERMISSION_DENIED");
  await unchanged(() =>
    send(wa, change("SALE", { ...saleData, customer: String(cb) })),
  );
  await unchanged(() =>
    send(
      wa,
      change("SALE", {
        ...saleData,
        items: [{ product: String(pb), quantity: 2, price: 15 }],
      }),
    ),
  );
  await unchanged(
    () =>
      send(
        wa,
        change("SALE", {
          ...saleData,
          items: [{ product: String(pa), quantity: 2, price: 14 }],
        }),
      ),
    "CONFLICT",
  );
  await unchanged(
    () =>
      send(
        wa,
        change("SALE", {
          ...saleData,
          expected: { ...saleData.expected, grandTotal: 31 },
        }),
      ),
    "CONFLICT",
  );
  await unchanged(() =>
    send(
      wa,
      change("SALE", {
        ...saleData,
        items: [{ product: String(pa), quantity: 99, price: 15 }],
      }),
    ),
  );
  await unchanged(() =>
    send(wa, change("SALE", { ...saleData, customer: "" })),
  );
  await rollBack(sale);
  const sl = ack(await send(wa, sale));
  assert.equal(ack(await send(wa, sale), "REPLAYED").serverId, sl.serverId);
  assert.equal(await stock(), 5);
  assert.equal(await receivable(), 70);
  const saleRow = await Sale.findById(sl.serverId).lean().orFail();
  assert.equal(saleRow.saleDate.toISOString(), sale.createdAt);
  assert.equal(saleRow.invoiceNo, "SINV-1");
  assert.equal(
    await StockTransaction.countDocuments({
      businessId: a,
      referenceId: sl.serverId,
    }),
    1,
  );
  assert.equal(await baseB(), originalB);
  console.log("4C SALE SYNC ASSERTIONS PASSED");
  if (through === 2) return;

  // 4D CUSTOMER PAYMENT: account-level collection does not change invoice due.
  process.env.ONEHUB_SYNC_CUSTOMER_PAYMENT_ENABLED = "true";
  const cusData = {
    customerId: String(ca),
    amount: 20,
    paymentMethod: "UPI",
    referenceSale: sl.serverId,
    referenceInvoice: saleRow.invoiceNo,
  };
  const cus = {
    ...change("CUSTOMER_PAYMENT", cusData),
    createdAt: "2026-12-02T12:00:00.000Z",
  };
  await unchanged(() => send(ws, cus), "PERMISSION_DENIED");
  await unchanged(() =>
    send(
      wa,
      change("CUSTOMER_PAYMENT", { ...cusData, customerId: String(cb) }),
    ),
  );
  await unchanged(() =>
    send(
      wa,
      change("CUSTOMER_PAYMENT", { ...cusData, referenceSale: String(oid()) }),
    ),
  );
  await unchanged(() =>
    send(wa, change("CUSTOMER_PAYMENT", { ...cusData, amount: 71 })),
  );
  await unchanged(
    () => send(wa, change("CUSTOMER_PAYMENT", { ...cusData, amount: 0 })),
    "VALIDATION_FAILED",
  );
  await rollBack(cus);
  const cp = ack(await send(wa, cus));
  assert.equal(ack(await send(wa, cus), "REPLAYED").serverId, cp.serverId);
  assert.equal(await receivable(), 50);
  assert.equal(
    (await Sale.findById(sl.serverId).lean().orFail()).dueAmount,
    30,
  );
  assert.equal(
    (
      await CustomerPayment.findById(cp.serverId).lean().orFail()
    ).createdAt?.toISOString(),
    cus.createdAt,
  );
  assert.equal(await baseB(), originalB);
  console.log("4D CUSTOMER PAYMENT SYNC ASSERTIONS PASSED");
  if (through === 3) return;

  // 4E EXPENSE: server numbering and idempotency.
  process.env.ONEHUB_SYNC_EXPENSE_ENABLED = "true";
  const expenseData = {
    title: "Local fixture",
    category: "Rent",
    amount: 50,
    paymentMethod: "CASH",
    expenseDate: "2026-12-01",
  };
  const exp = change("EXPENSE", expenseData);
  await unchanged(() => send(ws, exp), "PERMISSION_DENIED");
  await unchanged(
    () => send(wa, change("EXPENSE", { ...expenseData, amount: 50.001 })),
    "VALIDATION_FAILED",
  );
  await unchanged(
    () => send(wa, change("EXPENSE", { ...expenseData, expenseNo: "FAKE" })),
    "VALIDATION_FAILED",
  );
  await unchanged(
    () => send(wa, change("EXPENSE", { ...expenseData, isActive: false })),
    "VALIDATION_FAILED",
  );
  await rollBack(exp);
  const ex = ack(await send(wa, exp));
  assert.equal(ack(await send(wa, exp), "REPLAYED").serverId, ex.serverId);
  assert.equal(
    (await Expense.findById(ex.serverId).lean().orFail()).expenseNo,
    "EXP-0001",
  );
  assert.equal(await Expense.countDocuments({ businessId: a }), 1);
  assert.equal(await baseB(), originalB);
  console.log("4E EXPENSE SYNC ASSERTIONS PASSED");
  if (through === 4) return;

  // 4F INVENTORY: evidence only, not an adjustment or raw stock push.
  const beforeRecon = await state();
  const recon = await reconcileInventoryForSync(wa, wa.businessId, String(pa));
  assert.equal(recon.currentStock, 5);
  assert.equal(recon.lastMovementStock, 5);
  assert.equal(recon.movementCount, 2);
  assert.equal(recon.status, "OBSERVED_CHAIN_MATCHES");
  assert.equal(await state(), beforeRecon);
  await assert.rejects(
    reconcileInventoryForSync(wa, wa.businessId, String(pb)),
    status(409),
  );
  await assert.rejects(
    reconcileInventoryForSync(ws, ws.businessId, String(pa)),
    status(403),
  );
  await unchanged(
    () =>
      send(wa, change("STOCK", { serverId: String(pa), stock: 999 }, "UPDATE")),
    "PENDING_IMPLEMENTATION",
  );
  // Fixture-only corruption proves mismatch is reported without repairing it.
  await Product.collection.updateOne(
    { _id: pa, businessId: a },
    { $set: { stock: 6 } },
  );
  const mismatch = await reconcileInventoryForSync(
    wa,
    wa.businessId,
    String(pa),
  );
  assert.equal(mismatch.status, "REVIEW_REQUIRED");
  assert.ok(mismatch.issues.includes("CURRENT_STOCK_MISMATCH"));
  assert.equal(await stock(), 6);
  await Product.collection.updateOne(
    { _id: pa, businessId: a },
    { $set: { stock: 5 } },
  );
  assert.equal(await baseB(), originalB);
  console.log("4F INVENTORY RECONCILIATION ASSERTIONS PASSED");
  if (through === 5) return;

  // 4G CONCURRENCY + TENANT INTEGRATION.
  // Race two sales for four out of five stock: exactly one may succeed.
  const raceSale = {
    ...saleData,
    items: [{ product: String(pa), quantity: 4, price: 15 }],
    expected: { subtotal: 60, taxAmount: 0, discount: 0, grandTotal: 60 },
  };
  const race = await Promise.all([
    send(wa, change("SALE", raceSale)),
    send(wa, change("SALE", raceSale)),
  ]);
  assert.equal(race.filter((r) => r.success).length, 1);
  assert.equal(await stock(), 1);
  assert.equal(await receivable(), 110);
  const racePayData = {
    customerId: String(ca),
    amount: 80,
    paymentMethod: "CASH",
  };
  const payRace = await Promise.all([
    send(wa, change("CUSTOMER_PAYMENT", racePayData)),
    send(wa, change("CUSTOMER_PAYMENT", racePayData)),
  ]);
  assert.equal(payRace.filter((r) => r.success).length, 1);
  assert.equal(await receivable(), 30);
  // Same stable ID concurrently: exactly one posting, both acknowledge.
  const duplicate = change("EXPENSE", {
    ...expenseData,
    title: "Concurrent receipt",
  });
  const dup = await Promise.all([send(wa, duplicate), send(wa, duplicate)]);
  assert.ok(
    dup.every((r) => r.success),
    JSON.stringify(dup),
  );
  assert.equal(
    dup[0].acknowledgements[0].serverId,
    dup[1].acknowledgements[0].serverId,
  );
  assert.equal(await Expense.countDocuments({ businessId: a }), 2);
  assert.equal(await baseB(), originalB);
  const tenantPurchase = change("PURCHASE", {
    ...purchaseData,
    supplier: String(sb),
    items: [{ ...purchaseData.items[0], product: String(pb) }],
  });
  const other = ack(await send(wb, tenantPurchase));
  assert.equal(await stock(pb), 902);
  assert.equal(await stock(), 1);
  assert.equal(
    (await Purchase.findById(other.serverId).lean().orFail()).purchaseNo,
    (await Purchase.findById(pur.serverId).lean().orFail()).purchaseNo,
  );
  const counts = await receipts.countDocuments({ businessId: wa.businessId });
  assert.equal(counts, 9); // purchase, two supplier payments, two sales, two customer payments, two expenses
  assert.equal(await receipts.countDocuments({ businessId: wb.businessId }), 1);
  console.log("4G FINANCIAL SYNC INTEGRATION ASSERTIONS PASSED");
  console.log("ALL FINANCIAL SYNC ISOLATION ASSERTIONS PASSED");
}
main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      if (
        safeToDrop &&
        mongoose.connection.db?.databaseName === dbName &&
        pattern.test(dbName) &&
        mongoose.connection.host === "127.0.0.1" &&
        mongoose.connection.port === 27018
      ) {
        await mongoose.connection.dropDatabase();
        console.log("Temporary test database removed.");
      }
    } finally {
      for (const [flag, value] of oldFlags) {
        if (value === undefined) delete process.env[flag];
        else process.env[flag] = value;
      }
      await mongoose.disconnect();
    }
  })
  .catch((error) => {
    console.error("Cleanup failed:", error);
    process.exitCode = 1;
  });
