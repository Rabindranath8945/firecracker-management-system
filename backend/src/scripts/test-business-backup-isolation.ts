// Disposable localhost replica set ONLY. No dotenv or production settings.
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { ApiError } from "../common/errors/ApiErrors.js";
import {
  serializeSafeMigrationBson,
  deserializeSafeMigrationBson,
} from "../common/migration/migration-bson.js";
import {
  createBusinessBackup,
  previewBusinessRestore,
} from "../modules/backup/services/backup.service.js";
import {
  BACKUP_COLLECTIONS,
  MAX_BACKUP_BYTES,
} from "../modules/backup/constants/backup.constants.js";

const dbName = "onehub_bak_test_" + randomUUID().replace(/-/g, "");
const pattern = /^onehub_bak_test_[a-f0-9]{32}$/;
let safeToDrop = false;
const oid = () => new Types.ObjectId();
const key = randomBytes(32);
const status = (n: number) => (err: unknown) =>
  err instanceof ApiError && err.statusCode === n;
const oldKey = process.env.ONEHUB_BACKUP_SECRET;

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
    throw new Error("Test database not empty.");
  safeToDrop = true;
  console.log("ONEHUB BACKUP ISOLATION TEST — LOCAL ONLY:", dbName);
  const a = oid(),
    b = oid(),
    ownerA = oid(),
    ownerB = oid(),
    staff = oid();
  const wa = {
    businessId: String(a),
    ownerId: String(ownerA),
    userId: String(ownerA),
  };
  const wb = {
    businessId: String(b),
    ownerId: String(ownerB),
    userId: String(ownerB),
  };
  await db.collection("businesses").insertMany([
    {
      _id: a,
      businessId: "BACKUP-A",
      owner: ownerA,
      status: "ACTIVE",
      isActive: true,
    },
    {
      _id: b,
      businessId: "BACKUP-B",
      owner: ownerB,
      status: "ACTIVE",
      isActive: true,
    },
  ]);
  await db.collection("users").insertMany([
    {
      _id: ownerA,
      currentBusiness: a,
      status: "ACTIVE",
      isActive: true,
      role: "OWNER",
      secret: "never export",
    },
    {
      _id: ownerB,
      currentBusiness: b,
      status: "ACTIVE",
      isActive: true,
      role: "OWNER",
    },
    {
      _id: staff,
      owner: ownerA,
      currentBusiness: a,
      status: "ACTIVE",
      isActive: true,
      role: "CUSTOM",
      permissions: ["BACKUP"],
    },
  ]);
  await db.collection("settings").insertMany([
    {
      users: { businessId: "BACKUP-A" },
      createdBy: ownerA,
      isActive: true,
      dataManagement: { backupEnabled: true },
    },
    {
      users: { businessId: "BACKUP-B" },
      createdBy: ownerB,
      isActive: true,
      dataManagement: { backupEnabled: true },
    },
  ]);
  const BSON = mongoose.mongo.BSON;
  for (const name of BACKUP_COLLECTIONS) {
    await db.collection(name).insertMany([
      {
        businessId: a,
        isActive: false,
        marker: "A-" + name,
        historical: new Date("2020-01-02T03:04:05Z"),
        amount: BSON.Decimal128.fromString("90.50"),
        large: BSON.Long.fromString("9007199254740993"),
        numericDouble: new BSON.Double(4),
      },
      { businessId: b, isActive: true, marker: "B-" + name, amount: 999 },
      { marker: "unassigned-" + name },
    ]);
  }
  const state = async () => {
    const out: Record<string, unknown> = {};
    for (const name of [
      ...BACKUP_COLLECTIONS,
      "users",
      "businesses",
      "settings",
    ]) {
      out[name] = await db
        .collection(name)
        .find({}, { promoteValues: false })
        .sort({ _id: 1 })
        .toArray();
    }
    return serializeSafeMigrationBson(out);
  };
  const initial = await state();
  const temp = await mkdtemp(join(tmpdir(), "onehub-backup-test-"));
  let backup: Buffer;
  try {
    const path = join(temp, "onehub-business-records.json");
    const generated = await createBusinessBackup(wa);
    await writeFile(path, generated, { flag: "wx", mode: 0o600 });
    backup = await readFile(path);
    assert.deepEqual(backup, generated);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
  const envelope = JSON.parse(backup.toString("utf8"));
  const payload = deserializeSafeMigrationBson(envelope.payload) as {
    businessId: string;
    ownerId: string;
    collections: Record<string, Record<string, unknown>[]>;
  };
  assert.equal(payload.businessId, String(a));
  assert.equal(payload.ownerId, String(ownerA));
  assert.deepEqual(
    Object.keys(payload.collections).sort(),
    [...BACKUP_COLLECTIONS].sort(),
  );
  assert.ok(!backup.toString().includes("never export"));
  for (const name of BACKUP_COLLECTIONS) {
    assert.equal(payload.collections[name].length, 1);
    const live: Record<string, unknown> | null = await db
      .collection(name)
      .findOne({ businessId: a }, { promoteValues: false });
    assert.equal(
      serializeSafeMigrationBson(payload.collections[name][0]),
      serializeSafeMigrationBson(live),
    );
    assert.equal(payload.collections[name][0].isActive, false);
  }

  const preview = await previewBusinessRestore(wa, backup);
  assert.equal(preview.verified, true);
  assert.equal(preview.restoreAllowed, false);
  assert.equal(preview.collections.length, BACKUP_COLLECTIONS.length);
  for (const row of preview.collections) {
    assert.equal(row.backupRecords, 1);
    assert.equal(row.currentRecords, 1);
  }
  const other = await createBusinessBackup(wb);
  assert.equal((await previewBusinessRestore(wb, other)).verified, true);
  await assert.rejects(previewBusinessRestore(wb, backup), status(403));
  await assert.rejects(previewBusinessRestore(wa, other), status(403));
  await assert.rejects(
    createBusinessBackup({ ...wa, businessId: String(b) }),
    status(403),
  );
  await assert.rejects(
    createBusinessBackup({ ...wa, userId: String(staff) }),
    status(403),
  );
  await assert.rejects(
    previewBusinessRestore({ ...wa, userId: String(staff) }, backup),
    status(403),
  );
  await assert.rejects(
    createBusinessBackup({
      ...wa,
      userId: String(staff),
      ownerId: String(staff),
    }),
    status(403),
  );
  await assert.rejects(
    previewBusinessRestore(wa, Buffer.from("invalid")),
    status(400),
  );
  await assert.rejects(
    previewBusinessRestore(wa, Buffer.alloc(MAX_BACKUP_BYTES + 1)),
    status(413),
  );
  await assert.rejects(
    previewBusinessRestore(
      wa,
      Buffer.from(
        JSON.stringify({
          ...envelope,
          payload: envelope.payload + " ",
        }),
      ),
    ),
    status(400),
  );

  // Even a signed archive must contain exactly the allowlisted collections
  // and valid unique, same-business IDs.
  const signed = (value: unknown) => {
    const p = serializeSafeMigrationBson(value);
    return Buffer.from(
      JSON.stringify({
        format: envelope.format,
        payload: p,
        signature: createHmac("sha256", key)
          .update(envelope.format + "\n")
          .update(p)
          .digest("hex"),
      }),
    );
  };
  await assert.rejects(
    previewBusinessRestore(
      wa,
      signed({
        ...payload,
        collections: { ...payload.collections, users: [] },
      }),
    ),
    status(400),
  );
  await assert.rejects(
    previewBusinessRestore(
      wa,
      signed({
        ...payload,
        collections: {
          ...payload.collections,
          products: [{ ...payload.collections.products[0], businessId: b }],
        },
      }),
    ),
    status(400),
  );
  await assert.rejects(
    previewBusinessRestore(
      wa,
      signed({
        ...payload,
        collections: {
          ...payload.collections,
          products: [
            payload.collections.products[0],
            payload.collections.products[0],
          ],
        },
      }),
    ),
    status(400),
  );
  const missing = { ...payload.collections };
  delete missing.sales;
  await assert.rejects(
    previewBusinessRestore(wa, signed({ ...payload, collections: missing })),
    status(400),
  );
  delete process.env.ONEHUB_BACKUP_SECRET;
  await assert.rejects(createBusinessBackup(wa), status(503));
  process.env.ONEHUB_BACKUP_SECRET = randomBytes(32).toString("hex");
  await assert.rejects(previewBusinessRestore(wa, backup), status(400));
  process.env.ONEHUB_BACKUP_SECRET = key.toString("hex");
  assert.equal(
    await state(),
    initial,
    "Backup and preview must perform no writes",
  );

  const settingsFilter = { "users.businessId": "BACKUP-A" };
  await db.collection("settings").updateOne(settingsFilter, {
    $set: { "dataManagement.backupEnabled": false },
  });
  await assert.rejects(createBusinessBackup(wa), status(403));
  await assert.rejects(previewBusinessRestore(wa, backup), status(403));
  await db.collection("settings").updateOne(settingsFilter, {
    $unset: { "dataManagement.backupEnabled": "" },
  });
  await assert.rejects(createBusinessBackup(wa), status(403));
  await db.collection("settings").updateOne(settingsFilter, {
    $set: { "dataManagement.backupEnabled": true },
  });
  await db
    .collection("users")
    .updateOne({ _id: ownerA }, { $set: { currentBusiness: b } });
  await assert.rejects(createBusinessBackup(wa), status(403));
  await db
    .collection("users")
    .updateOne({ _id: ownerA }, { $set: { currentBusiness: a } });
  await db
    .collection("businesses")
    .updateOne({ _id: a }, { $set: { isActive: false } });
  await assert.rejects(createBusinessBackup(wa), status(403));
  await db
    .collection("businesses")
    .updateOne({ _id: a }, { $set: { isActive: true } });
  assert.equal(
    await state(),
    initial,
    "All original records must remain unchanged",
  );
  console.log("ALL BUSINESS BACKUP ISOLATION ASSERTIONS PASSED");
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
      if (oldKey === undefined) delete process.env.ONEHUB_BACKUP_SECRET;
      else process.env.ONEHUB_BACKUP_SECRET = oldKey;
      await mongoose.disconnect();
    }
  })
  .catch((err) => {
    console.error("Cleanup failed:", err);
    process.exitCode = 1;
  });
