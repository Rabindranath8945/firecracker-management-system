import { ApiError } from "../../../common/errors/ApiErrors.js";
import {
  SYNC_ENTITIES,
  SYNC_OPERATIONS,
  MAX_SYNC_CHANGES,
  MAX_SYNC_BYTES,
  MAX_SYNC_DEPTH,
  MAX_SYNC_NODES,
} from "../constants/sync.constants.js";
import type {
  SyncChange,
  SyncRequest,
  SyncEntity,
  SyncOperation,
} from "../types/sync.types.js";

const reservedKeys = new Set([
  "__proto__",
  "prototype",
  "constructor",
  "businessId",
  "ownerId",
  "userId",
  "createdBy",
  "updatedBy",
  "deletedBy",
]);
function bad(message: string): never {
  throw new ApiError(400, message);
}
function tooLarge(): never {
  throw new ApiError(413, "Sync request exceeds the supported batch limit.");
}
function object(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}
function exact(value: Record<string, unknown>, keys: readonly string[]) {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
  );
}

// Data will later be handed to entity-specific validators. Never treat a
// client payload as a MongoDB filter/update or trusted ownership metadata.
function validateData(
  value: unknown,
  depth: number,
  budget: { nodes: number; bytes: number },
): void {
  if (++budget.nodes > MAX_SYNC_NODES || depth > MAX_SYNC_DEPTH) tooLarge();
  if (value === null || typeof value === "boolean") return;
  if (typeof value === "string") {
    budget.bytes += Buffer.byteLength(value, "utf8");
    if (budget.bytes > MAX_SYNC_BYTES || value.length > 64_000) tooLarge();
    return;
  }
  if (typeof value === "number") {
    if (
      !Number.isFinite(value) ||
      (Number.isInteger(value) && !Number.isSafeInteger(value))
    )
      bad("Sync data contains an unsupported number.");
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_SYNC_NODES) tooLarge();
    for (const item of value) validateData(item, depth + 1, budget);
    return;
  }
  if (!object(value)) bad("Sync data must contain JSON values only.");
  for (const key of Object.keys(value)) {
    if (
      reservedKeys.has(key) ||
      key.startsWith("$") ||
      key.includes(".") ||
      key.includes("\0")
    )
      bad("Sync data contains an unsafe or server-owned field.");
    budget.bytes += Buffer.byteLength(key, "utf8");
    if (budget.bytes > MAX_SYNC_BYTES) tooLarge();
    validateData(value[key], depth + 1, budget);
  }
}

export function validateSyncRequest(value: unknown): SyncRequest {
  if (
    !object(value) ||
    !exact(value, ["businessId", "changes"]) ||
    typeof value.businessId !== "string" ||
    !/^[a-f0-9]{24}$/.test(value.businessId) ||
    !Array.isArray(value.changes)
  )
    bad("Sync requires a businessId and an explicit changes array.");
  if (value.changes.length > MAX_SYNC_CHANGES) tooLarge();
  const ids = new Set<string>();
  const budget = { nodes: 0, bytes: 0 };
  const changes: SyncChange[] = [];
  for (const item of value.changes) {
    if (
      !object(item) ||
      !exact(item, ["id", "entity", "operation", "data", "createdAt"]) ||
      typeof item.id !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(item.id) ||
      typeof item.entity !== "string" ||
      !SYNC_ENTITIES.includes(item.entity as SyncEntity) ||
      typeof item.operation !== "string" ||
      !SYNC_OPERATIONS.includes(item.operation as SyncOperation) ||
      !object(item.data) ||
      typeof item.createdAt !== "string" ||
      !Number.isFinite(Date.parse(item.createdAt)) ||
      new Date(item.createdAt).toISOString() !== item.createdAt
    )
      bad(
        "Invalid sync change. Use canonical UTC createdAt, a stable ID, entity, operation and data.",
      );
    if (ids.has(item.id)) bad("Duplicate sync change ID in the same batch.");
    ids.add(item.id);
    validateData(item.data, 0, budget);
    changes.push({
      id: item.id,
      entity: item.entity as SyncEntity,
      operation: item.operation as SyncOperation,
      data: item.data,
      createdAt: item.createdAt,
    });
  }
  const request = { businessId: value.businessId, changes };
  if (Buffer.byteLength(JSON.stringify(request), "utf8") > MAX_SYNC_BYTES)
    tooLarge();
  return request;
}
