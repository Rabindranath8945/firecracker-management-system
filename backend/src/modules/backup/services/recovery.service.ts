// Local staging ONLY. Never import this service into a live API or sync route.
import { createHash } from "node:crypto";
import { readFile, open } from "node:fs/promises";
import { isAbsolute } from "node:path";
import mongoose, { Types, type ClientSession } from "mongoose";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { serializeSafeMigrationBson } from "../../../common/migration/migration-bson.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import { BACKUP_COLLECTIONS } from "../constants/backup.constants.js";
import { decodeBackup, signingKey } from "../helpers/backup.codec.js";
import { authorizeBackupWorkspace } from "../helpers/backup-workspace.js";
import { validateRecoveryDependencies } from "../helpers/recovery-validation.js";
import { database, snapshot } from "../repositories/backup.repositories.js";
import { createBusinessBackup } from "./backup.service.js";
import type {
  BackupPayload,
  RecordDocument,
} from "../interfaces/backup.interface.js";

export const RECOVERY_DB_PATTERN = /^onehub_recovery_[a-f0-9]{32}$/;
export const RECEIPT_COLLECTION = "onehub_recovery_receipts";

function blocked(reason: string): never {
  throw new ApiError(409, reason);
}
const hash = (file: Buffer) => createHash("sha256").update(file).digest("hex");

export async function assertLocalRecoveryDatabase() {
  const db = database();
  if (
    !RECOVERY_DB_PATTERN.test(db.databaseName) ||
    mongoose.connection.host !== "127.0.0.1" ||
    mongoose.connection.port !== 27018
  )
    blocked(
      "Only an isolated local onehub_recovery_<32 hex> database is supported.",
    );
  const hello = await db.admin().command({ hello: 1 });
  if (
    hello.setName !== "onehubTestRS" ||
    hello.isWritablePrimary !== true ||
    !Array.isArray(hello.hosts) ||
    hello.hosts.length !== 1 ||
    hello.hosts[0] !== "127.0.0.1:27018" ||
    hello.me !== "127.0.0.1:27018"
  )
    blocked("Expected the single-member localhost recovery replica set.");
  return db;
}

async function assertEmptyTarget(
  workspace: BusinessWorkspace,
  session: ClientSession,
) {
  const businessId = await authorizeBackupWorkspace(workspace, session);
  const db = database();
  if ((await db.collection("businesses").countDocuments({}, { session })) !== 1)
    blocked(
      "Recovery requires exactly one verified business in the target database.",
    );
  // Global emptiness, not just current tenant. Existing records must never
  // be overwritten, merged or supplemented by a possibly stale snapshot.
  for (const name of [...BACKUP_COLLECTIONS, RECEIPT_COLLECTION]) {
    if (
      await db.collection(name).findOne({}, { session, projection: { _id: 1 } })
    )
      blocked("Recovery target must be empty (including receipts): " + name);
  }
  return businessId;
}

async function verifyAuthors(
  authors: Set<string>,
  owner: string,
  session: ClientSession,
) {
  const all = [...authors];
  for (let i = 0; i < all.length; i += 500) {
    const batch = all
      .slice(i, i + 500)
      .map((value) => new Types.ObjectId(value));
    const found = await database()
      .collection("users")
      .countDocuments(
        {
          _id: { $in: batch },
          $or: [
            { _id: new Types.ObjectId(owner) },
            { owner: new Types.ObjectId(owner) },
          ],
        },
        { session },
      );
    if (found !== batch.length)
      blocked("Missing historical user metadata in recovery database.");
  }
}

async function checkPreparedTarget() {
  const db = await assertLocalRecoveryDatabase();
  const collections = await db
    .listCollections({}, { nameOnly: true })
    .toArray();
  const names = new Set(
    collections.filter((c) => c.type === "collection").map((c) => c.name),
  );
  for (const name of [
    "users",
    "businesses",
    "settings",
    ...BACKUP_COLLECTIONS,
    RECEIPT_COLLECTION,
  ]) {
    if (!names.has(name))
      blocked("Missing prepared recovery collection: " + name);
  }
}

