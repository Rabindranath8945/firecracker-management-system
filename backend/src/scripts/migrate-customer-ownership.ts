import mongoose, { Types, type ClientSession } from "mongoose";
import { randomUUID, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { env } from "../config/env.js";
import {
  areMigrationDocumentsEqual,
  assertValidMigrationPlan,
  buildExpectedMigrationDocument,
  createMigrationBackup,
  createMigrationPlanChecksum,
  executeMigrationTransaction,
  executeMigrationRollback,
  hasOwnField,
  loadMigrationBackup,
  serializeMigrationData,
} from "../common/migration/index.js";
import { encodeMigrationIndexSnapshots } from "../common/migration/migration-index.js";
import type {
  MigrationDocument,
  MigrationPlan,
  MigrationPlanItem,
  MigrationIndexSnapshot,
  MigrationTransactionOptions,
} from "../common/migration/index.js";

const DB = "firecracker_management";
const BUSINESS = "6a64e270d5255ec23faeec6c";
const OWNER = "6a4e039ddb52c4dba3b0dcd1";
const REPLICA = "atlas-2xq7ve-shard-0";
const HOST = /^ac-qjxqs26-shard-00-\d{2}\.pxwai6u\.mongodb\.net(?::27017)?$/i;
const ARCHIVE =
  "D:/onehub-db-backups/atlas-before-ownership-2026-12-23.archive.gz";
const ARCHIVE_CHECKSUM =
  "1a17d39bc140fc62b0cdf9ce60c0a77bfdadc73e35e628a2537d5e2db9293e20";
const SALE_BACKUP = resolve(
  process.cwd(),
  "migration-backups",
  "transaction-business-ownership-2026-12-23T15-29-19-578Z-71d28cc4-8547-4966-899d-adaf75081e5b.json",
);
const SALE_BACKUP_CHECKSUM =
  "dfc850cf66c16a1332634ebbc0b98731eb97e69236b73d6cbcb007b572d6143b";
const SALE_PLAN_CHECKSUM =
  "cdabcec787a09ada43a012d76c5ee56b350fbc6f0c508abbd0a1e6797de7990a";
const COLLECTIONS = ["customers", "customerpayments"] as const;
const CUSTOMER_IDS = [
  ["6a7344c35847d04d016b28cf", "CUS00001", 0, 18, 5],
  ["6a7b31c1ade6e1530a09ac43", "CUS00002", 0, 4, 0],
  ["6a7b34cea02722d13c98d4ee", "CUS00003", 0, 3, 0],
  ["6a7b38eba02722d13c98d4ef", "CUS00004", 0, 2, 0],
  ["6a83513f3ad4b3e5120858f1", "CUS00005", 500000, 0, 0],
] as const;
const PAYMENT_IDS = [
  ["6a77504e70c877a413a3e45a", 90000, "CASH"],
  ["6a7752178d08241f85a1ec60", 90000, "CASH"],
  ["6a77699f3ac83f42e94d7f0d", 29500, "CASH"],
  ["6a79db5d44dffe9edfdb81e0", 1201700, "CASH"],
  ["6a79db9e44dffe9edfdb81e5", 6100, "UPI"],
] as const;
type Mode = "--prepare" | "--preflight" | "--apply" | "--verify" | "--rollback";
type State = "ORIGINAL" | "MIGRATED";
const sha256 = (value: Buffer) =>
  createHash("sha256").update(value).digest("hex");
const id = (value: unknown): string | null =>
  value instanceof Types.ObjectId ? value.toHexString() : null;
function fail(message: string): never {
  throw new Error(message);
}
function cents(value: unknown): number {
  const bsonType =
    value && typeof value === "object" && "_bsontype" in value
      ? value._bsontype
      : null;
  const n =
    typeof value === "number"
      ? value
      : typeof bsonType === "string" &&
          ["Double", "Int32", "Long", "Decimal128"].includes(bsonType)
        ? Number(String(value))
        : NaN;
  const result = Math.round(n * 100);
  if (!Number.isFinite(n) || n < 0 || !Number.isSafeInteger(result))
    fail("Invalid financial baseline.");
  return result;
}
function parseArgs() {
  const args = process.argv.slice(2),
    mode = (args[0] ?? "--prepare") as Mode;
  if (
    !["--prepare", "--preflight", "--apply", "--verify", "--rollback"].includes(
      mode,
    )
  )
    fail("Invalid mode.");
  if (mode === "--prepare") {
    if (args.length > 1) fail("Unexpected prepare arguments.");
    return { mode };
  }
  const backup = args.find((a) => a.startsWith("--backup="))?.slice(9);
  const checksum = args
    .find((a) => a.startsWith("--backup-sha256="))
    ?.slice(16);
  const write = mode === "--apply" || mode === "--rollback";
  if (
    !backup ||
    !checksum ||
    !/^[a-f0-9]{64}$/.test(checksum) ||
    args.length !== (write ? 4 : 3) ||
    (write && !args.includes("--maintenance-confirmed"))
  )
    fail(
      "Provide --backup=<path> and --backup-sha256=<digest>; writes also require --maintenance-confirmed.",
    );
  return { mode, backup: resolve(backup), checksum };
}
function assertReviewedPlan(plan: MigrationPlan) {
  assertValidMigrationPlan(plan);
  if (
    plan.databaseName !== DB ||
    plan.migrationName !== "customer-business-ownership" ||
    id(plan.target.businessId) !== BUSINESS ||
    id(plan.target.ownerId) !== OWNER ||
    plan.records.length !== 10 ||
    plan.collections.length !== 2
  )
    fail("Unexpected customer plan identity.");
  const groups: Record<string, readonly (readonly unknown[])[]> = {
    customers: CUSTOMER_IDS,
    customerpayments: PAYMENT_IDS,
  };
  for (const collection of COLLECTIONS) {
    const items = plan.records.filter((r) => r.collection === collection);
    if (
      items.length !== 5 ||
      !plan.collections.some(
        (s) =>
          s.collection === collection &&
          s.inspected === 5 &&
          s.pending === 5 &&
          s.conflicts === 0 &&
          s.skipped === 0 &&
          s.alreadyMigrated === 0,
      )
    )
      fail("Unexpected collection plan scope.");
    const expected = new Set(groups[collection]!.map((row) => row[0]));
    for (const item of items) {
      if (
        !expected.delete(id(item.documentId)) ||
        item.action !== "UPDATE" ||
        item.allowedFields.length !== 1 ||
        item.allowedFields[0] !== "businessId" ||
        item.changes.unset.length !== 0 ||
        Object.keys(item.changes.set).length !== 1 ||
        id(item.changes.set.businessId) !== BUSINESS ||
        (hasOwnField(item.previous, "businessId") &&
          item.previous.businessId !== null)
      )
        fail("Unauthorized customer ownership change.");
    }
    if (expected.size !== 0) fail("Missing reviewed document.");
  }
  if (
    plan.records.some(
      (row) => !COLLECTIONS.some((name) => name === row.collection),
    )
  )
    fail("Unexpected collection.");
}
function indexSignature(snapshots: MigrationIndexSnapshot[]) {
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
async function main() {
  const args = parseArgs();
  console.log("\nONEHUB CUSTOMER OWNERSHIP MIGRATION");
  console.log("MODE:", args.mode);
  console.log(
    "DOCUMENT WRITES:",
    args.mode === "--apply" || args.mode === "--rollback"
      ? "EXPLICITLY REQUESTED"
      : "DISABLED",
  );
  console.log("INDEX WRITES: DISABLED");
  if (sha256(await readFile(ARCHIVE)) !== ARCHIVE_CHECKSUM)
    fail("Verified full Atlas archive checksum mismatch.");
  const saleBackup = await loadMigrationBackup(SALE_BACKUP);
  if (
    saleBackup.checksum !== SALE_BACKUP_CHECKSUM ||
    saleBackup.payload.planChecksum !== SALE_PLAN_CHECKSUM ||
    createMigrationPlanChecksum(saleBackup.payload.plan) !== SALE_PLAN_CHECKSUM
  )
    fail("Historical sales ownership backup mismatch.");
  const reviewedSales = saleBackup.payload.plan.records.filter(
    (r) => r.collection === "sales",
  );
  if (reviewedSales.length !== 31) fail("Unexpected reviewed sales count.");
  console.log("[PASS] Full Atlas archive and reviewed sales backup verified");
  try {
    await mongoose.connect(env.MONGODB_URI, {
      autoCreate: false,
      autoIndex: false,
      readPreference: "primary",
      serverSelectionTimeoutMS: 15000,
    });
    const database = mongoose.connection.db;
    if (!database || database.databaseName !== DB) fail("Unexpected database.");
    const db = database!;
    const hello = await db.admin().command({ hello: 1 });
    if (
      hello.setName !== REPLICA ||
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
    console.log("[PASS] Reviewed production database identity verified");
    const read = async (name: string, session?: ClientSession) =>
      db
        .collection<MigrationDocument>(name)
        .find(
          {},
          {
            promoteValues: false,
            promoteLongs: false,
            bsonRegExp: true,
            ...(session ? { session } : {}),
          },
        )
        .toArray();
    async function captureIndexes(): Promise<MigrationIndexSnapshot[]> {
      const result: MigrationIndexSnapshot[] = [];
      for (const collection of COLLECTIONS) {
        const indexes = await db
          .collection(collection)
          .listIndexes({
            promoteValues: false,
            promoteLongs: false,
            bsonRegExp: true,
          })
          .toArray();
        const expected =
          collection === "customers"
            ? ["_id_", "customerCode_1", "mobile_1", "name_1"]
            : [
                "_id_",
                "customer_1",
                "customer_1_createdAt_-1",
                "referenceSale_1",
              ];
        if (
          indexes.length !== 4 ||
          expected.some((name) => !indexes.some((i) => i.name === name))
        )
          fail("Unreviewed index definitions; inspect before migration.");
        result.push({ collection, indexes });
      }
      return result;
    }
    async function evidence(session?: ClientSession) {
      // Sequential reads when called in a transaction.
      const businesses = await read("businesses", session),
        users = await read("users", session);
      const customers = await read("customers", session),
        payments = await read("customerpayments", session),
        sales = await read("sales", session);
      if (
        customers.length !== 5 ||
        payments.length !== 5 ||
        sales.length !== 31
      )
        fail("Reviewed document counts changed.");
      const map = (rows: MigrationDocument[]) =>
        new Map(rows.map((doc) => [id(doc._id), doc]));
      const business = map(businesses).get(BUSINESS),
        userMap = map(users),
        customerMap = map(customers),
        paymentMap = map(payments),
        saleMap = map(sales);
      if (
        !business ||
        id(business.owner) !== OWNER ||
        business.isActive !== true ||
        business.status !== "ACTIVE"
      )
        fail("Business ownership changed.");
      function checkActor(value: unknown) {
        const actor = userMap.get(id(value));
        if (
          !actor ||
          !(
            (id(actor._id) === OWNER && actor.role === "OWNER") ||
            (actor.role !== "OWNER" && id(actor.owner) === OWNER)
          )
        )
          fail(
            "Customer or receipt creator not authorized for reviewed business.",
          );
      }
      for (const item of reviewedSales) {
        const actual = saleMap.get(id(item.documentId));
        if (
          !actual ||
          !areMigrationDocumentsEqual(
            actual,
            buildExpectedMigrationDocument(item),
          )
        )
          fail("Historical sale changed: " + item.identifier);
      }
      for (const [
        customerId,
        code,
        balance,
        saleCount,
        paymentCount,
      ] of CUSTOMER_IDS) {
        const customer = customerMap.get(customerId);
        if (
          !customer ||
          customer.customerCode !== code ||
          cents(customer.openingBalance) !== balance
        )
          fail("Customer identity or balance changed: " + code);
        const actual = customer!;
        if (
          actual.businessId !== undefined &&
          actual.businessId !== null &&
          id(actual.businessId) !== BUSINESS
        )
          fail("Unexpected existing customer ownership.");
        checkActor(actual.createdBy);
        const links = sales.filter((s) => id(s.customer) === customerId);
        if (
          links.length !== saleCount ||
          links.some((s) => id(s.businessId) !== BUSINESS) ||
          payments.filter((p) => id(p.customer) === customerId).length !==
            paymentCount
        )
          fail("Customer relationships changed: " + code);
      }
      for (const [paymentId, amount, method] of PAYMENT_IDS) {
        const payment = paymentMap.get(paymentId);
        if (
          !payment ||
          id(payment.customer) !== CUSTOMER_IDS[0][0] ||
          cents(payment.amount) !== amount ||
          (payment.paymentMethod ?? payment.method) !== method
        )
          fail("Customer payment baseline changed: " + paymentId);
        const actual = payment!;
        if (
          actual.businessId !== undefined &&
          actual.businessId !== null &&
          id(actual.businessId) !== BUSINESS
        )
          fail("Unexpected existing payment ownership.");
        checkActor(actual.createdBy);
        const sale = saleMap.get(id(actual.referenceSale));
        if (
          !sale ||
          id(sale.businessId) !== BUSINESS ||
          id(sale.customer) !== CUSTOMER_IDS[0][0]
        )
          fail("Receipt sale reference changed.");
      }
      return { customers, payments, business };
    }
    async function verifyState(
      plan: MigrationPlan,
      state: State,
      session?: ClientSession,
    ) {
      const current = await evidence(session);
      for (const item of plan.records) {
        const rows =
          item.collection === "customers"
            ? current.customers
            : current.payments;
        const actual = rows.find((doc) => id(doc._id) === id(item.documentId));
        const expected =
          state === "ORIGINAL"
            ? item.previous
            : buildExpectedMigrationDocument(item);
        if (!actual || !areMigrationDocumentsEqual(actual, expected))
          fail(`Unexpected ${state} document: ${item.identifier}`);
      }
    }
    if (args.mode === "--prepare") {
      const current = await evidence();
      const records: MigrationPlanItem[] = [];
      for (const [collection, docs] of [
        ["customers", current.customers],
        ["customerpayments", current.payments],
      ] as const) {
        for (const previous of docs) {
          if (
            hasOwnField(previous, "businessId") &&
            previous.businessId !== null
          )
            fail(
              "Ownership already exists; use verification or manual review.",
            );
          records.push({
            collection,
            documentId: previous._id,
            identifier:
              collection === "customers"
                ? String(previous.customerCode)
                : String(previous._id),
            action: "UPDATE",
            previous,
            changes: {
              set: { businessId: new Types.ObjectId(BUSINESS) },
              unset: [],
            },
            allowedFields: ["businessId"],
            missingFields: hasOwnField(previous, "businessId")
              ? []
              : ["businessId"],
            reasons: [
              "REVIEWED_CUSTOMER_OWNERSHIP",
              "PRESERVE_FINANCIAL_VALUES",
            ],
          });
        }
      }
      const plan: MigrationPlan = {
        version: 1,
        migrationId: randomUUID(),
        migrationName: "customer-business-ownership",
        createdAt: new Date(),
        databaseName: DB,
        target: {
          businessId: new Types.ObjectId(BUSINESS),
          ownerId: new Types.ObjectId(OWNER),
          businessName: String(
            current.business?.name ?? "Mahendra Tech Solutions",
          ),
        },
        collections: COLLECTIONS.map((collection) => ({
          collection,
          inspected: 5,
          pending: 5,
          alreadyMigrated: 0,
          skipped: 0,
          conflicts: 0,
        })),
        records,
      };
      assertReviewedPlan(plan);
      const indexes = await captureIndexes(),
        signature = indexSignature(indexes);
      await verifyState(plan, "ORIGINAL");
      const backup = await createMigrationBackup(
        plan,
        indexes,
        resolve(process.cwd(), "migration-backups"),
      );
      const loaded = await loadMigrationBackup(backup.backupPath);
      assertReviewedPlan(loaded.payload.plan);
      if (
        !backup.verified ||
        loaded.checksum !== backup.checksum ||
        loaded.payload.planChecksum !== createMigrationPlanChecksum(plan) ||
        indexSignature(loaded.payload.indexes) !== signature
      )
        fail("Backup verification failed.");
      await verifyState(plan, "ORIGINAL");
      if (indexSignature(await captureIndexes()) !== signature)
        fail("Index definitions changed after backup.");
      console.table({
        recordsVerified: 10,
        customerAssignments: 5,
        paymentAssignments: 5,
        relatedSalesVerified: 31,
        indexDefinitions: 8,
        financialFields: "UNCHANGED",
        databaseModifications: 0,
      });
      console.log("Backup path:", backup.backupPath);
      console.log("Backup checksum:", backup.checksum);
      console.log("Plan checksum:", loaded.payload.planChecksum);
      console.log("CUSTOMER OWNERSHIP BACKUP VERIFIED — NO DATABASE CHANGES");
      return;
    }
    if (!args.backup || !args.checksum) fail("Backup approval required.");
    const backup = await loadMigrationBackup(args.backup!);
    if (backup.checksum !== args.checksum)
      fail("Backup checksum differs from approval.");
    const plan = backup.payload.plan,
      planChecksum = createMigrationPlanChecksum(plan);
    assertReviewedPlan(plan);
    if (backup.payload.planChecksum !== planChecksum)
      fail("Plan checksum differs from backup.");
    const signature = indexSignature(backup.payload.indexes);
    if (indexSignature(await captureIndexes()) !== signature)
      fail("Customer indexes changed since backup.");
    const before: State =
      args.mode === "--verify" || args.mode === "--rollback"
        ? "MIGRATED"
        : "ORIGINAL";
    await verifyState(plan, before);
    console.log(
      "[PASS] 10 exact customer/payment documents, 31 sales, reference evidence and 8 indexes verified",
    );
    if (args.mode === "--preflight" || args.mode === "--verify") {
      console.table({
        state: before,
        recordsVerified: 10,
        indexDefinitionsVerified: 8,
        databaseModifications: 0,
      });
      console.log("CUSTOMER OWNERSHIP STATE VERIFIED — NO DATABASE CHANGES");
      return;
    }
    const after: State = args.mode === "--apply" ? "MIGRATED" : "ORIGINAL";
    const options: MigrationTransactionOptions = {
      backupPath: backup.backupPath,
      approvedBackupChecksum: backup.checksum,
      approvedPlanChecksum: planChecksum,
      expectedDatabaseName: DB,
      allowedCollections: COLLECTIONS,
      async validateAuthorization(approvedPlan, session) {
        assertReviewedPlan(approvedPlan);
        if (createMigrationPlanChecksum(approvedPlan) !== planChecksum)
          fail("Approved plan changed.");
        await evidence(session);
      },
      async verifyBusinessIntegrity(approvedPlan, session, phase) {
        await verifyState(
          approvedPlan,
          phase === "BEFORE" ? before : after,
          session,
        );
      },
    };
    if (args.mode === "--apply") {
      const result = await executeMigrationTransaction(options);
      if (
        result.status !== "VERIFIED" ||
        result.modifiedRecords !== 10 ||
        result.conflictRecords !== 0
      )
        fail("Unexpected transaction result.");
    } else {
      const result = await executeMigrationRollback({
        ...options,
        rollbackApproved: true,
      });
      if (
        !result.verified ||
        result.restoredRecords !== 10 ||
        result.conflictRecords !== 0
      )
        fail("Unexpected rollback result.");
    }
    await verifyState(plan, after);
    if (indexSignature(await captureIndexes()) !== signature)
      fail("Indexes differ after operation. Keep writers stopped.");
    console.table({
      recordsModified: 10,
      recordsVerified: 10,
      relatedSalesVerified: 31,
      indexDefinitionsVerified: 8,
      financialAndHistoricalFields: "UNCHANGED",
      state: after,
    });
    console.log("CUSTOMER OWNERSHIP MIGRATION VERIFIED");
  } finally {
    await mongoose.disconnect();
  }
}
main().catch((error: unknown) => {
  console.error(
    "CUSTOMER OWNERSHIP MIGRATION STOPPED:",
    error instanceof Error
      ? error.message.replace(
          /mongodb(?:\+srv)?:\/\/[^\s"']+/gi,
          "[REDACTED_MONGODB_URI]",
        )
      : "Unknown error",
  );
  process.exitCode = 1;
});
