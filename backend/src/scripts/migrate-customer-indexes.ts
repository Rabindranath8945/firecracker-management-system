import mongoose, { Types } from "mongoose";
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

/* Exact reviewed Atlas maintenance operation. Only index DDL is permitted.
 * No model imports, document writes, syncIndexes or automatic rollback.
 * Index changes are individually committed. Keep all writers stopped. */
const DATABASE = "firecracker_management";
const REPLICA_SET = "atlas-2xq7ve-shard-0";
const HOST = /^ac-qjxqs26-shard-00-\d{2}\.pxwai6u\.mongodb\.net(?::27017)?$/i;
const BUSINESS = "6a64e270d5255ec23faeec6c";
const OWNER = "6a4e039ddb52c4dba3b0dcd1";
const CUSTOMER_BACKUP = resolve(
  process.cwd(),
  "migration-backups",
  "customer-business-ownership-2026-12-24T12-59-14-266Z-430a6f41-e95e-4eac-bab1-3bb296ff3310.json",
);
const CUSTOMER_BACKUP_HASH =
  "1d2adc70fbe00bcacca1fb5d575c11d734b740037704b16eccc248bc416fa500";
const CUSTOMER_PLAN_HASH =
  "ccb5d97069a5f4c3e323553cfa82f6227472a06ecb83bf36d98a7e83d801b3de";
const SALE_BACKUP = resolve(
  process.cwd(),
  "migration-backups",
  "transaction-business-ownership-2026-12-23T15-29-19-578Z-71d28cc4-8547-4966-899d-adaf75081e5b.json",
);
const SALE_BACKUP_HASH =
  "dfc850cf66c16a1332634ebbc0b98731eb97e69236b73d6cbcb007b572d6143b";
const SALE_PLAN_HASH =
  "cdabcec787a09ada43a012d76c5ee56b350fbc6f0c508abbd0a1e6797de7990a";
const ARCHIVE =
  "D:/onehub-db-backups/atlas-before-ownership-2026-12-23.archive.gz";
const ARCHIVE_HASH =
  "1a17d39bc140fc62b0cdf9ce60c0a77bfdadc73e35e628a2537d5e2db9293e20";

const COLLECTIONS = ["customers", "customerpayments"] as const;
type CollectionName = (typeof COLLECTIONS)[number];
type IndexDefinition = Record<string, unknown>;
type IndexSpec = {
  collection: CollectionName;
  name: string;
  key: Readonly<Record<string, 1 | -1>>;
  unique: boolean;
};
const KEEP: Record<CollectionName, readonly string[]> = {
  customers: ["_id_", "name_1", "mobile_1"],
  customerpayments: [
    "_id_",
    "customer_1",
    "customer_1_createdAt_-1",
    "referenceSale_1",
  ],
};
const LEGACY: IndexSpec = {
  collection: "customers",
  name: "customerCode_1",
  key: { customerCode: 1 },
  unique: true,
};
const REPLACEMENTS: readonly IndexSpec[] = [
  {
    collection: "customers",
    name: "businessId_1_customerCode_1",
    key: { businessId: 1, customerCode: 1 },
    unique: true,
  },
  {
    collection: "customers",
    name: "businessId_1_mobile_1",
    key: { businessId: 1, mobile: 1 },
    unique: true,
  },
  {
    collection: "customers",
    name: "businessId_1_isActive_1_name_1",
    key: { businessId: 1, isActive: 1, name: 1 },
    unique: false,
  },
  {
    collection: "customerpayments",
    name: "businessId_1_customer_1_createdAt_-1",
    key: { businessId: 1, customer: 1, createdAt: -1 },
    unique: false,
  },
  {
    collection: "customerpayments",
    name: "businessId_1_referenceSale_1",
    key: { businessId: 1, referenceSale: 1 },
    unique: false,
  },
];
type Mode = "--preflight" | "--apply" | "--verify";
const hash = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
const id = (value: unknown) =>
  value instanceof Types.ObjectId ? value.toHexString() : null;