// Durable exclusive pre-restore file; never overwrite any existing backup.
async function saveSafetyBackup(
  path: string,
  file: Buffer,
  key: Buffer,
  workspace: BusinessWorkspace,
) {
  if (!isAbsolute(path)) blocked("Safety backup path must be absolute.");
  const handle = await open(path, "wx", 0o600);
  try {
    await handle.writeFile(file);
    await handle.sync();
  } finally {
    await handle.close();
  }
  const stored = await readFile(path);
  if (!stored.equals(file)) blocked("Safety backup readback differs.");
  const payload = decodeBackup(stored, key);
  if (
    payload.businessId !== workspace.businessId ||
    payload.ownerId !== workspace.ownerId ||
    BACKUP_COLLECTIONS.some((name) => payload.collections[name].length !== 0)
  )
    blocked("Pre-restore backup does not represent an empty recovery target.");
  return hash(stored);
}

async function verifyRestoredRecords(
  payload: BackupPayload,
  session: ClientSession,
) {
  for (const name of BACKUP_COLLECTIONS) {
    const expected = new Map(
      payload.collections[name].map((row) => [
        (row._id as Types.ObjectId).toHexString(),
        serializeSafeMigrationBson(row),
      ]),
    );
    const cursor = database()
      .collection(name)
      .find({}, { session, promoteValues: false });
    let count = 0;
    try {
      for await (const row of cursor) {
        count++;
        if (
          expected.get(row._id.toHexString()) !==
          serializeSafeMigrationBson(row)
        )
          blocked(
            "Restored BSON does not match the archived record in " + name,
          );
      }
    } finally {
      await cursor.close();
    }
    if (count !== expected.size) blocked("Restored count differs in " + name);
  }
}

export async function recoverBusinessRecords(
  workspace: BusinessWorkspace,
  file: Buffer,
  safetyPath: string,
) {
  await checkPreparedTarget();
  const key = signingKey();
  const payload = decodeBackup(file, key);
  if (
    payload.businessId !== workspace.businessId ||
    payload.ownerId !== workspace.ownerId
  )
    throw new ApiError(
      403,
      "Backup identity does not match recovery business.",
    );
  if (BACKUP_COLLECTIONS.every((name) => !payload.collections[name].length))
    blocked("Refusing to restore an empty source backup.");
  const authors = validateRecoveryDependencies(payload);

  await snapshot(async (session) => {
    await assertEmptyTarget(workspace, session);
    await verifyAuthors(authors, workspace.ownerId, session);
    return true;
  });
  const safety = await createBusinessBackup(workspace);
  const safetyHash = await saveSafetyBackup(safetyPath, safety, key, workspace);
  const sourceHash = hash(file);

  // No filesystem writes inside the retryable transaction. The receipt's
  // unique _id serializes competing recovery attempts. Every read and insert
  // stays inside the same transaction; no delete/update or replay of sales.
  return snapshot(async (session) => {
    const businessId = await assertEmptyTarget(workspace, session);
    await verifyAuthors(authors, workspace.ownerId, session);
    const saved = await readFile(safetyPath);
    if (hash(saved) !== safetyHash)
      blocked("Safety backup changed before restoration.");
    const receipt = {
      _id: businessId,
      businessId,
      sourceHash,
      safetyHash,
      recoveredAt: new Date(),
    };
    await database()
      .collection(RECEIPT_COLLECTION)
      .insertOne(receipt, { session });
    let restored = 0;
    for (const name of BACKUP_COLLECTIONS) {
      const docs = payload.collections[name];
      // Bounded batches; all are part of the same transaction.
      for (let i = 0; i < docs.length; i += 250) {
        const batch = docs.slice(i, i + 250) as Array<
          RecordDocument & { _id: Types.ObjectId }
        >;
        await database()
          .collection(name)
          .insertMany(batch, { session, ordered: true });
      }
      restored += docs.length;
    }
    await verifyRestoredRecords(payload, session);
    return {
      restored,
      sourceHash,
      safetyHash,
      database: database().databaseName,
    };
  });
}
