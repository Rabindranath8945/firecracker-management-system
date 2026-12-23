import mongoose from "mongoose";

import { assertSafeMigrationBson } from "./migration-bson.js";

import type { MigrationIndexSnapshot } from "./migration.types.js";

import {
  encodeMigrationIndexExpression,
  decodeMigrationIndexExpression,
} from "./migration-index-codec.js";

import { serializeSafeMigrationBson } from "./migration-bson.js";

/* ========================================================================== */
/* CONFIGURATION                                                              */
/* ========================================================================== */

const BSON = mongoose.mongo.BSON;

const UNSAFE_NAMES = new Set([
  "__proto__",
  "prototype",
  "constructor",
  "_bsontype",
]);

const BOOLEAN_OPTIONS = [
  "unique",
  "sparse",
  "hidden",
  "background",
  "prepareUnique",
] as const;

/* ========================================================================== */
/* INTERNAL HELPERS                                                           */
/* ========================================================================== */

function reject(path: string, reason: string): never {
  throw new Error(`Invalid migration index at ${path}: ${reason}`);
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null;
}

/* ========================================================================== */
/* NUMERIC METADATA                                                           */
/* ========================================================================== */

function readNumericValue(value: unknown, path: string): number {
  let numeric: number;

  if (typeof value === "number") {
    numeric = value;
  } else if (value instanceof BSON.Int32 || value instanceof BSON.Double) {
    numeric = value.value;
  } else if (value instanceof BSON.Long) {
    numeric = value.toNumber();
  } else {
    reject(path, "Invalid numeric value.");
  }

  if (!Number.isSafeInteger(numeric) || Object.is(numeric, -0)) {
    reject(path, "Invalid integer value.");
  }

  return numeric;
}

/* ========================================================================== */
/* COLLECTION NAME VALIDATION                                                 */
/* ========================================================================== */

function validateCollectionName(
  value: unknown,
  path: string,
): asserts value is string {
  if (
    typeof value !== "string" ||
    !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(value) ||
    UNSAFE_NAMES.has(value)
  ) {
    reject(path, "Invalid index snapshot collection.");
  }
}

/* ========================================================================== */
/* INDEX NAME VALIDATION                                                      */
/* ========================================================================== */

function validateIndexName(
  value: unknown,
  path: string,
): asserts value is string {
  if (
    typeof value !== "string" ||
    value.trim().length === 0 ||
    value.includes("\0")
  ) {
    reject(path, "Invalid index name.");
  }
}

/* ========================================================================== */
/* INDEX FIELD VALIDATION                                                     */
/* ========================================================================== */

function validateIndexField(field: string, path: string): void {
  if (field.length === 0 || field.includes("\0")) {
    reject(path, "Invalid index field.");
  }

  const segments = field.split(".");

  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment.startsWith("$") ||
      UNSAFE_NAMES.has(segment)
    ) {
      reject(path, "Unsafe or unsupported index field.");
    }
  }
}

/* ========================================================================== */
/* INDEX KEY VALIDATION                                                       */
/* ========================================================================== */

function validateIndexKey(value: unknown, path: string): void {
  if (!isPlainRecord(value)) {
    reject(path, "Invalid index key.");
  }

  const fields = Object.keys(value);

  if (fields.length === 0) {
    reject(path, "Empty index key.");
  }

  if (fields.length > 32) {
    reject(path, "Index exceeds supported field count.");
  }

  for (const field of fields) {
    const fieldPath = `${path}.${field}`;

    validateIndexField(field, fieldPath);

    const direction = value[field];

    /*
     * Currently support ascending and descending
     * B-tree indexes only.
     *
     * Other index families require separate
     * compatibility validation.
     */

    const numeric = readNumericValue(direction, fieldPath);

    if (numeric !== 1 && numeric !== -1) {
      reject(fieldPath, "Invalid index direction.");
    }
  }
}

/* ========================================================================== */
/* INDEX OPTION VALIDATION                                                    */
/* ========================================================================== */

