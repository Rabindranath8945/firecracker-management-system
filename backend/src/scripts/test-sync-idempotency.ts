// Disposable local replica set only; no dotenv or production URI.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { ApiError } from "../common/errors/ApiErrors.js";
import { serializeSafeMigrationBson } from "../common/migration/migration-bson.js";
import SyncService from "../modules/sync/services/sync.service.js";
import { SYNC_RECEIPT_COLLECTION } from "../modules/sync/repositories/sync-receipt.repository.js";
import type { SyncReceipt } from "../modules/sync/repositories/sync-receipt.repository.js";
import type {
  SyncChange,
  SyncResult,
} from "../modules/sync/types/sync.types.js";

const dbName = "onehub_sync_idem_" + randomUUID().replace(/-/g, "");
const pattern = /^onehub_sync_idem_[a-f0-9]{32}$/;
let safeToDrop = false;
const oldFlag = process.env.ONEHUB_SYNC_CATEGORY_CREATE_ENABLED;
const oid = () => new Types.ObjectId();
const status = (n: number) => (e: unknown) =>
  e instanceof ApiError && e.statusCode === n;
const change = (name: string): SyncChange => ({
  id: randomUUID(),
  entity: "CATEGORY",
  operation: "CREATE",
  data: { name, isActive: true },
  createdAt: "2026-01-01T00:00:00.000Z",
});
function acknowledged(result: SyncResult, expected: "APPLIED" | "REPLAYED") {
  assert.equal(result.success, true);
  assert.equal(result.syncedCount, 1);
  assert.equal(result.failedCount, 0);
  assert.equal(result.syncedAt, null);
  assert.equal(result.acknowledgements.length, 1);
  assert.equal(result.acknowledgements[0].status, expected);
  assert.ok(/^[a-f0-9]{24}$/.test(result.acknowledgements[0].serverId));
  return result.acknowledgements[0];
}
function conflicted(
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
  console.log("ONEHUB SYNC IDEMPOTENCY TEST — LOCAL ONLY:", dbName);
  const a = oid(),
    b = oid(),
    ownerA = oid(),
    ownerB = oid(),
    staff = oid(),
    deniedStaff = oid();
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
  const wd = { ...wa, userId: String(deniedStaff) };
  await db.collection("businesses").insertMany([
    {
      _id: a,
      businessId: "SYNC-A",
      owner: ownerA,
      status: "ACTIVE",
      isActive: true,
    },
    {
      _id: b,
      businessId: "SYNC-B",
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
    {
      _id: deniedStaff,
      owner: ownerA,
      currentBusiness: a,
      role: "CUSTOM",
      permissions: [],
      status: "ACTIVE",
      isActive: true,
    },
  ]);
  await db.createCollection("categories");
  const categories = db.collection("categories");
  await categories.createIndex({ businessId: 1, name: 1 }, { unique: true });
  await categories.insertMany([
    {
      businessId: a,
      categoryCode: "CAT-0004",
      name: "Historical A",
      isActive: false,
      createdBy: ownerA,
    },
    {
      businessId: b,
      categoryCode: "CAT-0100",
      name: "Historical B",
      isActive: false,
      createdBy: ownerB,
    },
  ]);
  for (const name of [
    "sales",
    "purchases",
    "products",
    "stocktransactions",
    "customerpayments",
    "supplierpayments",
  ])
    await db.collection(name).insertMany([
      { businessId: a, amount: 90.5 },
      { businessId: b, amount: 99.9 },
    ]);
  const financialState = async () => {
    const out: Record<string, unknown> = {};
    for (const name of [
      "sales",
      "purchases",
      "products",
      "stocktransactions",
      "customerpayments",
      "supplierpayments",
    ])
      out[name] = await db
        .collection(name)
        .find({}, { promoteValues: false })
        .sort({ _id: 1 })
        .toArray();
    return serializeSafeMigrationBson(out);
  };
  const baseline = await financialState();
  const send = (
    workspace: typeof wa,
    item: SyncChange,
    businessId = workspace.businessId,
  ) => SyncService.sync(workspace, { businessId, changes: [item] });

  const first = change("Offline category");
  delete process.env.ONEHUB_SYNC_CATEGORY_CREATE_ENABLED;
  conflicted(await send(wa, first), "NOT_READY");
  assert.equal(await categories.countDocuments(), 2);
  process.env.ONEHUB_SYNC_CATEGORY_CREATE_ENABLED = "true";
  // No implicit receipt collection or missing production indexes.
  conflicted(await send(wa, first), "NOT_READY");
  assert.equal(await categories.countDocuments(), 2);
  assert.equal(
    (await db.listCollections({ name: SYNC_RECEIPT_COLLECTION }).toArray())
      .length,
    0,
  );
  await db.createCollection(SYNC_RECEIPT_COLLECTION);
  const receipts = db.collection<SyncReceipt>(SYNC_RECEIPT_COLLECTION);
  conflicted(await send(wa, first), "NOT_READY");
  assert.equal(await receipts.countDocuments(), 0);
  await categories.createIndex(
    { businessId: 1, categoryCode: 1 },
    { unique: true },
  );

  const applied = acknowledged(await send(wa, first), "APPLIED");
  const row: Record<string, unknown> | null = await categories.findOne({
    _id: new Types.ObjectId(applied.serverId),
    businessId: a,
  });
  assert.equal(row?.categoryCode, "CAT-0005");
  assert.equal(String(row?.createdBy), String(ownerA));
  const reordered = {
    ...first,
    data: { isActive: true, name: "Offline category" },
  };
  const replay = acknowledged(await send(wa, reordered), "REPLAYED");
  assert.equal(replay.serverId, applied.serverId);
  assert.equal(replay.committedAt, applied.committedAt);
  assert.equal(await receipts.countDocuments(), 1);
  assert.equal(await categories.countDocuments({ businessId: a }), 2);
  conflicted(
    await send(wa, { ...first, data: { name: "Changed payload" } }),
    "IDEMPOTENCY_CONFLICT",
  );
  conflicted(await send(ws, first), "IDEMPOTENCY_CONFLICT");
  conflicted(await send(wd, change("No permission")), "PERMISSION_DENIED");
  conflicted(await send(wa, change("Historical A")), "CONFLICT");
  conflicted(
    await send(wa, {
      ...change("Bad fields"),
      data: { name: "Bad fields", categoryCode: "FAKE" },
    }),
    "VALIDATION_FAILED",
  );
  conflicted(
    await send(wa, { ...change("Bad ID"), id: "queue-123" }),
    "VALIDATION_FAILED",
  );
  await assert.rejects(send(wa, first, String(b)), status(403));

  // The same signed-in queue ID in another business has independent scope.
  const other = acknowledged(await send(wb, first), "APPLIED");
  assert.notEqual(other.serverId, applied.serverId);
  assert.equal(
    (await categories.findOne({ _id: new Types.ObjectId(other.serverId) }))
      ?.categoryCode,
    "CAT-0101",
  );

  // Actual concurrent calls with the same ID must commit exactly once.
  const concurrent = change("Concurrent one");
  const results = await Promise.all([
    send(wa, concurrent),
    send(wa, concurrent),
  ]);
  assert.ok(
    results.every((result) => result.success && result.syncedCount === 1),
  );
  const acks = results.map((result) => result.acknowledgements[0]);
  assert.deepEqual(acks.map((ack) => ack.status).sort(), [
    "APPLIED",
    "REPLAYED",
  ]);
  assert.equal(acks[0].serverId, acks[1].serverId);
  assert.equal(
    await categories.countDocuments({ businessId: a, name: "Concurrent one" }),
    1,
  );
  assert.equal(
    await receipts.countDocuments({
      businessId: String(a),
      changeId: concurrent.id,
    }),
    1,
  );

  const distinct = await Promise.all([
    send(wa, change("Parallel A")),
    send(wa, change("Parallel B")),
  ]);
  assert.ok(
    distinct.every((result) => result.success && result.syncedCount === 1),
  );
  const codes = (await categories.find({ businessId: a }).toArray()).map(
    (doc) => doc.categoryCode,
  );
  assert.equal(new Set(codes).size, codes.length);

  // Force a receipt write failure after category insertion; the transaction
  // must not leave the category or a receipt. Retry the ORIGINAL UUID.
  await db.command({
    collMod: SYNC_RECEIPT_COLLECTION,
    validator: { $jsonSchema: { required: ["testRequiredField"] } },
  });
  const rollback = change("Rollback category");
  const beforeReceipts = await receipts.countDocuments();
  const beforeCategories = await categories.countDocuments();
  conflicted(await send(wa, rollback), "RETRY_REQUIRED");
  assert.equal(await categories.countDocuments(), beforeCategories);
  assert.equal(await receipts.countDocuments(), beforeReceipts);
  await db.command({ collMod: SYNC_RECEIPT_COLLECTION, validator: {} });
  acknowledged(await send(wa, rollback), "APPLIED");
  assert.equal(
    await categories.countDocuments({
      businessId: a,
      name: "Rollback category",
    }),
    1,
  );
  assert.equal(
    await receipts.countDocuments({
      businessId: String(a),
      changeId: rollback.id,
    }),
    1,
  );

  const mixed = await SyncService.sync(wa, {
    businessId: wa.businessId,
    changes: [
      change("Mixed category"),
      { ...change("Pending sale"), entity: "SALE" },
    ],
  });
  assert.equal(mixed.success, false);
  assert.equal(mixed.syncedCount, 1);
  assert.equal(mixed.failedCount, 1);
  assert.equal(mixed.conflicts[0].code, "PENDING_IMPLEMENTATION");
  assert.equal(mixed.acknowledgements[0].entity, "CATEGORY");
  const historical = await categories.findOne({
    businessId: a,
    name: "Historical A",
  });
  assert.equal(historical?.isActive, false);
  assert.equal(historical?.categoryCode, "CAT-0004");
  assert.equal(await financialState(), baseline);
  console.log("ALL DURABLE SYNC IDEMPOTENCY ASSERTIONS PASSED");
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
      if (oldFlag === undefined)
        delete process.env.ONEHUB_SYNC_CATEGORY_CREATE_ENABLED;
      else process.env.ONEHUB_SYNC_CATEGORY_CREATE_ENABLED = oldFlag;
      await mongoose.disconnect();
    }
  })
  .catch((e) => {
    console.error("Cleanup failed:", e);
    process.exitCode = 1;
  });
