import mongoose, { Types } from "mongoose";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { env } from "../config/env.js";

import {
  areMigrationDocumentsEqual,
  assertOwnershipMigrationPolicy,
  assertValidMigrationPlan,
  buildExpectedMigrationDocument,
  createMigrationChecksum,
  createMigrationPlanChecksum,
  executeMigrationRollback,
  executeMigrationTransaction,
  loadMigrationBackup,
  serializeMigrationData,
} from "../common/migration/index.js";
import { encodeMigrationIndexSnapshots } from "../common/migration/migration-index.js";
import type {
  MigrationDocument,
  MigrationIndexSnapshot,
  MigrationPlan,
  MigrationTransactionOptions,
} from "../common/migration/index.js";

/**
 * Reviewed OneHub production ownership migration, 23 Dec 2026.
 * Default --preflight is read-only. No auto rollback or index changes.
 * Writes require a distinct mode, confirmed maintenance window, and exact
 * archive digest obtained during preflight. Never use the local test database.
 */
const SOURCE_DATABASE = "firecracker_management";
const BUSINESS_ID = "6a64e270d5255ec23faeec6c";
const OWNER_ID = "6a4e039ddb52c4dba3b0dcd1";

const SOURCE_MIGRATION_ID = "8257988a-f108-4dc4-a4b1-873b08b21927";

const SOURCE_BACKUP_CHECKSUM =
  "dfc850cf66c16a1332634ebbc0b98731eb97e69236b73d6cbcb007b572d6143b";

const SOURCE_PLAN_CHECKSUM =
  "cdabcec787a09ada43a012d76c5ee56b350fbc6f0c508abbd0a1e6797de7990a";

const REVIEWED_MANIFEST_CHECKSUM =
  "2dc9908585e9042226d86ec8c5038fa0b4f0b5be21859011165da09e945889df";

const EXPECTED_COUNTS = {
  suppliers: 4,
  supplierpayments: 3,
  purchases: 8,
  sales: 31,
  stocktransactions: 81,
} as const;

const COLLECTIONS = [
  "suppliers",
  "supplierpayments",
  "purchases",
  "sales",
  "stocktransactions",
] as const;

const EXPECTED_RECORDS = 127;
const EXPECTED_INDEXES = 30;

const SOURCE_BACKUP = resolve(
  process.cwd(),
  "migration-backups",
  "transaction-business-ownership-2026-12-23T15-29-19-578Z-71d28cc4-8547-4966-899d-adaf75081e5b.json",
);
const REHEARSAL_BACKUP = resolve(
  process.cwd(),
  "migration-backups",
  "rehearsal",
  "rehearsal-transaction-business-ownership-2026-12-23T15-51-19-934Z-68e90f08-4cff-41f1-9897-c1b92a8dfb49.json",
);
const ARCHIVE_PATH =
  "D:/onehub-db-backups/atlas-before-ownership-2026-12-23.archive.gz";
const EXPECTED_ARCHIVE_BYTES = 17283;
const ATLAS_REPLICA_SET = "atlas-2xq7ve-shard-0";
const ATLAS_HOST =
  /^ac-qjxqs26-shard-00-\d{2}\.pxwai6u\.mongodb\.net(?::27017)?$/i;
const REHEARSAL_DATABASE = "onehub_ownership_rehearsal_20261223";

type Mode = "--preflight" | "--apply" | "--verify-applied" | "--rollback";

function parseMode(): { mode: Mode; archiveApproval?: string } {
  const args = process.argv.slice(2);
  const mode = args[0] ?? "--preflight";
  if (mode === "--preflight" || mode === "--verify-applied") {
    if (args.length > 1) throw new Error("Unexpected command arguments.");
    return { mode };
  }
  if (mode !== "--apply" && mode !== "--rollback") {
    throw new Error(
      "Use --preflight or --verify-applied; writes need explicit approval.",
    );
  }
  const approval = args[2]?.match(/^--archive-sha256=([a-f0-9]{64})$/);
  if (
    args.length !== 3 ||
    args[1] !== "--maintenance-confirmed" ||
    !approval?.[1]
  ) {
    throw new Error(
      "Writes require --maintenance-confirmed and --archive-sha256=<verified digest>.",
    );
  }
  return { mode, archiveApproval: approval[1] };
}

function assertProductionConnection(): void {
  if (
    mongoose.connection.readyState !== 1 ||
    mongoose.connection.db?.databaseName !== SOURCE_DATABASE
  ) {
    throw new Error(
      "Unsafe database connection: expected reviewed Atlas database.",
    );
  }
}

