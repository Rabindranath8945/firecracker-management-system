// Local replica-set test only; no dotenv, configured production URI or GitHub.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { ApiError } from "../common/errors/ApiErrors.js";
import { serializeSafeMigrationBson } from "../common/migration/migration-bson.js";
import SyncService from "../modules/sync/services/sync.service.js";
import {
  readTaxonomyForSync,
  type TaxonomyEntity,
} from "../modules/sync/services/taxonomy-sync.service.js";
import { SYNC_RECEIPT_COLLECTION } from "../modules/sync/repositories/sync-receipt.repository.js";
import type {
  SyncChange,
  SyncResult,
} from "../modules/sync/types/sync.types.js";

const dbName = "onehub_tax_sync_" + randomUUID().replace(/-/g, "");
const pattern = /^onehub_tax_sync_[a-f0-9]{32}$/;
const oldCreate = process.env.ONEHUB_SYNC_CATEGORY_CREATE_ENABLED;
const oldTaxonomy = process.env.ONEHUB_SYNC_TAXONOMY_ENABLED;
let safeToDrop = false;
const oid = () => new Types.ObjectId();
const status = (n: number) => (e: unknown) =>
  e instanceof ApiError && e.statusCode === n;
function change(
  entity: TaxonomyEntity,
  operation: SyncChange["operation"],
  data: Record<string, unknown>,
): SyncChange {
  return {
    id: randomUUID(),
    entity,
    operation,
    data,
    createdAt: new Date().toISOString(),
  };
}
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
  console.log("ONEHUB TAXONOMY SYNC TEST — LOCAL ONLY:", dbName);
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
      businessId: "TAX-A",
      owner: ownerA,
      status: "ACTIVE",
      isActive: true,
    },
    {
      _id: b,
      businessId: "TAX-B",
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
      permissions: [],
      status: "ACTIVE",
      isActive: true,
    },
  ]);
  await db.createCollection("categories");
  await db.createCollection("subcategories");
  await db.createCollection(SYNC_RECEIPT_COLLECTION);
  const cats = db.collection("categories"),
    subs = db.collection("subcategories");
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

  const oldA = oid(),
    oldB = oid();
  await cats.insertMany([
    {
      _id: oldA,
      businessId: a,
      categoryCode: "CAT-0005",
      name: "Historical A",
      isActive: true,
      createdBy: ownerA,
      updatedAt: new Date("2020-01-01"),
    },
    {
      _id: oldB,
      businessId: b,
      categoryCode: "CAT-0099",
      name: "Historical B",
      isActive: true,
      createdBy: ownerB,
      updatedAt: new Date("2020-01-01"),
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
  const financial = async () => {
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
    return serializeSafeMigrationBson(out);
  };
  const initialFinance = await financial();
  const current = (
    workspace: typeof wa,
    entity: TaxonomyEntity,
    serverId: string,
  ) => readTaxonomyForSync(workspace, workspace.businessId, entity, serverId);
  const send = (workspace: typeof wa, item: SyncChange) =>
    SyncService.sync(workspace, {
      businessId: workspace.businessId,
      changes: [item],
    });

  delete process.env.ONEHUB_SYNC_TAXONOMY_ENABLED;
  process.env.ONEHUB_SYNC_CATEGORY_CREATE_ENABLED = "true";
  denied(
    await send(
      wa,
      change("SUB_CATEGORY", "CREATE", {
        category: String(oldA),
        name: "Disabled",
      }),
    ),
    "PENDING_IMPLEMENTATION",
  );
  process.env.ONEHUB_SYNC_TAXONOMY_ENABLED = "true";
  const c = ack(
    await send(wa, change("CATEGORY", "CREATE", { name: "Offline parent" })),
  );
  assert.equal(
    (await current(wa, "CATEGORY", c.serverId)).revision,
    c.revision,
  );
  const update = change("CATEGORY", "UPDATE", {
    serverId: c.serverId,
    expectedRevision: c.revision,
    patch: { name: "Renamed parent" },
  });
  const changed = ack(await send(wa, update));
  assert.notEqual(changed.revision, c.revision);
  assert.deepEqual(
    ack(await send(wa, update), "REPLAYED").revision,
    changed.revision,
  );
  denied(
    await send(
      wa,
      change("CATEGORY", "UPDATE", {
        serverId: c.serverId,
        expectedRevision: c.revision,
        patch: { name: "Stale" },
      }),
    ),
    "CONFLICT",
  );
  denied(
    await send(
      wa,
      change("CATEGORY", "UPDATE", {
        serverId: c.serverId,
        expectedRevision: changed.revision,
        patch: { name: "Historical A" },
      }),
    ),
    "CONFLICT",
  );
  denied(
    await send(
      wa,
      change("CATEGORY", "UPDATE", {
        serverId: c.serverId,
        expectedRevision: changed.revision,
        patch: { categoryCode: "FAKE" },
      }),
    ),
    "VALIDATION_FAILED",
  );
  denied(await send(wb, update), "CONFLICT");
  denied(
    await send(
      ws,
      change("CATEGORY", "DELETE", {
        serverId: c.serverId,
        expectedRevision: changed.revision,
      }),
    ),
    "PERMISSION_DENIED",
  );
  await assert.rejects(current(wb, "CATEGORY", c.serverId), status(409));
  await assert.rejects(current(ws, "CATEGORY", c.serverId), status(403));

  // Full-content revision detects even a direct online change that did not
  // modify updatedAt (test fixture only).
  await cats.updateOne(
    { _id: new Types.ObjectId(c.serverId) },
    { $set: { description: "Online edit" } },
  );
  denied(
    await send(
      wa,
      change("CATEGORY", "UPDATE", {
        serverId: c.serverId,
        expectedRevision: changed.revision,
        patch: { name: "Older edit" },
      }),
    ),
    "CONFLICT",
  );

  denied(
    await send(
      wa,
      change("SUB_CATEGORY", "CREATE", {
        category: String(oldB),
        name: "Foreign parent",
      }),
    ),
    "CONFLICT",
  );
  const subChange = change("SUB_CATEGORY", "CREATE", {
    category: c.serverId,
    name: "Offline child",
  });
  const sub = ack(await send(wa, subChange));
  assert.equal(
    ack(await send(wa, subChange), "REPLAYED").serverId,
    sub.serverId,
  );
  denied(
    await send(
      wa,
      change("SUB_CATEGORY", "CREATE", {
        category: c.serverId,
        name: "Offline child",
      }),
    ),
    "CONFLICT",
  );
  const parentNow = await current(wa, "CATEGORY", c.serverId);
  denied(
    await send(
      wa,
      change("CATEGORY", "DELETE", {
        serverId: c.serverId,
        expectedRevision: parentNow.revision,
      }),
    ),
    "CONFLICT",
  );
  denied(
    await send(
      wa,
      change("SUB_CATEGORY", "UPDATE", {
        serverId: sub.serverId,
        expectedRevision: sub.revision,
        patch: { category: String(oldA) },
      }),
    ),
    "VALIDATION_FAILED",
  );
  const subEdit = ack(
    await send(
      wa,
      change("SUB_CATEGORY", "UPDATE", {
        serverId: sub.serverId,
        expectedRevision: sub.revision,
        patch: { description: "Edited child" },
      }),
    ),
  );
  const productId = oid();
  await db
    .collection("products")
    .insertOne({
      _id: productId,
      businessId: a,
      category: new Types.ObjectId(c.serverId),
      subCategory: new Types.ObjectId(sub.serverId),
      isActive: true,
      isDeleted: false,
      stock: 9,
    });
  denied(
    await send(
      wa,
      change("SUB_CATEGORY", "DELETE", {
        serverId: sub.serverId,
        expectedRevision: subEdit.revision,
      }),
    ),
    "CONFLICT",
  );
  denied(
    await send(
      wa,
      change("SUB_CATEGORY", "UPDATE", {
        serverId: sub.serverId,
        expectedRevision: subEdit.revision,
        patch: { isActive: false },
      }),
    ),
    "CONFLICT",
  );
  // Deactivate the synthetic fixture only. Historical product remains.
  await db
    .collection("products")
    .updateOne({ _id: productId }, { $set: { isActive: false } });
  const productBefore = serializeSafeMigrationBson(
    await db
      .collection("products")
      .findOne({ _id: productId }, { promoteValues: false }),
  );
  const deleteSub = change("SUB_CATEGORY", "DELETE", {
    serverId: sub.serverId,
    expectedRevision: subEdit.revision,
  });
  const inactiveSub = ack(await send(wa, deleteSub));
  assert.equal(
    ack(await send(wa, deleteSub), "REPLAYED").revision,
    inactiveSub.revision,
  );
  assert.equal(
    (await subs.findOne({ _id: new Types.ObjectId(sub.serverId) }))?.isActive,
    false,
  );
  const parentBeforeDelete = await current(wa, "CATEGORY", c.serverId);
  const inactiveParent = ack(
    await send(
      wa,
      change("CATEGORY", "DELETE", {
        serverId: c.serverId,
        expectedRevision: parentBeforeDelete.revision,
      }),
    ),
  );
  assert.equal(
    (await cats.findOne({ _id: new Types.ObjectId(c.serverId) }))?.isActive,
    false,
  );
  denied(
    await send(
      wa,
      change("SUB_CATEGORY", "CREATE", {
        category: c.serverId,
        name: "Inactive parent",
      }),
    ),
    "CONFLICT",
  );
  denied(
    await send(
      wa,
      change("SUB_CATEGORY", "UPDATE", {
        serverId: sub.serverId,
        expectedRevision: inactiveSub.revision,
        patch: { isActive: true },
      }),
    ),
    "CONFLICT",
  );

  // Parent/child race: the parent fence prevents both operations committing.
  const race = ack(
    await send(wa, change("CATEGORY", "CREATE", { name: "Race parent" })),
  );
  const raceResults = await Promise.all([
    send(
      wa,
      change("SUB_CATEGORY", "CREATE", {
        category: race.serverId,
        name: "Race child",
      }),
    ),
    send(
      wa,
      change("CATEGORY", "DELETE", {
        serverId: race.serverId,
        expectedRevision: race.revision,
      }),
    ),
  ]);
  assert.equal(raceResults.filter((r) => r.success).length, 1);
  const raceParent = await cats.findOne({
    _id: new Types.ObjectId(race.serverId),
  });
  const liveChildren = await subs.countDocuments({
    category: new Types.ObjectId(race.serverId),
    businessId: a,
    isActive: true,
  });
  assert.ok(raceParent?.isActive === true || liveChildren === 0);

  // Force a receipt failure after an update and verify rollback of record/token.
  await db.command({
    collMod: SYNC_RECEIPT_COLLECTION,
    validator: { $jsonSchema: { required: ["testOnlyField"] } },
  });
  const recover = change("CATEGORY", "UPDATE", {
    serverId: c.serverId,
    expectedRevision: inactiveParent.revision,
    patch: { isActive: true },
  });
  const countBefore = await receipts.countDocuments();
  denied(await send(wa, recover), "RETRY_REQUIRED");
  assert.equal(
    (await current(wa, "CATEGORY", c.serverId)).revision,
    inactiveParent.revision,
  );
  assert.equal(await receipts.countDocuments(), countBefore);
  await db.command({ collMod: SYNC_RECEIPT_COLLECTION, validator: {} });
  ack(await send(wa, recover));
  assert.equal(
    (await cats.findOne({ _id: new Types.ObjectId(c.serverId) }))?.isActive,
    true,
  );
  assert.equal(await financial(), initialFinance);
  assert.equal(
    serializeSafeMigrationBson(
      await db
        .collection("products")
        .findOne({ _id: productId }, { promoteValues: false }),
    ),
    productBefore,
  );
  assert.equal((await cats.findOne({ _id: oldB }))?.name, "Historical B");
  console.log("ALL TAXONOMY SYNC ISOLATION ASSERTIONS PASSED");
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
      if (oldCreate === undefined)
        delete process.env.ONEHUB_SYNC_CATEGORY_CREATE_ENABLED;
      else process.env.ONEHUB_SYNC_CATEGORY_CREATE_ENABLED = oldCreate;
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
