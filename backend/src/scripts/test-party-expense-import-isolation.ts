// Test only: no dotenv, no production URI, no application bootstrap.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import Customer from "../modules/customer/models/customer.model.js";
import Supplier from "../modules/supplier/models/supplier.model.js";
import Expense from "../modules/expense/models/expense.model.js";
import CustomerService from "../modules/customer/services/customer.service.js";
import SupplierService from "../modules/supplier/services/supplier.service.js";
import ExpenseService from "../modules/expense/services/expense.service.js";
import { ApiError } from "../common/errors/ApiErrors.js";
import { transformCustomerRows } from "../modules/customer/excel/customer-transformer.js";
import { transformSupplierRows } from "../modules/supplier/excel/supplier-transformer.js";
import { transformExpenseRows } from "../modules/expense/excel/expense-transformer.js";

const dbName = "onehub_party_test_" + randomUUID().replace(/-/g, "");
let safeToDrop = false;
const oid = () => new Types.ObjectId();
const hex = (id: Types.ObjectId) => id.toHexString();
const denied = (err: unknown) =>
  err instanceof ApiError && err.statusCode === 403;

const customer = (code: string, mobile: string, openingBalance = 25.5) => ({
  customerCode: code,
  name: "Customer " + code,
  mobile,
  openingBalance,
  creditLimit: 150.25,
  isActive: true,
});
const supplier = (code: string, mobile: string, openingBalance = 35.5) => ({
  supplierCode: code,
  name: "Supplier " + code,
  mobile,
  openingBalance,
  isActive: true,
});
const expense = (code: string, amount = 12.75) => ({
  expenseNo: code,
  title: "Expense " + code,
  category: "Rent",
  amount,
  paymentMethod: "CASH" as const,
  expenseDate: new Date("2026-12-01T00:00:00Z"),
  isActive: true,
});

