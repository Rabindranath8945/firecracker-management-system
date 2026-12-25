import mongoose, { Types } from "mongoose";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import type { SyncEntity, SyncConflict } from "../types/sync.types.js";
import { SYNC_PERMISSIONS } from "../constants/sync.constants.js";
import { validateSyncRequest } from "../validator/sync.validator.js";
import {
  verifySyncWorkspace,
  hasSyncPermission,
} from "../helpers/sync-workspace.js";
import { verifyTransactionWorkspace } from "../helpers/sync-transaction-workspace.js";
import {
  verifyReceiptStore,
  findReceipt,
  receiptId,
  requestHash,
  matchesReceipt,
} from "../repositories/sync-receipt.repository.js";
import { PULL_COLLECTIONS } from "./pull-sync.service.js";
import { validId, isPullEntity } from "../validator/pull-sync.validator.js";

type RecoveryItem = {
  id: string;
  entity: SyncEntity;
  state:
    | "COMMITTED"
    | "NOT_OBSERVED"
    | "IDEMPOTENCY_CONFLICT"
    | "PERMISSION_DENIED"
    | "UNSUPPORTED_ENTITY"
    | "RECORD_UNAVAILABLE";
  acknowledgement?: {
    id: string;
    entity: SyncEntity;
    serverId: string;
    status: "REPLAYED";
    committedAt: string;
    revision?: string;
  };
};

// Used by both retry and read-only recovery. Do not acknowledge a receipt
// whose business-owned target disappeared (e.g. after a partial restore).
export async function receiptRecordAvailable(
  entity: SyncEntity,
  businessId: string,
  serverId: string,
  session: import("mongoose").ClientSession,
) {
  if (
    !session.inTransaction() ||
    !validId(businessId) ||
    !validId(serverId) ||
    !isPullEntity(entity)
  )
    throw new ApiError(503, "Stored receipt identity requires review.");
  const db = mongoose.connection.db;
  if (!db) throw new ApiError(503, "Database unavailable.");
  return !!(await db.collection(PULL_COLLECTIONS[entity]).findOne(
    {
      _id: new Types.ObjectId(serverId),
      businessId: new Types.ObjectId(businessId),
    },
    { session, projection: { _id: 1 } },
  ));
}

// A read-only receipt lookup. Requires the original exact request body,
// actor and business; not a generic receipt list or a retry/create endpoint.
export async function recoverSyncReceipts(
  workspace: BusinessWorkspace,
  body: unknown,
) {
  const request = validateSyncRequest(body);
  if (request.changes.length > 20)
    throw new ApiError(400, "Recover at most 20 changes per request.");
  await verifySyncWorkspace(workspace, request.businessId);
  await verifyReceiptStore();
  const db = mongoose.connection.db;
  if (!db) throw new ApiError(503, "Database unavailable.");
  const session = await mongoose.startSession();
  try {
    const items = await session.withTransaction(
      async () => {
        const result: RecoveryItem[] = [];
        for (const change of request.changes) {
          const base = { id: change.id, entity: change.entity };
          const permission = SYNC_PERMISSIONS[change.entity];
          if (
            !permission ||
            change.entity === "STOCK" ||
            change.entity === "PAYMENT"
          ) {
            result.push({ ...base, state: "UNSUPPORTED_ENTITY" });
            continue;
          }
          try {
            await verifyTransactionWorkspace(workspace, permission, session);
          } catch (error) {
            if (error instanceof ApiError && error.statusCode === 403) {
              result.push({ ...base, state: "PERMISSION_DENIED" });
              continue;
            }
            throw error;
          }
          const prior = await findReceipt(
            receiptId(request.businessId, change.id),
            session,
          );
          if (!prior) {
            result.push({ ...base, state: "NOT_OBSERVED" });
            continue;
          }
          if (!matchesReceipt(prior, workspace, change, requestHash(change))) {
            result.push({ ...base, state: "IDEMPOTENCY_CONFLICT" });
            continue;
          }
          if (
            !validId(prior.serverId) ||
            !(prior.committedAt instanceof Date) ||
            !Number.isFinite(prior.committedAt.getTime()) ||
            (prior.revision !== undefined &&
              !/^[a-f0-9]{64}$/.test(prior.revision))
          )
            throw new ApiError(503, "Stored receipt requires review.");
          const record = await receiptRecordAvailable(
            change.entity,
            request.businessId,
            prior.serverId,
            session,
          );
          if (!record) {
            // May be a backup/restore mismatch, physical deletion or missing
            // migration. Never imply that replaying the original write is safe.
            result.push({ ...base, state: "RECORD_UNAVAILABLE" });
            continue;
          }
          result.push({
            ...base,
            state: "COMMITTED",
            acknowledgement: {
              ...base,
              serverId: prior.serverId,
              status: "REPLAYED",
              committedAt: prior.committedAt.toISOString(),
              ...(prior.revision ? { revision: prior.revision } : {}),
            },
          });
        }
        return result;
      },
      {
        readConcern: { level: "snapshot" },
        readPreference: "primary",
        writeConcern: { w: "majority" },
      },
    );
    if (!items) throw new ApiError(503, "Receipt recovery unavailable.");
    await verifySyncWorkspace(workspace, request.businessId);
    // Recheck live permissions before returning sensitive receipt details.
    for (const item of items) {
      const permission = SYNC_PERMISSIONS[item.entity];
      if (
        permission &&
        item.state !== "UNSUPPORTED_ENTITY" &&
        !(await hasSyncPermission(workspace, permission))
      ) {
        item.state = "PERMISSION_DENIED";
        delete item.acknowledgement;
      }
    }
    return {
      businessId: request.businessId,
      items,
      readOnly: true,
      observedAt: new Date().toISOString(),
    };
  } finally {
    await session.endSession();
  }
}

// Client-facing recovery guidance for the existing push conflict codes. The
// server never auto-rebases, generates a new request ID or overwrites a record.
export function syncConflictAction(code: SyncConflict["code"]) {
  switch (code) {
    case "RETRY_REQUIRED":
      return "CHECK_RECEIPT_THEN_RETRY_ORIGINAL";
    case "NOT_READY":
      return "WAIT_FOR_SERVER_READINESS";
    case "CONFLICT":
      return "REFRESH_AND_REVIEW";
    case "IDEMPOTENCY_CONFLICT":
      return "MANUAL_RECEIPT_REVIEW";
    case "VALIDATION_FAILED":
      return "CORRECT_UNCOMMITTED_REQUEST_AFTER_REVIEW";
    case "PERMISSION_DENIED":
      return "REAUTHORIZE_OR_REVIEW";
    case "PENDING_IMPLEMENTATION":
      return "KEEP_QUEUED";
    case "UNSUPPORTED_ENTITY":
      return "MANUAL_WORKFLOW_REVIEW";
  }
}
