import mongoose from "mongoose";

import { hasOwnField } from "./migration-integrity.js";

import type { MigrationPlan, MigrationPlanItem } from "./migration.types.js";

/* ========================================================================== */
/* TRUSTED OWNERSHIP MIGRATION POLICY                                         */
/* ========================================================================== */

const OWNERSHIP_POLICY: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
    suppliers: Object.freeze(["businessId"]),

    supplierpayments: Object.freeze(["businessId"]),

    purchases: Object.freeze(["businessId"]),

    sales: Object.freeze(["businessId"]),

    stocktransactions: Object.freeze(["businessId", "direction"]),
  });

/* ========================================================================== */
/* POLICY ERROR                                                               */
/* ========================================================================== */

function rejectItem(item: MigrationPlanItem, reason: string): never {
  throw new Error(
    `Migration policy violation: ` +
      `${item.collection}/${item.identifier}. ` +
      reason,
  );
}

/* ========================================================================== */
/* VALIDATE BUSINESS OWNERSHIP                                                */
/* ========================================================================== */

function validateBusinessAssignment(
  plan: MigrationPlan,
  item: MigrationPlanItem,
  value: unknown,
): void {
  if (!(value instanceof mongoose.Types.ObjectId)) {
    rejectItem(item, "businessId must be a valid ObjectId.");
  }

  if (!value.equals(plan.target.businessId)) {
    rejectItem(item, "businessId differs from approved target.");
  }

  const previous = item.previous.businessId;

  if (hasOwnField(item.previous, "businessId") && previous !== null) {
    rejectItem(item, "Existing business ownership cannot be replaced.");
  }
}

/* ========================================================================== */
/* VALIDATE STOCK TRANSACTION DIRECTION                                       */
/* ========================================================================== */

function validateDirectionAssignment(
  item: MigrationPlanItem,
  value: unknown,
): void {
  if (item.collection !== "stocktransactions") {
    rejectItem(item, "Direction is restricted to stock transactions.");
  }

  if (
    hasOwnField(item.previous, "direction") &&
    item.previous.direction !== null
  ) {
    rejectItem(item, "Existing stock direction cannot be replaced.");
  }

  const transactionType = item.previous.type;

  switch (transactionType) {
    case "PURCHASE":
      if (value !== "IN") {
        rejectItem(item, "Purchase direction must be IN.");
      }
      break;

    case "SALE":
      if (value !== "OUT") {
        rejectItem(item, "Sale direction must be OUT.");
      }
      break;

    default:
      rejectItem(item, "Unsupported stock transaction type.");
  }
}

/* ========================================================================== */
/* VALIDATE INDIVIDUAL MIGRATION ITEM                                         */
/* ========================================================================== */

function validateOwnershipItem(
  plan: MigrationPlan,
  item: MigrationPlanItem,
): void {
  if (!hasOwnField(OWNERSHIP_POLICY, item.collection)) {
    rejectItem(item, "Collection is not authorized.");
  }

  const allowedFields = OWNERSHIP_POLICY[item.collection]!;

  const trustedFields = new Set(allowedFields);

  for (const field of item.allowedFields) {
    if (!trustedFields.has(field)) {
      rejectItem(item, `Unauthorized declared field: ${field}`);
    }
  }

  if (item.changes.unset.length !== 0) {
    rejectItem(item, "Field removal is prohibited.");
  }

  for (const [field, value] of Object.entries(item.changes.set)) {
    if (!trustedFields.has(field)) {
      rejectItem(item, `Unauthorized update field: ${field}`);
    }

    switch (field) {
      case "businessId":
        validateBusinessAssignment(plan, item, value);
        break;

      case "direction":
        validateDirectionAssignment(item, value);
        break;

      default:
        rejectItem(item, `Unsupported field: ${field}`);
    }
  }
}

/* ========================================================================== */
/* VALIDATE COMPLETE OWNERSHIP MIGRATION PLAN                                 */
/* ========================================================================== */

export function assertOwnershipMigrationPolicy(plan: MigrationPlan): void {
  if (!(plan.target.businessId instanceof mongoose.Types.ObjectId)) {
    throw new Error("Invalid migration target businessId.");
  }

  if (!(plan.target.ownerId instanceof mongoose.Types.ObjectId)) {
    throw new Error("Invalid migration target ownerId.");
  }

  for (const summary of plan.collections) {
    if (!hasOwnField(OWNERSHIP_POLICY, summary.collection)) {
      throw new Error(
        `Unauthorized migration collection: ` + summary.collection,
      );
    }
  }

  for (const item of plan.records) {
    validateOwnershipItem(plan, item);
  }
}
