import { createHmac, timingSafeEqual } from "node:crypto";
import mongoose from "mongoose";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import {
  serializeSafeMigrationBson,
  deserializeSafeMigrationBson,
} from "../../../common/migration/migration-bson.js";
import {
  BACKUP_COLLECTIONS,
  BACKUP_FORMAT,
  MAX_BACKUP_BYTES,
  MAX_PAYLOAD_BYTES,
  MAX_RECORDS,
} from "../constants/backup.constants.js";
import type {
  BackupPayload,
  RecordDocument,
} from "../interfaces/backup.interface.js";
import { invalid, sizeExceeded } from "./backup-errors.js";

function plainObject(value: unknown): value is RecordDocument {
  return (
    value !== null &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}
function exactKeys(value: RecordDocument, keys: readonly string[]): boolean {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
  );
}
export function signingKey(): Buffer {
  const key = process.env.ONEHUB_BACKUP_SECRET;
  if (!key || !/^[a-fA-F0-9]{64}$/.test(key))
    throw new ApiError(503, "Backup signing is not configured.");
  return Buffer.from(key, "hex");
}
function signature(payload: string, key: Buffer): Buffer {
  return createHmac("sha256", key)
    .update(BACKUP_FORMAT + "\n")
    .update(payload)
    .digest();
}
function validatePayload(value: unknown): BackupPayload {
  if (
    !plainObject(value) ||
    !exactKeys(value, ["businessId", "ownerId", "createdAt", "collections"])
  )
    invalid();
  if (
    typeof value.businessId !== "string" ||
    !/^[a-f0-9]{24}$/.test(value.businessId) ||
    typeof value.ownerId !== "string" ||
    !/^[a-f0-9]{24}$/.test(value.ownerId) ||
    typeof value.createdAt !== "string" ||
    !Number.isFinite(Date.parse(value.createdAt)) ||
    new Date(value.createdAt).toISOString() !== value.createdAt ||
    !plainObject(value.collections) ||
    !exactKeys(value.collections, BACKUP_COLLECTIONS)
  )
    invalid();
  let total = 0;
  for (const name of BACKUP_COLLECTIONS) {
    const docs = value.collections[name];
    if (!Array.isArray(docs)) invalid();
    total += docs.length;
    if (total > MAX_RECORDS) sizeExceeded();
    const ids = new Set<string>();
    for (const doc of docs) {
      if (
        !plainObject(doc) ||
        !(doc._id instanceof mongoose.mongo.BSON.ObjectId) ||
        !(doc.businessId instanceof mongoose.mongo.BSON.ObjectId) ||
        doc.businessId.toHexString() !== value.businessId
      )
        invalid();
      const id = doc._id.toHexString();
      if (ids.has(id)) invalid();
      ids.add(id);
    }
  }
  return value as BackupPayload;
}
export function decodeBackup(file: Buffer, key: Buffer): BackupPayload {
  if (!Buffer.isBuffer(file) || file.length === 0) invalid();
  if (file.length > MAX_BACKUP_BYTES) sizeExceeded();
  let envelope: unknown;
  try {
    envelope = JSON.parse(file.toString("utf8"));
  } catch {
    invalid();
  }
  if (
    !plainObject(envelope) ||
    !exactKeys(envelope, ["format", "payload", "signature"]) ||
    envelope.format !== BACKUP_FORMAT ||
    typeof envelope.payload !== "string" ||
    typeof envelope.signature !== "string" ||
    !/^[a-f0-9]{64}$/.test(envelope.signature)
  )
    invalid();
  if (Buffer.byteLength(envelope.payload) > MAX_PAYLOAD_BYTES) sizeExceeded();
  if (
    !timingSafeEqual(
      signature(envelope.payload, key),
      Buffer.from(envelope.signature, "hex"),
    )
  )
    invalid();
  let value: unknown;
  try {
    value = deserializeSafeMigrationBson(envelope.payload);
  } catch {
    invalid();
  }
  return validatePayload(value);
}

export function encodeBackup(value: BackupPayload, key: Buffer): Buffer {
  const payload = serializeSafeMigrationBson(validatePayload(value));
  if (Buffer.byteLength(payload) > MAX_PAYLOAD_BYTES) sizeExceeded();
  const file = Buffer.from(
    JSON.stringify({
      format: BACKUP_FORMAT,
      payload,
      signature: signature(payload, key).toString("hex"),
    }),
    "utf8",
  );
  if (file.length > MAX_BACKUP_BYTES) sizeExceeded();
  decodeBackup(file, key);
  return file;
}
