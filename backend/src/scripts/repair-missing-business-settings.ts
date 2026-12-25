import mongoose, { Types, type ClientSession } from "mongoose";
import { createHash, randomUUID } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { env } from "../config/env.js";
import { encodeMigrationIndexSnapshots } from "../common/migration/migration-index.js";
import { serializeMigrationData } from "../common/migration/index.js";
import { ensureOwnedBusinessSettings } from "../modules/settings/helpers/settings-initialization.js";

const DATABASE = "firecracker_management";
const REPLICA_SET = "atlas-2xq7ve-shard-0";
const HOST = /^ac-qjxqs26-shard-00-\d{2}\.pxwai6u\.mongodb\.net(?::27017)?$/i;
const ARCHIVE =
  "D:/onehub-db-backups/atlas-before-ownership-2026-12-23.archive.gz";
const ARCHIVE_SHA256 =
  "1a17d39bc140fc62b0cdf9ce60c0a77bfdadc73e35e628a2537d5e2db9293e20";
const EXISTING = {
  mongoId: "6a64e270d5255ec23faeec6c",
  code: "MTS-C1LZ5H",
  owner: "6a4e039ddb52c4dba3b0dcd1",
};
const TARGET = {
  mongoId: "6b2690d38db181298a8d068c",
  code: "MTS-UD9SMX",
  owner: "6a64d5197c007c34aba93eb6",
};
type Mode = "--preflight" | "--verify" | "--apply";
const hash = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
function fail(message: string): never {
  throw new Error(message);
}
function parseArgs(): { mode: Mode; approval?: string } {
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
  )
    fail("Apply requires maintenance confirmation.");
  const approval = args[2]?.match(/^--state-sha256=([a-f0-9]{64})$/)?.[1];
  if (!approval) fail("Apply requires the reviewed preflight state SHA-256.");
  return { mode, approval };
}
async function main() {
  const { mode, approval } = parseArgs();
  console.log("\nONEHUB MISSING BUSINESS SETTINGS REPAIR");
  console.log(
    "MODE:",
    mode,
    "\nDOCUMENT WRITES:",
    mode === "--apply"
      ? "EXPLICITLY REQUESTED — ONE NEW SETTINGS RECORD ONLY"
      : "DISABLED",
  );
  if (hash(await readFile(ARCHIVE)) !== ARCHIVE_SHA256)
    fail("Verified full Atlas archive checksum mismatch.");
  console.log("[PASS] Full Atlas archive verified");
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
    console.log("[PASS] Reviewed Atlas database and replica set verified");
    const settingsCollection = db.collection("settings");
    const indexes = await settingsCollection
      .listIndexes({
        promoteValues: false,
        promoteLongs: false,
        bsonRegExp: true,
      })
      .toArray();
    const unique = indexes.find((index) => index.name === "users.businessId_1");
    if (
      !unique ||
      unique.unique !== true ||
      unique.sparse === true ||
      unique.partialFilterExpression ||
      unique.hidden === true ||
      Object.keys(unique.key).length !== 1 ||
      Number(unique.key["users.businessId"]) !== 1
    )
      fail("Reviewed unique settings business code index missing or altered.");
    async function readState(session?: ClientSession) {
      const opts = {
        promoteValues: false,
        promoteLongs: false,
        bsonRegExp: true,
        ...(session ? { session } : {}),
      };
      const businesses = await db
        .collection("businesses")
        .find({}, opts)
        .sort({ _id: 1 })
        .toArray();
      const settings = await settingsCollection
        .find({}, opts)
        .sort({ _id: 1 })
        .toArray();
      // Only identity/contact fields needed for default initialization.
      const owner = await db
        .collection("users")
        .findOne(
          { _id: new Types.ObjectId(TARGET.owner) },
          {
            ...opts,
            projection: { _id: 1, email: 1, role: 1, isActive: 1, status: 1 },
          },
        );
      if (
        businesses.length !== 2 ||
        !owner ||
        owner.role !== "OWNER" ||
        owner.isActive !== true ||
        owner.status !== "ACTIVE" ||
        typeof owner.email !== "string" ||
        !owner.email.trim()
      )
        fail("Reviewed business or owner evidence changed.");
      for (const expected of [EXISTING, TARGET]) {
        const business = businesses.find(
          (row) => String(row._id) === expected.mongoId,
        );
        if (
          !business ||
          business.businessId !== expected.code ||
          String(business.owner) !== expected.owner ||
          business.isActive !== true ||
          business.status !== "ACTIVE"
        )
          fail("Unexpected business ownership.");
      }
      const original = settings.find(
        (row) => row.users?.businessId === EXISTING.code,
      );
      if (
        !original ||
        String(original._id) !== "6a7b62af75f684e671d6dbed" ||
        String(original.createdBy) !== EXISTING.owner ||
        original.isActive !== true
      )
        fail("Existing settings ownership differs.");
      const target = settings.find(
        (row) => row.users?.businessId === TARGET.code,
      );
      if (
        settings.length !== (target ? 2 : 1) ||
        (target &&
          (String(target.createdBy) !== TARGET.owner ||
            target.isActive !== true))
      )
        fail("Unexpected settings records; manual review required.");
      const encodedIndexes = encodeMigrationIndexSnapshots([
        { collection: "settings", indexes },
      ]);
      const digest = hash(
        serializeMigrationData({
          businesses,
          settings,
          owner,
          indexes: encodedIndexes,
        }),
      );
      return { original, target, digest, settings };
    }
    const before = await readState();
    console.log("[PASS] Business ownership and existing settings verified");
    console.table({
      businessesVerified: 2,
      existingSettings: before.settings.length,
      targetBusiness: TARGET.code,
      targetState: before.target ? "INITIALIZED" : "MISSING",
      documentWrites: 0,
    });
    console.log("Current state SHA-256:", before.digest);
    if (mode === "--preflight") {
      console.log(
        before.target
          ? "BUSINESS SETTINGS ALREADY INITIALIZED — NO DATABASE CHANGES"
          : "MISSING BUSINESS SETTINGS PREFLIGHT PASSED — NO DATABASE CHANGES",
      );
      return;
    }
    if (mode === "--verify") {
      if (!before.target) fail("Target business settings are still missing.");
      console.log("BUSINESS SETTINGS VERIFIED — NO DATABASE CHANGES");
      return;
    }
    if (approval !== before.digest)
      fail("Approved state changed since preflight.");
    if (before.target) {
      console.log("BUSINESS SETTINGS ALREADY INITIALIZED");
      return;
    }
    const folder = resolve("migration-backups");
    await mkdir(folder, { recursive: true });
    const payload = serializeMigrationData({
      databaseName: DATABASE,
      createdAt: new Date(),
      approvedState: before.digest,
      settings: before.settings,
    });
    const checksum = hash(payload);
    const file = resolve(
      folder,
      `settings-before-initialize-${randomUUID()}.json`,
    );
    const envelope = JSON.stringify({ formatVersion: 1, checksum, payload });
    await writeFile(file, envelope, { encoding: "utf8", flag: "wx" });
    if ((await readFile(file, "utf8")) !== envelope)
      fail("Settings snapshot verification failed.");
    console.log("[PASS] Existing settings backup verified:", file);
    const oldSignature = serializeMigrationData(before.original);
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(
        async () => {
          const current = await readState(session);
          if (current.digest !== before.digest || current.target)
            fail("Settings state changed; transaction aborted.");
          await ensureOwnedBusinessSettings(
            TARGET.mongoId,
            TARGET.owner,
            session,
          );
          const after = await readState(session);
          if (
            !after.target ||
            serializeMigrationData(after.original) !== oldSignature ||
            after.settings.length !== 2
          )
            fail("Existing settings changed or initialization failed.");
        },
        {
          readPreference: "primary",
          readConcern: { level: "snapshot" },
          writeConcern: { w: "majority" },
        },
      );
    } finally {
      await session.endSession();
    }
    const after = await readState();
    if (
      !after.target ||
      serializeMigrationData(after.original) !== oldSignature
    )
      fail("Post-commit settings verification failed.");
    console.table({
      existingSettingsUnchanged: true,
      newSettingsRecords: 1,
      totalSettings: 2,
      targetBusiness: TARGET.code,
      historicalDocumentsModified: 0,
    });
    console.log("MISSING BUSINESS SETTINGS REPAIR VERIFIED");
  } finally {
    await mongoose.disconnect();
  }
}
main().catch((error: unknown) => {
  console.error(
    "SETTINGS REPAIR STOPPED:",
    error instanceof Error
      ? error.message.replace(
          /mongodb(?:\+srv)?:\/\/[^\s"']+/gi,
          "[REDACTED_MONGODB_URI]",
        )
      : "Unknown error",
  );
  process.exitCode = 1;
});
