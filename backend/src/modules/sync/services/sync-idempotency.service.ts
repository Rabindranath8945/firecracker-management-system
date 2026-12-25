import NotificationService from "../../notification/services/notification.service.js";
import { receiptRecordAvailable } from "./sync-recovery.service.js";
import {
  financialFlag,
  isFinancialEntity,
  parseFinancialChange,
} from "../validator/financial-sync.validator.js";
import { applyFinancialMutation } from "./financial-sync.service.js";
import { SYNC_PERMISSIONS } from "../constants/sync.constants.js";
import { parseSupplierChange } from "../validator/supplier-sync.validator.js";
import { applySupplierMutation } from "./supplier-sync.service.js";
import mongoose, { type ClientSession } from "mongoose";
import type { UserPermission } from "../../user/constants/user.constants.js";
import { parseCustomerChange } from "../validator/customer-sync.validator.js";
import { applyCustomerMutation } from "./customer-sync.service.js";
import { parseProductChange } from "../validator/product-sync.validator.js";
import { applyProductMutation } from "./product-sync.service.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import type { SyncAcknowledgement, SyncChange } from "../types/sync.types.js";
import { parseTaxonomyChange } from "../validator/taxonomy-sync.validator.js";
import { verifyTransactionWorkspace } from "../helpers/sync-transaction-workspace.js";
import {
  applyTaxonomyMutation,
  type TaxonomyEntity,
} from "./taxonomy-sync.service.js";
import {
  findReceipt,
  insertReceipt,
  matchesReceipt,
  receiptId,
  requestHash,
  verifyReceiptStore,
} from "../repositories/sync-receipt.repository.js";

export class SyncIdempotencyConflict extends ApiError {
  constructor() {
    super(
      409,
      "Change ID was already committed with a different actor or payload.",
    );
  }
}
function duplicate(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  );
}

