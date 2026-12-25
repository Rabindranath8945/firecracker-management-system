// LOCAL ONLY. No dotenv, configured MongoDB URI or production access.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { ApiError } from "../common/errors/ApiErrors.js";
import { serializeSafeMigrationBson } from "../common/migration/migration-bson.js";
import { validateSyncRequest } from "../modules/sync/validator/sync.validator.js";
import SyncService from "../modules/sync/services/sync.service.js";
import { MAX_SYNC_CHANGES } from "../modules/sync/constants/sync.constants.js";
import type { SyncChange } from "../modules/sync/types/sync.types.js";

const pattern = /^onehub_sync_test_[a-f0-9]{32}$/;
const dbName = "onehub_sync_test_" + randomUUID().replace(/-/g, "");
const oid = () => new Types.ObjectId();
const status = (n: number) => (e: unknown) =>
  e instanceof ApiError && e.statusCode === n;
let safeToDrop = false;

function change(
  id: string,
  entity: SyncChange["entity"] = "PRODUCT",
): SyncChange {
  return {
    id,
    entity,
    operation: "CREATE",
    data: { name: "Offline item" },
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}
function testValidation() {
  const businessId = String(oid());
  const make = (changes: unknown) => ({ businessId, changes });
  const good = change("queue-1");
  assert.deepEqual(validateSyncRequest(make([good])), make([good]));
  assert.deepEqual(validateSyncRequest(make([])), make([]));
  for (const invalid of [
    undefined,
    null,
    {},
    { changes: [] },
    { businessId, changes: null },
    { businessId: "PUBLIC-CODE", changes: [] },
    { ...make([]), ownerId: "injected" },
    make([null]),
    make([{ ...good, id: "" }]),
    make([{ ...good, id: "with space" }]),
    make([{ ...good, entity: "USERS" }]),
    make([{ ...good, operation: "REPLACE" }]),
    make([{ ...good, createdAt: "invalid" }]),
    make([{ ...good, createdAt: "2026-01-01" }]),
    make([{ ...good, data: [] }]),
    make([{ ...good, data: { $set: { stock: 200 } } }]),
    make([{ ...good, data: { "nested.value": 3 } }]),
    make([{ ...good, data: { items: [{ businessId }] } }]),
    make([{ ...good, data: { createdBy: "spoofed" } }]),
    make([{ ...good, data: JSON.parse('{"__proto__":{"owner":true}}') }]),
    make([{ ...good, data: { amount: Infinity } }]),
    make([good, { ...good, entity: "SALE" }]),
  ])
    assert.throws(() => validateSyncRequest(invalid), status(400));
  assert.throws(
    () =>
      validateSyncRequest(
        make(
          Array.from({ length: MAX_SYNC_CHANGES + 1 }, (_, i) =>
            change("item-" + i),
          ),
        ),
      ),
    status(413),
  );
  assert.throws(
    () =>
      validateSyncRequest(
        make([{ ...good, data: { text: "a".repeat(65_000) } }]),
      ),
    status(413),
  );
  let nested: unknown = {};
  for (let i = 0; i < 20; i++) nested = { x: nested };
  assert.throws(
    () => validateSyncRequest(make([{ ...good, data: nested }])),
    status(413),
  );
  console.log("ALL SYNC REQUEST VALIDATION ASSERTIONS PASSED");
}

async function main() {
  testValidation();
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
  if ((await db.listCollections().toArray()).length !== 0)
    throw new Error("Test database is not empty.");
  safeToDrop = true;
  console.log("ONEHUB SYNC BOUNDARY TEST — LOCAL ONLY:", dbName);

  const a = oid(),
    b = oid(),
    c = oid(),
    ownerA = oid(),
    ownerB = oid(),
    staff = oid(),
    outsider = oid();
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
    {
      _id: c,
      businessId: "SYNC-C",
      owner: ownerA,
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
      permissions: ["PRODUCTS", "CATEGORIES"],
      status: "ACTIVE",
      isActive: true,
    },
    {
      _id: outsider,
      owner: ownerB,
      currentBusiness: a,
      role: "CUSTOM",
      permissions: ["PRODUCTS"],
      status: "ACTIVE",
      isActive: true,
    },
  ]);
  for (const name of [
    "products",
    "sales",
    "purchases",
    "customers",
    "suppliers",
    "expenses",
    "stocktransactions",
    "customerpayments",
    "supplierpayments",
  ]) {
    await db.collection(name).insertMany([
      { businessId: a, marker: "A", value: 90.5, isActive: false },
      { businessId: b, marker: "B", value: 500 },
    ]);
  }
  const dataState = async () => {
    const data: Record<string, unknown> = {};
    const names = (await db.listCollections().toArray())
      .map((v) => v.name)
      .sort();
    for (const name of names)
      data[name] = await db
        .collection(name)
        .find({}, { promoteValues: false })
        .sort({ _id: 1 })
        .toArray();
    return serializeSafeMigrationBson(data);
  };
  const initial = await dataState();
  const send = (
    workspace: typeof wa,
    changes: SyncChange[],
    businessId = workspace.businessId,
  ) => SyncService.sync(workspace, { businessId, changes });

  const empty = await send(wa, []);
  assert.equal(empty.success, true);
  assert.equal(empty.syncedCount, 0);
  assert.equal(empty.syncedAt, null);
  const changes = [
    change("p"),
    change("s", "SALE"),
    change("payment", "PAYMENT"),
    change("cp", "CUSTOMER_PAYMENT"),
    change("stock", "STOCK"),
    change("sub", "SUB_CATEGORY"),
  ];
  const ownerResult = await send(wa, changes);
  assert.equal(ownerResult.success, false);
  assert.equal(ownerResult.syncedCount, 0);
  assert.equal(ownerResult.failedCount, changes.length);
  assert.equal(ownerResult.syncedAt, null);
  assert.deepEqual(
    ownerResult.conflicts.map((c) => c.code),
    [
      "PENDING_IMPLEMENTATION",
      "PENDING_IMPLEMENTATION",
      "UNSUPPORTED_ENTITY",
      "PENDING_IMPLEMENTATION",
      "PENDING_IMPLEMENTATION",
      "PENDING_IMPLEMENTATION",
    ],
  );
  const staffResult = await send(ws, changes);
  assert.deepEqual(
    staffResult.conflicts.map((c) => c.code),
    [
      "PENDING_IMPLEMENTATION",
      "PERMISSION_DENIED",
      "UNSUPPORTED_ENTITY",
      "PERMISSION_DENIED",
      "PENDING_IMPLEMENTATION",
      "PENDING_IMPLEMENTATION",
    ],
  );
  const retry = await send(wa, changes);
  assert.deepEqual(retry.conflicts, ownerResult.conflicts);
  assert.equal(retry.syncedCount, 0);
  assert.equal((await send(wb, [change("p")])).syncedCount, 0);
  await assert.rejects(send(wa, [], String(b)), status(403));
  await assert.rejects(
    send({ ...wa, businessId: String(b) }, [change("p")]),
    status(403),
  );
  await assert.rejects(
    send({ ...wa, ownerId: String(ownerB) }, []),
    status(403),
  );
  await assert.rejects(
    send({ ...wa, userId: String(outsider) }, []),
    status(403),
  );
  await assert.rejects(send(wa, [change("same"), change("same")]), status(400));
  await assert.rejects(SyncService.sync(wa, { changes: [] }), status(400));
  assert.equal(
    await dataState(),
    initial,
    "No sync request may mutate records",
  );

  // User switches to another business owned by the same owner. Old queues
  // must still be rejected until their original business is selected.
  await db
    .collection("users")
    .updateOne({ _id: ownerA }, { $set: { currentBusiness: c } });
  await assert.rejects(send(wa, [change("p")]), status(403));
  const wc = { ...wa, businessId: String(c) };
  await assert.rejects(send(wc, [change("p")], String(a)), status(403));
  await db
    .collection("users")
    .updateOne({ _id: ownerA }, { $set: { currentBusiness: a } });
  await db
    .collection("users")
    .updateOne({ _id: staff }, { $set: { isActive: false } });
  await assert.rejects(send(ws, []), status(403));
  await db
    .collection("users")
    .updateOne({ _id: staff }, { $set: { isActive: true } });
  await db
    .collection("businesses")
    .updateOne({ _id: a }, { $set: { isActive: false } });
  await assert.rejects(send(wa, []), status(403));
  await db
    .collection("businesses")
    .updateOne({ _id: a }, { $set: { isActive: true } });
  assert.equal(await dataState(), initial);
  console.log("ALL SYNC BOUNDARY ISOLATION ASSERTIONS PASSED");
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
      await mongoose.disconnect();
    }
  })
  .catch((e) => {
    console.error("Cleanup failed:", e);
    process.exitCode = 1;
  });
