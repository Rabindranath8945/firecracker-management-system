// Local only. No dotenv, Atlas or production data.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { ApiError } from "../common/errors/ApiErrors.js";
import { serializeSafeMigrationBson } from "../common/migration/migration-bson.js";
import SyncService from "../modules/sync/services/sync.service.js";
import {
  readProductForSync,
  PRODUCT_GUARD_COLLECTION,
} from "../modules/sync/services/product-sync.service.js";
import { readTaxonomyForSync } from "../modules/sync/services/taxonomy-sync.service.js";
import { SYNC_RECEIPT_COLLECTION } from "../modules/sync/repositories/sync-receipt.repository.js";
import type {
  SyncChange,
  SyncResult,
} from "../modules/sync/types/sync.types.js";

const dbName = "onehub_prd_sync_" + randomUUID().replace(/-/g, "");
const pattern = /^onehub_prd_sync_[a-f0-9]{32}$/;
let safeToDrop = false;
const oldProduct = process.env.ONEHUB_SYNC_PRODUCT_ENABLED;
const oldTaxonomy = process.env.ONEHUB_SYNC_TAXONOMY_ENABLED;
const oid = () => new Types.ObjectId();
const status = (n: number) => (e: unknown) =>
  e instanceof ApiError && e.statusCode === n;
const change = (
  operation: SyncChange["operation"],
  data: Record<string, unknown>,
): SyncChange => ({
  id: randomUUID(),
  entity: "PRODUCT",
  operation,
  data,
  createdAt: new Date().toISOString(),
});
const basic = (name: string) => ({
  name,
  unit: "pcs",
  purchasePrice: 50.25,
  sellingPrice: 75.5,
  minimumStock: 2,
});
function ack(result: SyncResult, expected: "APPLIED" | "REPLAYED" = "APPLIED") {
  assert.equal(result.success, true);
  assert.equal(result.syncedCount, 1);
  assert.equal(result.failedCount, 0);
  const a = result.acknowledgements[0];
  assert.equal(a.status, expected);
  assert.ok(a.revision && /^[a-f0-9]{64}$/.test(a.revision));
  return { ...a, revision: a.revision! };
}
function denied(
  result: SyncResult,
  code: SyncResult["conflicts"][number]["code"],
) {
  assert.equal(result.success, false);
  assert.equal(result.syncedCount, 0);
  assert.equal(result.acknowledgements.length, 0);
  assert.equal(result.conflicts[0]?.code, code);
}

