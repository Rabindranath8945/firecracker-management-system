// Local disposable MongoDB replica set only. No dotenv or production access.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { ApiError } from "../common/errors/ApiErrors.js";
import { serializeSafeMigrationBson } from "../common/migration/migration-bson.js";
import SyncService from "../modules/sync/services/sync.service.js";
import { readCustomerForSync } from "../modules/sync/services/customer-sync.service.js";
import { SYNC_RECEIPT_COLLECTION } from "../modules/sync/repositories/sync-receipt.repository.js";
import type {
  SyncChange,
  SyncResult,
} from "../modules/sync/types/sync.types.js";

const dbName = "onehub_cus_sync_" + randomUUID().replace(/-/g, "");
const pattern = /^onehub_cus_sync_[a-f0-9]{32}$/;
const oldFlag = process.env.ONEHUB_SYNC_CUSTOMER_ENABLED;
let safeToDrop = false;
const oid = () => new Types.ObjectId();
const status = (n: number) => (e: unknown) =>
  e instanceof ApiError && e.statusCode === n;
const change = (
  operation: SyncChange["operation"],
  data: Record<string, unknown>,
): SyncChange => ({
  id: randomUUID(),
  entity: "CUSTOMER",
  operation,
  data,
  createdAt: new Date().toISOString(),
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
  console.log("ONEHUB CUSTOMER SYNC TEST — LOCAL ONLY:", dbName);

  const a = oid(),
    b = oid(),
    ownerA = oid(),
    ownerB = oid(),
    staff = oid(),
    allowedStaff = oid();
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
  const ws = { ...wa, userId: String(staff) },
    permitted = { ...wa, userId: String(allowedStaff) };
  await db.collection("businesses").insertMany([
    {
      _id: a,
      businessId: "CUS-A",
      owner: ownerA,
      status: "ACTIVE",
      isActive: true,
    },
    {
      _id: b,
      businessId: "CUS-B",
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
      permissions: ["PRODUCTS"],
      status: "ACTIVE",
      isActive: true,
    },
    {
      _id: allowedStaff,
      owner: ownerA,
      currentBusiness: a,
      role: "CUSTOM",
      permissions: ["CUSTOMERS"],
      status: "ACTIVE",
      isActive: true,
    },
  ]);
  await db.collection("settings").insertMany([
    {
      users: { businessId: "CUS-A" },
      createdBy: ownerA,
      isActive: true,
      numbering: { customer: "CA" },
    },
    {
      users: { businessId: "CUS-B" },
      createdBy: ownerB,
      isActive: true,
      numbering: { customer: "CB" },
    },
  ]);
  await db.createCollection("customers");
  await db.createCollection(SYNC_RECEIPT_COLLECTION);
  const customers = db.collection("customers"),
    receipts = db.collection(SYNC_RECEIPT_COLLECTION);
  await customers.createIndex(
    { businessId: 1, customerCode: 1 },
    { unique: true },
  );
  const historyA = oid(),
    historyB = oid();
  await customers.insertMany([
    {
      _id: historyA,
      businessId: a,
      customerCode: "CA-0005",
      name: "Historical",
      mobile: "9000000001",
      openingBalance: 90.5,
      creditLimit: 500,
      isActive: true,
      createdBy: ownerA,
    },
    {
      _id: historyB,
      businessId: b,
      customerCode: "CB-0099",
      name: "Historical",
      mobile: "9000000001",
      openingBalance: 250.25,
      creditLimit: 800,
      isActive: true,
      createdBy: ownerB,
    },
  ]);
  for (const name of [
    "sales",
    "customerpayments",
    "purchases",
    "supplierpayments",
    "stocktransactions",
  ])
    await db.collection(name).insertMany([
      { businessId: a, customer: historyA, amount: 90.5, marker: "original" },
      { businessId: b, customer: historyB, amount: 250.25, marker: "original" },
    ]);
  const financialState = async () => {
    const out: Record<string, unknown> = {};
    for (const name of [
      "sales",
      "customerpayments",
      "purchases",
      "supplierpayments",
      "stocktransactions",
    ])
      out[name] = await db
        .collection(name)
        .find({ marker: "original" }, { promoteValues: false })
        .sort({ _id: 1 })
        .toArray();
    return serializeSafeMigrationBson(out);
  };
  const initialFinancial = await financialState();
  const read = (workspace: typeof wa, id: string) =>
    readCustomerForSync(workspace, workspace.businessId, id);
  const send = (
    workspace: typeof wa,
    item: SyncChange,
    businessId = workspace.businessId,
  ) => SyncService.sync(workspace, { businessId, changes: [item] });

  const firstChange = change("CREATE", {
    name: "Offline customer",
    mobile: " 9000000002 ",
    creditLimit: 1000.5,
    email: "EXAMPLE@EXAMPLE.COM",
  });
  delete process.env.ONEHUB_SYNC_CUSTOMER_ENABLED;
  denied(await send(wa, firstChange), "PENDING_IMPLEMENTATION");
  process.env.ONEHUB_SYNC_CUSTOMER_ENABLED = "true";
  denied(await send(wa, firstChange), "NOT_READY"); // missing mobile unique index
  assert.equal(await customers.countDocuments(), 2);
  assert.equal(await receipts.countDocuments(), 0);
  await customers.createIndex({ businessId: 1, mobile: 1 }, { unique: true });

  const first = ack(await send(wa, firstChange));
  const firstRow = await read(wa, first.serverId);
  assert.equal(firstRow.revision, first.revision);
  assert.equal(firstRow.fields.customerCode, "CA-0006");
  assert.equal(firstRow.fields.mobile, "9000000002");
  assert.equal(firstRow.fields.openingBalance, 0);
  assert.equal(firstRow.fields.creditLimit, 1000.5);
  assert.equal(firstRow.fields.email, "example@example.com");
  assert.equal(
    ack(await send(wa, firstChange), "REPLAYED").serverId,
    first.serverId,
  );
  denied(
    await send(wa, {
      ...firstChange,
      data: { ...firstChange.data, name: "Different payload" },
    }),
    "IDEMPOTENCY_CONFLICT",
  );
  denied(await send(permitted, firstChange), "IDEMPOTENCY_CONFLICT");
  denied(
    await send(
      wa,
      change("CREATE", { name: "Duplicate", mobile: "9000000002" }),
    ),
    "CONFLICT",
  );
  denied(
    await send(
      wa,
      change("CREATE", {
        name: "Balance injection",
        mobile: "9000000003",
        openingBalance: 50,
      }),
    ),
    "VALIDATION_FAILED",
  );
  denied(
    await send(
      wa,
      change("CREATE", {
        name: "Code injection",
        mobile: "9000000003",
        customerCode: "FAKE",
      }),
    ),
    "VALIDATION_FAILED",
  );
  denied(
    await send(
      wa,
      change("CREATE", {
        name: "Invalid limit",
        mobile: "9000000003",
        creditLimit: 1.005,
      }),
    ),
    "VALIDATION_FAILED",
  );
  denied(
    await send(ws, change("CREATE", { name: "Denied", mobile: "9000000003" })),
    "PERMISSION_DENIED",
  );
  await assert.rejects(send(wa, firstChange, String(b)), status(403));
  await assert.rejects(read(wb, first.serverId), status(409));
  await assert.rejects(read(ws, first.serverId), status(403));

  // Same name is allowed by current customer policy, unique mobile mandatory.
  const staffCustomer = ack(
    await send(
      permitted,
      change("CREATE", { name: "Offline customer", mobile: "9000000003" }),
    ),
  );
  assert.equal(
    String(
      (
        await customers.findOne({
          _id: new Types.ObjectId(staffCustomer.serverId),
        })
      )?.createdBy,
    ),
    String(allowedStaff),
  );
  const otherTenant = ack(
    await send(
      wb,
      change("CREATE", { name: "Offline customer", mobile: "9000000002" }),
    ),
  );
  assert.equal(
    (await read(wb, otherTenant.serverId)).fields.customerCode,
    "CB-0100",
  );
  await db
    .collection("settings")
    .updateOne({ "users.businessId": "CUS-B" }, { $set: { isActive: false } });
  denied(
    await send(
      wb,
      change("CREATE", { name: "Missing settings", mobile: "9000000004" }),
    ),
    "CONFLICT",
  );
  await db
    .collection("settings")
    .updateOne({ "users.businessId": "CUS-B" }, { $set: { isActive: true } });

  const edit = change("UPDATE", {
    serverId: first.serverId,
    expectedRevision: first.revision,
    patch: {
      creditLimit: 2000.25,
      email: "EDIT@EXAMPLE.COM",
      address: "Updated address",
    },
  });
  const changed = ack(await send(wa, edit));
  assert.equal(
    ack(await send(wa, edit), "REPLAYED").revision,
    changed.revision,
  );
  assert.equal((await read(wa, first.serverId)).fields.creditLimit, 2000.25);
  assert.equal(
    (await read(wa, first.serverId)).fields.email,
    "edit@example.com",
  );
  denied(
    await send(
      wa,
      change("UPDATE", {
        serverId: first.serverId,
        expectedRevision: changed.revision,
        patch: { openingBalance: 0 },
      }),
    ),
    "VALIDATION_FAILED",
  );
  denied(
    await send(
      wa,
      change("UPDATE", {
        serverId: first.serverId,
        expectedRevision: changed.revision,
        patch: { mobile: "9000000003" },
      }),
    ),
    "CONFLICT",
  );
  denied(
    await send(
      wa,
      change("UPDATE", {
        serverId: first.serverId,
        expectedRevision: first.revision,
        patch: { name: "Stale" },
      }),
    ),
    "CONFLICT",
  );

  // Historical customer metadata allowed, but receivable and original history unchanged.
  const historical = await read(wa, String(historyA));
  denied(
    await send(
      wa,
      change("DELETE", {
        serverId: String(historyA),
        expectedRevision: historical.revision,
      }),
    ),
    "CONFLICT",
  );
  denied(
    await send(
      wa,
      change("UPDATE", {
        serverId: String(historyA),
        expectedRevision: historical.revision,
        patch: { isActive: false },
      }),
    ),
    "CONFLICT",
  );
  ack(
    await send(
      wa,
      change("UPDATE", {
        serverId: String(historyA),
        expectedRevision: historical.revision,
        patch: { address: "New address" },
      }),
    ),
  );
  assert.equal((await read(wa, String(historyA))).fields.openingBalance, 90.5);
  assert.equal(
    (await read(wb, String(historyB))).fields.openingBalance,
    250.25,
  );

  // Simulate a separate local ledger operation on a test fixture only.
  await customers.updateOne(
    { _id: new Types.ObjectId(first.serverId) },
    { $set: { openingBalance: 42.5 } },
  );
  denied(
    await send(
      wa,
      change("UPDATE", {
        serverId: first.serverId,
        expectedRevision: changed.revision,
        patch: { name: "Stale due" },
      }),
    ),
    "CONFLICT",
  );
  const due = await read(wa, first.serverId);
  denied(
    await send(
      wa,
      change("DELETE", {
        serverId: first.serverId,
        expectedRevision: due.revision,
      }),
    ),
    "CONFLICT",
  );
  const withDue = ack(
    await send(
      wa,
      change("UPDATE", {
        serverId: first.serverId,
        expectedRevision: due.revision,
        patch: { creditLimit: 2500 },
      }),
    ),
  );
  assert.equal((await read(wa, first.serverId)).fields.openingBalance, 42.5);

  // Inject actual receipt validation failure after customer update.
  await db.command({
    collMod: SYNC_RECEIPT_COLLECTION,
    validator: { $jsonSchema: { required: ["testOnlyField"] } },
  });
  const rollback = change("UPDATE", {
    serverId: first.serverId,
    expectedRevision: withDue.revision,
    patch: { city: "Test city" },
  });
  const before = await receipts.countDocuments();
  denied(await send(wa, rollback), "RETRY_REQUIRED");
  assert.equal(await receipts.countDocuments(), before);
  assert.equal((await read(wa, first.serverId)).revision, withDue.revision);
  await db.command({ collMod: SYNC_RECEIPT_COLLECTION, validator: {} });
  ack(await send(wa, rollback));
  assert.equal((await read(wa, first.serverId)).fields.openingBalance, 42.5);

  // Fixture-only balance cleared independently; soft-deactivate at zero.
  await customers.updateOne(
    { _id: new Types.ObjectId(first.serverId) },
    { $set: { openingBalance: 0 } },
  );
  const zero = await read(wa, first.serverId);
  const remove = change("DELETE", {
    serverId: first.serverId,
    expectedRevision: zero.revision,
  });
  const inactive = ack(await send(wa, remove));
  assert.equal(
    ack(await send(wa, remove), "REPLAYED").revision,
    inactive.revision,
  );
  assert.equal((await read(wa, first.serverId)).fields.isActive, false);
  denied(
    await send(
      wa,
      change("CREATE", { name: "Reserved mobile", mobile: "9000000002" }),
    ),
    "CONFLICT",
  );
  const duplicateRace = await Promise.all([
    send(wa, change("CREATE", { name: "Race A", mobile: "9000000005" })),
    send(wa, change("CREATE", { name: "Race B", mobile: "9000000005" })),
  ]);
  assert.equal(duplicateRace.filter((r) => r.success).length, 1);
  assert.equal(
    await customers.countDocuments({ businessId: a, mobile: "9000000005" }),
    1,
  );

  // Actual concurrent local transactions: a synthetic ledger update matches
  // the active customer and writes its sale fixture atomically. Exactly one
  // of deactivation and due creation may succeed. No original records touched.
  const race = ack(
    await send(
      wa,
      change("CREATE", { name: "Ledger race", mobile: "9000000006" }),
    ),
  );
  const raceId = new Types.ObjectId(race.serverId);
  const session = await mongoose.startSession();
  let outcomes: [SyncResult, boolean | undefined];
  try {
    outcomes = await Promise.all([
      send(
        wa,
        change("DELETE", {
          serverId: race.serverId,
          expectedRevision: race.revision,
        }),
      ),
      session.withTransaction(
        async () => {
          const result = await customers.updateOne(
            { _id: raceId, businessId: a, isActive: true, openingBalance: 0 },
            { $set: { openingBalance: 5 } },
            { session },
          );
          if (!result.matchedCount) return false;
          await db
            .collection("sales")
            .insertOne(
              {
                businessId: a,
                customer: raceId,
                amount: 5,
                marker: "race-fixture",
              },
              { session },
            );
          return true;
        },
        { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } },
      ),
    ]);
  } finally {
    await session.endSession();
  }
  assert.equal(Number(outcomes[0].success) + Number(outcomes[1] === true), 1);
  const raceRow = await read(wa, race.serverId);
  assert.ok(
    raceRow.fields.isActive === true || raceRow.fields.openingBalance === 0,
  );
  assert.equal(
    await db.collection("sales").countDocuments({ marker: "race-fixture" }),
    outcomes[1] === true ? 1 : 0,
  );
  assert.equal(await financialState(), initialFinancial);
  assert.equal(
    (await read(wb, String(historyB))).fields.openingBalance,
    250.25,
  );
  console.log("ALL CUSTOMER SYNC ISOLATION ASSERTIONS PASSED");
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
        delete process.env.ONEHUB_SYNC_CUSTOMER_ENABLED;
      else process.env.ONEHUB_SYNC_CUSTOMER_ENABLED = oldFlag;
      await mongoose.disconnect();
    }
  })
  .catch((e) => {
    console.error("Cleanup failed:", e);
    process.exitCode = 1;
  });