function fail(message: string): never {
  throw new Error(message);
}

function objectIdEquals(value: unknown, expected: Types.ObjectId): boolean {
  return value instanceof Types.ObjectId && value.equals(expected);
}

function getReference(value: unknown, label: string): Types.ObjectId {
  if (!(value instanceof Types.ObjectId)) fail(`Invalid ${label} reference.`);
  return value;
}

type State = "ORIGINAL" | "MIGRATED";

function assertReviewedScope(plan: MigrationPlan, databaseName: string): void {
  assertValidMigrationPlan(plan);
  assertOwnershipMigrationPolicy(plan);

  if (
    plan.databaseName !== databaseName ||
    plan.target.businessId.toHexString() !== BUSINESS_ID ||
    plan.target.ownerId.toHexString() !== OWNER_ID ||
    plan.records.length !== EXPECTED_RECORDS ||
    plan.collections.length !== COLLECTIONS.length
  ) {
    throw new Error(
      "Migration plan differs from the reviewed ownership scope.",
    );
  }

  for (const collection of COLLECTIONS) {
    const group = plan.records.filter((item) => item.collection === collection);

    if (
      group.length !== EXPECTED_COUNTS[collection] ||
      group.some((item) => item.action !== "UPDATE")
    ) {
      throw new Error("Unexpected migration collection scope: " + collection);
    }
  }

  // Bind the rehearsal to the exact reviewed record IDs and changes.
  const manifest = plan.records
    .map((item) => {
      const set = item.changes.set;
      const assignment = set.businessId;
      const direction = set.direction;

      if (
        !(assignment instanceof Types.ObjectId) ||
        assignment.toHexString() !== BUSINESS_ID ||
        item.changes.unset.length !== 0
      ) {
        throw new Error("Unexpected ownership assignment: " + item.identifier);
      }

      if (item.collection === "stocktransactions") {
        if (direction !== "IN" && direction !== "OUT") {
          throw new Error("Missing reviewed stock direction.");
        }

        if (Object.keys(set).length !== 2) {
          throw new Error("Unexpected stock change fields.");
        }
      } else if (Object.keys(set).length !== 1) {
        throw new Error("Unexpected non-stock change fields.");
      }

      return [
        item.collection,
        item.documentId.toHexString(),
        item.identifier,
        BUSINESS_ID,
        item.action,
        "ASSIGN",
        direction ?? "UNCHANGED",
      ].join("|");
    })
    .sort()
    .join("\n");

  if (createMigrationChecksum(manifest) !== REVIEWED_MANIFEST_CHECKSUM) {
    throw new Error("Reviewed migration manifest checksum mismatch.");
  }

  if (
    plan.records.filter((item) => item.changes.set.direction === "IN")
      .length !== 15 ||
    plan.records.filter((item) => item.changes.set.direction === "OUT")
      .length !== 66
  ) {
    throw new Error("Reviewed stock direction counts changed.");
  }
}

/*
 * Ignore list-index ordering and the order of option properties.
 * Preserve index key field order, BSON values, and option values.
 */
function indexSignature(snapshots: MigrationIndexSnapshot[]): string {
  const normalized = encodeMigrationIndexSnapshots(snapshots)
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
        .sort((first, second) =>
          String(first.name).localeCompare(String(second.name)),
        ),
    }))
    .sort((first, second) => first.collection.localeCompare(second.collection));

  return serializeMigrationData(normalized);
}

