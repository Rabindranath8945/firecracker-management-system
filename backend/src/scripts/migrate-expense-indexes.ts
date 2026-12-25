import mongoose from "mongoose";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { env } from "../config/env.js";
import { serializeMigrationData } from "../common/migration/index.js";
import { encodeMigrationIndexSnapshots } from "../common/migration/migration-index.js";
import type { MigrationIndexSnapshot } from "../common/migration/index.js";

/* The reviewed full archive contained ZERO expense documents. This script
 * refuses to operate if the collection is now nonempty or unexpected.
 * No document writes, no model imports, no automatic index reconciliation. */
const DATABASE = "firecracker_management";
const REPLICA_SET = "atlas-2xq7ve-shard-0";
const HOST = /^ac-qjxqs26-shard-00-\d{2}\.pxwai6u\.mongodb\.net(?::27017)?$/i;
const COLLECTION = "expenses";
const ARCHIVE =
  "D:/onehub-db-backups/atlas-before-ownership-2026-12-23.archive.gz";
const ARCHIVE_HASH =
  "1a17d39bc140fc62b0cdf9ce60c0a77bfdadc73e35e628a2537d5e2db9293e20";
type IndexDefinition = Record<string, unknown>;
type IndexSpec = {
  name: string;
  key: Readonly<Record<string, 1 | -1>>;
  unique: boolean;
};
const LEGACY: IndexSpec = {
  name: "expenseNo_1",
  key: { expenseNo: 1 },
  unique: true,
};
const KEEP: readonly IndexSpec[] = [
  { name: "_id_", key: { _id: 1 }, unique: true },
  { name: "category_1", key: { category: 1 }, unique: false },
  { name: "expenseDate_-1", key: { expenseDate: -1 }, unique: false },
  { name: "isActive_1", key: { isActive: 1 }, unique: false },
];
const REPLACEMENTS: readonly IndexSpec[] = [
  {
    name: "businessId_1_expenseNo_1",
    key: { businessId: 1, expenseNo: 1 },
    unique: true,
  },
  {
    name: "businessId_1_isActive_1_expenseDate_-1",
    key: { businessId: 1, isActive: 1, expenseDate: -1 },
    unique: false,
  },
  {
    name: "businessId_1_category_1_isActive_1_expenseDate_-1",
    key: { businessId: 1, category: 1, isActive: 1, expenseDate: -1 },
    unique: false,
  },
];
type Mode = "--preflight" | "--verify" | "--apply";
const hash = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
function fail(message: string): never {
  throw new Error(message);
}
function parseMode(): { mode: Mode; approval?: string } {
  const args = process.argv.slice(2);
  const mode = args[0] ?? "--preflight";
  if (mode === "--preflight" || mode === "--verify") {
    if (args.length !== 1 && args.length !== 0) fail("Unexpected arguments.");
    return { mode };
  }
  if (
    mode !== "--apply" ||
    args.length !== 3 ||
    args[1] !== "--maintenance-confirmed"
  )
    fail("Explicit apply requires maintenance confirmation.");
  const approval = args[2]?.match(/^--index-sha256=([a-f0-9]{64})$/)?.[1];
  if (!approval) fail("Apply requires the reviewed preflight index digest.");
  return { mode, approval };
}
function name(index: IndexDefinition): string {
  if (typeof index.name !== "string" || !index.name)
    fail("Invalid index name.");
  return index.name;
}
function signature(indexes: IndexDefinition[]): string {
  const snapshots: MigrationIndexSnapshot[] = [
    { collection: COLLECTION, indexes },
  ];
  return serializeMigrationData(
    encodeMigrationIndexSnapshots(snapshots).map((snapshot) => ({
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
    })),
  );
}
function assertIndex(index: IndexDefinition, spec: IndexSpec) {
  if (!index.key || typeof index.key !== "object" || Array.isArray(index.key))
    fail("Invalid index key.");
  const actual = Object.entries(index.key),
    expected = Object.entries(spec.key);
  if (
    actual.length !== expected.length ||
    actual.some(
      ([field, direction], i) =>
        field !== expected[i]?.[0] || Number(direction) !== expected[i]?.[1],
    )
  )
    fail("Unexpected key or key order: " + spec.name);
  const unique = name(index) === "_id_" || index.unique === true;
  if (unique !== spec.unique) fail("Unexpected uniqueness: " + spec.name);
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
    index.hidden === true ||
    index.sparse === true ||
    Object.keys(index).some((key) => !allowed.has(key))
  )
    fail("Unexpected options: " + spec.name);
}
function checkIndexes(
  indexes: IndexDefinition[],
  baseline?: IndexDefinition[],
) {
  const current = new Map(indexes.map((index) => [name(index), index]));
  if (current.size !== indexes.length) fail("Duplicate index names.");
  for (const entry of current.values()) {
    const spec = [...KEEP, LEGACY, ...REPLACEMENTS].find(
      (item) => item.name === name(entry),
    );
    if (!spec) fail("Unknown expense index: " + name(entry));
    assertIndex(entry, spec);
  }
  for (const spec of KEEP) {
    const actual = current.get(spec.name);
    if (!actual)
      fail(
        "Missing expected original expense index: " +
          spec.name +
          ". Review manually.",
      );
    const prior = baseline?.find((index) => name(index) === spec.name);
    if (baseline && (!prior || signature([prior]) !== signature([actual])))
      fail("Preserved index changed: " + spec.name);
  }
  const legacy = current.has(LEGACY.name);
  const legacyOriginal = baseline?.find((index) => name(index) === LEGACY.name);
  if (
    legacy &&
    baseline &&
    (!legacyOriginal ||
      signature([legacyOriginal]) !== signature([current.get(LEGACY.name)!]))
  )
    fail("Legacy expense index changed.");
  const present = REPLACEMENTS.filter((spec) => current.has(spec.name));
  if (!legacy && !current.has(REPLACEMENTS[0]!.name))
    fail("Missing expense number uniqueness; manual review required.");
  return {
    legacy,
    present,
    complete: !legacy && present.length === REPLACEMENTS.length,
  };
}
async function backupIndexes(indexes: IndexDefinition[], digest: string) {
  const folder = resolve(process.cwd(), "migration-backups");
  await mkdir(folder, { recursive: true });
  const path = resolve(
    folder,
    `expense-indexes-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID()}.json`,
  );
  const payload = serializeMigrationData({
    formatVersion: 1,
    databaseName: DATABASE,
    migrationName: "expense-business-indexes",
    createdAt: new Date(),
    reviewedIndexChecksum: digest,
    fullArchiveChecksum: ARCHIVE_HASH,
    indexes: encodeMigrationIndexSnapshots([
      { collection: COLLECTION, indexes },
    ]),
  });
  const checksum = hash(payload);
  const envelope = JSON.stringify({ formatVersion: 1, checksum, payload });
  await writeFile(path, envelope, { encoding: "utf8", flag: "wx" });
  const readback = await readFile(path, "utf8");
  if (readback !== envelope) fail("Index backup read-back mismatch.");
  const decoded = JSON.parse(readback) as { checksum: string; payload: string };
  if (decoded.checksum !== checksum || hash(decoded.payload) !== checksum)
    fail("Index backup checksum mismatch.");
  console.log("[PASS] Original expense indexes backed up:", path);
  console.log("Index backup SHA-256:", checksum);
}