async function main() {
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
    throw new Error("Test database not empty.");
  safeToDrop = true;
  console.log("ONEHUB PRODUCT SYNC TEST — LOCAL ONLY:", dbName);

  const a = oid(),
    b = oid(),
    ownerA = oid(),
    ownerB = oid(),
    staff = oid();
  const wa = {
    userId: String(ownerA),
    ownerId: String(ownerA),
    businessId: String(a),
  };
  const wb = {
    userId: String(ownerB),
    ownerId: String(ownerB),
    businessId: String(b),
  };
  const ws = { ...wa, userId: String(staff) };
  await db.collection("businesses").insertMany([
    {
      _id: a,
      businessId: "PRODUCT-A",
      owner: ownerA,
      status: "ACTIVE",
      isActive: true,
    },
    {
      _id: b,
      businessId: "PRODUCT-B",
      owner: ownerB,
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
      permissions: ["CATEGORIES"],
      status: "ACTIVE",
      isActive: true,
    },
  ]);
  await db.collection("settings").insertMany([
    {
      users: { businessId: "PRODUCT-A" },
      createdBy: ownerA,
      isActive: true,
      numbering: { product: "AAA" },
      tax: { enabled: true, defaultGST: 18 },
    },
    {
      users: { businessId: "PRODUCT-B" },
      createdBy: ownerB,
      isActive: true,
      numbering: { product: "BBB" },
      tax: { enabled: false, defaultGST: 5 },
    },
  ]);
  for (const name of [
    "categories",
    "subcategories",
    "products",
    SYNC_RECEIPT_COLLECTION,
  ])
    await db.createCollection(name);
  const cats = db.collection("categories"),
    subs = db.collection("subcategories"),
    products = db.collection("products");
  const receipts = db.collection(SYNC_RECEIPT_COLLECTION);
  await cats.createIndex({ businessId: 1, name: 1 }, { unique: true });
  await cats.createIndex({ businessId: 1, categoryCode: 1 }, { unique: true });
  await subs.createIndex(
    { businessId: 1, subCategoryCode: 1 },
    { unique: true },
  );
  await subs.createIndex(
    { businessId: 1, category: 1, name: 1 },
    { unique: true },
  );
  await products.createIndex(
    { businessId: 1, productCode: 1 },
    { unique: true },
  );
  await products.createIndex(
    { businessId: 1, category: 1, subCategory: 1, name: 1 },
    { unique: true },
  );
  await products.createIndex(
    { businessId: 1, barcode: 1 },
    {
      unique: true,
      partialFilterExpression: { barcode: { $type: "string", $gt: "" } },
    },
  );

  const ca = oid(),
    cb = oid(),
    other = oid(),
    inactive = oid(),
    raceParent = oid(),
    sa = oid();
  await cats.insertMany([
    {
      _id: ca,
      businessId: a,
      categoryCode: "CAT-0001",
      name: "Cycle",
      isActive: true,
      createdBy: ownerA,
    },
    {
      _id: other,
      businessId: a,
      categoryCode: "CAT-0002",
      name: "Other",
      isActive: true,
      createdBy: ownerA,
    },
    {
      _id: inactive,
      businessId: a,
      categoryCode: "CAT-0003",
      name: "Inactive",
      isActive: false,
      createdBy: ownerA,
    },
    {
      _id: raceParent,
      businessId: a,
      categoryCode: "CAT-0004",
      name: "Race",
      isActive: true,
      createdBy: ownerA,
    },
    {
      _id: cb,
      businessId: b,
      categoryCode: "CAT-0001",
      name: "Cycle",
      isActive: true,
      createdBy: ownerB,
    },
  ]);
  await subs.insertOne({
    _id: sa,
    businessId: a,
    category: ca,
    subCategoryCode: "SUB-0001",
    name: "Chain",
    isActive: true,
    createdBy: ownerA,
  });
  const historyA = oid(),
    historyB = oid();
  await products.insertMany([
    {
      _id: historyA,
      businessId: a,
      productCode: "AAA-0005",
      name: "Historical A",
      stock: 55,
      purchasePrice: 10,
      sellingPrice: 20,
      tax: 18,
      minimumStock: 1,
      unit: "PCS",
      isActive: true,
      isDeleted: false,
      createdBy: ownerA,
    },
    {
      _id: historyB,
      businessId: b,
      productCode: "BBB-0099",
      name: "Historical B",
      stock: 99,
      purchasePrice: 10,
      sellingPrice: 20,
      tax: 0,
      minimumStock: 1,
      unit: "PCS",
      isActive: true,
      isDeleted: false,
      createdBy: ownerB,
    },
  ]);
  for (const name of [
    "sales",
    "purchases",
    "stocktransactions",
    "customerpayments",
    "supplierpayments",
  ])
    await db.collection(name).insertMany([
      { businessId: a, amount: 90.5 },
      { businessId: b, amount: 99.9 },
    ]);
  const preserved = async () => {
    const out: Record<string, unknown> = {};
    for (const name of [
      "sales",
      "purchases",
      "stocktransactions",
      "customerpayments",
      "supplierpayments",
    ])
      out[name] = await db
        .collection(name)
        .find({}, { promoteValues: false })
        .sort({ _id: 1 })
        .toArray();
    out.history = await products
      .find({ _id: { $in: [historyA, historyB] } }, { promoteValues: false })
      .sort({ _id: 1 })
      .toArray();
    return serializeSafeMigrationBson(out);
  };
  const baseline = await preserved();
  const send = (workspace: typeof wa, item: SyncChange) =>
    SyncService.sync(workspace, {
      businessId: workspace.businessId,
      changes: [item],
    });
  const read = (workspace: typeof wa, id: string) =>
    readProductForSync(workspace, workspace.businessId, id);
  const first = change("CREATE", {
    ...basic("Offline (Chain)"),
    category: String(ca),
    subCategory: String(sa),
    barcode: "123456",
  });
  delete process.env.ONEHUB_SYNC_PRODUCT_ENABLED;
  denied(await send(wa, first), "PENDING_IMPLEMENTATION");
  process.env.ONEHUB_SYNC_PRODUCT_ENABLED = "true";
  denied(await send(wa, first), "NOT_READY"); // guard collection absent; no automatic creation
  assert.equal(await products.countDocuments(), 2);
  assert.equal(await receipts.countDocuments(), 0);
  await db.createCollection(PRODUCT_GUARD_COLLECTION);
  const applied = ack(await send(wa, first));
  const row = await read(wa, applied.serverId);
  assert.equal(row.revision, applied.revision);
  assert.equal(row.fields.productCode, "AAA-0006");
  assert.equal(row.fields.stock, 0);
  assert.equal(row.fields.tax, 18);
  assert.equal(row.fields.unit, "PCS");
  assert.equal(row.fields.purchasePrice, 50.25);
  assert.equal(
    ack(await send(wa, first), "REPLAYED").serverId,
    applied.serverId,
  );

  denied(
    await send(
      wa,
      change("CREATE", { ...basic("Duplicate barcode"), barcode: "123456" }),
    ),
    "CONFLICT",
  );
  denied(
    await send(
      wa,
      change("CREATE", {
        ...basic("offline (chain)"),
        category: String(ca),
        subCategory: String(sa),
      }),
    ),
    "CONFLICT",
  );
  denied(
    await send(
      wa,
      change("CREATE", { ...basic("Foreign"), category: String(cb) }),
    ),
    "CONFLICT",
  );
  denied(
    await send(
      wa,
      change("CREATE", {
        ...basic("Wrong parent"),
        category: String(other),
        subCategory: String(sa),
      }),
    ),
    "CONFLICT",
  );
  denied(
    await send(
      wa,
      change("CREATE", {
        ...basic("Inactive parent"),
        category: String(inactive),
      }),
    ),
    "CONFLICT",
  );
  denied(
    await send(
      wa,
      change("CREATE", { ...basic("Stock injection"), stock: 500 }),
    ),
    "VALIDATION_FAILED",
  );
  denied(
    await send(
      wa,
      change("CREATE", { ...basic("Invalid price"), sellingPrice: -1 }),
    ),
    "VALIDATION_FAILED",
  );
  denied(
    await send(ws, change("CREATE", basic("Forbidden"))),
    "PERMISSION_DENIED",
  );
  await assert.rejects(read(wb, applied.serverId), status(409));
  await assert.rejects(read(ws, applied.serverId), status(403));

  const otherTenant = ack(
    await send(
      wb,
      change("CREATE", {
        ...basic("Offline (Chain)"),
        category: String(cb),
        barcode: "123456",
      }),
    ),
  );
  const otherRow = await read(wb, otherTenant.serverId);
  assert.equal(otherRow.fields.productCode, "BBB-0100");
  assert.equal(otherRow.fields.tax, 0);
  assert.equal(otherRow.fields.barcode, "123456");
  // Missing settings fail closed; no fallback to another business.
  await db
    .collection("settings")
    .updateOne(
      { "users.businessId": "PRODUCT-B" },
      { $set: { isActive: false } },
    );
  denied(
    await send(wb, change("CREATE", basic("Missing settings"))),
    "CONFLICT",
  );
  await db
    .collection("settings")
    .updateOne(
      { "users.businessId": "PRODUCT-B" },
      { $set: { isActive: true } },
    );

  const edit = change("UPDATE", {
    serverId: applied.serverId,
    expectedRevision: applied.revision,
    patch: { sellingPrice: 82.5, minimumStock: 4 },
  });
  const changed = ack(await send(wa, edit));
  assert.equal((await read(wa, applied.serverId)).fields.tax, 18);
  assert.equal((await read(wa, applied.serverId)).fields.sellingPrice, 82.5);
  assert.equal(
    ack(await send(wa, edit), "REPLAYED").revision,
    changed.revision,
  );
  denied(
    await send(
      wa,
      change("UPDATE", {
        serverId: applied.serverId,
        expectedRevision: changed.revision,
        patch: { stock: 99 },
      }),
    ),
    "VALIDATION_FAILED",
  );
  denied(
    await send(
      wa,
      change("UPDATE", {
        serverId: applied.serverId,
        expectedRevision: changed.revision,
        patch: { tax: 101 },
      }),
    ),
    "VALIDATION_FAILED",
  );
  denied(
    await send(
      wa,
      change("UPDATE", {
        serverId: applied.serverId,
        expectedRevision: applied.revision,
        patch: { sellingPrice: 1 },
      }),
    ),
    "CONFLICT",
  );

  // Simulate an independent inventory operation on the disposable fixture.
  // Even without updating updatedAt, full BSON revision detects stock change.
  await products.updateOne(
    { _id: new Types.ObjectId(applied.serverId) },
    { $set: { stock: 7 } },
  );
  denied(
    await send(
      wa,
      change("UPDATE", {
        serverId: applied.serverId,
        expectedRevision: changed.revision,
        patch: { name: "Stale product" },
      }),
    ),
    "CONFLICT",
  );
  const withStock = await read(wa, applied.serverId);
  denied(
    await send(
      wa,
      change("DELETE", {
        serverId: applied.serverId,
        expectedRevision: withStock.revision,
      }),
    ),
    "CONFLICT",
  );
  const deactivated = ack(
    await send(
      wa,
      change("UPDATE", {
        serverId: applied.serverId,
        expectedRevision: withStock.revision,
        patch: { isActive: false },
      }),
    ),
  );
  assert.equal((await read(wa, applied.serverId)).fields.stock, 7);
  // Receipt failure rolls back metadata and guard; no inventory mutation.
  await db.command({
    collMod: SYNC_RECEIPT_COLLECTION,
    validator: { $jsonSchema: { required: ["testOnlyField"] } },
  });
  const rollback = change("UPDATE", {
    serverId: applied.serverId,
    expectedRevision: deactivated.revision,
    patch: { sellingPrice: 100 },
  });
  const guardsBefore = serializeSafeMigrationBson(
    await db
      .collection(PRODUCT_GUARD_COLLECTION)
      .findOne({ _id: a }, { promoteValues: false }),
  );
  const countBefore = await receipts.countDocuments();
  denied(await send(wa, rollback), "RETRY_REQUIRED");
  assert.equal(
    (await read(wa, applied.serverId)).revision,
    deactivated.revision,
  );
  assert.equal(await receipts.countDocuments(), countBefore);
  assert.equal(
    serializeSafeMigrationBson(
      await db
        .collection(PRODUCT_GUARD_COLLECTION)
        .findOne({ _id: a }, { promoteValues: false }),
    ),
    guardsBefore,
  );
  await db.command({ collMod: SYNC_RECEIPT_COLLECTION, validator: {} });
  ack(await send(wa, rollback));
  assert.equal((await read(wa, applied.serverId)).fields.stock, 7);

  // Remove fixture stock separately; only then is soft deletion permitted.
  await products.updateOne(
    { _id: new Types.ObjectId(applied.serverId) },
    { $set: { stock: 0 } },
  );
  const zero = await read(wa, applied.serverId);
  const remove = change("DELETE", {
    serverId: applied.serverId,
    expectedRevision: zero.revision,
  });
  const removed = ack(await send(wa, remove));
  assert.equal(
    ack(await send(wa, remove), "REPLAYED").revision,
    removed.revision,
  );
  assert.equal((await read(wa, applied.serverId)).fields.isDeleted, true);
  denied(
    await send(
      wa,
      change("UPDATE", {
        serverId: applied.serverId,
        expectedRevision: removed.revision,
        patch: { isActive: true },
      }),
    ),
    "CONFLICT",
  );
  denied(
    await send(
      wa,
      change("CREATE", { ...basic("Reserved barcode"), barcode: "123456" }),
    ),
    "CONFLICT",
  );

  // Case-insensitive duplicate race must have only one committed operation.
  const race = await Promise.all([
    send(wa, change("CREATE", basic("Parallel item"))),
    send(wa, change("CREATE", basic("parallel ITEM"))),
  ]);
  assert.equal(race.filter((v) => v.success).length, 1);
  assert.equal(
    await products.countDocuments({ businessId: a, name: /^parallel item$/i }),
    1,
  );
  process.env.ONEHUB_SYNC_TAXONOMY_ENABLED = "true";
  const parent = await readTaxonomyForSync(
    wa,
    wa.businessId,
    "CATEGORY",
    String(raceParent),
  );
  const parentDelete: SyncChange = {
    ...change("DELETE", {
      serverId: String(raceParent),
      expectedRevision: parent.revision,
    }),
    entity: "CATEGORY",
  };
  const parentRace = await Promise.all([
    send(
      wa,
      change("CREATE", {
        ...basic("Race product"),
        category: String(raceParent),
      }),
    ),
    send(wa, parentDelete),
  ]);
  assert.equal(parentRace.filter((v) => v.success).length, 1);
  const parentState = await cats.findOne({ _id: raceParent });
  const live = await products.countDocuments({
    businessId: a,
    category: raceParent,
    isActive: true,
    isDeleted: false,
  });
  assert.ok(parentState?.isActive === true || live === 0);
  assert.equal(await preserved(), baseline);
  console.log("ALL PRODUCT SYNC ISOLATION ASSERTIONS PASSED");
}
main()
  .catch((e) => {
    console.error(e);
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
      if (oldProduct === undefined)
        delete process.env.ONEHUB_SYNC_PRODUCT_ENABLED;
      else process.env.ONEHUB_SYNC_PRODUCT_ENABLED = oldProduct;
      if (oldTaxonomy === undefined)
        delete process.env.ONEHUB_SYNC_TAXONOMY_ENABLED;
      else process.env.ONEHUB_SYNC_TAXONOMY_ENABLED = oldTaxonomy;
      await mongoose.disconnect();
    }
  })
  .catch((e) => {
    console.error("Cleanup failed:", e);
    process.exitCode = 1;
  });
