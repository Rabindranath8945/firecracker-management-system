import mongoose from "mongoose";

import { mkdir, readFile, writeFile, stat } from "node:fs/promises";

import { resolve, join, basename } from "node:path";

import { createHash, randomUUID, timingSafeEqual } from "node:crypto";

import {
  assertValidLegacyMigrationIndexSnapshots,
  encodeMigrationIndexSnapshots,
  decodeMigrationIndexSnapshots,
} from "./migration-index.js";

import type {
  MigrationPlan,
  MigrationBackupPayload,
  MigrationBackupEnvelope,
  MigrationBackupResult,
  MigrationIndexSnapshot,
  VerifiedMigrationBackup,
} from "./migration.types.js";
import {
  serializeSafeMigrationBson,
  deserializeSafeMigrationBson,
} from "./migration-bson.js";

/* ========================================================================== */
/* CONFIGURATION                                                              */
/* ========================================================================== */

const EJSON = mongoose.mongo.BSON.EJSON;

const BACKUP_FORMAT = "ONEHUB_MIGRATION_BACKUP" as const;

const LEGACY_FORMAT_VERSION = 1 as const;

const INDEX_CODEC_FORMAT_VERSION = 2 as const;

const MAX_BACKUP_SIZE = 100 * 1024 * 1024;

const DEFAULT_BACKUP_DIRECTORY = resolve(process.cwd(), "migration-backups");