async function main() {
  const { mode, approval } = parseMode();
  console.log("\nONEHUB EXPENSE INDEX MIGRATION");
  console.log("MODE:", mode);
  console.log("DOCUMENT WRITES: DISABLED");
  console.log(
    "INDEX WRITES:",
    mode === "--apply" ? "EXPLICITLY REQUESTED" : "DISABLED",
  );
  if (hash(await readFile(ARCHIVE)) !== ARCHIVE_HASH)
    fail("Verified full Atlas archive checksum mismatch.");
  console.log("[PASS] Full Atlas backup verified");
  try {
    await mongoose.connect(env.MONGODB_URI, {
      autoCreate: false,
      autoIndex: false,
      readPreference: "primary",
      serverSelectionTimeoutMS: 15000,
    });
    const db = mongoose.connection.db;
    if (!db || db.databaseName !== DATABASE)
      fail("Unexpected database identity.");
    const database = db!;
    const hello = await database.admin().command({ hello: 1 });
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
      fail("Unexpected Atlas replica set.");
    console.log("[PASS] Reviewed Atlas replica set and database verified");
    const exists = await database
      .listCollections({ name: COLLECTION }, { nameOnly: true })
      .hasNext();
    if (!exists)
      fail("Expense collection is absent. Review before creating any indexes.");
    const collection = database.collection(COLLECTION);
    const readIndexes = async (): Promise<IndexDefinition[]> =>
      collection
        .listIndexes({
          promoteValues: false,
          promoteLongs: false,
          bsonRegExp: true,
        })
        .toArray();
    async function requireEmpty() {
      const count = await collection.countDocuments({});
      if (count !== 0)
        fail(
          "Expense collection is not empty (" +
            count +
            "). Ownership audit and fresh backup required; no automatic document migration.",
        );
      console.log(
        "[PASS] Expense collection remains empty; no ownership assignment required",
      );
    }
    await requireEmpty();
    const initial = await readIndexes();
    const state = checkIndexes(initial);
    const digest = hash(signature(initial));
    console.table(
      initial.map((index) => ({
        index: name(index),
        unique: name(index) === "_id_" || index.unique === true,
        key: Object.keys(index.key as object).join(", "),
      })),
    );
    console.log("Current index SHA-256:", digest);
    if (mode === "--preflight") {
      console.table({
        expensesVerified: 0,
        existingIndexes: initial.length,
        legacyGlobalIndexes: Number(state.legacy),
        replacementIndexesPresent: state.present.length,
        replacementIndexesRequired: REPLACEMENTS.length,
        indexWrites: 0,
        documentWrites: 0,
      });
      console.log(
        state.complete
          ? "EXPENSE INDEX MIGRATION ALREADY VERIFIED — NO DATABASE CHANGES"
          : "EXPENSE INDEX PREFLIGHT PASSED — NO DATABASE CHANGES",
      );
      return;
    }
    if (mode === "--verify") {
      if (
        !state.complete ||
        initial.length !== KEEP.length + REPLACEMENTS.length
      )
        fail("Expense indexes are not yet migrated.");
      console.log("EXPENSE INDEX MIGRATION VERIFIED — NO DATABASE CHANGES");
      return;
    }
    if (approval !== digest) fail("Approved index digest no longer matches.");
    if (state.complete) {
      console.log("EXPENSE INDEX MIGRATION ALREADY VERIFIED");
      return;
    }
    await backupIndexes(initial, digest);
    await requireEmpty();
    if (hash(signature(await readIndexes())) !== digest)
      fail("Indexes changed after backup. No index action performed.");
    for (const spec of REPLACEMENTS) {
      const current = checkIndexes(await readIndexes(), initial);
      if (!current.present.some((entry) => entry.name === spec.name)) {
        await requireEmpty();
        await collection.createIndex(
          { ...spec.key },
          { name: spec.name, unique: spec.unique },
        );
      }
      if (
        !checkIndexes(await readIndexes(), initial).present.some(
          (entry) => entry.name === spec.name,
        )
      )
        fail("Replacement not verified: " + spec.name);
      console.log("[PASS] Replacement verified:", spec.name);
    }
    const replacementState = checkIndexes(await readIndexes(), initial);
    if (replacementState.present.length !== REPLACEMENTS.length)
      fail("Replacement indexes incomplete; legacy constraint preserved.");
    await requireEmpty();
    if (replacementState.legacy) {
      await collection.dropIndex(LEGACY.name);
      console.log("[PASS] Removed reviewed legacy index:", LEGACY.name);
    }
    const final = await readIndexes();
    if (
      !checkIndexes(final, initial).complete ||
      final.length !== KEEP.length + REPLACEMENTS.length
    )
      fail("Unexpected final index definitions. Inspect before retrying.");
    await requireEmpty();
    console.table({
      expensesVerified: 0,
      finalIndexes: final.length,
      businessExpenseNumberUnique: true,
      expenseHistoryIndex: true,
      categoryHistoryIndex: true,
      legacyGlobalIndexes: 0,
      documentsModified: 0,
    });
    console.log("EXPENSE INDEX MIGRATION VERIFIED");
  } finally {
    await mongoose.disconnect();
  }
}
main().catch((error: unknown) => {
  console.error(
    "\nEXPENSE INDEX MIGRATION STOPPED:",
    error instanceof Error
      ? error.message.replace(
          /mongodb(?:\+srv)?:\/\/[^\s"']+/gi,
          "[REDACTED_MONGODB_URI]",
        )
      : "Unknown error",
  );
  console.error(
    "If apply started, keep all writers stopped. Index operations may have completed individually. Run read-only --preflight. Never drop indexes blindly.",
  );
  process.exitCode = 1;
});
