import mongoose from "mongoose";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { env } from "../config/env.js";
import {
  areMigrationDocumentsEqual,
  assertOwnershipMigrationPolicy,
  assertValidMigrationPlan,
  buildExpectedMigrationDocument,
  createMigrationPlanChecksum,
  loadMigrationBackup,
  serializeMigrationData,
} from "../common/migration/index.js";
import { encodeMigrationIndexSnapshots } from "../common/migration/migration-index.js";
import type {
  MigrationDocument,
  MigrationIndexSnapshot,
} from "../common/migration/index.js";

/* Reviewed production cluster only. No document writes, automatic rollback,
 * syncIndexes, or broad index removal. --preflight and --verify are read-only.
 * Index DDL is not treated as a transaction. If interrupted, inspect state
 * before taking another action. Keep all app writers stopped during apply. */
const DATABASE = "firecracker_management";
const REPLICA_SET = "atlas-2xq7ve-shard-0";
const HOST = /^ac-qjxqs26-shard-00-\d{2}\.pxwai6u\.mongodb\.net(?::27017)?$/i;
const BUSINESS_ID = "6a64e270d5255ec23faeec6c";
const OWNER_ID = "6a4e039ddb52c4dba3b0dcd1";
const MIGRATION_ID = "8257988a-f108-4dc4-a4b1-873b08b21927";
const SOURCE_BACKUP_HASH =
  "dfc850cf66c16a1332634ebbc0b98731eb97e69236b73d6cbcb007b572d6143b";
const SOURCE_PLAN_HASH =
  "cdabcec787a09ada43a012d76c5ee56b350fbc6f0c508abbd0a1e6797de7990a";
const SOURCE_BACKUP = resolve(
  process.cwd(),
  "migration-backups",
  "transaction-business-ownership-2026-12-23T15-29-19-578Z-71d28cc4-8547-4966-899d-adaf75081e5b.json",
);
const ARCHIVE_PATH =
  "D:/onehub-db-backups/atlas-before-ownership-2026-12-23.archive.gz";
const ARCHIVE_HASH =
  "1a17d39bc140fc62b0cdf9ce60c0a77bfdadc73e35e628a2537d5e2db9293e20";
const COLLECTION = "suppliers";
const OLD_UNIQUE = "supplierCode_1";
const NEW_UNIQUE = "businessId_1_supplierCode_1";
const NEW_LIST = "businessId_1_isActive_1_name_1";
const KEEP = ["_id_", "name_1"] as const;
const CODE_KEY = { businessId: 1, supplierCode: 1 } as const;
const LIST_KEY = { businessId: 1, isActive: 1, name: 1 } as const;
type IndexDefinition = Record<string, unknown>;
type Mode = "--preflight" | "--apply" | "--verify";
const hash = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");

function fail(message: string): never {
  throw new Error(message);
}
function parseMode(): { mode: Mode; approval?: string } {
  const args = process.argv.slice(2);
  const mode = args[0] ?? "--preflight";
  if (mode === "--preflight" || mode === "--verify") {
    if (args.length > 1) fail("Unexpected command arguments.");
    return { mode };
  }
  if (
    mode !== "--apply" ||
    args.length !== 3 ||
    args[1] !== "--maintenance-confirmed"
  ) {
    fail("Use --preflight, --verify, or explicitly approved --apply mode.");
  }
  const approval = args[2]?.match(/^--index-sha256=([a-f0-9]{64})$/)?.[1];
  if (!approval)
    fail("Apply requires the index digest from the reviewed preflight.");
  return { mode, approval };
}

function indexName(index: IndexDefinition): string {
  if (typeof index.name !== "string" || !index.name)
    fail("Invalid index name.");
  return index.name;
}

function signature(indexes: IndexDefinition[]): string {
  const snapshots: MigrationIndexSnapshot[] = [
    { collection: COLLECTION, indexes },
  ];
  // Canonicalize option order and index array order, NOT compound key order.
  const normalized = encodeMigrationIndexSnapshots(snapshots).map(
    (snapshot) => ({
      collection: snapshot.collection,
      indexes: snapshot.indexes
        .map((index) =>
          Object.fromEntries(
            Object.keys(index)
              .sort()
              .map((key) => [key, index[key]]),
          ),
        )
        .sort((a, b) => String(a.name).localeCompare(String(b.name))),
    }),
  );
  return serializeMigrationData(normalized);
}