/* ========================================================================== */
/* INTERNAL HELPERS                                                           */
/* ========================================================================== */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isChecksum(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function validateText(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Invalid migration field: ${field}`);
  }
}

function validateDate(value: unknown, field: string): asserts value is Date {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new Error(`Invalid migration date: ${field}`);
  }
}

/* ========================================================================== */
/* SAFE BSON SERIALIZATION                                                    */
/* ========================================================================== */

export function serializeMigrationData(value: unknown): string {
  return serializeSafeMigrationBson(value);
}

/* ========================================================================== */
/* SAFE BSON DESERIALIZATION                                                  */
/* ========================================================================== */

export function deserializeMigrationData(value: string): unknown {
  return deserializeSafeMigrationBson(value);
}

/* ========================================================================== */
/* CHECKSUM                                                                   */
/* ========================================================================== */

export function createMigrationChecksum(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export function verifyMigrationChecksum(
  value: string | Buffer,
  expectedChecksum: string,
): boolean {
  if (!isChecksum(expectedChecksum)) {
    return false;
  }

  const actualChecksum = createMigrationChecksum(value);

  return timingSafeEqual(
    Buffer.from(actualChecksum, "hex"),
    Buffer.from(expectedChecksum, "hex"),
  );
}

export function createMigrationPlanChecksum(plan: MigrationPlan): string {
  return createMigrationChecksum(serializeMigrationData(plan));
}

/* ========================================================================== */
/* PLAN VALIDATION                                                            */
/* ========================================================================== */

function validateMigrationPlan(plan: MigrationPlan): void {
  if (!isRecord(plan)) {
    throw new Error("Invalid migration plan.");
  }

  if (plan.version !== 1) {
    throw new Error("Unsupported migration plan version.");
  }

  validateText(plan.migrationId, "migrationId");

  validateText(plan.migrationName, "migrationName");

  validateText(plan.databaseName, "databaseName");

  validateDate(plan.createdAt, "createdAt");

  if (!isRecord(plan.target)) {
    throw new Error("Missing migration target.");
  }

  if (
    !(plan.target.businessId instanceof mongoose.Types.ObjectId) ||
    !(plan.target.ownerId instanceof mongoose.Types.ObjectId)
  ) {
    throw new Error("Invalid migration target identifiers.");
  }

  validateText(plan.target.businessName, "target.businessName");

  if (!Array.isArray(plan.collections) || !Array.isArray(plan.records)) {
    throw new Error("Invalid migration plan records.");
  }
}

/* ========================================================================== */
/* BACKUP ENVELOPE VALIDATION                                                 */
/* ========================================================================== */

function validateBackupEnvelope(
  value: unknown,
): asserts value is MigrationBackupEnvelope {
  if (!isRecord(value)) {
    throw new Error("Invalid migration backup envelope.");
  }

  if (
    value.format !== BACKUP_FORMAT ||
    (value.formatVersion !== LEGACY_FORMAT_VERSION &&
      value.formatVersion !== INDEX_CODEC_FORMAT_VERSION) ||
    value.encoding !== "CANONICAL_EXTENDED_JSON" ||
    value.checksumAlgorithm !== "SHA-256"
  ) {
    throw new Error("Unsupported migration backup format.");
  }

  if (!isChecksum(value.checksum)) {
    throw new Error("Invalid backup checksum.");
  }

  if (typeof value.payload !== "string" || value.payload.length === 0) {
    throw new Error("Invalid backup payload.");
  }
}

/* ========================================================================== */
/* BACKUP PAYLOAD VALIDATION                                                  */
/* ========================================================================== */

function decodeBackupPayload(
  serializedPayload: string,
): MigrationBackupPayload {
  const decoded = deserializeMigrationData(serializedPayload);

  if (!isRecord(decoded)) {
    throw new Error("Invalid decoded backup payload.");
  }

  /*
   * Canonical Extended JSON returns BSON
   * numeric wrappers for numeric values.
   *
   * Normalize metadata separately while
   * preserving the original record values.
   */

  const metadata = EJSON.parse(serializedPayload, {
    relaxed: true,
  }) as MigrationBackupPayload;

  if (
    metadata.formatVersion !== LEGACY_FORMAT_VERSION &&
    metadata.formatVersion !== INDEX_CODEC_FORMAT_VERSION
  ) {
    throw new Error("Unsupported backup payload version.");
  }

  validateText(metadata.migrationId, "migrationId");

  validateText(metadata.migrationName, "migrationName");

  validateText(metadata.databaseName, "databaseName");

  validateDate(metadata.createdAt, "createdAt");

  if (!isChecksum(metadata.planChecksum)) {
    throw new Error("Invalid migration plan checksum.");
  }

  validateMigrationPlan(metadata.plan);

  /* ========================================================================== */
  /* PRESERVE AND VALIDATE CANONICAL INDEX SNAPSHOTS                             */
  /* ========================================================================== */

  let restoredIndexes: MigrationIndexSnapshot[];

  if (metadata.formatVersion === INDEX_CODEC_FORMAT_VERSION) {
    restoredIndexes = decodeMigrationIndexSnapshots(decoded.indexes);
  } else {
    // V1 stores original index snapshots without the index codec.
    assertValidLegacyMigrationIndexSnapshots(decoded.indexes);

    restoredIndexes = decoded.indexes;
  }

  if (
    !Array.isArray(metadata.indexes) ||
    metadata.indexes.length !== restoredIndexes.length
  ) {
    throw new Error("Index snapshot count mismatch.");
  }

  metadata.indexes = restoredIndexes;

  if (
    metadata.plan.migrationId !== metadata.migrationId ||
    metadata.plan.migrationName !== metadata.migrationName ||
    metadata.plan.databaseName !== metadata.databaseName
  ) {
    throw new Error("Backup metadata does not match plan.");
  }

  const canonicalPlan = decoded.plan;

  if (!isRecord(canonicalPlan)) {
    throw new Error("Missing canonical migration plan.");
  }

  if (
    !verifyMigrationChecksum(
      serializeMigrationData(canonicalPlan),
      metadata.planChecksum,
    )
  ) {
    throw new Error("Migration plan checksum mismatch.");
  }

  if (
    !Array.isArray(canonicalPlan.records) ||
    canonicalPlan.records.length !== metadata.plan.records.length
  ) {
    throw new Error("Backup record count mismatch.");
  }

  /*
   * Preserve canonical BSON values in
   * original documents and change sets.
   */

  for (let index = 0; index < metadata.plan.records.length; index++) {
    const original = canonicalPlan.records[index];

    const target = metadata.plan.records[index];

    if (
      !isRecord(original) ||
      !target ||
      !isRecord(original.previous) ||
      !isRecord(original.changes)
    ) {
      throw new Error(`Invalid backup record at ${index}.`);
    }

    target.previous = original.previous as typeof target.previous;

    /* ------------------------------------------------------------------------ */
    /* VALIDATE MIGRATION CHANGE SET                                            */
    /* ------------------------------------------------------------------------ */

    const changes = original.changes;

    const setFields = changes.set;

    const unsetFields = changes.unset;

    if (
      !isRecord(setFields) ||
      !Array.isArray(unsetFields) ||
      !unsetFields.every(
        (field: unknown): field is string =>
          typeof field === "string" && field.trim().length > 0,
      )
    ) {
      throw new Error(`Invalid migration change set at record ${index}.`);
    }

    target.changes = {
      set: setFields,
      unset: unsetFields,
    };
  }

  return metadata;
}

/* ========================================================================== */
/* SAFE BACKUP FILENAME                                                       */
/* ========================================================================== */

function createBackupFilename(migrationName: string): string {
  const safeName = migrationName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

  if (!safeName) {
    throw new Error("Invalid migration backup name.");
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");

  return `${safeName}-${timestamp}-` + `${randomUUID()}.json`;
}

/* ========================================================================== */
/* LOAD AND VERIFY BACKUP                                                     */
/* ========================================================================== */

export async function loadMigrationBackup(
  backupPath: string,
): Promise<VerifiedMigrationBackup> {
  validateText(backupPath, "backupPath");

  const absolutePath = resolve(backupPath);

  const fileInfo = await stat(absolutePath);

  if (!fileInfo.isFile()) {
    throw new Error("Backup path is not a file.");
  }

  if (fileInfo.size === 0 || fileInfo.size > MAX_BACKUP_SIZE) {
    throw new Error("Invalid migration backup file size.");
  }

  const content = await readFile(absolutePath);

  if (content.length === 0 || content.length > MAX_BACKUP_SIZE) {
    throw new Error("Backup exceeds permitted size.");
  }

  let envelope: unknown;

  try {
    envelope = JSON.parse(content.toString("utf8"));
  } catch {
    throw new Error("Invalid migration backup JSON.");
  }

  validateBackupEnvelope(envelope);

  if (!verifyMigrationChecksum(envelope.payload, envelope.checksum)) {
    throw new Error("Backup checksum verification failed.");
  }

  const payload = decodeBackupPayload(envelope.payload);

  if (payload.formatVersion !== envelope.formatVersion) {
    throw new Error("Backup format version mismatch.");
  }

  return {
    backupPath: absolutePath,

    checksum: envelope.checksum,

    payload,
  };
}

/* ========================================================================== */
/* CREATE BACKUP                                                              */
/* ========================================================================== */

export async function createMigrationBackup(
  plan: MigrationPlan,

  indexes: MigrationIndexSnapshot[] = [],

  backupDirectory = DEFAULT_BACKUP_DIRECTORY,
): Promise<MigrationBackupResult> {
  validateMigrationPlan(plan);

  const encodedIndexes = encodeMigrationIndexSnapshots(indexes);

  /*
   * Preserve the legacy format for ordinary indexes.
   * Partial filter expressions use V2 so older readers
   * cannot mistake encoded expressions for raw metadata.
   */

  const hasPartialIndexes = encodedIndexes.some((snapshot) =>
    snapshot.indexes.some((index) =>
      Object.prototype.hasOwnProperty.call(index, "partialFilterExpression"),
    ),
  );

  const formatVersion = hasPartialIndexes
    ? INDEX_CODEC_FORMAT_VERSION
    : LEGACY_FORMAT_VERSION;

  const createdAt = new Date();

  const payload: MigrationBackupPayload = {
    formatVersion,

    createdAt,

    migrationId: plan.migrationId,

    migrationName: plan.migrationName,

    databaseName: plan.databaseName,

    planChecksum: createMigrationPlanChecksum(plan),

    plan,

    indexes: encodedIndexes,
  };

  const serializedPayload = serializeMigrationData(payload);

  const checksum = createMigrationChecksum(serializedPayload);

  const envelope: MigrationBackupEnvelope = {
    format: BACKUP_FORMAT,

    formatVersion,

    encoding: "CANONICAL_EXTENDED_JSON",

    checksumAlgorithm: "SHA-256",

    checksum,

    payload: serializedPayload,
  };

  const content = JSON.stringify(envelope, null, 2);

  const sizeBytes = Buffer.byteLength(content, "utf8");

  if (sizeBytes > MAX_BACKUP_SIZE) {
    throw new Error("Migration backup exceeds 100 MiB.");
  }

  /*
   * Validate serialization before writing.
   */

  decodeBackupPayload(serializedPayload);

  const directory = resolve(backupDirectory);

  await mkdir(directory, {
    recursive: true,
    mode: 0o700,
  });

  const filename = createBackupFilename(plan.migrationName);

  const backupPath = join(directory, filename);

  /*
   * Exclusive creation prevents
   * overwriting an existing backup.
   */

  await writeFile(backupPath, content, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
    flush: true,
  });

  /* ------------------------------------------------------------------------ */
  /* READ-BACK VERIFICATION                                                   */
  /* ------------------------------------------------------------------------ */

  const verified = await loadMigrationBackup(backupPath);

  if (
    verified.checksum !== checksum ||
    verified.payload.migrationId !== plan.migrationId ||
    verified.payload.databaseName !== plan.databaseName ||
    verified.payload.planChecksum !== payload.planChecksum ||
    verified.payload.plan.records.length !== plan.records.length ||
    verified.payload.formatVersion !== formatVersion ||
    serializeMigrationData(
      encodeMigrationIndexSnapshots(verified.payload.indexes),
    ) !== serializeMigrationData(encodedIndexes)
  ) {
    throw new Error("Migration backup read-back verification failed.");
  }

  return {
    backupPath,

    checksum,

    sizeBytes,

    recordCount: plan.records.length,

    verified: true,

    createdAt,
  };
}

/* ========================================================================== */
/* BACKUP SUMMARY                                                             */
/* ========================================================================== */

export async function getMigrationBackupSummary(backupPath: string) {
  const backup = await loadMigrationBackup(backupPath);

  const fileInfo = await stat(backup.backupPath);

  return {
    filename: basename(backup.backupPath),

    migrationId: backup.payload.migrationId,

    migrationName: backup.payload.migrationName,

    databaseName: backup.payload.databaseName,

    businessName: backup.payload.plan.target.businessName,

    createdAt: backup.payload.createdAt,

    recordCount: backup.payload.plan.records.length,

    collectionCount: backup.payload.plan.collections.length,

    indexSnapshotCount: backup.payload.indexes.length,

    sizeBytes: fileInfo.size,

    checksum: backup.checksum,

    verified: true,
  };
}