// The first enabled operation. Never call an independent transaction from
// inside this one; category and receipt must commit or abort together.
export async function applyMasterDataChange(
  workspace: BusinessWorkspace,
  change: SyncChange,
): Promise<SyncAcknowledgement> {
  let permission: UserPermission;
  let mutate: (
    session: ClientSession,
  ) => Promise<{ serverId: string; revision: string }>;
  if (isFinancialEntity(change.entity)) {
    if (process.env[financialFlag(change.entity)] !== "true")
      throw new ApiError(
        503,
        "Financial sync writes are disabled pending release verification.",
      );
    const input = parseFinancialChange(change);
    const required = SYNC_PERMISSIONS[change.entity];
    if (!required) throw new ApiError(403, "Financial permission denied.");
    permission = required;
    mutate = (session) =>
      applyFinancialMutation(
        input,
        workspace,
        session,
        new Date(change.createdAt),
      );
  } else if (change.entity === "PRODUCT") {
    if (process.env.ONEHUB_SYNC_PRODUCT_ENABLED !== "true")
      throw new ApiError(
        503,
        "Product sync writes are disabled pending deployment verification.",
      );
    const input = parseProductChange(change);
    permission = "PRODUCTS";
    mutate = (session) => applyProductMutation(input, workspace, session);
  } else if (change.entity === "SUPPLIER") {
    if (process.env.ONEHUB_SYNC_SUPPLIER_ENABLED !== "true")
      throw new ApiError(
        503,
        "Supplier sync writes are disabled pending deployment verification.",
      );
    const input = parseSupplierChange(change);
    permission = "SUPPLIERS";
    mutate = (session) => applySupplierMutation(input, workspace, session);
  } else if (change.entity === "CUSTOMER") {
    if (process.env.ONEHUB_SYNC_CUSTOMER_ENABLED !== "true")
      throw new ApiError(
        503,
        "Customer sync writes are disabled pending deployment verification.",
      );
    const input = parseCustomerChange(change);
    permission = "CUSTOMERS";
    mutate = (session) => applyCustomerMutation(input, workspace, session);
  } else if (change.entity === "CATEGORY" || change.entity === "SUB_CATEGORY") {
    const entity: TaxonomyEntity = change.entity;
    const flag =
      entity === "CATEGORY" && change.operation === "CREATE"
        ? "ONEHUB_SYNC_CATEGORY_CREATE_ENABLED"
        : "ONEHUB_SYNC_TAXONOMY_ENABLED";
    if (process.env[flag] !== "true")
      throw new ApiError(
        503,
        "Taxonomy sync writes are disabled pending deployment verification.",
      );
    const input = parseTaxonomyChange(change);
    permission = "CATEGORIES";
    mutate = (session) =>
      applyTaxonomyMutation(entity, input, workspace, session);
  } else {
    throw new ApiError(400, "Unsupported master data sync operation.");
  }
  const key = receiptId(workspace.businessId, change.id);
  const hash = requestHash(change);
  await verifyReceiptStore();
  // Duplicate-key collisions can be caused by two requests choosing the same
  // category code or same receipt. Retry in a NEW transaction and re-read.
  for (let attempt = 0; attempt < 4; attempt++) {
    const session = await mongoose.startSession();
    try {
      const result = await session.withTransaction(
        async (): Promise<SyncAcknowledgement> => {
          await verifyTransactionWorkspace(workspace, permission, session);
          const prior = await findReceipt(key, session);
          if (prior) {
            if (!matchesReceipt(prior, workspace, change, hash))
              throw new SyncIdempotencyConflict();
            if (
              !(await receiptRecordAvailable(
                change.entity,
                workspace.businessId,
                prior.serverId,
                session,
              ))
            )
              throw new ApiError(
                409,
                "Committed receipt exists but record is unavailable. Review recovery; do not use a new change ID.",
              );
            return {
              id: change.id,
              entity: change.entity,
              serverId: prior.serverId,
              status: "REPLAYED",
              committedAt: prior.committedAt.toISOString(),
              ...(prior.revision ? { revision: prior.revision } : {}),
            };
          }
          // Verify before a new mutation; listIndexes is a read-only command
          // outside the transaction, while expected indexes enforce uniqueness.
          const { serverId, revision } = await mutate(session);
          if (
            process.env.ONEHUB_SYNC_NOTIFICATIONS_ENABLED === "true" &&
            change.operation === "CREATE" &&
            (change.entity === "PURCHASE" || change.entity === "SALE")
          ) {
            const isPurchase = change.entity === "PURCHASE";
            await NotificationService.create(
              workspace.userId,
              {
                title: isPurchase ? "Purchase Created" : "Sale Created",
                message: isPurchase
                  ? "Offline purchase synchronized successfully."
                  : "Offline sale synchronized successfully.",
                type: isPurchase ? "PURCHASE" : "SALES",
                data: { referenceId: serverId },
              },
              workspace.businessId,
              serverId,
              session,
            );
          }
          const committedAt = new Date();
          await insertReceipt(
            {
              _id: key,
              businessId: workspace.businessId,
              ownerId: workspace.ownerId,
              actorId: workspace.userId,
              changeId: change.id,
              requestHash: hash,
              entity: change.entity,
              operation: change.operation,
              serverId,
              committedAt,
              revision,
            },
            session,
          );
          return {
            id: change.id,
            entity: change.entity,
            serverId,
            status: "APPLIED",
            committedAt: committedAt.toISOString(),
            revision,
          };
        },
        {
          readConcern: { level: "snapshot" },
          readPreference: "primary",
          writeConcern: { w: "majority" },
        },
      );
      if (!result)
        throw new ApiError(
          503,
          "Sync commit outcome unavailable; retry the same ID.",
        );
      return result;
    } catch (error) {
      if (!duplicate(error) || attempt === 3) throw error;
    } finally {
      await session.endSession();
    }
  }
  throw new ApiError(503, "Retry the same sync change ID.");
}

export async function applyCategoryCreate(
  workspace: BusinessWorkspace,
  change: SyncChange,
): Promise<SyncAcknowledgement> {
  if (change.entity !== "CATEGORY" || change.operation !== "CREATE")
    throw new ApiError(400, "Unsupported category create operation.");
  return applyMasterDataChange(workspace, change);
}

export async function applyTaxonomyChange(
  workspace: BusinessWorkspace,
  change: SyncChange,
): Promise<SyncAcknowledgement> {
  if (change.entity !== "CATEGORY" && change.entity !== "SUB_CATEGORY")
    throw new ApiError(400, "Unsupported taxonomy operation.");
  return applyMasterDataChange(workspace, change);
}
