// Local only. No dotenv, Atlas, production configuration or GitHub.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import mongoose, { Types } from "mongoose";
import { ApiError } from "../common/errors/ApiErrors.js";
import { serializeSafeMigrationBson } from "../common/migration/migration-bson.js";
import { BACKUP_COLLECTIONS } from "../modules/backup/constants/backup.constants.js";
import type {
  BackupPayload,
  RecordDocument,
} from "../modules/backup/interfaces/backup.interface.js";
import {
  encodeBackup,
  decodeBackup,
} from "../modules/backup/helpers/backup.codec.js";
import {
  recoverBusinessRecords,
  assertLocalRecoveryDatabase,
  RECOVERY_DB_PATTERN,
  RECEIPT_COLLECTION,
} from "../modules/backup/services/recovery.service.js";

const dbName = "onehub_recovery_" + randomUUID().replace(/-/g, "");
const key = randomBytes(32);
const oldKey = process.env.ONEHUB_BACKUP_SECRET;
const oid = () => new Types.ObjectId();
const status = (n: number) => (err: unknown) =>
  err instanceof ApiError && err.statusCode === n;
let safeToDrop = false;
let folder: string | undefined;

async function main() {
  process.env.ONEHUB_BACKUP_SECRET = key.toString("hex");
  await mongoose.connect(
    "mongodb://127.0.0.1:27018/" +
      dbName +
      "?replicaSet=onehubTestRS&directConnection=true",
    {
      autoCreate: false,
      autoIndex: false,
      serverSelectionTimeoutMS: 5000,
    },
  );
  const db = await assertLocalRecoveryDatabase();
  assert.equal(db.databaseName, dbName);
  if ((await db.listCollections().toArray()).length !== 0)
    throw new Error("Recovery test database is not empty.");
  safeToDrop = true;
  folder = await mkdtemp(join(tmpdir(), "onehub-recovery-test-"));
  const path = (name: string) => join(folder!, name + ".json");
  console.log("ONEHUB RECOVERY TEST — LOCAL ONLY:", dbName);
  for (const name of [
    "users",
    "businesses",
    "settings",
    ...BACKUP_COLLECTIONS,
    RECEIPT_COLLECTION,
  ])
    await db.createCollection(name);

  const a = oid(),
    owner = oid(),
    staff = oid(),
    b = oid();
  const wa = {
    businessId: String(a),
    ownerId: String(owner),
    userId: String(owner),
  };
  await db.collection("businesses").insertOne({
    _id: a,
    businessId: "RECOVERY-A",
    owner,
    status: "ACTIVE",
    isActive: true,
  });
  await db.collection("users").insertMany([
    {
      _id: owner,
      currentBusiness: a,
      status: "ACTIVE",
      isActive: true,
      role: "OWNER",
    },
    {
      _id: staff,
      owner,
      currentBusiness: a,
      status: "INACTIVE",
      isActive: false,
      role: "CUSTOM",
    },
  ]);
  await db.collection("settings").insertOne({
    users: { businessId: "RECOVERY-A" },
    createdBy: owner,
    isActive: true,
    dataManagement: { backupEnabled: true },
  });

  const category = oid(),
    subCategory = oid(),
    product = oid(),
    customer = oid(),
    supplier = oid(),
    sale = oid(),
    purchase = oid();
  const BSON = mongoose.mongo.BSON;
  const row = (_id: Types.ObjectId, data: RecordDocument) => ({
    _id,
    businessId: a,
    createdBy: staff,
    isActive: false,
    createdAt: new Date("2020-05-01T00:00:00Z"),
    ...data,
  });
  const payload: BackupPayload = {
    businessId: String(a),
    ownerId: String(owner),
    createdAt: "2020-05-02T00:00:00.000Z",
    collections: {
      categories: [row(category, { categoryCode: "CAT1", name: "Category" })],
      subcategories: [
        row(subCategory, { subCategoryCode: "SUB1", name: "Sub", category }),
      ],
      products: [
        row(product, {
          productCode: "PRD1",
          name: "Product",
          barcode: "1001",
          category,
          subCategory,
          stock: new BSON.Int32(8),
        }),
      ],
      customers: [
        row(customer, {
          customerCode: "CUS1",
          name: "Customer",
          mobile: "1000000001",
        }),
      ],
      suppliers: [
        row(supplier, {
          supplierCode: "SUP1",
          name: "Supplier",
          mobile: "1000000002",
        }),
      ],
      sales: [
        row(sale, {
          saleNo: "SALE1",
          invoiceNo: "INV1",
          customer,
          items: [
            { product, category, subCategory, quantity: new BSON.Int32(2) },
          ],
          grandTotal: BSON.Decimal128.fromString("90.50"),
          paidAmount: new BSON.Double(40),
          dueAmount: new BSON.Double(50.5),
        }),
      ],
      purchases: [
        row(purchase, {
          purchaseNo: "PUR1",
          invoiceNo: "PINV1",
          supplier,
          items: [{ product, quantity: new BSON.Int32(10) }],
          grandTotal: new BSON.Double(100),
        }),
      ],
      customerpayments: [
        row(oid(), {
          customer,
          referenceSale: sale,
          amount: new BSON.Double(10),
        }),
      ],
      supplierpayments: [
        row(oid(), {
          supplier,
          referencePurchase: purchase,
          amount: new BSON.Double(20),
        }),
      ],
      expenses: [
        row(oid(), {
          expenseNo: "EXP1",
          amount: BSON.Decimal128.fromString("19.50"),
        }),
      ],
      stocktransactions: [
        row(oid(), {
          product,
          referenceId: sale,
          type: "SALE",
          quantity: new BSON.Int32(2),
        }),
      ],
    },
  };
  const archive = encodeBackup(payload, key);
  const state = async () => {
    const snapshot: Record<string, unknown> = {};
    for (const name of [
      "users",
      "businesses",
      "settings",
      ...BACKUP_COLLECTIONS,
      RECEIPT_COLLECTION,
    ])
      snapshot[name] = await db
        .collection(name)
        .find({}, { promoteValues: false })
        .sort({ _id: 1 })
        .toArray();
    return serializeSafeMigrationBson(snapshot);
  };
  const initial = await state();
  const signed = (changes: Partial<BackupPayload["collections"]>) =>
    encodeBackup(
      { ...payload, collections: { ...payload.collections, ...changes } },
      key,
    );

  await assert.rejects(
    recoverBusinessRecords(
      { ...wa, businessId: String(b) },
      archive,
      path("wrong-scope"),
    ),
    status(403),
  );
  await assert.rejects(
    recoverBusinessRecords(
      { ...wa, userId: String(staff) },
      archive,
      path("staff"),
    ),
    status(403),
  );
  await assert.rejects(
    recoverBusinessRecords(wa, Buffer.from("invalid"), path("invalid")),
    status(400),
  );
  await assert.rejects(
    recoverBusinessRecords(
      wa,
      signed({
        products: [{ ...payload.collections.products[0], category: oid() }],
      }),
      path("missing-reference"),
    ),
    status(409),
  );
  await assert.rejects(
    recoverBusinessRecords(
      wa,
      signed({
        products: [
          ...payload.collections.products,
          { ...payload.collections.products[0], _id: oid() },
        ],
      }),
      path("duplicate-code"),
    ),
    status(409),
  );
  await assert.rejects(
    recoverBusinessRecords(
      wa,
      signed({
        sales: [{ ...payload.collections.sales[0], createdBy: oid() }],
      }),
      path("missing-user"),
    ),
    status(409),
  );
  await assert.rejects(
    recoverBusinessRecords(
      wa,
      signed({
        stocktransactions: [
          {
            ...payload.collections.stocktransactions[0],
            referenceId: purchase,
          },
        ],
      }),
      path("bad-stock-ref"),
    ),
    status(409),
  );
  assert.equal(await state(), initial);

  // Refuse even unrelated data and never overwrite an existing backup file.
  await db
    .collection("expenses")
    .insertOne({ businessId: b, marker: "foreign record" });
  const foreign = await state();
  await assert.rejects(
    recoverBusinessRecords(wa, archive, path("not-empty")),
    status(409),
  );
  assert.equal(await state(), foreign);
  await db
    .collection("expenses")
    .deleteOne({ businessId: b, marker: "foreign record" }); // fixture cleanup only
  assert.equal(await state(), initial);
  await writeFile(path("existing"), "do not overwrite", { flag: "wx" });
  await assert.rejects(recoverBusinessRecords(wa, archive, path("existing")), {
    code: "EEXIST",
  });
  assert.equal(await readFile(path("existing"), "utf8"), "do not overwrite");
  assert.equal(await state(), initial);

  // Force a real MongoDB validation failure after prior collection inserts.
  await db.command({
    collMod: "expenses",
    validator: { $jsonSchema: { required: ["recoveryTestOnly"] } },
  });
  await assert.rejects(
    recoverBusinessRecords(wa, archive, path("rollback")),
    (error: unknown) =>
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 121,
  );
  assert.equal(
    await state(),
    initial,
    "All inserted records and receipt must be rolled back",
  );
  const rollbackBackup = decodeBackup(await readFile(path("rollback")), key);
  assert.ok(
    BACKUP_COLLECTIONS.every(
      (name) => rollbackBackup.collections[name].length === 0,
    ),
  );
  await db.command({ collMod: "expenses", validator: {} });

  const result = await recoverBusinessRecords(wa, archive, path("safety"));
  assert.equal(result.restored, BACKUP_COLLECTIONS.length);
  assert.equal(await db.collection(RECEIPT_COLLECTION).countDocuments(), 1);
  for (const name of BACKUP_COLLECTIONS) {
    const actual: Record<string, unknown> | null = await db
      .collection(name)
      .findOne({}, { promoteValues: false });
    assert.equal(
      serializeSafeMigrationBson(actual),
      serializeSafeMigrationBson(payload.collections[name][0]),
    );
  }
  const pre = decodeBackup(await readFile(path("safety")), key);
  assert.equal(pre.businessId, String(a));
  assert.ok(
    BACKUP_COLLECTIONS.every((name) => pre.collections[name].length === 0),
  );
  const committed = await state();
  await assert.rejects(
    recoverBusinessRecords(wa, archive, path("repeat")),
    status(409),
  );
  assert.equal(await state(), committed);
  console.log("ALL CONTROLLED RECOVERY SAFETY ASSERTIONS PASSED");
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
        RECOVERY_DB_PATTERN.test(dbName) &&
        mongoose.connection.host === "127.0.0.1" &&
        mongoose.connection.port === 27018
      ) {
        await mongoose.connection.dropDatabase();
        console.log("Temporary recovery database removed.");
      }
      if (folder) await rm(folder, { recursive: true, force: true });
    } finally {
      if (oldKey === undefined) delete process.env.ONEHUB_BACKUP_SECRET;
      else process.env.ONEHUB_BACKUP_SECRET = oldKey;
      await mongoose.disconnect();
    }
  })
  .catch((error) => {
    console.error("Cleanup failed:", error);
    process.exitCode = 1;
  });
