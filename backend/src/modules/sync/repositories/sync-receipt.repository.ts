import mongoose, { type ClientSession } from "mongoose";
import { createHash } from "node:crypto";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import type {
  SyncChange,
  SyncEntity,
  SyncOperation,
} from "../types/sync.types.js";

export const SYNC_RECEIPT_COLLECTION = "sync_receipts";
export interface SyncReceipt {
  _id: string;
  businessId: string;
  ownerId: string;
  actorId: string;
  changeId: string;
  requestHash: string;
  entity: SyncEntity;
  operation: SyncOperation;
  serverId: string;
  committedAt: Date;
  revision?: string;
}
function collection() {
  const db = mongoose.connection.db;
  if (!db || mongoose.connection.readyState !== 1)
    throw new ApiError(503, "Database unavailable.");
  return db.collection<SyncReceipt>(SYNC_RECEIPT_COLLECTION);
}
export function receiptId(businessId: string, changeId: string): string {
  // Unique per business and operation ID, regardless of device/account retry.
  return createHash("sha256")
    .update("onehub-sync-v1\0" + businessId + "\0" + changeId)
    .digest("hex");
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return (
      "{" +
      Object.keys(obj)
        .sort()
        .map((key) => JSON.stringify(key) + ":" + canonical(obj[key]))
        .join(",") +
      "}"
    );
  }
  const encoded = JSON.stringify(value);
  if (typeof encoded !== "string")
    throw new ApiError(400, "Invalid sync fingerprint input.");
  return encoded;
}
export function requestHash(change: SyncChange): string {
  return createHash("sha256").update(canonical(change)).digest("hex");
}
export async function verifyReceiptStore(): Promise<void> {
  // No implicit collection/index installation on live databases.
  try {
    const indexes = await collection().listIndexes().toArray();
    if (
      !indexes.some(
        (index) =>
          index.name === "_id_" &&
          index.key?._id === 1 &&
          Object.keys(index.key).length === 1,
      ) ||
      indexes.some((index) => index.expireAfterSeconds !== undefined)
    )
      throw new Error(
        "Receipt store must retain records and have a primary index.",
      );
  } catch {
    throw new ApiError(503, "Sync receipt collection is not provisioned.");
  }
}
export async function findReceipt(
  id: string,
  session: ClientSession,
): Promise<SyncReceipt | null> {
  return collection().findOne({ _id: id }, { session });
}
export async function insertReceipt(
  receipt: SyncReceipt,
  session: ClientSession,
): Promise<void> {
  await collection().insertOne(receipt, { session });
}
export function matchesReceipt(
  receipt: SyncReceipt,
  workspace: BusinessWorkspace,
  change: SyncChange,
  hash: string,
): boolean {
  return (
    receipt.businessId === workspace.businessId &&
    receipt.ownerId === workspace.ownerId &&
    receipt.actorId === workspace.userId &&
    receipt.changeId === change.id &&
    receipt.entity === change.entity &&
    receipt.operation === change.operation &&
    receipt.requestHash === hash
  );
}
