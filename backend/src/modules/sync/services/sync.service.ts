import { syncConflictAction } from "./sync-recovery.service.js";
import {
  financialFlag,
  isFinancialEntity,
} from "../validator/financial-sync.validator.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import type { UserPermission } from "../../user/constants/user.constants.js";
import { SYNC_PERMISSIONS } from "../constants/sync.constants.js";
import {
  verifySyncWorkspace,
  hasSyncPermission,
} from "../helpers/sync-workspace.js";
import { validateSyncRequest } from "../validator/sync.validator.js";
import type { SyncResult, SyncConflict } from "../types/sync.types.js";
import {
  applyMasterDataChange,
  SyncIdempotencyConflict,
} from "./sync-idempotency.service.js";

function failure(error: unknown): Pick<SyncConflict, "code" | "reason"> {
  if (error instanceof SyncIdempotencyConflict)
    return {
      code: "IDEMPOTENCY_CONFLICT",
      reason: "Change ID belongs to a different committed request.",
    };
  if (error instanceof ApiError) {
    if (error.statusCode === 400)
      return { code: "VALIDATION_FAILED", reason: error.message };
    if (error.statusCode === 403)
      return { code: "PERMISSION_DENIED", reason: "Entity permission denied." };
    if (error.statusCode === 409)
      return { code: "CONFLICT", reason: error.message };
    if (error.statusCode === 503)
      return { code: "NOT_READY", reason: error.message };
  }
  return {
    code: "RETRY_REQUIRED",
    reason: "Write not acknowledged. Keep the original change ID and retry.",
  };
}

class SyncService {
  async sync(workspace: BusinessWorkspace, body: unknown): Promise<SyncResult> {
    const request = validateSyncRequest(body);
    await verifySyncWorkspace(workspace, request.businessId);
    const conflicts: SyncResult["conflicts"] = [];
    const acknowledgements: SyncResult["acknowledgements"] = [];
    const permissions = new Map<UserPermission, boolean>();
    for (const change of request.changes) {
      const permission = SYNC_PERMISSIONS[change.entity];
      if (permission === null) {
        conflicts.push({
          id: change.id,
          entity: change.entity,
          code: "UNSUPPORTED_ENTITY",
          reason:
            "Use CUSTOMER_PAYMENT or SUPPLIER_PAYMENT; generic payment is not accepted.",
        });
        continue;
      }
      let allowed = permissions.get(permission);
      if (allowed === undefined) {
        allowed = await hasSyncPermission(workspace, permission);
        permissions.set(permission, allowed);
      }
      if (!allowed) {
        conflicts.push({
          id: change.id,
          entity: change.entity,
          code: "PERMISSION_DENIED",
          reason: "Entity permission denied.",
        });
        continue;
      }
      const initialCategory =
        change.entity === "CATEGORY" && change.operation === "CREATE";
      const taxonomyEnabled =
        process.env.ONEHUB_SYNC_TAXONOMY_ENABLED === "true" &&
        (change.entity === "CATEGORY" || change.entity === "SUB_CATEGORY");
      const productEnabled =
        change.entity === "PRODUCT" &&
        process.env.ONEHUB_SYNC_PRODUCT_ENABLED === "true";
      const customerEnabled =
        change.entity === "CUSTOMER" &&
        process.env.ONEHUB_SYNC_CUSTOMER_ENABLED === "true";
      const supplierEnabled =
        change.entity === "SUPPLIER" &&
        process.env.ONEHUB_SYNC_SUPPLIER_ENABLED === "true";
      const financialEnabled =
        change.operation === "CREATE" &&
        isFinancialEntity(change.entity) &&
        process.env[financialFlag(change.entity)] === "true";
      if (
        initialCategory ||
        taxonomyEnabled ||
        productEnabled ||
        customerEnabled ||
        supplierEnabled ||
        financialEnabled
      ) {
        try {
          acknowledgements.push(await applyMasterDataChange(workspace, change));
        } catch (error) {
          conflicts.push({
            id: change.id,
            entity: change.entity,
            ...failure(error),
          });
        }
        continue;
      }
      conflicts.push({
        id: change.id,
        entity: change.entity,
        code: "PENDING_IMPLEMENTATION",
        reason:
          "Entity synchronization is not implemented yet. Keep this change queued.",
      });
    }
    await verifySyncWorkspace(workspace, request.businessId);
    return {
      success: conflicts.length === 0,
      syncedCount: acknowledgements.length,
      failedCount: conflicts.length,
      syncedAt: null,
      processedAt: new Date().toISOString(),
      conflicts: conflicts.map((conflict) => ({
        ...conflict,
        action: syncConflictAction(conflict.code),
      })),
      acknowledgements,
    };
  }
}
export default new SyncService();
