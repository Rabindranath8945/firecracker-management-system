// Synthetic test only. Never reads dotenv or a configured MongoDB URI.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import Product from "../modules/product/models/product.model.js";
import ProductService, {
  ProductServiceError,
} from "../modules/product/services/product.service.js";
import ProductRepository from "../modules/product/repositories/product.repository.js";
import type { ProductExcelRow } from "../common/excel/types/excel-row.types.js";

const name = "onehub_product_import_test_" + randomUUID().replace(/-/g, "");
let safeToDrop = false;
const oid = () => new Types.ObjectId();
const hex = (id: Types.ObjectId) => id.toHexString();
const row = (
  code: string,
  overrides: Partial<ProductExcelRow> = {},
): ProductExcelRow => ({
  productCode: code,
  name: "Product " + code,
  unit: "PCS",
  purchasePrice: 10,
  sellingPrice: 15,
  stock: 2,
  minimumStock: 1,
  ...overrides,
});
const denied = (error: unknown) =>
  error instanceof ProductServiceError && error.statusCode === 403;

async function main() {
  await mongoose.connect(
    "mongodb://127.0.0.1:27018/" +
      name +
      "?replicaSet=onehubTestRS&directConnection=true",
    { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 },
  );
  const db = mongoose.connection.db;
  if (
    !db ||
    db.databaseName !== name ||
    !/^onehub_product_import_test_[a-f0-9]{32}$/.test(name) ||
    mongoose.connection.host !== "127.0.0.1" ||
    mongoose.connection.port !== 27018
  )
    throw new Error("Unsafe database connection.");
  const hello = await db.admin().command({ hello: 1 });
  if (hello.setName !== "onehubTestRS" || !hello.isWritablePrimary)
    throw new Error("Expected local test replica set primary.");
  if ((await db.listCollections().toArray()).length !== 0)
    throw new Error(
      "Temporary database is not empty; refusing to write or drop.",
    );
  safeToDrop = true;

  console.log("ONEHUB PRODUCT IMPORT ISOLATION TEST — LOCAL ONLY:", name);
  const a = oid(),
    b = oid(),
    ownerA = oid(),
    ownerB = oid(),
    staff = oid();
  const ca = oid(),
    ca2 = oid(),
    cb = oid(),
    sa = oid(),
    sa2 = oid(),
    sb = oid();
  const wa = { businessId: hex(a), ownerId: hex(ownerA), userId: hex(ownerA) };
  const wb = { businessId: hex(b), ownerId: hex(ownerB), userId: hex(ownerB) };
  const ws = { ...wa, userId: hex(staff) };

  await db.collection("businesses").insertMany([
    {
      _id: a,
      businessId: "TEST-A",
      owner: ownerA,
      name: "A",
      isActive: true,
      status: "ACTIVE",
    },
    {
      _id: b,
      businessId: "TEST-B",
      owner: ownerB,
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
      permissions: [],
      status: "ACTIVE",
      isActive: true,
    },
    {
      _id: ownerB,
      currentBusiness: b,
      role: "OWNER",
      permissions: [],
      status: "ACTIVE",
      isActive: true,
    },
    {
      _id: staff,
      currentBusiness: a,
      owner: ownerA,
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
      numbering: { product: "PRD" },
      tax: { enabled: false },
      dataManagement: { allowImport: true, allowExport: true },
    },
    {
      users: { businessId: "TEST-B" },
      createdBy: ownerB,
      isActive: true,
      numbering: { product: "PRD" },
      tax: { enabled: false },
      dataManagement: { allowImport: true, allowExport: true },
    },
  ]);
  await db.collection("categories").insertMany([
    { _id: ca, businessId: a, name: "Shared category", isActive: true },
    { _id: ca2, businessId: a, name: "Other A category", isActive: true },
    { _id: cb, businessId: b, name: "B only category", isActive: true },
  ]);
  // Use model collection name to support Mongoose's actual pluralization.
  const subCollection = mongoose.model("SubCategory").collection.name;
  await db.collection(subCollection).insertMany([
    {
      _id: sa,
      businessId: a,
      category: ca,
      name: "Shared subcategory",
      isActive: true,
    },
    {
      _id: sa2,
      businessId: a,
      category: ca2,
      name: "Wrong parent subcategory",
      isActive: true,
    },
    {
      _id: sb,
      businessId: b,
      category: cb,
      name: "B only subcategory",
      isActive: true,
    },
    {
      _id: oid(),
      businessId: a,
      category: ca,
      name: "Inactive subcategory",
      isActive: false,
    },
  ]);

  // Build the actual corrected product schema indexes, only in the disposable DB.
  await Product.createCollection();
  await Product.createIndexes();
  const indexes = await Product.collection.indexes();
  const unique = indexes.filter((i) => i.unique && i.name !== "_id_");
  assert.equal(unique.length, 3);
  assert(
    unique.every((i) => i.key.businessId === 1),
    "Unexpected global unique product index",
  );
  assert(unique.some((i) => i.key.productCode === 1));
  assert(unique.some((i) => i.key.barcode === 1 && i.partialFilterExpression));
  assert(
    unique.some(
      (i) =>
        i.key.name === 1 && i.key.category === 1 && i.key.subCategory === 1,
    ),
  );

  // Same code and barcode in two businesses must succeed. Same name without a
  // category also verifies that the old global subCategory/name index is gone.
  const common = row("PRD-0001", {
    barcode: "123456",
    name: "Shared product",
    stock: 99,
  });
  assert.equal(
    (await ProductService.bulkImport([common], wb)).summary.imported,
    1,
  );
  assert.equal(
    (
      await ProductService.bulkImport(
        [{ ...common, stock: 5, businessId: b }],
        wa,
      )
    ).summary.imported,
    1,
  );
  const aDoc = await Product.findOne({
    businessId: a,
    productCode: common.productCode,
  })
    .lean()
    .orFail();
  const bDoc = await Product.findOne({
    businessId: b,
    productCode: common.productCode,
  })
    .lean()
    .orFail();
  assert.equal(aDoc.stock, 5);
  assert.equal(bDoc.stock, 99);
  assert.equal(String(aDoc.createdBy), hex(ownerA));
  const bBefore = JSON.stringify(
    await Product.find({ businessId: b }).sort({ _id: 1 }).lean(),
  );

  const result = await ProductService.bulkImport(
    [
      row("PRD-0001", { name: "Existing code" }),
      row("PRD-0002", { barcode: "123456" }),
      row("PRD-0003", { name: "shared product" }),
      row("PRD-0004", { category: "B only category" }),
      row("PRD-0005", {
        category: "Shared category",
        subCategory: "B only subcategory",
      }),
      row("PRD-0006", {
        category: "Shared category",
        subCategory: "Wrong parent subcategory",
      }),
      row("PRD-0007", {
        category: "Shared category",
        subCategory: "Inactive subcategory",
      }),
      row("PRD-0008", { stock: -1 }),
      row("PRD-0009", { stock: Infinity }),
      row("PRD-0010", { purchasePrice: -5 }),
      row("PRD-0011", { minimumStock: NaN }),
      row("PRD-0012", { tax: 101 }),
      row("PRD-0013", { subCategory: "Shared subcategory" }),
      row("PRD-0014", {
        category: "Shared category",
        subCategory: "Shared subcategory",
        barcode: "NEW-123",
        stock: 7,
      }),
      row("PRD-0014", { name: "Duplicate in batch" }),
      row("PRD-0015", { barcode: "NEW-123" }),
    ],
    wa,
  );
  assert.deepEqual(result.summary, { total: 16, imported: 1, skipped: 15 });
  assert.equal(result.errors.length, 15);
  const related = await Product.findOne({
    businessId: a,
    productCode: "PRD-0014",
  })
    .lean()
    .orFail();
  assert.equal(String(related.category), hex(ca));
  assert.equal(String(related.subCategory), hex(sa));
  assert.equal(related.stock, 7);
  assert.equal((await Product.findById(aDoc._id).lean().orFail()).stock, 5);

  // Replayed imports cannot overwrite stock or create another record.
  const replay = await ProductService.bulkImport(
    [row("PRD-0014", { stock: 1000 })],
    wa,
  );
  assert.deepEqual(replay.summary, { total: 1, imported: 0, skipped: 1 });
  assert.equal((await Product.findById(related._id).lean().orFail()).stock, 7);

  await assert.rejects(
    ProductService.bulkImport([row("FORGED")], { ...wb, userId: hex(ownerA) }),
    denied,
  );
  await assert.rejects(
    ProductService.bulkImport([row("NO-PERMISSION")], ws),
    denied,
  );
  await assert.rejects(ProductService.exportProducts({}, ws), denied);
  await db
    .collection("users")
    .updateOne({ _id: staff }, { $set: { permissions: ["PRODUCTS"] } });
  assert.equal(
    (await ProductService.bulkImport([row("STAFF-001")], ws)).summary.imported,
    1,
  );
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
  await assert.rejects(
    ProductService.bulkImport([row("DISABLED")], wa),
    denied,
  );
  await assert.rejects(ProductService.exportProducts({}, wa), denied);
  // The other tenant's settings remain independent.
  assert.equal((await ProductService.exportProducts({}, wb)).length, 1);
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
  // Schema defaults can supply flags for missing paths when old documents are
  // hydrated. Explicit false must always fail; missing flags are tested via the
  // lean settings query in the corrected repository.
  await assert.rejects(
    ProductService.bulkImport([row("MISSING-FLAG")], wa),
    denied,
  );
  await assert.rejects(ProductService.exportProducts({}, wa), denied);
  assert.equal(await Product.countDocuments({ businessId: a }), 3);
  assert.equal(
    JSON.stringify(
      await Product.find({ businessId: b }).sort({ _id: 1 }).lean(),
    ),
    bBefore,
  );

  // Force a duplicate at the DB constraint, after a fresh record in the same
  // transaction. The first insert must be rolled back too.
  const base = {
    unit: "PCS",
    purchasePrice: 10,
    sellingPrice: 15,
    createdBy: ownerA,
  };
  await assert.rejects(
    ProductRepository.bulkCreateInBusiness(hex(a), [
      { ...base, productCode: "ROLLBACK-NEW", name: "Rollback sentinel" },
      { ...base, productCode: "PRD-0001", name: "Rollback duplicate" },
    ]),
  );
  assert.equal(
    await Product.countDocuments({
      businessId: a,
      productCode: "ROLLBACK-NEW",
    }),
    0,
  );
  assert.equal(await Product.countDocuments({ businessId: a }), 3);
  assert.equal(
    JSON.stringify(
      await Product.find({ businessId: b }).sort({ _id: 1 }).lean(),
    ),
    bBefore,
  );
  console.log("ALL PRODUCT IMPORT ISOLATION ASSERTIONS PASSED");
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
        mongoose.connection.db?.databaseName === name &&
        mongoose.connection.host === "127.0.0.1" &&
        mongoose.connection.port === 27018 &&
        /^onehub_product_import_test_[a-f0-9]{32}$/.test(name)
      ) {
        await mongoose.connection.dropDatabase();
        console.log("Temporary test database removed.");
      }
    } finally {
      await mongoose.disconnect();
    }
  })
  .catch((error) => {
    console.error("Test cleanup failed:", error);
    process.exitCode = 1;
  });
