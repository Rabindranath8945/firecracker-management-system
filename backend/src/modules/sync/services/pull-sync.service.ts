import mongoose, { Types, type ClientSession } from "mongoose";
import { createHash } from "node:crypto";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { serializeSafeMigrationBson } from "../../../common/migration/migration-bson.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import type { UserPermission } from "../../user/constants/user.constants.js";
import { settingsScopeForBusiness } from "../../settings/helpers/settings-scope.js";
import Category from "../../category/models/category.model.js";
import SubCategory from "../../sub-category/models/sub-category.model.js";
import Product from "../../product/models/product.model.js";
import Customer from "../../customer/models/customer.model.js";
import Supplier from "../../supplier/models/supplier.model.js";
import Purchase from "../../purchase/models/purchase.model.js";
import Sale from "../../sales/models/sales.model.js";
import Expense from "../../expense/models/expense.model.js";
import SupplierPayment from "../../supplier/models/supplier-payment.model.js";
import CustomerPayment from "../../customer/models/customer-payment.model.js";
import StockTransaction from "../../stock-transaction/models/stock-transaction.model.js";
import Settings from "../../settings/models/settings.model.js";
import { readTaxonomyInSnapshot } from "./taxonomy-sync.service.js";
import { readProductInSnapshot } from "./product-sync.service.js";
import { readCustomerInSnapshot } from "./customer-sync.service.js";
import { readSupplierInSnapshot } from "./supplier-sync.service.js";
import { readFinancialInSnapshot } from "./financial-sync.service.js";
import {
  verifySyncWorkspace,
  hasSyncPermission,
} from "../helpers/sync-workspace.js";
import { verifyTransactionWorkspace } from "../helpers/sync-transaction-workspace.js";
import {
  parsePullQuery,
  parseInspectRequest,
  PULL_PERMISSIONS,
  validId,
  type PullEntity,
} from "../validator/pull-sync.validator.js";

