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
const COLLECTION = "sales";
const OLD = [
  { name: "saleNo_1", key: { saleNo: 1 } },
  { name: "invoiceNo_1", key: { invoiceNo: 1 } },
] as const;
const REPLACEMENTS = [
  {
    name: "businessId_1_saleNo_1",
    key: { businessId: 1, saleNo: 1 },
    unique: true,
  },
  {
    name: "businessId_1_invoiceNo_1",
    key: { businessId: 1, invoiceNo: 1 },
    unique: true,
  },
  {
    name: "businessId_1_customer_1_isActive_1_saleDate_-1",
    key: { businessId: 1, customer: 1, isActive: 1, saleDate: -1 },
    unique: false,
  },
] as const;
const KEEP = [
  "_id_",
  "customer_1",
  "saleDate_-1",
  "paymentStatus_1",
  "createdAt_-1",
  "businessId_1",
  "isActive_1",
  "businessId_1_saleDate_-1",
] as const;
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
  // protection for every sale. Reject other unexpected index options.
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
    baseline.size !== 10 ||
    original.length !== 10 ||
    KEEP.some((name) => !baseline.has(name)) ||
    OLD.some(({ name }) => !baseline.has(name))
  ) {
    fail("Unexpected source sale index definitions.");
  }
  for (const name of map.keys()) {
    if (
      !baseline.has(name) &&
      !REPLACEMENTS.some((item) => item.name === name)
    ) {
      fail(`Unexpected sale index: ${name}`);
    }
  }
  for (const name of KEEP) {
    const actual = map.get(name);
    const prior = baseline.get(name);
    if (!actual || !prior || signature([actual]) !== signature([prior])) {
      fail(`Existing preserved index differs: ${name}`);
    }
  }
  for (const item of OLD) {
    const prior = baseline.get(item.name)!;
    const actual = map.get(item.name);
    assertKey(prior, item.key as Readonly<Record<string, number>>, true);
    if (actual && signature([actual]) !== signature([prior])) {
      fail(`Legacy unique index differs from approved original: ${item.name}`);
    }
  }
  for (const item of REPLACEMENTS) {
    const actual = map.get(item.name);
    if (actual)
      assertKey(
        actual,
        item.key as Readonly<Record<string, number>>,
        item.unique,
      );
  }
  const legacy = OLD.filter((item) => map.has(item.name));
  const present = REPLACEMENTS.filter((item) => map.has(item.name));
  if (
    (!map.has(OLD[0].name) && !map.has(REPLACEMENTS[0].name)) ||
    (!map.has(OLD[1].name) && !map.has(REPLACEMENTS[1].name))
  ) {
    fail(
      "Missing sale or invoice uniqueness protection; manual review required.",
    );
  }
  return {
    legacy,
    present,
    complete: legacy.length === 0 && present.length === REPLACEMENTS.length,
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
    `sale-indexes-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID()}.json`,
  );
  const snapshot = encodeMigrationIndexSnapshots([
    { collection: COLLECTION, indexes },
  ]);
  const payload = serializeMigrationData({
    formatVersion: 1,
    databaseName: DATABASE,
    migrationName: "sale-business-indexes",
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
  console.log("\nONEHUB SALE INDEX MIGRATION");
  console.log("SCRIPT REVISION: SALE-INDEX-V1");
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
  const sales = plan.records.filter((item) => item.collection === COLLECTION);
  if (sales.length !== 31 || sales.some((item) => item.action !== "UPDATE"))
    fail("Reviewed sale scope mismatch.");
  const original = backup.payload.indexes.find(
    (item) => item.collection === COLLECTION,
  )?.indexes;
  if (!original) fail("Source sale indexes missing from backup.");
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
      if (documents.length !== sales.length)
        fail("Sale count changed since ownership migration. Stop and review.");
      const byId = new Map(
        documents.map((doc) => [doc._id.toHexString(), doc]),
      );
      const saleKeys = new Set<string>();
      const invoiceKeys = new Set<string>();
      const legacyMissingInvoice: string[] = [];
      for (const item of sales) {
        const actual = byId.get(item.documentId.toHexString());
        const expected = buildExpectedMigrationDocument(item);
        if (!actual || !areMigrationDocumentsEqual(expected, actual))
          fail(
            `Migrated sale differs from approved document: ${item.identifier}`,
          );
        if (
          !(actual.businessId instanceof mongoose.Types.ObjectId) ||
          actual.businessId.toHexString() !== BUSINESS_ID
        )
          fail("Invalid sale ownership.");
        for (const field of ["saleNo", "invoiceNo"] as const) {
          const value = actual[field];
          // Do not manufacture a historical invoice number. Exact equality to
          // the reviewed source backup has already been verified. At most one
          // blank historical invoice is allowed by this conservative check.
          if (
            field === "invoiceNo" &&
            (value === undefined ||
              value === null ||
              (typeof value === "string" && value.trim() === ""))
          ) {
            legacyMissingInvoice.push(item.identifier);
            continue;
          }
          if (
            typeof value !== "string" ||
            !value.trim() ||
            value !== value.trim().toUpperCase()
          ) {
            fail(`Invalid normalized ${field} for sale ${item.identifier}.`);
          }
          const key = `${actual.businessId.toHexString()}|${value}`;
          const seen = field === "saleNo" ? saleKeys : invoiceKeys;
          if (seen.has(key)) fail(`Duplicate business-specific ${field}.`);
          seen.add(key);
        }
      }
      if (legacyMissingInvoice.length > 1)
        fail("Multiple legacy blank invoices require explicit review.");
      if (legacyMissingInvoice.length)
        console.log(
          "[REVIEW] Historical blank sale invoice preserved:",
          legacyMissingInvoice.join(", "),
        );
      console.log(
        "[PASS] All 31 migrated sale documents verified; no duplicate business sale/invoice numbers",
      );
    }

    await verifyDocuments();
    const initial = await readIndexes();
    const state = checkIndexes(initial, original);
    const digest = hash(signature(initial));
    console.table(
      initial.map((index) => ({
        index: indexName(index),
        unique: index.name === "_id_" || index.unique === true,
        key: Object.keys(index.key as object).join(", "),
      })),
    );
    console.log("Current index SHA-256:", digest);
    if (mode === "--preflight") {
      console.table({
        salesVerified: sales.length,
        existingIndexes: initial.length,
        legacyGlobalIndexes: state.legacy.length,
        replacementIndexesPresent: state.present.length,
        replacementIndexesRequired: REPLACEMENTS.length,
        indexWrites: 0,
        documentWrites: 0,
      });
      console.log(
        state.complete
          ? "SALE INDEX MIGRATION ALREADY VERIFIED"
          : "SALE INDEX PREFLIGHT PASSED — NO DATABASE CHANGES",
      );
      return;
    }
    if (mode === "--verify") {
      if (
        !state.complete ||
        initial.length !== KEEP.length + REPLACEMENTS.length
      )
        fail("Sale indexes are not yet migrated.");
      console.log("SALE INDEX MIGRATION VERIFIED — NO DATABASE CHANGES");
      return;
    }
    if (approval !== digest)
      fail("Approved preflight index checksum no longer matches.");
    if (state.complete) {
      console.log("SALE INDEX MIGRATION ALREADY VERIFIED");
      return;
    }
    await saveIndexBackup(initial, digest);
    await verifyDocuments();
    if (hash(signature(await readIndexes())) !== digest)
      fail(
        "Index definitions changed after backup. No index action performed.",
      );

    // Complete and verify every replacement before dropping either legacy unique.
    for (const item of REPLACEMENTS) {
      const current = checkIndexes(await readIndexes(), original);
      if (!current.present.some((entry) => entry.name === item.name)) {
        await collection.createIndex(
          { ...item.key } as Record<string, 1 | -1>,
          { name: item.name, unique: item.unique },
        );
      }
      const after = checkIndexes(await readIndexes(), original);
      if (!after.present.some((entry) => entry.name === item.name))
        fail(`Replacement not verified: ${item.name}`);
      console.log("[PASS] Replacement verified:", item.name);
    }
    const replacements = checkIndexes(await readIndexes(), original);
    if (replacements.present.length !== REPLACEMENTS.length)
      fail("Replacement indexes incomplete; old constraints preserved.");
    await verifyDocuments();
    for (const item of OLD) {
      const current = checkIndexes(await readIndexes(), original);
      if (current.present.length !== REPLACEMENTS.length)
        fail("Replacement constraints missing; stop and review.");
      if (current.legacy.some((entry) => entry.name === item.name)) {
        await collection.dropIndex(item.name);
        console.log("[PASS] Removed reviewed legacy index:", item.name);
      }
      checkIndexes(await readIndexes(), original);
    }
    const final = await readIndexes();
    if (
      !checkIndexes(final, original).complete ||
      final.length !== KEEP.length + REPLACEMENTS.length
    )
      fail("Unexpected final index definitions. Inspect before retrying.");
    await verifyDocuments();
    console.table({
      salesVerified: sales.length,
      finalIndexes: final.length,
      businessSaleNumberUnique: true,
      businessInvoiceNumberUnique: true,
      customerHistoryIndex: true,
      legacyGlobalIndexes: 0,
      documentsModified: 0,
    });
    console.log("SALE INDEX MIGRATION VERIFIED");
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
  console.error("\nSALE INDEX MIGRATION STOPPED:", message);
  console.error(
    "If apply started, keep all writers stopped. Index operations may have completed individually. Run read-only --preflight to inspect. Never drop indexes blindly.",
  );
  process.exitCode = 1;
});