function validateIndexOptions(
  index: Record<string, unknown>,
  path: string,
): void {
  if (hasOwn(index, "v")) {
    const version = readNumericValue(index.v, `${path}.v`);

    if (version !== 1 && version !== 2) {
      reject(`${path}.v`, "Unsupported index version.");
    }
  }

  for (const option of BOOLEAN_OPTIONS) {
    if (hasOwn(index, option) && typeof index[option] !== "boolean") {
      reject(`${path}.${option}`, "Index option must be boolean.");
    }
  }

  if (hasOwn(index, "expireAfterSeconds")) {
    const seconds = readNumericValue(
      index.expireAfterSeconds,
      `${path}.expireAfterSeconds`,
    );

    if (seconds < 0 || seconds > 2147483647) {
      reject(`${path}.expireAfterSeconds`, "Invalid TTL duration.");
    }

    if (!isPlainRecord(index.key) || Object.keys(index.key).length !== 1) {
      reject(
        `${path}.expireAfterSeconds`,
        "TTL index must have one key field.",
      );
    }
  }

  if (hasOwn(index, "collation") && !isPlainRecord(index.collation)) {
    reject(`${path}.collation`, "Invalid index collation.");
  }

  if (
    hasOwn(index, "partialFilterExpression") &&
    !isPlainRecord(index.partialFilterExpression)
  ) {
    reject(
      `${path}.partialFilterExpression`,
      "Invalid partial filter expression.",
    );
  }

  if (index.sparse === true && hasOwn(index, "partialFilterExpression")) {
    reject(path, "Sparse and partial options cannot coexist.");
  }
}

/* ========================================================================== */
/* INDEX DEFINITION VALIDATION                                                */
/* ========================================================================== */

function validateIndexDefinition(value: unknown, path: string): string {
  if (!isPlainRecord(value)) {
    reject(path, "Invalid index definition.");
  }

  if (!hasOwn(value, "name") || !hasOwn(value, "key")) {
    reject(path, "Missing index name or key.");
  }

  validateIndexName(value.name, `${path}.name`);

  validateIndexKey(value.key, `${path}.key`);

  validateIndexOptions(value, path);

  return value.name;
}

/* ========================================================================== */
/* PUBLIC INDEX SNAPSHOT VALIDATION                                           */
/* ========================================================================== */

export function assertValidLegacyMigrationIndexSnapshots(
  value: unknown,
): asserts value is MigrationIndexSnapshot[] {
  if (!Array.isArray(value)) {
    reject("$", "Invalid migration index snapshots.");
  }

  /*
   * Retain the existing BSON safety boundary.
   * Partial filter operators remain unsupported
   * until the dedicated index codec is introduced.
   */

  assertSafeMigrationBson(value);

  const seenCollections = new Set<string>();

  for (let snapshotIndex = 0; snapshotIndex < value.length; snapshotIndex++) {
    const snapshot: unknown = value[snapshotIndex];

    const path = `$[${snapshotIndex}]`;

    if (!isPlainRecord(snapshot)) {
      reject(path, "Invalid canonical index snapshot.");
    }

    for (const field of Object.keys(snapshot)) {
      if (field !== "collection" && field !== "indexes") {
        reject(`${path}.${field}`, "Unexpected snapshot property.");
      }
    }

    if (!hasOwn(snapshot, "collection") || !hasOwn(snapshot, "indexes")) {
      reject(path, "Missing snapshot properties.");
    }

    validateCollectionName(snapshot.collection, `${path}.collection`);

    if (seenCollections.has(snapshot.collection)) {
      reject(
        path,
        `Duplicate index snapshot collection: ${snapshot.collection}`,
      );
    }

    seenCollections.add(snapshot.collection);

    if (!Array.isArray(snapshot.indexes)) {
      reject(path, "Invalid indexes property.");
    }

    const seenIndexNames = new Set<string>();

    for (let index = 0; index < snapshot.indexes.length; index++) {
      const indexPath = `${path}.indexes[${index}]`;

      const name = validateIndexDefinition(snapshot.indexes[index], indexPath);

      if (seenIndexNames.has(name)) {
        reject(indexPath, `Duplicate index name: ${name}`);
      }

      seenIndexNames.add(name);
    }
  }
}

