import mongoose, { Types } from "mongoose";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import Product from "../../product/models/product.model.js";
import StockTransaction from "../../stock-transaction/models/stock-transaction.model.js";
import { STOCK_TRANSACTION_TYPES } from "../../stock-transaction/constants/stock-transaction.constants.js";
import {
  verifySyncWorkspace,
  hasSyncPermission,
} from "../helpers/sync-workspace.js";
import { verifyTransactionWorkspace } from "../helpers/sync-transaction-workspace.js";

const validStock = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const same = (a: number, b: number) => Math.abs(a - b) <= 1e-8;

// Read-only evidence. Never repair stock from an incomplete historical ledger.
// Same-timestamp rows do not prove their true transaction order.
export async function reconcileInventoryForSync(
  workspace: BusinessWorkspace,
  businessId: string,
  serverId: unknown,
) {
  if (
    !/^[a-f0-9]{24}$/.test(businessId) ||
    typeof serverId !== "string" ||
    !/^[a-f0-9]{24}$/.test(serverId)
  )
    throw new ApiError(400, "Invalid inventory reconciliation parameters.");
  await verifySyncWorkspace(workspace, businessId);
  if (!(await hasSyncPermission(workspace, "PRODUCTS")))
    throw new ApiError(403, "Inventory permission denied.");
  const db = mongoose.connection.db;
  if (!db) throw new ApiError(503, "Database unavailable.");
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(
      async () => {
        await verifyTransactionWorkspace(workspace, "PRODUCTS", session);
        const scope = {
          businessId: new Types.ObjectId(businessId),
          _id: new Types.ObjectId(serverId),
        };
        const product = await db
          .collection(Product.collection.name)
          .findOne(scope, {
            session,
            projection: { stock: 1, productCode: 1 },
          });
        if (!product)
          throw new ApiError(409, "Product unavailable in this business.");
        let count = 0,
          opening: number | null = null,
          last: number | null = null;
        let previousDate: number | null = null;
        const issues = new Set<string>();
        if (!validStock(product.stock)) issues.add("INVALID_PRODUCT_STOCK");
        const cursor = db
          .collection(StockTransaction.collection.name)
          .find(
            { businessId: scope.businessId, product: scope._id },
            {
              session,
              projection: {
                type: 1,
                direction: 1,
                quantity: 1,
                previousStock: 1,
                currentStock: 1,
                createdAt: 1,
              },
            },
          )
          .sort({ createdAt: 1, _id: 1 });
        try {
          for await (const row of cursor) {
            if (++count > 10000) {
              issues.add("HISTORY_LIMIT");
              break;
            }
            const at =
              row.createdAt instanceof Date ? row.createdAt.getTime() : NaN;
            if (!Number.isFinite(at)) issues.add("INVALID_MOVEMENT_DATE");
            if (previousDate === at) issues.add("AMBIGUOUS_MOVEMENT_ORDER");
            previousDate = at;
            if (
              !validStock(row.previousStock) ||
              !validStock(row.currentStock) ||
              !validStock(row.quantity) ||
              row.quantity <= 0 ||
              !["IN", "OUT"].includes(row.direction) ||
              !(STOCK_TRANSACTION_TYPES as readonly string[]).includes(row.type)
            ) {
              issues.add("INVALID_MOVEMENT");
              continue;
            }
            if (
              (["PURCHASE", "OPENING", "SALE_RETURN"].includes(row.type) &&
                row.direction !== "IN") ||
              (["SALE", "PURCHASE_RETURN"].includes(row.type) &&
                row.direction !== "OUT")
            )
              issues.add("INVALID_MOVEMENT_DIRECTION");
            const delta = row.currentStock - row.previousStock;
            const expected =
              row.direction === "IN" ? row.quantity : -row.quantity;
            if (
              !same(delta, expected) ||
              (row.direction === "IN" ? delta <= 0 : delta >= 0)
            )
              issues.add("MOVEMENT_DELTA_MISMATCH");
            if (last !== null && !same(last, row.previousStock))
              issues.add("MOVEMENT_CHAIN_GAP");
            if (opening === null) opening = row.previousStock;
            last = row.currentStock;
          }
        } finally {
          await cursor.close();
        }
        if (count === 0) issues.add("NO_MOVEMENT_HISTORY");
        if (
          last !== null &&
          validStock(product.stock) &&
          !same(last, product.stock)
        )
          issues.add("CURRENT_STOCK_MISMATCH");
        return {
          serverId,
          productCode: product.productCode,
          currentStock: validStock(product.stock) ? product.stock : null,
          observedOpeningStock: opening,
          lastMovementStock: last,
          movementCount: Math.min(count, 10000),
          status: issues.size ? "REVIEW_REQUIRED" : "OBSERVED_CHAIN_MATCHES",
          issues: [...issues],
          readOnly: true,
        };
      },
      { readConcern: { level: "snapshot" }, readPreference: "primary" },
    );
    if (!result) throw new ApiError(503, "Inventory snapshot unavailable.");
    return result;
  } finally {
    await session.endSession();
  }
}
