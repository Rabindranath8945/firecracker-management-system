// LOCAL ONLY: no dotenv/configured connection; no production database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import {
  readFinancialWorkbook,
  writeFinancialWorkbook,
} from "../common/excel/utils/financial-workbook.js";
import Purchase from "../modules/purchase/models/purchase.model.js";
import Product from "../modules/product/models/product.model.js";
import Supplier from "../modules/supplier/models/supplier.model.js";
import SupplierPayment from "../modules/supplier/models/supplier-payment.model.js";
import StockTransaction from "../modules/stock-transaction/models/stock-transaction.model.js";
import Sale from "../modules/sales/models/sales.model.js";
import "../modules/customer/models/customer.model.js";
import PurchaseService from "../modules/purchase/services/purchase.service.js";
import SupplierRepository from "../modules/supplier/repositories/supplier.repository.js";
import PurchaseExcel from "../modules/import-export/services/purchase-import-export.service.js";
import SaleExcel from "../modules/import-export/services/sales-import-export.service.js";
import ImportExport from "../modules/import-export/services/import-export.service.js";
import { ApiError } from "../common/errors/ApiErrors.js";

const prefix = "onehub_fin_test_";
const pattern = /^onehub_fin_test_[a-f0-9]{32}$/;
const dbName = prefix + randomUUID().replace(/-/g, "");
let safeToDrop = false;
const oid = () => new Types.ObjectId();
const hex = (id: Types.ObjectId) => id.toHexString();
const denied = (error: unknown) =>
  error instanceof ApiError && error.statusCode === 403;
const blocked = (error: unknown) =>
  error instanceof ApiError && error.statusCode === 503;
