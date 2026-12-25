// Local disposable MongoDB replica set only. No dotenv or production access.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { ApiError } from "../common/errors/ApiErrors.js";
import { serializeSafeMigrationBson } from "../common/migration/migration-bson.js";
import SyncService from "../modules/sync/services/sync.service.js";
import {
  readSupplierForSync,
  SUPPLIER_GUARD_COLLECTION,
} from "../modules/sync/services/supplier-sync.service.js";
import { SYNC_RECEIPT_COLLECTION } from "../modules/sync/repositories/sync-receipt.repository.js";
import SupplierRepository from "../modules/supplier/repositories/supplier.repository.js";
import type {
  SyncChange,
  SyncResult,
} from "../modules/sync/types/sync.types.js";

const dbName = "onehub_sup_sync_" + randomUUID().replace(/-/g, "");
const pattern = /^onehub_sup_sync_[a-f0-9]{32}$/;
const oldFlag = process.env.ONEHUB_SYNC_SUPPLIER_ENABLED;
let safeToDrop = false;
const oid = () => new Types.ObjectId();
const status = (n: number) => (e: unknown) =>
  e instanceof ApiError && e.statusCode === n;
const change = (
  operation: SyncChange["operation"],
  data: Record<string, unknown>,
): SyncChange => ({
  id: randomUUID(),
  entity: "SUPPLIER",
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
  console.log("ONEHUB SUPPLIER SYNC TEST — LOCAL ONLY:", dbName);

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
      businessId: "SUP-A",
      owner: ownerA,
      status: "ACTIVE",
      isActive: true,
    },
    {
      _id: b,
      businessId: "SUP-B",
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
      permissions: ["SUPPLIERS"],
      status: "ACTIVE",
      isActive: true,
    },
  ]);
  await db.collection("settings").insertMany([
    {
      users: { businessId: "SUP-A" },
      createdBy: ownerA,
      isActive: true,
      numbering: { supplier: "SA" },
    },
    {
      users: { businessId: "SUP-B" },
      createdBy: ownerB,
      isActive: true,
      numbering: { supplier: "SB" },
    },
  ]);
  await db.createCollection("suppliers");
  await db.createCollection(SYNC_RECEIPT_COLLECTION);
  const suppliers = db.collection("suppliers"),
    receipts = db.collection(SYNC_RECEIPT_COLLECTION);
  await suppliers.createIndex(
    { businessId: 1, supplierCode: 1 },
    { unique: true },
  );
  const historyA = oid(),
    historyB = oid(),
    settled = oid();
  await suppliers.insertMany([
    {
      _id: historyA,
      businessId: a,
      supplierCode: "SA-0005",
      name: "Historical",
      mobile: "9000000001",
      openingBalance: 100,
      isActive: true,
      createdBy: ownerA,
    },
    {
      _id: settled,
      businessId: a,
      supplierCode: "SA-0006",
      name: "Settled historical duplicate",
      mobile: "9000000001",
      openingBalance: 40,
      isActive: true,
      createdBy: ownerA,
    },
    {
      _id: historyB,
      businessId: b,
      supplierCode: "SB-0099",
      name: "Historical",
      mobile: "9000000001",
      openingBalance: 20,
      isActive: true,
      createdBy: ownerB,
    },
  ]);
  const purchases = db.collection("purchases"),
    payments = db.collection("supplierpayments");
  await purchases.insertMany([
    {
      businessId: a,
      supplier: historyA,
      grandTotal: 150,
      paidAmount: 30,
      dueAmount: 120,
      isActive: true,
      marker: "original",
    },
    {
      businessId: a,
      supplier: historyA,
      grandTotal: 999,
      paidAmount: 0,
      dueAmount: 999,
      isActive: false,
      marker: "original",
    },
    {
      businessId: b,
      supplier: historyB,
      grandTotal: 70,
      paidAmount: 10,
      dueAmount: 60,
      isActive: true,
      marker: "original",
    },
  ]);
  await payments.insertMany([
    {
      businessId: a,
      supplier: historyA,
      amount: 50,
      paymentType: "PREVIOUS_DUE",
      isActive: true,
      marker: "original",
    },
    {
      businessId: a,
      supplier: historyA,
      amount: 30,
      paymentType: "CURRENT_PURCHASE",
      isActive: true,
      marker: "original",
    },
    {
      businessId: a,
      supplier: historyA,
      amount: 999,
      paymentType: "PREVIOUS_DUE",
      isActive: false,
      marker: "original",
    },
    {
      businessId: a,
      supplier: settled,
      amount: 40,
      paymentType: "PREVIOUS_DUE",
      isActive: true,
      marker: "original",
    },
    {
      businessId: b,
      supplier: historyB,
      amount: 10,
      paymentType: "PREVIOUS_DUE",
      isActive: true,
      marker: "original",
    },
  ]);
  for (const name of ["sales", "customerpayments", "stocktransactions"])
    await db.collection(name).insertMany([
      { businessId: a, amount: 90.5, marker: "original" },
      { businessId: b, amount: 250.25, marker: "original" },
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
    readSupplierForSync(workspace, workspace.businessId, id);
  const send = (
    workspace: typeof wa,
    item: SyncChange,
    businessId = workspace.businessId,
  ) => SyncService.sync(workspace, { businessId, changes: [item] });

  const firstChange = change("CREATE", {
    name: "Offline supplier",
    mobile: " 9000000002 ",
    email: "EXAMPLE@EXAMPLE.COM",
  });
  delete process.env.ONEHUB_SYNC_SUPPLIER_ENABLED;
  denied(await send(wa, firstChange), "PENDING_IMPLEMENTATION");
  process.env.ONEHUB_SYNC_SUPPLIER_ENABLED = "true";
  denied(await send(wa, firstChange), "NOT_READY"); // missing guard collection
  assert.equal(await suppliers.countDocuments(), 3);
  assert.equal(await receipts.countDocuments(), 0);
  await db.createCollection(SUPPLIER_GUARD_COLLECTION);

  const first = ack(await send(wa, firstChange));
  const firstRow = await read(wa, first.serverId);
  assert.equal(firstRow.revision, first.revision);
  assert.equal(firstRow.fields.supplierCode, "SA-0007");
  assert.equal(firstRow.fields.mobile, "9000000002");
  assert.equal(firstRow.fields.openingBalance, 0);
  assert.equal(firstRow.fields.currentDue, 0);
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
        supplierCode: "FAKE",
      }),
    ),
    "VALIDATION_FAILED",
  );
  denied(
    await send(
      wa,
      change("CREATE", {
        name: "Due injection",
        mobile: "9000000003",
        currentDue: 1,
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
  denied(
    await send(
      wb,
      change("UPDATE", {
        serverId: first.serverId,
        expectedRevision: first.revision,
        patch: { name: "Foreign edit" },
      }),
    ),
    "CONFLICT",
  );
  denied(
    await send(
      ws,
      change("DELETE", {
        serverId: first.serverId,
        expectedRevision: first.revision,
      }),
    ),
    "PERMISSION_DENIED",
  );

  // Same name is allowed by current supplier policy, new duplicates rejected; historical duplicates retained.
  const staffSupplier = ack(
    await send(
      permitted,
      change("CREATE", { name: "Offline supplier", mobile: "9000000003" }),
    ),
  );
  assert.equal(
    String(
      (
        await suppliers.findOne({
          _id: new Types.ObjectId(staffSupplier.serverId),
        })
      )?.createdBy,
    ),
    String(allowedStaff),
  );
  const otherTenant = ack(
    await send(
      wb,
      change("CREATE", { name: "Offline supplier", mobile: "9000000002" }),
    ),
  );
  assert.equal(
    (await read(wb, otherTenant.serverId)).fields.supplierCode,
    "SB-0100",
  );
  await db
    .collection("settings")
    .updateOne({ "users.businessId": "SUP-B" }, { $set: { isActive: false } });
  denied(
    await send(
      wb,
      change("CREATE", { name: "Missing settings", mobile: "9000000004" }),
    ),
    "CONFLICT",
  );
  await db
    .collection("settings")
    .updateOne({ "users.businessId": "SUP-B" }, { $set: { isActive: true } });

  const edit = change("UPDATE", {
    serverId: first.serverId,
    expectedRevision: first.revision,
    patch: { email: "EDIT@EXAMPLE.COM", address: "Updated address" },
  });
  const changed = ack(await send(wa, edit));
  assert.equal(
    ack(await send(wa, edit), "REPLAYED").revision,
    changed.revision,
  );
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

  // Historical duplicates may remain; no new duplicate is introduced.
  const historical = await read(wa, String(historyA));
  assert.equal(historical.fields.openingBalance, 100);
  assert.equal(historical.fields.currentDue, 170);
  assert.equal((await read(wb, String(historyB))).fields.currentDue, 70);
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
        patch: { address: "New address", mobile: "9000000001" },
      }),
    ),
  );
  denied(
    await send(
      wa,
      change("CREATE", { name: "Duplicate history", mobile: "9000000001" }),
    ),
    "CONFLICT",
  );
  assert.equal(
    await suppliers.countDocuments({ businessId: a, mobile: "9000000001" }),
    2,
  );
  const settledRow = await read(wa, String(settled));
  assert.equal(settledRow.fields.currentDue, 0);
  ack(
    await send(
      wa,
      change("DELETE", {
        serverId: String(settled),
        expectedRevision: settledRow.revision,
      }),
    ),
  );
  const inactiveSettled = await read(wa, String(settled));
  assert.equal(inactiveSettled.fields.isActive, false);
  assert.equal(inactiveSettled.fields.openingBalance, 40);

  // A real supplier ledger lock plus a synthetic local purchase fixture.
  const firstId = new Types.ObjectId(first.serverId),
    dueId = oid();
  const ledger = await mongoose.startSession();
  try {
    await ledger.withTransaction(async () => {
      await SupplierRepository.lockPaymentLedger(
        first.serverId,
        wa.businessId,
        ledger,
      );
      await purchases.insertOne(
        {
          _id: dueId,
          businessId: a,
          supplier: firstId,
          grandTotal: 42.5,
          paidAmount: 0,
          dueAmount: 42.5,
          isActive: true,
        },
        { session: ledger },
      );
    });
  } finally {
    await ledger.endSession();
  }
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
  assert.equal(due.fields.openingBalance, 0);
  assert.equal(due.fields.currentDue, 42.5);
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
        patch: { city: "Test city" },
      }),
    ),
  );

  // Force receipt write failure; supplier and guard changes must both roll back.
  await db.command({
    collMod: SYNC_RECEIPT_COLLECTION,
    validator: { $jsonSchema: { required: ["testOnlyField"] } },
  });
  const rollback = change("UPDATE", {
    serverId: first.serverId,
    expectedRevision: withDue.revision,
    patch: { address: "Rollback address" },
  });
  const before = await receipts.countDocuments();
  const guardBefore = await db
    .collection(SUPPLIER_GUARD_COLLECTION)
    .findOne({ _id: a });
  denied(await send(wa, rollback), "RETRY_REQUIRED");
  assert.equal(await receipts.countDocuments(), before);
  assert.deepEqual(
    await db.collection(SUPPLIER_GUARD_COLLECTION).findOne({ _id: a }),
    guardBefore,
  );
  assert.equal((await read(wa, first.serverId)).revision, withDue.revision);
  await db.command({ collMod: SYNC_RECEIPT_COLLECTION, validator: {} });
  ack(await send(wa, rollback));
  assert.equal((await read(wa, first.serverId)).fields.currentDue, 42.5);

  // Malformed ledger values fail closed rather than being ignored by $sum.
  await purchases.updateOne({ _id: dueId }, { $set: { dueAmount: "42.5" } });
  await assert.rejects(read(wa, first.serverId), status(409));
  denied(
    await send(
      wa,
      change("DELETE", {
        serverId: first.serverId,
        expectedRevision: withDue.revision,
      }),
    ),
    "CONFLICT",
  );
  await purchases.updateOne(
    { _id: dueId },
    { $set: { dueAmount: 42.5, isActive: false } },
  );
  const zero = await read(wa, first.serverId);
  assert.equal(zero.fields.currentDue, 0);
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
    await suppliers.countDocuments({ businessId: a, mobile: "9000000005" }),
    1,
  );

  // Concurrent purchase fixture and deactivation share the actual supplier lock.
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
          const active = await suppliers.findOne(
            { _id: raceId, businessId: a, isActive: true },
            { session },
          );
          if (!active) return false;
          await SupplierRepository.lockPaymentLedger(
            race.serverId,
            wa.businessId,
            session,
          );
          await purchases.insertOne(
            {
              businessId: a,
              supplier: raceId,
              grandTotal: 5,
              paidAmount: 0,
              dueAmount: 5,
              isActive: true,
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
    raceRow.fields.isActive === true || raceRow.fields.currentDue === 0,
  );
  assert.equal(
    await purchases.countDocuments({ marker: "race-fixture" }),
    outcomes[1] === true ? 1 : 0,
  );
  assert.equal(await financialState(), initialFinancial);
  assert.equal((await read(wb, String(historyB))).fields.currentDue, 70);
  console.log("ALL SUPPLIER SYNC ISOLATION ASSERTIONS PASSED");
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
        delete process.env.ONEHUB_SYNC_SUPPLIER_ENABLED;
      else process.env.ONEHUB_SYNC_SUPPLIER_ENABLED = oldFlag;
      await mongoose.disconnect();
    }
  })
  .catch((e) => {
    console.error("Cleanup failed:", e);
    process.exitCode = 1;
  });