/* ========================================================================== */
/* INDEX CODEC INTEGRATION                                                    */
/* ========================================================================== */

function readDataArray(value: unknown, path: string): unknown[] {
  if (
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype
  ) {
    reject(path, "Invalid index snapshots or indexes array.");
  }

  if (value.length > 2_000_000) {
    reject(path, "Array exceeds supported size.");
  }

  for (const key of Reflect.ownKeys(value)) {
    if (key === "length") {
      continue;
    }

    if (
      typeof key !== "string" ||
      !/^(0|[1-9]\d*)$/.test(key) ||
      Number(key) >= value.length
    ) {
      reject(path, "Unexpected array property.");
    }
  }

  const result: unknown[] = [];

  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));

    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
      reject(path, "Invalid array element.");
    }

    result.push(descriptor.value);
  }

  return result;
}

/* ========================================================================== */
/* SAFE RECORD COPY                                                           */
/* ========================================================================== */

function copyDataRecord(value: unknown, path: string): Record<string, unknown> {
  if (!isPlainRecord(value)) {
    reject(path, "Invalid index definition or snapshot.");
  }

  const result: Record<string, unknown> = Object.create(null);

  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || UNSAFE_NAMES.has(key)) {
      reject(path, "Unsafe index property.");
    }

    const descriptor = Object.getOwnPropertyDescriptor(value, key);

    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) {
      reject(path, "Unsupported index property descriptor.");
    }

    result[key] = descriptor.value;
  }

  return result;
}

/* ========================================================================== */
/* TRANSFORM INDEX SNAPSHOTS                                                  */
/* ========================================================================== */

function transformIndexSnapshots(
  value: unknown,
  mode: "ENCODE" | "DECODE",
): Record<string, unknown>[] {
  return readDataArray(value, "$").map((rawSnapshot, snapshotIndex) => {
    const path = `$[${snapshotIndex}]`;

    const snapshot = copyDataRecord(rawSnapshot, path);

    snapshot.indexes = readDataArray(snapshot.indexes, `${path}.indexes`).map(
      (rawIndex, indexPosition) => {
        const indexPath = `${path}.indexes[${indexPosition}]`;

        const index = copyDataRecord(rawIndex, indexPath);

        if (hasOwn(index, "partialFilterExpression")) {
          const expression = index.partialFilterExpression;

          if (!isPlainRecord(expression)) {
            reject(indexPath, "Invalid partial filter expression.");
          }

          index.partialFilterExpression =
            mode === "ENCODE"
              ? encodeMigrationIndexExpression(expression)
              : decodeMigrationIndexExpression(expression);
        }

        return index;
      },
    );

    return snapshot;
  });
}

/* ========================================================================== */
/* ENCODE INDEX SNAPSHOTS                                                     */
/* ========================================================================== */

export function encodeMigrationIndexSnapshots(
  value: unknown,
): MigrationIndexSnapshot[] {
  const encoded = transformIndexSnapshots(value, "ENCODE");

  assertValidLegacyMigrationIndexSnapshots(encoded);

  return encoded;
}

/* ========================================================================== */
/* VALIDATE INDEX SNAPSHOTS                                                   */
/* ========================================================================== */

export function assertValidMigrationIndexSnapshots(
  value: unknown,
): asserts value is MigrationIndexSnapshot[] {
  encodeMigrationIndexSnapshots(value);
}

/* ========================================================================== */
/* DECODE INDEX SNAPSHOTS                                                     */
/* ========================================================================== */

export function decodeMigrationIndexSnapshots(
  value: unknown,
): MigrationIndexSnapshot[] {
  assertValidLegacyMigrationIndexSnapshots(value);

  const decoded = transformIndexSnapshots(value, "DECODE");

  assertValidMigrationIndexSnapshots(decoded);

  const encoded = encodeMigrationIndexSnapshots(decoded);

  if (
    serializeSafeMigrationBson(encoded) !== serializeSafeMigrationBson(value)
  ) {
    throw new Error("Index snapshot codec round-trip verification failed.");
  }

  return decoded;
}