async function main() {
  // Exercise actual transformers before opening any database.
  assert.equal(
    transformCustomerRows([{ openingBalance: "12.25", creditLimit: 90.5 }])[0]!
      .creditLimit,
    90.5,
  );
  assert(
    Number.isNaN(
      transformCustomerRows([{ openingBalance: true }])[0]!.openingBalance,
    ),
  );
  assert(
    Number.isNaN(
      transformSupplierRows([{ openingBalance: new Date() }])[0]!
        .openingBalance,
    ),
  );
  assert(
    Number.isNaN(
      transformSupplierRows([{ openingBalance: "0x10" }])[0]!.openingBalance,
    ),
  );
  assert(Number.isNaN(transformExpenseRows([{ amount: true }])[0]!.amount));

  await mongoose.connect(
    "mongodb://127.0.0.1:27018/" +
      dbName +
      "?replicaSet=onehubTestRS&directConnection=true",
    { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 },
  );
  const db = mongoose.connection.db;
  if (
    !db ||
    db.databaseName !== dbName ||
    !/^onehub_party_test_[a-f0-9]{32}$/.test(dbName) ||
    mongoose.connection.host !== "127.0.0.1" ||
    mongoose.connection.port !== 27018
  )
    throw new Error("Unsafe test database.");
  const hello = await db.admin().command({ hello: 1 });
  if (hello.setName !== "onehubTestRS" || !hello.isWritablePrimary)
    throw new Error("Expected local test replica set primary.");
  if ((await db.listCollections().toArray()).length !== 0)
    throw new Error("Database is not empty; refusing to write or drop.");
  safeToDrop = true;
  console.log(
    "ONEHUB PARTY/EXPENSE IMPORT ISOLATION TEST — LOCAL ONLY:",
    dbName,
  );

  const a = oid(),
    b = oid(),
    ownerA = oid(),
    ownerB = oid(),
    staff = oid();
  const wa = { businessId: hex(a), ownerId: hex(ownerA), userId: hex(ownerA) };
  const wb = { businessId: hex(b), ownerId: hex(ownerB), userId: hex(ownerB) };
  const ws = { ...wa, userId: hex(staff) };
  await db.collection("businesses").insertMany([
    {
      _id: a,
      owner: ownerA,
      businessId: "TEST-A",
      name: "A",
      isActive: true,
      status: "ACTIVE",
    },
    {
      _id: b,
      owner: ownerB,
      businessId: "TEST-B",
      name: "B",
      isActive: true,
      status: "ACTIVE",
    },
  ]);
  await db.collection("users").insertMany([
    {
      _id: ownerA,
      currentBusiness: a,
      role: "OWNER",
      isActive: true,
      status: "ACTIVE",
    },
    {
      _id: ownerB,
      currentBusiness: b,
      role: "OWNER",
      isActive: true,
      status: "ACTIVE",
    },
    {
      _id: staff,
      owner: ownerA,
      currentBusiness: a,
      role: "CUSTOM",
      permissions: [],
      isActive: true,
      status: "ACTIVE",
    },
  ]);
  await db.collection("settings").insertMany([
    {
      users: { businessId: "TEST-A" },
      createdBy: ownerA,
      isActive: true,
      dataManagement: { allowImport: true, allowExport: true },
    },
    {
      users: { businessId: "TEST-B" },
      createdBy: ownerB,
      isActive: true,
      dataManagement: { allowImport: true, allowExport: true },
    },
  ]);
  // Real model constraints, initialized only in the disposable database.
  await Customer.createCollection();
  await Customer.createIndexes();
  await Supplier.createCollection();
  await Supplier.createIndexes();
  await Expense.createCollection();
  await Expense.createIndexes();

  const phone = "9000000001";
  assert.equal(
    (await CustomerService.bulkImport([customer("CUS-001", phone, 90)], wb))
      .imported,
    1,
  );
  assert.equal(
    (await SupplierService.bulkImport([supplier("SUP-001", phone, 80)], wb))
      .imported,
    1,
  );
  assert.equal(
    (await ExpenseService.bulkImport([expense("EXP-001", 70)], wb)).imported,
    1,
  );
  assert.equal(
    (await CustomerService.bulkImport([customer("CUS-001", phone)], wa))
      .imported,
    1,
  );
  assert.equal(
    (await SupplierService.bulkImport([supplier("SUP-001", phone)], wa))
      .imported,
    1,
  );
  assert.equal(
    (await ExpenseService.bulkImport([expense("EXP-001")], wa)).imported,
    1,
  );

  const ac = await Customer.findOne({ businessId: a }).lean().orFail();
  const as = await Supplier.findOne({ businessId: a }).lean().orFail();
  const ae = await Expense.findOne({ businessId: a }).lean().orFail();
  assert.equal(ac.openingBalance, 25.5);
  assert.equal(ac.creditLimit, 150.25);
  assert.equal(as.openingBalance, 35.5);
  assert.equal(ae.amount, 12.75);
  const before = async () =>
    JSON.stringify([
      await Customer.find({ businessId: b }).lean(),
      await Supplier.find({ businessId: b }).lean(),
      await Expense.find({ businessId: b }).lean(),
      await Customer.findById(ac._id).lean(),
      await Supplier.findById(as._id).lean(),
      await Expense.findById(ae._id).lean(),
    ]);
  const snapshot = await before();

  // Synthetic historical ledger records must be completely untouched.
  const ledgers = [
    "sales",
    "purchases",
    "customerpayments",
    "supplierpayments",
  ];
  for (const coll of ledgers)
    await db.collection(coll).insertMany([
      { businessId: a, customer: ac._id, supplier: as._id, amount: 11 },
      { businessId: b, amount: 22 },
    ]);
  const ledgerSnapshot = async () =>
    JSON.stringify(
      await Promise.all(
        ledgers.map((coll) =>
          db.collection(coll).find().sort({ _id: 1 }).toArray(),
        ),
      ),
    );
  const history = await ledgerSnapshot();

  const c = await CustomerService.bulkImport(
    [
      customer("CUS-001", "9000000002", 999),
      customer("CUS-002", phone),
      { ...customer("CUS-003", "9000000003"), openingBalance: -1 },
      { ...customer("CUS-004", "9000000004"), creditLimit: 0.001 },
      { ...customer("CUS-005", "9000000005"), isActive: false },
      customer("CUS-006", "9000000006"),
      customer("CUS-006", "9000000007"),
      customer("CUS-007", "9000000006"),
    ],
    wa,
  );
  assert.deepEqual([c.total, c.imported, c.skipped], [8, 1, 7]);
  const s = await SupplierService.bulkImport(
    [
      supplier("SUP-001", "9000000002", 999),
      supplier("SUP-002", phone),
      supplier("SUP-003", "9000000003", -1),
      supplier("SUP-004", "9000000004", 0.001),
      supplier("SUP-005", "9000000005"),
      supplier("SUP-005", "9000000006"),
      supplier("SUP-006", "9000000005"),
    ],
    wa,
  );
  assert.deepEqual([s.total, s.imported, s.skipped], [7, 1, 6]);
  const e = await ExpenseService.bulkImport(
    [
      expense("EXP-001", 999),
      expense("EXP-002", 0),
      expense("EXP-003", 0.001),
      { ...expense("EXP-004"), expenseDate: new Date(NaN) },
      expense("EXP-005"),
      expense("EXP-005"),
    ],
    wa,
  );
  assert.deepEqual([e.total, e.imported, e.skipped], [6, 1, 5]);
  assert.equal(await before(), snapshot);
  assert.equal(await ledgerSnapshot(), history);

  // Exports remain business-local; forged or insufficient permission fails.
  assert.equal((await CustomerService.exportExcel(wa)).length, 2);
  assert.equal((await SupplierService.exportExcel(wa)).length, 2);
  assert.equal((await ExpenseService.exportExcel(wa)).length, 2);
  assert.equal((await CustomerService.exportExcel(wb)).length, 1);
  assert.equal((await SupplierService.exportExcel(wb)).length, 1);
  assert.equal((await ExpenseService.exportExcel(wb)).length, 1);
  for (const service of [CustomerService, SupplierService, ExpenseService]) {
    await assert.rejects(service.exportExcel(ws), denied);
    await assert.rejects(
      service.exportExcel({ ...wb, userId: hex(ownerA) }),
      denied,
    );
  }
  await assert.rejects(
    CustomerService.bulkImport([customer("FORGED", "9000000099")], {
      ...wb,
      userId: hex(ownerA),
    }),
    denied,
  );
  await assert.rejects(
    SupplierService.bulkImport([supplier("FORGED", "9000000099")], ws),
    denied,
  );
  await assert.rejects(
    ExpenseService.bulkImport([expense("FORGED")], ws),
    denied,
  );
  await db
    .collection("users")
    .updateOne({ _id: staff }, { $set: { permissions: ["CUSTOMERS"] } });
  assert.equal((await CustomerService.exportExcel(ws)).length, 2);
  await assert.rejects(SupplierService.exportExcel(ws), denied);
  await assert.rejects(ExpenseService.exportExcel(ws), denied);

  // Disabled and missing flags must not grant access.
  for (const update of [
    {
      $set: {
        "dataManagement.allowImport": false,
        "dataManagement.allowExport": false,
      },
    },
    {
      $unset: {
        "dataManagement.allowImport": "",
        "dataManagement.allowExport": "",
      },
    },
  ]) {
    await db
      .collection("settings")
      .updateOne({ "users.businessId": "TEST-A" }, update);
    await assert.rejects(
      CustomerService.bulkImport([customer("BLOCKED", "9000000099")], wa),
      denied,
    );
    await assert.rejects(
      SupplierService.bulkImport([supplier("BLOCKED", "9000000099")], wa),
      denied,
    );
    await assert.rejects(
      ExpenseService.bulkImport([expense("BLOCKED")], wa),
      denied,
    );
    for (const service of [CustomerService, SupplierService, ExpenseService]) {
      await assert.rejects(service.exportExcel(wa), denied);
      assert.equal((await service.exportExcel(wb)).length, 1);
    }
  }
  assert.equal(await Customer.countDocuments({ businessId: a }), 2);
  assert.equal(await Supplier.countDocuments({ businessId: a }), 2);
  assert.equal(await Expense.countDocuments({ businessId: a }), 2);
  assert.equal(await before(), snapshot);
  assert.equal(await ledgerSnapshot(), history);
  console.log("ALL PARTY AND EXPENSE IMPORT ISOLATION ASSERTIONS PASSED");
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
        mongoose.connection.host === "127.0.0.1" &&
        mongoose.connection.port === 27018 &&
        /^onehub_party_expense_import_test_[a-f0-9]{32}$/.test(dbName)
      ) {
        await mongoose.connection.dropDatabase();
        console.log("Temporary test database removed.");
      }
    } finally {
      await mongoose.disconnect();
    }
  })
  .catch((error) => {
    console.error("Cleanup failed:", error);
    process.exitCode = 1;
  });