const LIMIT_BYTES = 1024 * 1024;
export const PULL_COLLECTIONS: Record<PullEntity, string> = {
  CATEGORY: Category.collection.name,
  SUB_CATEGORY: SubCategory.collection.name,
  PRODUCT: Product.collection.name,
  CUSTOMER: Customer.collection.name,
  SUPPLIER: Supplier.collection.name,
  PURCHASE: Purchase.collection.name,
  SALE: Sale.collection.name,
  EXPENSE: Expense.collection.name,
  SUPPLIER_PAYMENT: SupplierPayment.collection.name,
  CUSTOMER_PAYMENT: CustomerPayment.collection.name,
  STOCK: StockTransaction.collection.name,
  SETTINGS: Settings.collection.name,
};
function collection(entity: PullEntity) {
  const db = mongoose.connection.db;
  if (!db) throw new ApiError(503, "Database unavailable.");
  return db.collection(PULL_COLLECTIONS[entity]);
}
async function ensureCollection(entity: PullEntity) {
  const indexes = await collection(entity)
    .listIndexes()
    .toArray()
    .catch(() => []);
  if (!indexes.some((i) => i.name === "_id_" && i.key._id === 1))
    throw new ApiError(503, "Pull collection is not provisioned.");
}
function revision(raw: unknown) {
  return createHash("sha256")
    .update(serializeSafeMigrationBson(raw))
    .digest("hex");
}
function requireScalar(value: unknown): string | number | boolean | null {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return value;
  if (
    typeof value === "number" &&
    Number.isFinite(value) &&
    (!Number.isInteger(value) || Number.isSafeInteger(value))
  )
    return value;
  if (value instanceof Date && Number.isFinite(value.getTime()))
    return value.toISOString();
  if (value instanceof mongoose.mongo.BSON.ObjectId) return value.toHexString();
  throw new ApiError(
    409,
    "Stored field requires review before synchronization.",
  );
}
function pick(value: unknown, keys: readonly string[]) {
  if (
    value === null ||
    typeof value !== "object" ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    throw new ApiError(409, "Stored record shape requires review.");
  const row = value as Record<string, unknown>;
  return Object.fromEntries(
    keys
      .filter((k) => row[k] !== undefined)
      .map((k) => [k, requireScalar(row[k])]),
  );
}
const ITEM_PURCHASE = [
  "product",
  "quantity",
  "purchasePrice",
  "sellingPrice",
  "discount",
  "gstRate",
  "tax",
  "subtotal",
  "total",
];
const ITEM_SALE = [
  "product",
  "productCode",
  "productName",
  "barcode",
  "hsnCode",
  "brand",
  "category",
  "subCategory",
  "unit",
  "purchasePrice",
  "sellingPrice",
  "quantity",
  "discount",
  "productTax",
  "tax",
  "total",
  "profit",
];
const PAYMENT = ["method", "cash", "upi", "card", "bank", "credit"];
type PullRecord = {
  entity: PullEntity;
  serverId: string;
  revision: string;
  fields: Record<string, unknown>;
};
function sanitize(record: PullRecord): PullRecord {
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record.fields)) {
    if (v === undefined) continue;
    if (
      k === "items" &&
      (record.entity === "PURCHASE" || record.entity === "SALE")
    ) {
      if (!Array.isArray(v) || v.length > 5000)
        throw new ApiError(409, "Stored financial items require review.");
      fields[k] = v.map((item) =>
        pick(item, record.entity === "PURCHASE" ? ITEM_PURCHASE : ITEM_SALE),
      );
    } else if (k === "payment" && record.entity === "SALE")
      fields[k] = pick(v, PAYMENT);
    else fields[k] = requireScalar(v);
  }
  return { ...record, fields };
}
async function scope(
  entity: PullEntity,
  workspace: BusinessWorkspace,
  session: ClientSession,
) {
  if (entity === "SETTINGS") {
    const filter = await settingsScopeForBusiness(
      workspace.businessId,
      workspace.ownerId,
      session,
    );
    const count = await collection(entity)
      .find(filter, { session, projection: { _id: 1 } })
      .limit(2)
      .toArray();
    if (count.length !== 1)
      throw new ApiError(
        409,
        "Exactly one active business settings record is required.",
      );
    return filter;
  }
  return { businessId: new Types.ObjectId(workspace.businessId) };
}
async function readSettings(
  workspace: BusinessWorkspace,
  id: string,
  session: ClientSession,
) {
  const filter = {
    ...(await scope("SETTINGS", workspace, session)),
    _id: new Types.ObjectId(id),
  };
  const raw = await collection("SETTINGS").findOne(filter, {
    session,
    promoteValues: false,
  });
  const row = await collection("SETTINGS").findOne(filter, { session });
  if (!raw || !row) throw new ApiError(409, "Settings unavailable.");
  // Deliberately omit security, users, payment credentials/QR, counters,
  // data management, and all unrelated operational/account metadata.
  const fields = {
    business: pick(row.business ?? {}, [
      "name",
      "logo",
      "businessType",
      "gstNo",
      "phone",
      "email",
      "website",
      "address",
      "city",
      "state",
      "pincode",
    ]),
    tax: pick(row.tax ?? {}, [
      "enabled",
      "defaultGST",
      "taxType",
      "currency",
      "currencySymbol",
    ]),
    invoice: pick(row.invoice ?? {}, [
      "prefix",
      "footer",
      "terms",
      "showLogo",
      "showGST",
      "showCustomerMobile",
      "showCustomerAddress",
    ]),
    numbering: pick(row.numbering ?? {}, [
      "product",
      "customer",
      "supplier",
      "purchase",
      "sale",
      "expense",
    ]),
    system: pick(row.system ?? {}, [
      "language",
      "financialYear",
      "dateFormat",
      "decimalPlaces",
    ]),
  };
  return {
    entity: "SETTINGS" as const,
    serverId: id,
    revision: revision(raw),
    fields,
  };
}
async function readStock(
  workspace: BusinessWorkspace,
  id: string,
  session: ClientSession,
) {
  const filter = {
    businessId: new Types.ObjectId(workspace.businessId),
    _id: new Types.ObjectId(id),
  };
  const raw = await collection("STOCK").findOne(filter, {
    session,
    promoteValues: false,
  });
  const row = await collection("STOCK").findOne(filter, { session });
  if (!raw || !row) throw new ApiError(409, "Stock movement unavailable.");
  const fields = pick(row, [
    "product",
    "referenceId",
    "referenceNo",
    "type",
    "direction",
    "quantity",
    "previousStock",
    "currentStock",
    "notes",
    "createdAt",
  ]);
  return {
    entity: "STOCK" as const,
    serverId: id,
    revision: revision(raw),
    fields,
  };
}
async function readRecord(
  entity: PullEntity,
  workspace: BusinessWorkspace,
  id: string,
  session: ClientSession,
): Promise<PullRecord> {
  const biz = workspace.businessId;
  if (entity === "SETTINGS") return readSettings(workspace, id, session);
  if (entity === "STOCK") return readStock(workspace, id, session);
  if (entity === "CATEGORY" || entity === "SUB_CATEGORY")
    return sanitize(await readTaxonomyInSnapshot(entity, biz, id, session));
  if (entity === "PRODUCT")
    return sanitize(
      (await readProductInSnapshot(biz, id, session)) as PullRecord,
    );
  if (entity === "CUSTOMER")
    return sanitize(
      (await readCustomerInSnapshot(biz, id, session)) as PullRecord,
    );
  if (entity === "SUPPLIER")
    return sanitize(
      (await readSupplierInSnapshot(biz, id, session)) as PullRecord,
    );
  return sanitize(await readFinancialInSnapshot(entity, biz, id, session));
}
async function authorize(
  workspace: BusinessWorkspace,
  businessId: string,
  permission: UserPermission,
) {
  await verifySyncWorkspace(workspace, businessId);
  if (!(await hasSyncPermission(workspace, permission)))
    throw new ApiError(403, "Pull permission denied.");
}
async function snapshot<T>(
  workspace: BusinessWorkspace,
  businessId: string,
  entity: PullEntity,
  work: (session: ClientSession) => Promise<T>,
): Promise<T> {
  const permission = PULL_PERMISSIONS[entity];
  await authorize(workspace, businessId, permission);
  await ensureCollection(entity);
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(
      async () => {
        await verifyTransactionWorkspace(workspace, permission, session);
        return work(session);
      },
      {
        readConcern: { level: "snapshot" },
        readPreference: "primary",
        writeConcern: { w: "majority" },
      },
    );
    if (result === undefined)
      throw new ApiError(503, "Pull snapshot unavailable.");
    await authorize(workspace, businessId, permission);
    return result;
  } finally {
    await session.endSession();
  }
}