function fail(message: string): never {
  throw new Error(message);
}
function parseMode(): { mode: Mode; approval?: string } {
  const args = process.argv.slice(2);
  const mode = args[0] ?? "--preflight";
  if (mode === "--preflight" || mode === "--verify") {
    if (args.length > 1) fail("Unexpected arguments.");
    return { mode };
  }
  if (
    mode !== "--apply" ||
    args.length !== 3 ||
    args[1] !== "--maintenance-confirmed"
  ) {
    fail(
      "Use --preflight, --verify, or approved --apply with --maintenance-confirmed.",
    );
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
function signature(snapshots: MigrationIndexSnapshot[]): string {
  // Keep compound key order. Only normalize outer metadata and list order.
  return serializeMigrationData(
    encodeMigrationIndexSnapshots(snapshots)
      .map((snapshot) => ({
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
      }))
      .sort((a, b) => a.collection.localeCompare(b.collection)),
  );
}
function assertIndex(index: IndexDefinition, spec: IndexSpec): void {
  if (!index.key || typeof index.key !== "object" || Array.isArray(index.key))
    fail("Invalid index key.");
  const actual = Object.entries(index.key);
  const wanted = Object.entries(spec.key);
  if (
    actual.length !== wanted.length ||
    actual.some(
      ([field, direction], i) =>
        field !== wanted[i]?.[0] || Number(direction) !== wanted[i]?.[1],
    )
  ) {
    fail("Unexpected key or key order: " + spec.name);
  }
  if ((index.unique === true) !== spec.unique)
    fail("Unexpected index uniqueness: " + spec.name);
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
    fail("Unexpected index options: " + spec.name);
  }
}
function asMap(
  snapshots: MigrationIndexSnapshot[],
  collection: CollectionName,
) {
  const matches = snapshots.filter((s) => s.collection === collection);
  if (matches.length !== 1)
    fail("Missing or duplicate index snapshot: " + collection);
  const indexes = matches[0]!.indexes;
  const result = new Map(indexes.map((index) => [indexName(index), index]));
  if (result.size !== indexes.length)
    fail("Duplicate index names: " + collection);
  return result;
}
function sameIndex(
  collection: CollectionName,
  actual: IndexDefinition,
  expected: IndexDefinition,
): boolean {
  return (
    signature([{ collection, indexes: [actual] }]) ===
    signature([{ collection, indexes: [expected] }])
  );
}
function checkIndexes(
  current: MigrationIndexSnapshot[],
  original: MigrationIndexSnapshot[],
) {
  if (current.length !== 2 || original.length !== 2)
    fail("Unexpected index collection scope.");
  const present: IndexSpec[] = [];
  let legacyPresent = false;
  for (const collection of COLLECTIONS) {
    const baseline = asMap(original, collection);
    const indexes = asMap(current, collection);
    const oldNames =
      collection === "customers"
        ? [...KEEP[collection], LEGACY.name]
        : KEEP[collection];
    const desired = REPLACEMENTS.filter(
      (spec) => spec.collection === collection,
    );
    if (
      baseline.size !== oldNames.length ||
      oldNames.some((name) => !baseline.has(name))
    )
      fail("Unreviewed original indexes: " + collection);
    for (const name of indexes.keys()) {
      if (!baseline.has(name) && !desired.some((spec) => spec.name === name))
        fail("Unexpected index: " + collection + "/" + name);
    }
    for (const name of KEEP[collection]) {
      const before = baseline.get(name);
      const actual = indexes.get(name);
      if (!before || !actual || !sameIndex(collection, actual, before))
        fail("Preserved index changed: " + collection + "/" + name);
    }
    if (collection === LEGACY.collection) {
      const before = baseline.get(LEGACY.name)!;
      assertIndex(before, LEGACY);
      const actual = indexes.get(LEGACY.name);
      if (actual && !sameIndex(collection, actual, before))
        fail("Legacy customer code index changed.");
      legacyPresent = Boolean(actual);
      if (!legacyPresent && !indexes.has("businessId_1_customerCode_1"))
        fail("Missing customer code uniqueness; manual review required.");
    }
    for (const spec of desired) {
      const index = indexes.get(spec.name);
      if (index) {
        assertIndex(index, spec);
        present.push(spec);
      }
    }
  }
  return {
    present,
    legacyPresent,
    complete: !legacyPresent && present.length === REPLACEMENTS.length,
  };
}

async function saveSnapshot(
  indexes: MigrationIndexSnapshot[],
  approvedDigest: string,
) {
  const directory = resolve(process.cwd(), "migration-backups");
  await mkdir(directory, { recursive: true });
  const path = resolve(
    directory,
    `customer-indexes-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID()}.json`,
  );
  const payload = serializeMigrationData({
    formatVersion: 1,
    databaseName: DATABASE,
    migrationName: "customer-business-indexes",
    createdAt: new Date(),
    sourcePlanChecksum: CUSTOMER_PLAN_HASH,
    reviewedIndexChecksum: approvedDigest,
    indexes: encodeMigrationIndexSnapshots(indexes),
  });
  const checksum = hash(payload);
  const envelope = JSON.stringify({ formatVersion: 1, checksum, payload });
  await writeFile(path, envelope, { encoding: "utf8", flag: "wx" });
  const readBack = await readFile(path, "utf8");
  if (readBack !== envelope) fail("Index snapshot read-back differs.");
  const restored = JSON.parse(readBack) as {
    payload: string;
    checksum: string;
  };
  if (restored.checksum !== checksum || hash(restored.payload) !== checksum)
    fail("Index snapshot checksum mismatch.");
  console.log(
    "[PASS] Complete customer/payment index snapshot backed up:",
    path,
  );
  console.log("Index backup SHA-256:", checksum);
}

async function main() {
  const { mode, approval } = parseMode();
  console.log("\nONEHUB CUSTOMER AND CUSTOMER PAYMENT INDEX MIGRATION");
  console.log("SCRIPT REVISION: CUSTOMER-INDEX-V1");
  console.log("MODE:", mode);
  console.log("DOCUMENT WRITES: DISABLED");
  console.log(
    "INDEX WRITES:",
    mode === "--apply" ? "EXPLICITLY REQUESTED" : "DISABLED",
  );
  const customerBackup = await loadMigrationBackup(CUSTOMER_BACKUP);
  const plan = customerBackup.payload.plan;
  if (
    customerBackup.checksum !== CUSTOMER_BACKUP_HASH ||
    customerBackup.payload.planChecksum !== CUSTOMER_PLAN_HASH ||
    createMigrationPlanChecksum(plan) !== CUSTOMER_PLAN_HASH ||
    plan.databaseName !== DATABASE ||
    plan.migrationName !== "customer-business-ownership" ||
    id(plan.target.businessId) !== BUSINESS ||
    id(plan.target.ownerId) !== OWNER ||
    plan.records.length !== 10
  ) {
    fail("Reviewed customer ownership backup mismatch.");
  }
  assertValidMigrationPlan(plan);
  assertOwnershipMigrationPolicy(plan);
  const original = customerBackup.payload.indexes;
  for (const collection of COLLECTIONS) {
    const items = plan.records.filter((item) => item.collection === collection);
    if (
      items.length !== 5 ||
      items.some(
        (item) =>
          item.action !== "UPDATE" ||
          item.allowedFields.length !== 1 ||
          item.allowedFields[0] !== "businessId" ||
          Object.keys(item.changes.set).length !== 1 ||
          id(item.changes.set.businessId) !== BUSINESS ||
          item.changes.unset.length !== 0,
      )
    )
      fail("Unexpected customer ownership scope.");
  }
  // Validate baseline even before connecting.
  checkIndexes(original, original);
  const saleBackup = await loadMigrationBackup(SALE_BACKUP);
  if (
    saleBackup.checksum !== SALE_BACKUP_HASH ||
    saleBackup.payload.planChecksum !== SALE_PLAN_HASH ||
    createMigrationPlanChecksum(saleBackup.payload.plan) !== SALE_PLAN_HASH
  )
    fail("Reviewed sale backup mismatch.");
  const sales = saleBackup.payload.plan.records.filter(
    (item) => item.collection === "sales",
  );
  if (sales.length !== 31) fail("Unexpected reviewed sale scope.");
  if (hash(await readFile(ARCHIVE)) !== ARCHIVE_HASH)
    fail("Verified full Atlas archive checksum mismatch.");
  console.log(
    "[PASS] Customer ownership, historical sales backup and full Atlas archive verified",
  );

  try {
    await mongoose.connect(env.MONGODB_URI, {
      autoCreate: false,
      autoIndex: false,
      readPreference: "primary",
      serverSelectionTimeoutMS: 15000,
    });
    const database = mongoose.connection.db;
    if (!database || database.databaseName !== DATABASE)
      fail("Unexpected database identity.");
    const db = database!;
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
      fail("Unexpected Atlas replica set.");
    console.log(
      "[PASS] Reviewed Atlas replica set and production database verified",
    );
    async function readIndexes(): Promise<MigrationIndexSnapshot[]> {
      const snapshots: MigrationIndexSnapshot[] = [];
      for (const collection of COLLECTIONS) {
        const indexes = await db
          .collection(collection)
          .listIndexes({
            promoteValues: false,
            promoteLongs: false,
            bsonRegExp: true,
          })
          .toArray();
        snapshots.push({ collection, indexes });
      }
      return snapshots;
    }
    async function readDocs(collection: string) {
      return db
        .collection<MigrationDocument>(collection)
        .find(
          {},
          { promoteValues: false, promoteLongs: false, bsonRegExp: true },
        )
        .toArray();
    }
    async function verifyDocuments() {
      const customers = await readDocs("customers");
      const payments = await readDocs("customerpayments");
      const currentSales = await readDocs("sales");
      const business = await db
        .collection<MigrationDocument>("businesses")
        .findOne({ _id: new Types.ObjectId(BUSINESS) });
      if (
        !business ||
        id(business.owner) !== OWNER ||
        business.isActive !== true ||
        business.status !== "ACTIVE"
      ) {
        fail("Reviewed business authorization changed.");
      }
      if (
        customers.length !== 5 ||
        payments.length !== 5 ||
        currentSales.length !== 31
      )
        fail("Reviewed document counts changed. Inspect before migration.");
      const customersById = new Map(customers.map((doc) => [id(doc._id), doc]));
      const paymentsById = new Map(payments.map((doc) => [id(doc._id), doc]));
      const salesById = new Map(currentSales.map((doc) => [id(doc._id), doc]));
      for (const item of plan.records) {
        const actual = (
          item.collection === "customers" ? customersById : paymentsById
        ).get(id(item.documentId));
        if (
          !actual ||
          id(actual.businessId) !== BUSINESS ||
          !areMigrationDocumentsEqual(
            actual,
            buildExpectedMigrationDocument(item),
          )
        ) {
          fail(
            "Migrated document differs from the reviewed backup: " +
              item.identifier,
          );
        }
      }
      for (const item of sales) {
        const actual = salesById.get(id(item.documentId));
        if (
          !actual ||
          !areMigrationDocumentsEqual(
            actual,
            buildExpectedMigrationDocument(item),
          )
        )
          fail("Historical sale changed: " + item.identifier);
      }
      const codes = new Set<string>();
      const mobiles = new Set<string>();
      for (const customer of customers) {
        const code = customer.customerCode;
        const mobile = customer.mobile;
        if (
          typeof code !== "string" ||
          !code.trim() ||
          code !== code.trim().toUpperCase()
        )
          fail("Invalid normalized customer code; manual review required.");
        if (
          typeof mobile !== "string" ||
          !mobile.trim() ||
          mobile !== mobile.trim() ||
          mobile.length < 10 ||
          mobile.length > 15
        ) {
          fail(
            "Invalid normalized mobile for " + code + ". No values modified.",
          );
        }
        const codeKey = BUSINESS + "|" + code,
          mobileKey = BUSINESS + "|" + mobile;
        if (codes.has(codeKey))
          fail("Duplicate customer code; manual review required.");
        if (mobiles.has(mobileKey))
          fail(
            "Duplicate customer mobile; manual review required. No values modified.",
          );
        codes.add(codeKey);
        mobiles.add(mobileKey);
      }
      for (const payment of payments) {
        const customer = customersById.get(id(payment.customer));
        const sale = salesById.get(id(payment.referenceSale));
        if (
          !customer ||
          !sale ||
          id(customer.businessId) !== BUSINESS ||
          id(sale.businessId) !== BUSINESS ||
          id(sale.customer) !== id(customer._id)
        )
          fail("Payment reference ownership mismatch.");
      }
      for (const sale of currentSales) {
        if (sale.customer !== undefined && sale.customer !== null) {
          const customer = customersById.get(id(sale.customer));
          if (!customer || id(customer.businessId) !== id(sale.businessId))
            fail("Sale/customer ownership mismatch.");
        }
      }
      console.log(
        "[PASS] All 5 customer, 5 payment and 31 sale documents match reviewed ownership; no duplicate business customer codes or mobiles",
      );
    }

    await verifyDocuments();
    const initial = await readIndexes();
    const state = checkIndexes(initial, original);
    const digest = hash(signature(initial));
    console.table(
      initial.flatMap((snapshot) =>
        snapshot.indexes.map((index) => ({
          collection: snapshot.collection,
          index: indexName(index),
          unique: index.name === "_id_" || index.unique === true,
          key: Object.keys(index.key as object).join(", "),
        })),
      ),
    );
    console.log("Current index SHA-256:", digest);
    if (mode === "--preflight") {
      console.table({
        customersVerified: 5,
        customerPaymentsVerified: 5,
        relatedSalesVerified: 31,
        existingIndexes: initial.reduce((sum, s) => sum + s.indexes.length, 0),
        legacyGlobalIndexes: Number(state.legacyPresent),
        replacementIndexesPresent: state.present.length,
        replacementIndexesRequired: REPLACEMENTS.length,
        indexWrites: 0,
        documentWrites: 0,
      });
      console.log(
        state.complete
          ? "CUSTOMER INDEX MIGRATION ALREADY VERIFIED — NO DATABASE CHANGES"
          : "CUSTOMER INDEX PREFLIGHT PASSED — NO DATABASE CHANGES",
      );
      return;
    }
    if (mode === "--verify") {
      if (
        !state.complete ||
        initial.reduce((sum, s) => sum + s.indexes.length, 0) !== 12
      )
        fail("Customer indexes are not yet migrated.");
      console.log("CUSTOMER INDEX MIGRATION VERIFIED — NO DATABASE CHANGES");
      return;
    }
    if (approval !== digest) fail("Approved index digest no longer matches.");
    if (state.complete) {
      console.log("CUSTOMER INDEX MIGRATION ALREADY VERIFIED");
      return;
    }
    await saveSnapshot(initial, digest);
    await verifyDocuments();
    if (hash(signature(await readIndexes())) !== digest)
      fail("Indexes changed after backup. No index action performed.");
    for (const spec of REPLACEMENTS) {
      const current = checkIndexes(await readIndexes(), original);
      if (
        !current.present.some(
          (entry) =>
            entry.collection === spec.collection && entry.name === spec.name,
        )
      ) {
        await db
          .collection(spec.collection)
          .createIndex(
            { ...spec.key },
            { name: spec.name, unique: spec.unique },
          );
      }
      const after = checkIndexes(await readIndexes(), original);
      if (
        !after.present.some(
          (entry) =>
            entry.collection === spec.collection && entry.name === spec.name,
        )
      )
        fail("Replacement not verified: " + spec.name);
      console.log(
        "[PASS] Replacement verified:",
        spec.collection + "/" + spec.name,
      );
    }
    await verifyDocuments();
    const replacements = checkIndexes(await readIndexes(), original);
    if (replacements.present.length !== REPLACEMENTS.length)
      fail("Replacement indexes incomplete; legacy constraint preserved.");
    if (replacements.legacyPresent) {
      await db.collection(LEGACY.collection).dropIndex(LEGACY.name);
      console.log(
        "[PASS] Removed reviewed legacy index:",
        LEGACY.collection + "/" + LEGACY.name,
      );
    }
    const final = await readIndexes();
    if (
      !checkIndexes(final, original).complete ||
      final.reduce((sum, s) => sum + s.indexes.length, 0) !== 12
    )
      fail("Unexpected final index definitions; inspect before retrying.");
    await verifyDocuments();
    console.table({
      customersVerified: 5,
      customerPaymentsVerified: 5,
      relatedSalesVerified: 31,
      finalIndexes: 12,
      businessCustomerCodeUnique: true,
      businessCustomerMobileUnique: true,
      customerPaymentHistoryIndex: true,
      customerPaymentReferenceIndex: true,
      legacyGlobalIndexes: 0,
      documentsModified: 0,
    });
    console.log("CUSTOMER INDEX MIGRATION VERIFIED");
  } finally {
    await mongoose.disconnect();
  }
}
main().catch((error: unknown) => {
  console.error(
    "\nCUSTOMER INDEX MIGRATION STOPPED:",
    error instanceof Error
      ? error.message.replace(
          /mongodb(?:\+srv)?:\/\/[^\s"']+/gi,
          "[REDACTED_MONGODB_URI]",
        )
      : "Unknown error",
  );
  console.error(
    "If apply started, keep all writers stopped. Index DDL may have completed individually. Run read-only --preflight to inspect. Never drop indexes blindly.",
  );
  process.exitCode = 1;
});
