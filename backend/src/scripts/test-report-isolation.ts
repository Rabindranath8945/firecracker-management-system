// Synthetic test: no dotenv, no production DB connection, randomized local DB.
import mongoose, { Types, Schema } from "mongoose";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import ReportRepository from "../modules/reports/repositories/report.repository.js";
import Product from "../modules/product/models/product.model.js";
import { reportRange } from "../modules/reports/helpers/report-values.js";

// If this isolated repository test has not loaded the app's category models,
// register test-only minimal schemas for populated names. Never change app models.
for (const [field, collection] of [
  ["category", "categories"],
  ["subCategory", "subcategories"],
] as const) {
  const model = Product.schema.path(field)?.options.ref;
  if (typeof model !== "string")
    throw new Error("Unexpected product relation model: " + field);
  if (!mongoose.modelNames().includes(model)) {
    mongoose.model(
      model,
      new Schema({ businessId: Schema.Types.ObjectId, name: String }),
      collection,
    );
  }
}
const dbName = "onehub_reports_test_" + randomUUID().replace(/-/g, "");
let verified = false;

async function main() {
  await mongoose.connect(
    "mongodb://127.0.0.1:27018/" + dbName + "?replicaSet=onehubTestRS",
    { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 },
  );
  const db = mongoose.connection.db;
  if (
    !db ||
    db.databaseName !== dbName ||
    !/^onehub_reports_test_[a-f0-9]{32}$/.test(dbName)
  )
    throw new Error("Unsafe database.");
  const hello = await db.admin().command({ hello: 1 });
  if (
    hello.setName !== "onehubTestRS" ||
    !hello.isWritablePrimary ||
    mongoose.connection.host !== "127.0.0.1" ||
    mongoose.connection.port !== 27018
  )
    throw new Error("Not the isolated test replica set.");
  verified = true;
  const a = new Types.ObjectId(),
    b = new Types.ObjectId(),
    owner = new Types.ObjectId();
  const ca = new Types.ObjectId(),
    cb = new Types.ObjectId(),
    ci = new Types.ObjectId();
  const sa = new Types.ObjectId(),
    sb = new Types.ObjectId(),
    sInactive = new Types.ObjectId();
  const catA = new Types.ObjectId(),
    catB = new Types.ObjectId(),
    subB = new Types.ObjectId();
  const workspace = {
    userId: owner.toHexString(),
    ownerId: owner.toHexString(),
    businessId: a.toHexString(),
  };
  const other = { ...workspace, businessId: b.toHexString() };
  const range = reportRange("2026-01-01", "2026-01-31");
  const date = new Date("2026-01-05T06:00:00Z");
  const previous = new Date("2025-12-20T06:00:00Z");

  console.log("ONEHUB REPORT ISOLATION TEST — LOCAL ONLY:", dbName);
  await db.collection("businesses").insertMany([
    {
      _id: a,
      owner,
      businessId: "TEST-A",
      name: "Business A",
      isActive: true,
      status: "ACTIVE",
    },
    {
      _id: b,
      owner,
      businessId: "TEST-B",
      name: "Business B",
      isActive: true,
      status: "ACTIVE",
    },
  ]);
  await db.collection("customers").insertMany([
    {
      _id: ca,
      businessId: a,
      customerCode: "A-C",
      name: "Customer A",
      isActive: true,
      openingBalance: 50,
    },
    {
      _id: ci,
      businessId: a,
      customerCode: "A-INACTIVE",
      name: "Inactive A",
      isActive: false,
      openingBalance: 10,
    },
    {
      _id: cb,
      businessId: b,
      customerCode: "B-C",
      name: "Customer B",
      isActive: true,
      openingBalance: 9999,
    },
  ]);
  await db.collection("suppliers").insertMany([
    {
      _id: sa,
      businessId: a,
      supplierCode: "A-S",
      name: "Supplier A",
      openingBalance: 100,
      isActive: true,
    },
    {
      _id: sInactive,
      businessId: a,
      supplierCode: "A-OLD",
      name: "Inactive Supplier A",
      openingBalance: 5,
      isActive: false,
    },
    {
      _id: sb,
      businessId: b,
      supplierCode: "B-S",
      name: "Supplier B",
      openingBalance: 9999,
      isActive: true,
    },
  ]);
  await db.collection("categories").insertMany([
    { _id: catA, businessId: a, name: "Category A" },
    { _id: catB, businessId: b, name: "Category B" },
  ]);
  await db
    .collection("subcategories")
    .insertOne({ _id: subB, businessId: b, name: "Subcategory B" });
  await db.collection("products").insertMany([
    {
      businessId: a,
      productCode: "A-P",
      name: "A Low",
      category: catA,
      subCategory: subB,
      stock: 1,
      minimumStock: 2,
      isActive: true,
      isDeleted: false,
    },
    {
      businessId: a,
      productCode: "A-P2",
      name: "A Stock",
      category: catB,
      stock: 10,
      minimumStock: 2,
      isActive: true,
      isDeleted: false,
    },
    {
      businessId: a,
      name: "Deleted A",
      stock: 0,
      minimumStock: 2,
      isActive: true,
      isDeleted: true,
    },
    {
      businessId: b,
      name: "B Product",
      stock: 0,
      minimumStock: 20,
      isActive: true,
      isDeleted: false,
    },
    {
      name: "Unassigned Product",
      stock: 0,
      minimumStock: 20,
      isActive: true,
      isDeleted: false,
    },
  ]);

  const sale = (
    businessId: Types.ObjectId | null,
    customer: Types.ObjectId,
    invoiceNo: string,
    grandTotal: number,
    taxAmount: number,
    saleDate: Date,
    isActive = true,
  ) => ({
    businessId,
    customer,
    invoiceNo,
    saleNo: invoiceNo,
    grandTotal,
    taxAmount,
    dueAmount: 90,
    paidAmount: 28,
    payment: { method: "MIXED" },
    paymentStatus: "PARTIAL",
    discount: 0,
    saleDate,
    createdAt: saleDate,
    isActive,
    items: [
      {
        quantity: 2,
        sellingPrice: 60,
        purchasePrice: 30,
        discount: 20,
        tax: 18,
        profit: 999,
      },
    ],
  });
  await db
    .collection("sales")
    .insertMany([
      sale(a, ca, "A-001", 118, 18, range.from),
      {
        ...sale(a, cb, "A-CROSS", 55, 5, date),
        dueAmount: 0,
        items: [
          {
            quantity: 1,
            sellingPrice: 50,
            purchasePrice: 20,
            discount: 0,
            tax: 8,
            profit: 999,
          },
        ],
      },
      sale(a, ca, "A-OUTSIDE", 999, 18, range.to),
      sale(a, ca, "A-INACTIVE", 999, 18, date, false),
      sale(b, cb, "B-001", 9999, 18, date),
      sale(null, ca, "UNASSIGNED", 9999, 18, date),
    ]);
  await db.collection("purchases").insertMany([
    {
      businessId: a,
      supplier: sa,
      purchaseNo: "A-P001",
      grandTotal: 100,
      dueAmount: 30,
      purchaseDate: date,
      isActive: true,
    },
    {
      businessId: a,
      supplier: sa,
      purchaseNo: "A-OLD",
      grandTotal: 50,
      dueAmount: 20,
      purchaseDate: previous,
      isActive: true,
    },
    {
      businessId: a,
      supplier: sb,
      purchaseNo: "A-CROSS",
      grandTotal: 10,
      dueAmount: 0,
      purchaseDate: date,
      isActive: true,
    },
    {
      businessId: b,
      supplier: sb,
      purchaseNo: "B-P001",
      grandTotal: 9999,
      dueAmount: 9999,
      purchaseDate: date,
      isActive: true,
    },
  ]);
  await db.collection("supplierpayments").insertMany([
    {
      businessId: a,
      supplier: sa,
      amount: 110,
      paymentType: "PREVIOUS_DUE",
      isActive: true,
      paymentDate: date,
    },
    {
      businessId: a,
      supplier: sa,
      amount: 10,
      paymentType: "CURRENT_PURCHASE",
      isActive: true,
      paymentDate: date,
    },
    {
      businessId: a,
      supplier: sa,
      amount: 9999,
      paymentType: "PREVIOUS_DUE",
      isActive: false,
      paymentDate: date,
    },
    {
      businessId: b,
      supplier: sa,
      amount: 9999,
      paymentType: "PREVIOUS_DUE",
      isActive: true,
      paymentDate: date,
    },
  ]);
  await db.collection("expenses").insertMany([
    {
      businessId: a,
      expenseNo: "A-E",
      amount: 25,
      expenseDate: date,
      isActive: true,
    },
    {
      businessId: a,
      expenseNo: "A-E2",
      amount: 9999,
      expenseDate: date,
      isActive: false,
    },
    {
      businessId: b,
      expenseNo: "B-E",
      amount: 9999,
      expenseDate: date,
      isActive: true,
    },
    {
      businessId: a,
      expenseNo: "A-EXPENSE-ONLY",
      amount: 7,
      expenseDate: new Date("2026-03-03T12:00:00Z"),
      isActive: true,
    },
  ]);

  const [
    sales,
    purchases,
    customers,
    suppliers,
    expenses,
    stock,
    lowStock,
    profit,
    gst,
    summary,
  ] = await Promise.all([
    ReportRepository.getSalesReport(workspace, range),
    ReportRepository.getPurchaseReport(workspace, range),
    ReportRepository.getCustomerReport(workspace, range),
    ReportRepository.getSupplierReport(workspace, range),
    ReportRepository.getExpenses(workspace, range),
    ReportRepository.getStockReport(workspace),
    ReportRepository.getLowStockReport(workspace),
    ReportRepository.getProfitLossReport(workspace, range),
    ReportRepository.getGSTReport(workspace, range),
    ReportRepository.getSummary(workspace, range),
  ]);
  assert.equal(sales.length, 2);
  assert.equal(sales.find((x) => x.invoiceNo === "A-CROSS")?.customer, null);
  assert.equal(
    (
      sales.find((x) => x.invoiceNo === "A-001")?.customer as
        | { name?: string }
        | undefined
    )?.name,
    "Customer A",
  );
  assert.equal(purchases.length, 2);
  assert.equal(
    purchases.find((x) => x.purchaseNo === "A-CROSS")?.supplier,
    null,
  );
  assert.equal(customers.length, 2);
  const c = customers.find((x) => x.customerNo === "A-C");
  assert.equal(c?.balance, 50);
  assert.equal(c?.totalDue, 50);
  assert.equal(c?.recordedInvoiceDue, 90);
  assert.equal(c?.totalSales, 118);
  assert.equal(
    customers.find((x) => x.customerNo === "A-INACTIVE")?.balance,
    10,
  );
  const s = suppliers.find((x) => x.supplierNo === "A-S");
  assert.equal(s?.balance, 40);
  assert.equal(s?.purchaseAmount, 100);
  assert.equal(suppliers.find((x) => x.supplierNo === "A-OLD")?.balance, 5);
  assert.equal(expenses.length, 1);
  assert.equal(stock.length, 2);
  assert.equal(stock.find((x) => x.productCode === "A-P2")?.category, null);
  assert.equal(stock.find((x) => x.productCode === "A-P")?.subCategory, null);
  assert.deepEqual(
    lowStock.map((x) => x.name),
    ["A Low"],
  );
  assert.equal(profit.length, 1);
  assert.deepEqual(profit[0], {
    id: "2026-01",
    month: "January 2026",
    sales: 173,
    purchases: 110,
    expenses: 25,
    profit: 45,
    netProfit: 45,
    grossProfit: 70,
    netSales: 150,
    outputTax: 23,
    costOfGoodsSold: 80,
  });
  assert.deepEqual(gst.rows, [
    { taxRate: 8, taxableAmount: 50, gstAmount: 4 },
    { taxRate: 18, taxableAmount: 100, gstAmount: 18 },
  ]);
  assert.equal(gst.recordedGST, 23);
  assert.equal(gst.calculatedGST, 22);
  assert.equal(gst.difference, 1);
  assert.equal(gst.mismatchedInvoices, 1);
  assert.deepEqual(summary, {
    sales: 2,
    purchases: 2,
    expenses: 1,
    customers: 1,
    suppliers: 1,
    products: 2,
  });
  const feb = await ReportRepository.getProfitLossReport(
    workspace,
    reportRange("2026-02-01", "2026-02-28"),
  );
  assert.equal(feb[0]?.netProfit, 921); // 999 - 18 - 60
  const march = await ReportRepository.getProfitLossReport(
    workspace,
    reportRange("2026-03-01", "2026-03-31"),
  );
  assert.equal(march[0]?.netProfit, -7); // Expense-only month.
  const bSummary = await ReportRepository.getSummary(other, range);
  assert.equal(bSummary.sales, 1);
  assert.equal(bSummary.products, 1);
  assert.equal(
    (await ReportRepository.getCustomerReport(other, range))[0]?.balance,
    9999,
  );
  await assert.rejects(
    ReportRepository.getSummary({ ...workspace, businessId: "" }, range),
  );
  await assert.rejects(
    ReportRepository.getSummary(
      { ...workspace, ownerId: new Types.ObjectId().toHexString() },
      range,
    ),
  );
  console.log("ALL REPORT ISOLATION ASSERTIONS PASSED");
}
try {
  await main();
} catch (error) {
  console.error("REPORT ISOLATION TEST FAILED:", error);
  process.exitCode = 1;
} finally {
  const db = mongoose.connection.db;
  try {
    if (verified && db?.databaseName === dbName) {
      await db.dropDatabase();
      console.log("Temporary test database removed.");
    }
  } catch (error) {
    console.error("TEST DATABASE CLEANUP FAILED:", error);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