// Each page is its own consistent snapshot. No timestamp watermark, no claim
// that an entire multi-page scan is one historical DB snapshot.
export async function pullSyncPage(
  workspace: BusinessWorkspace,
  query: unknown,
) {
  const input = parsePullQuery(query);
  return snapshot(
    workspace,
    input.businessId,
    input.entity,
    async (session) => {
      const filter = await scope(input.entity, workspace, session);
      const coll = collection(input.entity);
      // ObjectId keyset scans must not silently omit legacy string identities.
      if (
        !input.afterId &&
        (await coll.findOne(
          { ...filter, _id: { $not: { $type: "objectId" } } },
          { session, projection: { _id: 1 } },
        ))
      )
        throw new ApiError(
          409,
          "Non-ObjectId record identity requires migration review.",
        );
      const top =
        input.throughId ??
        (
          await coll
            .find(filter, { session, projection: { _id: 1 } })
            .sort({ _id: -1 })
            .limit(1)
            .next()
        )?._id?.toString();
      if (top !== undefined && !validId(top))
        throw new ApiError(409, "Stored record identity requires review.");
      const records: PullRecord[] = [];
      let hasMore = false,
        bytes = 0;
      if (top) {
        const ids = await coll
          .find(
            {
              ...filter,
              _id: {
                $lte: new Types.ObjectId(top),
                ...(input.afterId
                  ? { $gt: new Types.ObjectId(input.afterId) }
                  : {}),
              },
            },
            { session, projection: { _id: 1 } },
          )
          .sort({ _id: 1 })
          .limit(input.limit + 1)
          .toArray();
        for (const id of ids) {
          if (records.length === input.limit) {
            hasMore = true;
            break;
          }
          const serverId = String(id._id);
          if (!validId(serverId))
            throw new ApiError(409, "Stored record identity requires review.");
          const record = await readRecord(
            input.entity,
            workspace,
            serverId,
            session,
          );
          const size = Buffer.byteLength(JSON.stringify(record), "utf8");
          if (size > LIMIT_BYTES)
            throw new ApiError(
              413,
              "A record exceeds the pull response limit; review it before continuing.",
            );
          if (records.length && bytes + size > LIMIT_BYTES) {
            hasMore = true;
            break;
          }
          records.push(record);
          bytes += size;
        }
      }
      return {
        businessId: input.businessId,
        entity: input.entity,
        records,
        nextCursor:
          hasMore && top
            ? { afterId: records[records.length - 1].serverId, throughId: top }
            : null,
        hasMore,
        scanMode: "BOUNDED_FULL_SCAN",
        authoritativeAbsence: false,
        watermark: null,
      };
    },
  );
}

// Check local IDs omitted by a scan or compare stale mutation revisions.
// No hard-delete/tombstone inference and no server/client mutation.
export async function inspectSyncRecords(
  workspace: BusinessWorkspace,
  body: unknown,
) {
  const input = parseInspectRequest(body);
  return snapshot(
    workspace,
    input.businessId,
    input.entity,
    async (session) => {
      const filter = await scope(input.entity, workspace, session);
      const records: {
        serverId: string;
        state: "UNAVAILABLE" | "CURRENT" | "MATCH" | "STALE";
        record?: PullRecord;
      }[] = [];
      let bytes = 0;
      for (const item of input.records) {
        const exists = await collection(input.entity).findOne(
          { ...filter, _id: new Types.ObjectId(item.serverId) },
          { session, projection: { _id: 1 } },
        );
        if (!exists) {
          records.push({ serverId: item.serverId, state: "UNAVAILABLE" });
          continue;
        }
        const record = await readRecord(
          input.entity,
          workspace,
          item.serverId,
          session,
        );
        const state =
          item.expectedRevision === undefined
            ? "CURRENT"
            : item.expectedRevision === record.revision
              ? "MATCH"
              : "STALE";
        bytes += Buffer.byteLength(JSON.stringify(record), "utf8");
        if (bytes > LIMIT_BYTES)
          throw new ApiError(
            413,
            "Inspection exceeds response limit; request fewer records.",
          );
        records.push({ serverId: item.serverId, state, record });
      }
      return {
        businessId: input.businessId,
        entity: input.entity,
        records,
        readOnly: true,
        authoritativeAbsence: false,
      };
    },
  );
}