function assertKey(
  index: IndexDefinition,
  expected: Readonly<Record<string, number>>,
  unique: boolean,
): void {
  if (!index.key || typeof index.key !== "object" || Array.isArray(index.key))
    fail("Invalid index key.");
  const actual = Object.entries(index.key as Record<string, unknown>);
  const wanted = Object.entries(expected);
  if (
    actual.length !== wanted.length ||
    actual.some(
      ([field, direction], i) =>
        field !== wanted[i]?.[0] || Number(direction) !== wanted[i]?.[1],
    )
  ) {
    fail(`Unexpected index key or key order: ${indexName(index)}`);
  }
  if ((index.unique === true) !== unique)
    fail(`Unexpected uniqueness: ${indexName(index)}`);
  // A partial, sparse, or hidden unique index would not be an equivalent
  // protection for every supplier. Reject other unexpected index options.
  const allowed = new Set([
    "v",
    "key",
    "name",
    "unique",
    "background",
    "ns",
    "sparse",
    "hidden",
  ]);
  if (
    index.sparse === true ||
    index.hidden === true ||
    Object.keys(index).some((key) => !allowed.has(key))
  ) {
    fail(`Unexpected index options: ${indexName(index)}`);
  }
}

function checkIndexes(indexes: IndexDefinition[], original: IndexDefinition[]) {
  const map = new Map(indexes.map((index) => [indexName(index), index]));
  const baseline = new Map(original.map((index) => [indexName(index), index]));
  if (
    map.size !== indexes.length ||
    baseline.size !== 3 ||
    !baseline.has(OLD_UNIQUE) ||
    KEEP.some((name) => !baseline.has(name))
  ) {
    fail("Unexpected source index definitions.");
  }
  for (const name of map.keys()) {
    if (!baseline.has(name) && name !== NEW_UNIQUE && name !== NEW_LIST)
      fail(`Unexpected supplier index: ${name}`);
  }
  for (const name of KEEP) {
    const actual = map.get(name);
    const prior = baseline.get(name);
    if (!actual || !prior || signature([actual]) !== signature([prior]))
      fail(`Existing preserved index differs: ${name}`);
  }
  const old = map.get(OLD_UNIQUE);
  const oldOriginal = baseline.get(OLD_UNIQUE)!;
  // Confirm the index we might drop is exactly the reviewed global unique index.
  assertKey(oldOriginal, { supplierCode: 1 }, true);
  if (old && signature([old]) !== signature([oldOriginal]))
    fail("Global supplier code index differs from reviewed original.");
  const unique = map.get(NEW_UNIQUE);
  const list = map.get(NEW_LIST);
  if (unique) assertKey(unique, CODE_KEY, true);
  if (list) assertKey(list, LIST_KEY, false);
  if (!old && !unique)
    fail("No supplier code uniqueness protection; manual review required.");
  return {
    old: Boolean(old),
    unique: Boolean(unique),
    list: Boolean(list),
    complete: !old && Boolean(unique) && Boolean(list),
  };
}

async function saveIndexBackup(
  indexes: IndexDefinition[],
  sourceDigest: string,
): Promise<string> {
  const directory = resolve(process.cwd(), "migration-backups");
  await mkdir(directory, { recursive: true });
  const backupPath = resolve(
    directory,
    `supplier-indexes-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID()}.json`,
  );
  const snapshot = encodeMigrationIndexSnapshots([
    { collection: COLLECTION, indexes },
  ]);
  const payload = serializeMigrationData({
    formatVersion: 1,
    databaseName: DATABASE,
    migrationName: "supplier-business-indexes",
    createdAt: new Date(),
    sourcePlanChecksum: SOURCE_PLAN_HASH,
    reviewedIndexChecksum: sourceDigest,
    indexes: snapshot,
  });
  const checksum = hash(payload);
  const envelope = JSON.stringify({ formatVersion: 1, checksum, payload });
  await writeFile(backupPath, envelope, { encoding: "utf8", flag: "wx" });
  const readBack = await readFile(backupPath, "utf8");
  if (readBack !== envelope) fail("Index backup read-back mismatch.");
  const restored = JSON.parse(readBack) as {
    checksum: string;
    payload: string;
  };
  if (restored.checksum !== checksum || hash(restored.payload) !== checksum)
    fail("Index backup checksum verification failed.");
  console.log("[PASS] Complete original index snapshot backed up:", backupPath);
  console.log("Index backup SHA-256:", checksum);
  return backupPath;
}