async function main(): Promise<void> {
  const { mode, archiveApproval } = parseMode();
  const writeMode = mode === "--apply" || mode === "--rollback";
  console.log("\nONEHUB ATLAS BUSINESS OWNERSHIP MIGRATION");
  console.log("MODE:", mode);
  console.log("DATABASE:", SOURCE_DATABASE);
  console.log(
    "DATABASE WRITES:",
    writeMode ? "EXPLICITLY REQUESTED" : "DISABLED BY SCRIPT",
  );

  const source = await loadMigrationBackup(SOURCE_BACKUP);
  const plan = source.payload.plan;
  if (
    source.checksum !== SOURCE_BACKUP_CHECKSUM ||
    source.payload.planChecksum !== SOURCE_PLAN_CHECKSUM ||
    createMigrationPlanChecksum(plan) !== SOURCE_PLAN_CHECKSUM ||
    plan.migrationId !== SOURCE_MIGRATION_ID ||
    source.payload.databaseName !== SOURCE_DATABASE
  ) {
    fail("Source backup does not match the reviewed migration.");
  }
  assertReviewedScope(plan, SOURCE_DATABASE);
  if (
    plan.target.businessName !== "Mahendra Tech Solutions" ||
    source.payload.indexes.length !== COLLECTIONS.length ||
    source.payload.indexes.reduce(
      (total, item) => total + item.indexes.length,
      0,
    ) !== EXPECTED_INDEXES
  ) {
    fail("Unexpected source business or index snapshot scope.");
  }
  const sourceIndexSignature = indexSignature(source.payload.indexes);
  console.log(
    "[PASS] Original backup, plan, and 127-record manifest checksums verified",
  );

  // Verify that the local rehearsal used exactly the reviewed originals,
  // changes, and index definitions, allowing only rehearsal bookkeeping.
  const rehearsal = await loadMigrationBackup(REHEARSAL_BACKUP);
  const rehearsalPlan = rehearsal.payload.plan;
  assertReviewedScope(rehearsalPlan, REHEARSAL_DATABASE);
  const rebound: MigrationPlan = {
    ...rehearsalPlan,
    databaseName: plan.databaseName,
    migrationId: plan.migrationId,
    migrationName: plan.migrationName,
    createdAt: plan.createdAt,
  };
  if (
    createMigrationPlanChecksum(rebound) !== SOURCE_PLAN_CHECKSUM ||
    indexSignature(rehearsal.payload.indexes) !== sourceIndexSignature
  ) {
    fail("Rehearsal backup differs from reviewed source backup.");
  }
  console.log(
    "[PASS] Local rehearsal backup matches reviewed source plan and indexes",
  );

  const archiveStat = await stat(ARCHIVE_PATH);
  if (!archiveStat.isFile() || archiveStat.size !== EXPECTED_ARCHIVE_BYTES) {
    fail(
      "Full Atlas dump is missing or differs from the restored archive size.",
    );
  }
  const archive = await readFile(ARCHIVE_PATH);
  if (
    archive.length !== EXPECTED_ARCHIVE_BYTES ||
    archive[0] !== 0x1f ||
    archive[1] !== 0x8b
  ) {
    fail("Unexpected full Atlas archive format or size.");
  }
  const archiveChecksum = createHash("sha256").update(archive).digest("hex");
  if (writeMode && archiveApproval !== archiveChecksum) {
    fail("Full archive checksum differs from explicit approval.");
  }
  console.log("[PASS] Full restored Atlas archive present");
  console.log("Full archive SHA-256:", archiveChecksum);

  // No writes before the actual server identity is verified; never print URI.
  const uri = env.MONGODB_URI;
  if (typeof uri !== "string" || !/^mongodb(?:\+srv)?:\/\//i.test(uri)) {
    fail("MongoDB URI unavailable in backend environment.");
  }
  try {
    await mongoose.connect(uri, {
      autoCreate: false,
      autoIndex: false,
      readPreference: "primary",
      serverSelectionTimeoutMS: 15000,
    });
    assertProductionConnection();
    const database = mongoose.connection.db;
    if (!database) fail("Production database unavailable.");
    const hello = await database.admin().command({ hello: 1 });
    if (
      hello.setName !== ATLAS_REPLICA_SET ||
      hello.isWritablePrimary !== true ||
      !Array.isArray(hello.hosts) ||
      !hello.hosts.length ||
      !hello.hosts.every(
        (host: unknown) => typeof host === "string" && ATLAS_HOST.test(host),
      ) ||
      typeof hello.me !== "string" ||
      !ATLAS_HOST.test(hello.me)
    ) {
      fail("Unexpected Atlas replica set identity. No migration executed.");
    }
    console.log(
      "[PASS] Reviewed Atlas replica set and production database verified",
    );
    async function captureIndexes(): Promise<MigrationIndexSnapshot[]> {
      assertProductionConnection();

      return Promise.all(
        COLLECTIONS.map(async (collection) => ({
          collection,
          indexes: await database!
            .collection(collection)
            .listIndexes({
              promoteValues: false,
              promoteLongs: false,
              bsonRegExp: true,
            })
            .toArray(),
        })),
      );
    }

    function assertIndexes(snapshot: MigrationIndexSnapshot[]): void {
      if (indexSignature(snapshot) !== sourceIndexSignature) {
        throw new Error(
          "Atlas index definitions differ from the source backup.",
        );
      }
    }

    async function verifyState(
      plan: MigrationPlan,
      state: State,
      session?: mongoose.ClientSession,
    ): Promise<void> {
      assertProductionConnection();

      for (const collection of COLLECTIONS) {
        const items = plan.records.filter(
          (item) => item.collection === collection,
        );

        const actual = await database!
          .collection<MigrationDocument>(collection)
          .find(
            {},
            {
              ...(session ? { session } : {}),
              promoteValues: false,
              promoteLongs: false,
              bsonRegExp: true,
            },
          )
          .toArray();

        if (
          actual.length !== EXPECTED_COUNTS[collection] ||
          actual.length !== items.length
        ) {
          throw new Error(
            "Production collection record count mismatch: " + collection,
          );
        }

        const byId = new Map(actual.map((doc) => [doc._id.toHexString(), doc]));

        for (const item of items) {
          const expected =
            state === "ORIGINAL"
              ? item.previous
              : buildExpectedMigrationDocument(item);

          const document = byId.get(item.documentId.toHexString());

          if (!document || !areMigrationDocumentsEqual(expected, document)) {
            throw new Error(
              `Production ${state} verification failed: ${collection}/${item.identifier}`,
            );
          }
        }
      }
    }

    async function verifyOwner(
      plan: MigrationPlan,
      session?: mongoose.ClientSession,
    ): Promise<void> {
      assertProductionConnection();

      const options = session ? { session } : {};

      const business = await database!
        .collection("businesses")
        .findOne({ _id: plan.target.businessId }, options);

      const owner = await database!
        .collection("users")
        .findOne({ _id: plan.target.ownerId }, options);

      if (
        !business ||
        business.name !== plan.target.businessName ||
        business.isActive === false ||
        (typeof business.status === "string" && business.status !== "ACTIVE") ||
        !(business.owner instanceof Types.ObjectId) ||
        !business.owner.equals(plan.target.ownerId) ||
        !owner ||
        owner.role !== "OWNER" ||
        owner.isActive === false
      ) {
        throw new Error(
          "Authorized business owner could not be verified in Atlas.",
        );
      }

      const owned = await database!
        .collection("businesses")
        .countDocuments({ owner: plan.target.ownerId }, options);

      if (owned !== 1) {
        throw new Error("Reviewed sole-business ownership no longer matches.");
      }
    }

    /* Revalidate ownership evidence outside the 127 target records. Related
       target-to-target references were reviewed and remain byte/type-equivalent
       to the original backup except for the approved fields. */
    async function verifyReferenceEvidence(
      approvedPlan: MigrationPlan,
      session?: mongoose.ClientSession,
    ): Promise<void> {
      await verifyOwner(approvedPlan, session);
      const products = new Map<string, Types.ObjectId>();
      const customers = new Map<string, Types.ObjectId>();
      const add = (
        map: Map<string, Types.ObjectId>,
        value: unknown,
        label: string,
      ) => {
        const id = getReference(value, label);
        map.set(id.toHexString(), id);
      };
      for (const item of approvedPlan.records) {
        const doc = item.previous;
        if (!objectIdEquals(doc.createdBy, approvedPlan.target.ownerId)) {
          fail(`Unexpected creator: ${item.collection}/${item.identifier}`);
        }
        if (item.collection === "purchases" || item.collection === "sales") {
          if (!Array.isArray(doc.items) || !doc.items.length)
            fail("Missing reviewed items.");
          for (const row of doc.items) {
            if (!row || typeof row !== "object") fail("Invalid reviewed item.");
            add(products, (row as Record<string, unknown>).product, "product");
          }
          if (item.collection === "sales" && doc.customer != null) {
            add(customers, doc.customer, "customer");
          }
        } else if (item.collection === "stocktransactions") {
          add(products, doc.product, "stock product");
        }
      }
      for (const [collection, ids] of [
        ["products", products],
        ["customers", customers],
      ] as const) {
        if (!ids.size) continue;
        const records = await database!
          .collection(collection)
          .find(
            { _id: { $in: [...ids.values()] } },
            {
              ...(session ? { session } : {}),
              projection: { _id: 1, businessId: 1, createdBy: 1 },
            },
          )
          .toArray();
        if (records.length !== ids.size)
          fail(`Missing related ${collection} record.`);
        for (const record of records) {
          if (!objectIdEquals(record.createdBy, approvedPlan.target.ownerId)) {
            fail(`Related ${collection} creator changed.`);
          }
          const mustHaveBusiness =
            collection === "products" || record.businessId != null;
          if (
            mustHaveBusiness &&
            !objectIdEquals(record.businessId, approvedPlan.target.businessId)
          ) {
            fail(`Related ${collection} business ownership changed.`);
          }
        }
      }
    }

    const initialState: State =
      mode === "--verify-applied" || mode === "--rollback"
        ? "MIGRATED"
        : "ORIGINAL";
    await verifyReferenceEvidence(plan);
    await verifyState(plan, initialState);
    assertIndexes(await captureIndexes());
    console.log(
      `[PASS] All 127 ${initialState.toLowerCase()} documents, related ownership, and 30 indexes verified`,
    );

    if (!writeMode) {
      console.log("\nPRODUCTION VERIFICATION SUMMARY");
      console.table({
        database: SOURCE_DATABASE,
        business: plan.target.businessName,
        recordsVerified: EXPECTED_RECORDS,
        indexesVerified: EXPECTED_INDEXES,
        currentState: initialState,
        fullArchiveSHA256: archiveChecksum,
        databaseModifications: 0,
      });
      console.log(
        mode === "--preflight"
          ? "ATLAS PREFLIGHT PASSED — NO DATABASE CHANGES"
          : "ATLAS MIGRATION STATE VERIFIED — NO DATABASE CHANGES",
      );
      return;
    }

    // Independent safeguards are re-run even after a previous preflight.
    // The existing transaction engine reads its backup again and checks
    // all original/migrated documents immediately before writes.
    const options: MigrationTransactionOptions = {
      backupPath: source.backupPath,
      approvedBackupChecksum: SOURCE_BACKUP_CHECKSUM,
      approvedPlanChecksum: SOURCE_PLAN_CHECKSUM,
      expectedDatabaseName: SOURCE_DATABASE,
      allowedCollections: COLLECTIONS,
      async validateAuthorization(approvedPlan, session) {
        assertProductionConnection();
        assertReviewedScope(approvedPlan, SOURCE_DATABASE);
        if (
          createMigrationPlanChecksum(approvedPlan) !== SOURCE_PLAN_CHECKSUM
        ) {
          fail("Approved production plan changed.");
        }
        await verifyReferenceEvidence(approvedPlan, session);
      },
      async verifyBusinessIntegrity(approvedPlan, session, phase) {
        const state: State =
          (mode === "--apply" && phase === "BEFORE") ||
          (mode === "--rollback" && phase === "AFTER")
            ? "ORIGINAL"
            : "MIGRATED";
        await verifyReferenceEvidence(approvedPlan, session);
        await verifyState(approvedPlan, state, session);
      },
    };

    console.log(
      "Beginning approved Atlas transaction. Keep all application writers stopped.",
    );
    let modifiedRecords: number;
    const resultState: State = mode === "--apply" ? "MIGRATED" : "ORIGINAL";
    if (mode === "--apply") {
      const result = await executeMigrationTransaction(options);
      if (
        result.status !== "VERIFIED" ||
        result.modifiedRecords !== EXPECTED_RECORDS ||
        result.conflictRecords !== 0
      ) {
        fail(
          "Transaction returned an unexpected result. Verify current state before retrying.",
        );
      }
      modifiedRecords = result.modifiedRecords;
    } else {
      const result = await executeMigrationRollback({
        ...options,
        rollbackApproved: true,
      });
      if (
        !result.verified ||
        result.restoredRecords !== EXPECTED_RECORDS ||
        result.conflictRecords !== 0
      ) {
        fail(
          "Rollback returned an unexpected result. Verify current state before retrying.",
        );
      }
      modifiedRecords = result.restoredRecords;
    }
    console.log("[PASS] Transaction returned verified commit");
    await verifyReferenceEvidence(plan);
    await verifyState(plan, resultState);
    assertIndexes(await captureIndexes());
    console.log("\nATLAS PRODUCTION MIGRATION SUMMARY");
    console.table({
      database: SOURCE_DATABASE,
      business: plan.target.businessName,
      mode,
      recordsModified: modifiedRecords,
      recordsVerified: EXPECTED_RECORDS,
      indexDefinitionsVerified: EXPECTED_INDEXES,
      financialAndHistoricalFields: "UNCHANGED",
      currentState: resultState,
      migrationId: plan.migrationId,
    });
    console.log(
      mode === "--apply"
        ? "ATLAS OWNERSHIP MIGRATION VERIFIED"
        : "ATLAS OWNERSHIP ROLLBACK VERIFIED",
    );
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
  console.error("\nATLAS MIGRATION STOPPED:", message);
  console.error(
    "Do not assume a transaction failed to commit. Keep writers stopped if a write was attempted. Check --preflight or --verify-applied before any retry or rollback.",
  );
  process.exitCode = 1;
});