async function file(
  rows: Record<string, unknown>[],
): Promise<Express.Multer.File> {
  const headers = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
  const buffer = await writeFinancialWorkbook(
    [headers, ...rows.map((row) => headers.map((header) => row[header]))],
    "Purchases",
  );
  return { buffer } as Express.Multer.File;
}
const exportedRows = readFinancialWorkbook;
async function main() {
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
  if ((await db.listCollections().toArray()).length !== 0)
    throw new Error("Test database not empty; refusing to write or drop.");
  safeToDrop = true;
  console.log("ONEHUB FINANCIAL IMPORT TEST — LOCAL ONLY:", dbName);
  const a = oid(),
    b = oid(),
    ownerA = oid(),
    ownerB = oid(),
    staff = oid();
  const sa = oid(),
    sb = oid(),
    pa = oid(),
    pb = oid(),
    corrupt = oid();
  const wa = { businessId: hex(a), ownerId: hex(ownerA), userId: hex(ownerA) };
  const wb = { businessId: hex(b), ownerId: hex(ownerB), userId: hex(ownerB) };
  await db.collection("businesses").insertMany([
    {
      _id: a,
      businessId: "TEST-A",
      owner: ownerA,
      name: "A",
      status: "ACTIVE",
      isActive: true,
    },
    {
      _id: b,
      businessId: "TEST-B",
      owner: ownerB,
      name: "B",
      status: "ACTIVE",
      isActive: true,
    },
  ]);
  await db.collection("users").insertMany([
    {
      _id: ownerA,
      currentBusiness: a,
      role: "OWNER",
      status: "ACTIVE",
      isActive: true,
    },
    {
      _id: ownerB,
      currentBusiness: b,
      role: "OWNER",
      status: "ACTIVE",
      isActive: true,
    },
    {
      _id: staff,
      owner: ownerA,
      currentBusiness: a,
      role: "CUSTOM",
      permissions: [],
      status: "ACTIVE",
      isActive: true,
    },
  ]);
  await db.collection("settings").insertMany([
    {
      users: { businessId: "TEST-A" },
      createdBy: ownerA,
      isActive: true,
      numbering: { purchase: "PUR", sale: "SAL" },
      tax: { enabled: false, defaultGST: 0 },
      dataManagement: { allowImport: true, allowExport: true },
    },
    {
      users: { businessId: "TEST-B" },
      createdBy: ownerB,
      isActive: true,
      numbering: { purchase: "PUR", sale: "SAL" },
      tax: { enabled: false, defaultGST: 0 },
      dataManagement: { allowImport: true, allowExport: true },
    },
  ]);
  // Explicit calls only on verified disposable DB.
  await Purchase.createCollection();
  await Purchase.createIndexes();
  await Product.createCollection();
  await Product.createIndexes();
  await Supplier.createCollection();
  await Supplier.createIndexes();
  await StockTransaction.createCollection();
  await StockTransaction.createIndexes();
  await SupplierPayment.createCollection();
  await SupplierPayment.createIndexes();
  await Sale.createCollection();
  await Sale.createIndexes();
  await Supplier.collection.insertMany([
    {
      _id: sa,
      businessId: a,
      supplierCode: "SUP-1",
      name: "A supplier",
      mobile: "9000000001",
      openingBalance: 20,
      isActive: true,
      createdBy: ownerA,
    },
    {
      _id: sb,
      businessId: b,
      supplierCode: "SUP-1",
      name: "B supplier",
      mobile: "9000000001",
      openingBalance: 100,
      isActive: true,
      createdBy: ownerB,
    },
  ]);
  const product = (
    id: Types.ObjectId,
    business: Types.ObjectId,
    owner: Types.ObjectId,
    code: string,
    stock: number,
  ) => ({
    _id: id,
    businessId: business,
    productCode: code,
    name: "Product " + code,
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
    product(pa, a, ownerA, "PRD-1", 5),
    product(pb, b, ownerB, "PRD-1", 900),
    // Synthetic corrupt stock forces an error AFTER first product stock write.
    product(corrupt, a, ownerA, "PRD-2", -1),
  ]);
  const item = (id: Types.ObjectId) => ({
    product: hex(id),
    quantity: 2,
    purchasePrice: 10,
    sellingPrice: 15,
    discount: 0,
  });
  const base = (
    business: Types.ObjectId,
    supplier: Types.ObjectId,
    p: Types.ObjectId,
  ) => ({
    businessId: hex(business),
    importMode: "NEW_PURCHASE",
    purchaseNo: "PUR-001",
    invoiceNo: "INV-001",
    supplierId: hex(supplier),
    purchaseDate: "2026-12-01",
    subtotal: 20,
    taxAmount: 0,
    discount: 0,
    transportCharge: 5,
    grandTotal: 25,
    paidAmount: 10,
    dueAmount: 15,
    paymentMethod: "CASH",
    paymentStatus: "PARTIAL",
    notes: "Synthetic",
    items: JSON.stringify([item(p)]),
  });
  const rowA = base(a, sa, pa),
    rowB = base(b, sb, pb);
  const importA = async (rows: Record<string, unknown>[]) =>
    PurchaseExcel.importPurchases(hex(a), await file(rows), hex(ownerA));

  // Public routes remain fail-closed until integration passes.
  await assert.rejects(
    ImportExport.importFile(
      "PURCHASE",
      hex(ownerA),
      hex(a),
      await file([rowA]),
    ),
    blocked,
  );
  await assert.rejects(
    ImportExport.importFile("SALE", hex(ownerA), hex(a), await file([rowA])),
    blocked,
  );
  await assert.rejects(
    SaleExcel.importSales(hex(a), await file([rowA])),
    blocked,
  );
  assert.equal(await Sale.countDocuments(), 0);
  assert.equal(await Purchase.countDocuments(), 0);
  assert.equal(await StockTransaction.countDocuments(), 0);
  await assert.rejects(
    PurchaseExcel.importPurchases(hex(b), await file([rowB]), hex(ownerA)),
    denied,
  );
  await assert.rejects(
    PurchaseExcel.importPurchases(hex(a), await file([rowA]), hex(staff)),
    denied,
  );
  await assert.rejects(
    PurchaseService.assertExcelAllowed({ ...wa, userId: hex(staff) }, "import"),
    denied,
  );
  const directInput = {
    supplier: hex(sa),
    purchaseDate: new Date("2026-12-01"),
    items: [item(pa)],
    transportCharge: 5,
    paidAmount: 10,
    paymentMethod: "CASH",
  };
  const directSnapshot = {
    purchaseNo: "PUR-001",
    invoiceNo: "INV-001",
    subtotal: 20,
    taxAmount: 0,
    discount: 0,
    transportCharge: 5,
    grandTotal: 25,
    paidAmount: 10,
    dueAmount: 15,
    paymentStatus: "PARTIAL" as const,
  };
  await assert.rejects(
    PurchaseService.createImported(
      directInput,
      { ...wa, userId: hex(staff) },
      directSnapshot,
    ),
    denied,
  );
  await assert.rejects(
    PurchaseService.createImported(directInput, wa, {
      ...directSnapshot,
      grandTotal: 25.001,
    }),
    (error) => error instanceof ApiError && error.statusCode === 400,
  );

  // A read-only report cannot create a missing transaction.
  const readOnly = { ...rowA, importMode: "" };
  assert.equal((await importA([readOnly])).failed, 1);
  assert.equal(await Purchase.countDocuments(), 0);

  // Normal transaction recalculates all amounts, creates purchase + stock
  // movement, and produces the correct supplier due. Tenant B may use same IDs
  // (purchase/invoice numbers), but its inventory and balances are independent.
  assert.equal(
    (
      await PurchaseExcel.importPurchases(
        hex(b),
        await file([rowB]),
        hex(ownerB),
      )
    ).imported,
    1,
  );
  assert.equal((await importA([rowA])).imported, 1);
  const purchaseA = await Purchase.findOne({
    businessId: a,
    purchaseNo: "PUR-001",
  })
    .lean()
    .orFail();
  assert.equal(purchaseA.grandTotal, 25);
  assert.equal(purchaseA.paidAmount, 10);
  assert.equal(purchaseA.dueAmount, 15);
  assert.equal(purchaseA.paymentStatus, "PARTIAL");
  assert.equal((await Product.findById(pa).lean().orFail()).stock, 7);
  assert.equal((await Product.findById(pb).lean().orFail()).stock, 902);
  const balanceA = await SupplierRepository.getBalance(hex(sa), hex(a));
  const balanceB = await SupplierRepository.getBalance(hex(sb), hex(b));
  assert.equal(balanceA.currentDue, 35);
  assert.equal(balanceB.currentDue, 115);
  assert.equal(await SupplierPayment.countDocuments(), 0);
  const movement = await StockTransaction.findOne({
    businessId: a,
    referenceId: purchaseA._id,
  })
    .lean()
    .orFail();
  assert.equal(movement.quantity, 2);
  assert.equal(movement.previousStock, 5);
  assert.equal(movement.currentStock, 7);
  const snapshot = async () =>
    JSON.stringify([
      await Purchase.find().sort({ _id: 1 }).lean(),
      await Product.find().sort({ _id: 1 }).lean(),
      await StockTransaction.find().sort({ _id: 1 }).lean(),
      await Supplier.find().sort({ _id: 1 }).lean(),
      await SupplierPayment.find().sort({ _id: 1 }).lean(),
    ]);
  const committed = await snapshot();
  assert.equal((await importA([rowA])).skipped, 1);
  const exported = await PurchaseExcel.exportPurchases(hex(a), hex(ownerA));
  const er = await exportedRows(exported);
  assert.equal(er.length, 1);
  assert.equal(er[0]?.businessId, hex(a));
  assert.equal(
    (
      await PurchaseExcel.importPurchases(
        hex(a),
        { buffer: exported } as Express.Multer.File,
        hex(ownerA),
      )
    ).skipped,
    1,
  );
  // Conflicting identity, cross-business product/supplier, invalid snapshot,
  // tiny fractions, overpayment and invalid dates must not create records.
  const invalid = [
    { ...rowA, purchaseNo: "PUR-002" },
    {
      ...rowA,
      purchaseNo: "PUR-002",
      invoiceNo: "INV-002",
      businessId: hex(b),
    },
    { ...rowA, purchaseNo: "PUR-002", invoiceNo: "INV-002", businessId: "" },
    {
      ...rowA,
      purchaseNo: "PUR-002",
      invoiceNo: "INV-002",
      items: JSON.stringify([item(pb)]),
    },
    {
      ...rowA,
      purchaseNo: "PUR-002",
      invoiceNo: "INV-002",
      supplierId: hex(sb),
    },
    { ...rowA, purchaseNo: "PUR-002", invoiceNo: "INV-002", grandTotal: 99 },
    {
      ...rowA,
      purchaseNo: "PUR-002",
      invoiceNo: "INV-002",
      paidAmount: 10.001,
    },
    {
      ...rowA,
      purchaseNo: "PUR-002",
      invoiceNo: "INV-002",
      paidAmount: 26,
      dueAmount: 0,
      paymentStatus: "PAID",
    },
    {
      ...rowA,
      purchaseNo: "PUR-002",
      invoiceNo: "INV-002",
      purchaseDate: "2026-02-30",
    },
    {
      ...rowA,
      purchaseNo: "PUR-002",
      invoiceNo: "INV-002",
      items: JSON.stringify([item(pa), item(corrupt)]),
      subtotal: 40,
      grandTotal: 45,
      dueAmount: 35,
    },
  ];
  const rejected = await importA(invalid);
  assert.equal(rejected.imported, 0);
  assert.equal(rejected.failed, invalid.length);
  assert.equal(
    await snapshot(),
    committed,
    "Rejected rows or rollback changed records",
  );
  assert.equal(
    (await SupplierRepository.getBalance(hex(sa), hex(a))).currentDue,
    35,
  );

  // Sale export is scoped and sales remain unchanged during blocked imports.
  await Sale.collection.insertMany([
    {
      businessId: a,
      saleNo: "SAL-A",
      invoiceNo: "SI-A",
      saleDate: new Date(),
      items: [],
      subtotal: 10,
      grandTotal: 10,
      paidAmount: 10,
      dueAmount: 0,
      payment: { method: "CASH", cash: 10 },
      isActive: true,
      createdBy: ownerA,
    },
    {
      businessId: b,
      saleNo: "SAL-B",
      invoiceNo: "SI-B",
      saleDate: new Date(),
      items: [],
      subtotal: 99,
      grandTotal: 99,
      paidAmount: 99,
      dueAmount: 0,
      payment: { method: "CASH", cash: 99 },
      isActive: true,
      createdBy: ownerB,
    },
  ]);
  const sold = await exportedRows(
    await SaleExcel.exportSales(hex(a), hex(ownerA)),
  );
  assert.equal(sold.length, 1);
  assert.equal(sold[0]?.saleNo, "SAL-A");
  await assert.rejects(SaleExcel.exportSales(hex(a), hex(staff)), denied);
  await assert.rejects(SaleExcel.exportSales(hex(b), hex(ownerA)), denied);
  await assert.rejects(
    ImportExport.importFile("SALE", hex(ownerA), hex(a), await file([rowA])),
    blocked,
  );
  assert.equal(await Sale.countDocuments(), 2);

  await db
    .collection("settings")
    .updateOne(
      { "users.businessId": "TEST-A" },
      {
        $set: {
          "dataManagement.allowImport": false,
          "dataManagement.allowExport": false,
        },
      },
    );
  await assert.rejects(importA([rowA]), denied);
  await assert.rejects(
    PurchaseExcel.exportPurchases(hex(a), hex(ownerA)),
    denied,
  );
  await assert.rejects(SaleExcel.exportSales(hex(a), hex(ownerA)), denied);
  await db
    .collection("settings")
    .updateOne(
      { "users.businessId": "TEST-A" },
      {
        $unset: {
          "dataManagement.allowImport": "",
          "dataManagement.allowExport": "",
        },
      },
    );
  await assert.rejects(importA([rowA]), denied);
  await assert.rejects(
    PurchaseExcel.exportPurchases(hex(a), hex(ownerA)),
    denied,
  );
  await assert.rejects(SaleExcel.exportSales(hex(a), hex(ownerA)), denied);
  assert.equal(
    (
      await exportedRows(
        await PurchaseExcel.exportPurchases(hex(b), hex(ownerB)),
      )
    ).length,
    1,
  );
  assert.equal(await snapshot(), committed);
  console.log("ALL FINANCIAL IMPORT SAFETY ASSERTIONS PASSED");
}
main()
  .catch((err) => {
    console.error(err);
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
      await mongoose.disconnect();
    }
  })
  .catch((err) => {
    console.error("Cleanup failed:", err);
    process.exitCode = 1;
  });