async function main(): Promise<void> {
  const { mode, approval } = parseMode();
  console.log("\nONEHUB SUPPLIER INDEX MIGRATION");
  console.log("MODE:", mode, "\nDOCUMENT WRITES: DISABLED");
  console.log(
    "INDEX WRITES:",
    mode === "--apply" ? "EXPLICITLY REQUESTED" : "DISABLED",
  );
  const backup = await loadMigrationBackup(SOURCE_BACKUP);
  const plan = backup.payload.plan;
  if (
    backup.checksum !== SOURCE_BACKUP_HASH ||
    backup.payload.planChecksum !== SOURCE_PLAN_HASH ||
    createMigrationPlanChecksum(plan) !== SOURCE_PLAN_HASH ||
    plan.databaseName !== DATABASE ||
    plan.migrationId !== MIGRATION_ID ||
    plan.target.businessId.toHexString() !== BUSINESS_ID ||
    plan.target.ownerId.toHexString() !== OWNER_ID ||
    plan.records.length !== 127
  ) {
    fail("Ownership migration backup differs from the approved plan.");
  }
  assertValidMigrationPlan(plan);
  assertOwnershipMigrationPolicy(plan);
  const suppliers = plan.records.filter(
    (item) => item.collection === COLLECTION,
  );
  if (
    suppliers.length !== 4 ||
    suppliers.some((item) => item.action !== "UPDATE")
  )
    fail("Reviewed supplier scope mismatch.");
  const original = backup.payload.indexes.find(
    (item) => item.collection === COLLECTION,
  )?.indexes;
  if (!original) fail("Source supplier indexes missing from backup.");
  if (hash(await readFile(ARCHIVE_PATH)) !== ARCHIVE_HASH)
    fail("Verified full Atlas archive checksum mismatch.");
  console.log(
    "[PASS] Ownership migration backup and full Atlas archive verified",
  );

  try {
    await mongoose.connect(env.MONGODB_URI, {
      autoCreate: false,
      autoIndex: false,
      readPreference: "primary",
      serverSelectionTimeoutMS: 15000,
    });
    const db = mongoose.connection.db;
    if (!db || db.databaseName !== DATABASE) fail("Unsafe database identity.");
    const hello = await db.admin().command({ hello: 1 });
    if (
      hello.setName !== REPLICA_SET ||
      hello.isWritablePrimary !== true ||
      !Array.isArray(hello.hosts) ||
      !hello.hosts.length ||
      !hello.hosts.every(
        (host: unknown) => typeof host === "string" && HOST.test(host),
      ) ||
      typeof hello.me !== "string" ||
      !HOST.test(hello.me)
    )
      fail("Unexpected Atlas replica set identity.");
    console.log("[PASS] Reviewed Atlas replica set and database verified");
    const collection = db.collection<MigrationDocument>(COLLECTION);
    const readIndexes = async (): Promise<IndexDefinition[]> =>
      collection
        .listIndexes({
          promoteValues: false,
          promoteLongs: false,
          bsonRegExp: true,
        })
        .toArray();

    async function verifyDocuments() {
      const documents = await collection
        .find(
          {},
          { promoteValues: false, promoteLongs: false, bsonRegExp: true },
        )
        .toArray();
      if (documents.length !== suppliers.length)
        fail(
          "Supplier count changed since ownership migration. Stop and review.",
        );
      const byId = new Map(
        documents.map((doc) => [doc._id.toHexString(), doc]),
      );
      const keys = new Set<string>();
      for (const item of suppliers) {
        const actual = byId.get(item.documentId.toHexString());
        const expected = buildExpectedMigrationDocument(item);
        if (!actual || !areMigrationDocumentsEqual(expected, actual))
          fail(
            `Migrated supplier differs from approved document: ${item.identifier}`,
          );
        if (
          !(actual.businessId instanceof mongoose.Types.ObjectId) ||
          actual.businessId.toHexString() !== BUSINESS_ID ||
          typeof actual.supplierCode !== "string" ||
          !actual.supplierCode.trim() ||
          actual.supplierCode !== actual.supplierCode.trim().toUpperCase()
        ) {
          fail("Supplier ownership or normalized code invalid.");
        }
        const key = `${actual.businessId.toHexString()}|${actual.supplierCode}`;
        if (keys.has(key)) fail("Duplicate business-specific supplier code.");
        keys.add(key);
      }
      console.log(
        "[PASS] All 4 migrated supplier documents verified; no duplicate business codes",
      );
    }

    await verifyDocuments();
    const initial = await readIndexes();
    const state = checkIndexes(initial, original);
    const digest = hash(signature(initial));
    console.table(
      initial.map((index) => ({
        index: indexName(index),
        unique: index.unique === true,
        key: Object.keys(index.key as object).join(", "),
      })),
    );
    console.log("Current index SHA-256:", digest);
    if (mode === "--preflight") {
      console.table({
        suppliersVerified: suppliers.length,
        existingIndexes: initial.length,
        legacyGlobalUnique: state.old,
        businessUniquePresent: state.unique,
        businessListPresent: state.list,
        indexWrites: 0,
        documentWrites: 0,
      });
      console.log(
        state.complete
          ? "SUPPLIER INDEX MIGRATION ALREADY VERIFIED"
          : "SUPPLIER INDEX PREFLIGHT PASSED — NO DATABASE CHANGES",
      );
      return;
    }
    if (mode === "--verify") {
      if (!state.complete || initial.length !== 4)
        fail("Supplier indexes are not yet migrated.");
      console.log("SUPPLIER INDEX MIGRATION VERIFIED — NO DATABASE CHANGES");
      return;
    }
    if (approval !== digest)
      fail("Approved preflight index checksum no longer matches.");
    if (state.complete) {
      console.log("SUPPLIER INDEX MIGRATION ALREADY VERIFIED");
      return;
    }
    await saveIndexBackup(initial, digest);
    await verifyDocuments();
    if (hash(signature(await readIndexes())) !== digest)
      fail(
        "Index definitions changed after backup. No index action performed.",
      );

    // Create both replacements before removing the old global constraint.
    if (!state.unique)
      await collection.createIndex(
        { ...CODE_KEY },
        { name: NEW_UNIQUE, unique: true },
      );
    let after = await readIndexes();
    if (!checkIndexes(after, original).unique)
      fail("New business unique index not verified; old constraint preserved.");
    console.log("[PASS] Business-specific unique index verified");
    if (!state.list)
      await collection.createIndex({ ...LIST_KEY }, { name: NEW_LIST });
    after = await readIndexes();
    const replacements = checkIndexes(after, original);
    if (!replacements.unique || !replacements.list)
      fail("Replacement indexes incomplete; old constraint preserved.");
    await verifyDocuments();
    // Drop only this one previously reviewed index. Never use dropIndexes.
    if (replacements.old) await collection.dropIndex(OLD_UNIQUE);
    const final = await readIndexes();
    if (!checkIndexes(final, original).complete || final.length !== 4)
      fail("Unexpected final index definitions. Inspect before retrying.");
    await verifyDocuments();
    console.table({
      suppliersVerified: suppliers.length,
      finalIndexes: final.length,
      businessUnique: true,
      businessList: true,
      legacyGlobalUnique: false,
      documentsModified: 0,
    });
    console.log("SUPPLIER INDEX MIGRATION VERIFIED");
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error: unknown) => {
  const message =
    error instanceof Error
      ? error.message.replace(
          /mongodb(?:\+srv)?:\/\/[^\s"']+/gi,
          "[REDACTED_MONGODB_URI]",
        )
      : "Unknown error";
  console.error("\nSUPPLIER INDEX MIGRATION STOPPED:", message);
  console.error(
    "If apply started, keep all writers stopped. Index operations may have completed individually. Run read-only --preflight to inspect. Never drop indexes blindly.",
  );
  process.exitCode = 1;
});
