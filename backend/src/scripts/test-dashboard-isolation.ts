// Synthetic DB fixture, never load dotenv or production URI.
import mongoose, { Types } from "mongoose";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import DashboardRepository from "../modules/dashboard/repositories/dashboard.repository.js";

const dbName = "onehub_dashboard_test_" + randomUUID().replace(/-/g, "");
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
    !/^onehub_dashboard_test_[a-f0-9]{32}$/.test(dbName)
  ) {
    throw new Error("Refusing unsafe test database.");
  }
  const hello = await db.admin().command({ hello: 1 });
  if (
    hello.setName !== "onehubTestRS" ||
    hello.isWritablePrimary !== true ||
    mongoose.connection.host !== "127.0.0.1" ||
    mongoose.connection.port !== 27018
  ) {
    throw new Error("Refusing non-isolated database.");
  }
  verified = true;
  const a = new Types.ObjectId(),
    b = new Types.ObjectId(),
    owner = new Types.ObjectId();
  const customer = new Types.ObjectId();
  const now = new Date("2026-01-03T06:00:00Z");
  console.log("ONEHUB DASHBOARD ISOLATION TEST — LOCAL ONLY:", dbName);
  await db.collection("businesses").insertMany([
    {
      _id: a,
      owner,
      name: "Business A",
      businessId: "TEST-A",
      isActive: true,
      status: "ACTIVE",
    },
    {
      _id: b,
      owner,
      name: "Business B",
      businessId: "TEST-B",
      isActive: true,
      status: "ACTIVE",
    },
  ]);
  await db.collection("products").insertMany([
    {
      businessId: a,
      name: "A Low",
      isActive: true,
      isDeleted: false,
      stock: 1,
      minimumStock: 2,
    },
    {
      businessId: a,
      name: "A Normal",
      isActive: true,
      isDeleted: false,
      stock: 10,
      minimumStock: 2,
    },
    {
      businessId: a,
      name: "A Deleted",
      isActive: true,
      isDeleted: true,
      stock: 0,
      minimumStock: 2,
    },
    {
      businessId: a,
      name: "A Inactive",
      isActive: false,
      isDeleted: false,
      stock: 0,
      minimumStock: 2,
    },
    {
      businessId: b,
      name: "B Low",
      isActive: true,
      isDeleted: false,
      stock: 0,
      minimumStock: 20,
    },
    {
      name: "Legacy unassigned",
      isActive: true,
      isDeleted: false,
      stock: 0,
      minimumStock: 20,
    },
  ]);
  await db.collection("customers").insertMany([
    { _id: customer, businessId: a, isActive: true, openingBalance: 50 },
    { businessId: a, isActive: false, openingBalance: 10 },
    { businessId: b, isActive: true, openingBalance: 9999 },
    { isActive: true, openingBalance: 9999 },
  ]);
  await db
    .collection("suppliers")
    .insertMany([
      { businessId: a, isActive: true },
      { businessId: b, isActive: true },
      { isActive: true },
    ]);
  const sale = (
    businessId: Types.ObjectId,
    saleNo: string,
    grandTotal: number,
    saleDate: string,
    isActive = true,
  ) => ({
    businessId,
    saleNo,
    invoiceNo: saleNo,
    grandTotal,
    taxAmount: 10,
    dueAmount: 500,
    items: [{ quantity: 2, purchasePrice: 20, profit: 999 }],
    saleDate: new Date(saleDate),
    createdAt: new Date(saleDate),
    isActive,
  });
  await db
    .collection("sales")
    .insertMany([
      sale(a, "A-TODAY", 100, "2026-01-02T18:30:00.000Z"),
      sale(a, "A-YESTERDAY", 80, "2026-01-02T18:29:59.999Z"),
      sale(a, "A-LAST-YEAR", 20, "2025-12-31T12:00:00.000Z"),
      sale(a, "A-PREVIOUS", 100, "2025-12-22T12:00:00.000Z"),
      sale(a, "A-INACTIVE", 9999, "2026-01-03T01:00:00.000Z", false),
      sale(b, "B-TODAY", 9999, "2026-01-03T02:00:00.000Z"),
      {
        ...sale(a, "UNASSIGNED", 9999, "2026-01-03T03:00:00.000Z"),
        businessId: null,
      },
    ]);
  const workspace = {
    businessId: a.toHexString(),
    ownerId: owner.toHexString(),
    userId: owner.toHexString(),
  };
  const result = await DashboardRepository.getDashboard(workspace, now);
  assert.deepEqual(result.business, {
    name: "Business A",
    businessId: "TEST-A",
  });
  assert.equal(result.todaySales, 100);
  assert.equal(result.todayProfit, 50); // 100 - 10 GST - 40 cost, not legacy profit 999.
  assert.equal(result.monthlyRevenue, 180);
  assert.equal(result.weeklySales, 200);
  assert.equal(result.salesGrowth, 100);
  assert.equal(result.outstandingPayments, 60);
  assert.equal(result.totalProducts, 2);
  assert.equal(result.totalCustomers, 1);
  assert.equal(result.totalSuppliers, 1);
  assert.equal(result.totalSales, 4);
  assert.equal(result.lowStock, 1);
  assert.deepEqual(
    result.lowStockProducts.map((x) => x.name),
    ["A Low"],
  );
  assert.deepEqual(
    result.recentActivities.map((x) => x.subtitle),
    ["A-TODAY", "A-YESTERDAY", "A-LAST-YEAR", "A-PREVIOUS"],
  );
  assert.deepEqual(
    result.salesChart.map((x) => x.sales),
    [0, 0, 0, 20, 0, 80, 100],
  );
  const other = await DashboardRepository.getDashboard(
    { ...workspace, businessId: b.toHexString() },
    now,
  );
  assert.equal(other.business.businessId, "TEST-B");
  assert.equal(other.todaySales, 9999);
  assert.equal(other.outstandingPayments, 9999);
  assert.equal(other.lowStockProducts[0]?.name, "B Low");
  await assert.rejects(
    DashboardRepository.getDashboard(
      { ...workspace, ownerId: new Types.ObjectId().toHexString() },
      now,
    ),
  );
  await assert.rejects(
    DashboardRepository.getDashboard({ ...workspace, businessId: "" }, now),
  );
  console.log("ALL DASHBOARD ISOLATION ASSERTIONS PASSED");
}
try {
  await main();
} catch (error) {
  console.error("DASHBOARD ISOLATION TEST FAILED:", error);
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
