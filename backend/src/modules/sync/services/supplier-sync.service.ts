import { createHash } from "node:crypto";
import mongoose, { Types, type ClientSession } from "mongoose";
import SupplierRepository from "../../supplier/repositories/supplier.repository.js";
import Purchase from "../../purchase/models/purchase.model.js";
import SupplierPayment from "../../supplier/models/supplier-payment.model.js";
import { isExcelMoney } from "../../../common/excel/utils/excel-money.js";
import Supplier from "../../supplier/models/supplier.model.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { serializeSafeMigrationBson } from "../../../common/migration/migration-bson.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import {
  verifySyncWorkspace,
  hasSyncPermission,
} from "../helpers/sync-workspace.js";
import { verifyTransactionWorkspace } from "../helpers/sync-transaction-workspace.js";
import type { SupplierSyncInput } from "../validator/supplier-sync.validator.js";

export const SUPPLIER_GUARD_COLLECTION = "sync_supplier_guards";
function db() {
  if (!mongoose.connection.db) throw new ApiError(503, "Database unavailable.");
  return mongoose.connection.db;
}
function suppliers() {
  return db().collection(Supplier.collection.name);
}
function conflict(message: string): never {
  throw new ApiError(409, message);
}
function revision(row: unknown): string {
  return createHash("sha256")
    .update(serializeSafeMigrationBson(row))
    .digest("hex");
}
async function read(
  businessId: Types.ObjectId,
  serverId: string,
  session: ClientSession,
) {
  const row = await suppliers().findOne(
    { _id: new Types.ObjectId(serverId), businessId },
    { session, promoteValues: false },
  );
  if (!row) conflict("Supplier is unavailable in this business.");
  return row;
}

async function verifyIndexes() {
  const indexes = await suppliers()
    .listIndexes()
    .toArray()
    .catch(() => []);
  const uniqueFor = (field: string) =>
    indexes.some(
      (i) =>
        i.unique === true &&
        !i.sparse &&
        !i.partialFilterExpression &&
        !i.collation &&
        Object.keys(i.key).length === 2 &&
        i.key.businessId === 1 &&
        i.key[field] === 1,
    );
  const legacy = indexes.some(
    (i) =>
      i.unique === true &&
      !("businessId" in i.key) &&
      ["supplierCode", "mobile", "name"].some((k) => k in i.key),
  );
  if (!uniqueFor("supplierCode") || legacy)
    throw new ApiError(
      503,
      "Business-scoped supplier indexes must be verified before synchronization.",
    );
  const guards = await db()
    .collection(SUPPLIER_GUARD_COLLECTION)
    .listIndexes()
    .toArray()
    .catch(() => []);
  if (
    !guards.some(
      (i) =>
        i.name === "_id_" && Object.keys(i.key).length === 1 && i.key._id === 1,
    ) ||
    guards.some((i) => i.expireAfterSeconds !== undefined)
  )
    throw new ApiError(
      503,
      "Supplier sync guard collection is not provisioned.",
    );
}

async function guard(businessId: Types.ObjectId, session: ClientSession) {
  await db()
    .collection(SUPPLIER_GUARD_COLLECTION)
    .updateOne(
      { _id: businessId },
      { $inc: { version: 1 } },
      { upsert: true, session },
    );
}

// Preserve the existing supplier payable formula. Never replace the original
// opening balance with the calculated due. Validate monetary inputs before
// relying on MongoDB sums (which can silently ignore malformed historical data).
export async function validateSupplierLedgerForSync(
  businessId: Types.ObjectId,
  serverId: string,
  session: ClientSession,
) {
  const scope = {
    businessId,
    supplier: new Types.ObjectId(serverId),
    isActive: true,
  };
  const row = await suppliers().findOne(
    { _id: scope.supplier, businessId },
    { session },
  );
  if (!row || !isExcelMoney(row.openingBalance))
    conflict("Supplier opening balance requires review.");
  const purchases = db()
    .collection(Purchase.collection.name)
    .find(scope, {
      session,
      projection: { grandTotal: 1, paidAmount: 1, dueAmount: 1 },
    });
  try {
    for await (const item of purchases) {
      if (
        ![item.grandTotal, item.paidAmount, item.dueAmount].every(isExcelMoney)
      )
        conflict("Supplier purchase amounts require review.");
    }
  } finally {
    await purchases.close();
  }
  const payments = db()
    .collection(SupplierPayment.collection.name)
    .find(
      { ...scope, paymentType: "PREVIOUS_DUE" },
      { session, projection: { amount: 1 } },
    );
  try {
    for await (const item of payments) {
      if (!isExcelMoney(item.amount))
        conflict("Supplier payment amounts require review.");
    }
  } finally {
    await payments.close();
  }
  const totals = await SupplierRepository.getBalance(
    serverId,
    String(businessId),
    session,
  );
  if (
    ![
      totals.openingBalance,
      totals.totalPurchases,
      totals.totalPaid,
      totals.currentDue,
    ].every(isExcelMoney)
  )
    conflict("Supplier payable amounts require review.");
  return { row, totals };
}

async function snapshot(
  businessId: Types.ObjectId,
  serverId: string,
  session: ClientSession,
) {
  const raw = await read(businessId, serverId, session);
  const { row, totals } = await validateSupplierLedgerForSync(
    businessId,
    serverId,
    session,
  );
  return {
    row,
    totals,
    revision: revision({
      record: raw,
      currentDue: totals.currentDue,
      totalPurchases: totals.totalPurchases,
      totalPaid: totals.totalPaid,
    }),
  };
}
async function prefix(workspace: BusinessWorkspace, session: ClientSession) {
  const owner = new Types.ObjectId(workspace.ownerId);
  const business = await db()
    .collection("businesses")
    .findOne(
      {
        _id: new Types.ObjectId(workspace.businessId),
        owner,
        isActive: true,
        status: "ACTIVE",
      },
      { session, projection: { businessId: 1 } },
    );
  if (
    !business ||
    typeof business.businessId !== "string" ||
    !business.businessId.trim()
  )
    conflict("Business settings scope unavailable.");
  const settings = await db()
    .collection("settings")
    .find(
      {
        "users.businessId": business.businessId,
        createdBy: owner,
        isActive: true,
      },
      { session, projection: { "numbering.supplier": 1 } },
    )
    .limit(2)
    .toArray();
  if (settings.length !== 1)
    conflict("Exactly one active business settings record is required.");
  const value = settings[0].numbering?.supplier;
  if (typeof value !== "string" || !value.trim() || value.trim().length > 30)
    conflict("Supplier numbering prefix is invalid.");
  return value.trim().toUpperCase();
}
async function nextCode(
  businessId: Types.ObjectId,
  series: string,
  session: ClientSession,
) {
  let high = 0;
  const cursor = suppliers().find(
    { businessId },
    { session, projection: { supplierCode: 1 } },
  );
  try {
    for await (const row of cursor) {
      const suffix =
        typeof row.supplierCode === "string"
          ? row.supplierCode.match(/\d+$/)
          : null;
      if (!suffix) continue;
      const n = Number(suffix[0]);
      if (!Number.isSafeInteger(n) || n >= Number.MAX_SAFE_INTEGER)
        conflict("Supplier code series requires review.");
      high = Math.max(high, n);
    }
  } finally {
    await cursor.close();
  }
  return series + "-" + String(high + 1).padStart(4, "0");
}
async function uniqueMobile(
  businessId: Types.ObjectId,
  mobile: string,
  exclude: Types.ObjectId | null,
  session: ClientSession,
) {
  // Match the existing supplier module's trimmed exact-mobile policy.
  // Inactive suppliers retain their mobile and supplier code.
  if (
    await suppliers().findOne(
      { businessId, mobile, ...(exclude ? { _id: { $ne: exclude } } : {}) },
      { session, projection: { _id: 1 } },
    )
  )
    conflict("Mobile number already exists in this business.");
}

export async function applySupplierMutation(
  input: SupplierSyncInput,
  workspace: BusinessWorkspace,
  session: ClientSession,
) {
  const businessId = new Types.ObjectId(workspace.businessId);
  const actor = new Types.ObjectId(workspace.userId);
  await verifyIndexes();
  await guard(businessId, session);
  let serverId: string;
  if (input.kind === "CREATE") {
    const data = input.data;
    await uniqueMobile(businessId, data.mobile, null, session);
    const supplierCode = await nextCode(
      businessId,
      await prefix(workspace, session),
      session,
    );
    const [created] = await Supplier.create(
      [
        {
          ...data,
          openingBalance: 0,
          supplierCode,
          businessId,
          createdBy: actor,
        },
      ],
      { session },
    );
    serverId = String(created._id);
  } else {
    serverId = input.data.serverId;
    const {
      row,
      totals,
      revision: currentRevision,
    } = await snapshot(businessId, serverId, session);
    if (currentRevision !== input.data.expectedRevision)
      conflict("Stale supplier revision. Refresh and resolve the conflict.");
    const patch =
      input.kind === "DELETE" ? { isActive: false } : input.data.patch;
    if (
      "mobile" in patch &&
      patch.mobile !== undefined &&
      patch.mobile !== row.mobile
    )
      await uniqueMobile(
        businessId,
        patch.mobile,
        new Types.ObjectId(serverId),
        session,
      );
    if (patch.isActive === false && totals.currentDue !== 0)
      conflict("Settle outstanding supplier dues before deactivation.");
    const updatedAt = new Date(
      Math.max(
        Date.now(),
        row.updatedAt instanceof Date ? row.updatedAt.getTime() + 1 : 0,
      ),
    );
    // Explicit allowlisted parsed metadata. Do not put a balance in $set.
    const set: Record<string, unknown> = {
      ...patch,
      updatedBy: actor,
      updatedAt,
    };
    if (typeof set.email === "string") set.email = set.email.toLowerCase();
    if (typeof set.gstNo === "string") set.gstNo = set.gstNo.toUpperCase();
    // Purchase and supplier-payment workflows lock this same supplier document.
    // The transaction write conflict protects the payable snapshot from races.
    const result = await suppliers().updateOne(
      {
        _id: row._id,
        businessId,
      },
      { $set: set },
      { session },
    );
    if (result.matchedCount !== 1)
      conflict("Supplier is unavailable in this business.");
  }
  return {
    serverId,
    revision: (await snapshot(businessId, serverId, session)).revision,
  };
}

// Internal reader: caller verifies workspace and entity permission in this transaction.
export async function readSupplierInSnapshot(
  businessId: string,
  serverId: string,
  session: ClientSession,
) {
  if (!session.inTransaction())
    throw new ApiError(503, "Active read transaction required.");
  const id = new Types.ObjectId(businessId);
  const {
    row,
    totals,
    revision: currentRevision,
  } = await snapshot(id, serverId, session);
  return {
    entity: "SUPPLIER",
    serverId,
    revision: currentRevision,
    fields: {
      supplierCode: row.supplierCode,
      name: row.name,
      mobile: row.mobile,
      alternateMobile: row.alternateMobile ?? "",
      email: row.email ?? "",
      gstNo: row.gstNo ?? "",
      address: row.address ?? "",
      city: row.city ?? "",
      state: row.state ?? "",
      pinCode: row.pinCode ?? "",
      notes: row.notes ?? "",
      isActive: row.isActive,
      // Both amounts are read-only through supplier sync.
      openingBalance: row.openingBalance,
      currentDue: totals.currentDue,
    },
  };
}

export async function readSupplierForSync(
  workspace: BusinessWorkspace,
  businessId: string,
  serverId: unknown,
) {
  if (
    !/^[a-f0-9]{24}$/.test(businessId) ||
    typeof serverId !== "string" ||
    !/^[a-f0-9]{24}$/.test(serverId)
  )
    throw new ApiError(400, "Invalid supplier read parameters.");
  await verifySyncWorkspace(workspace, businessId);
  if (!(await hasSyncPermission(workspace, "SUPPLIERS")))
    throw new ApiError(403, "Supplier permission denied.");
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(
      async () => {
        await verifyTransactionWorkspace(workspace, "SUPPLIERS", session);
        return readSupplierInSnapshot(businessId, serverId, session);
      },
      {
        readConcern: { level: "snapshot" },
        readPreference: "primary",
        writeConcern: { w: "majority" },
      },
    );
    if (!result) throw new ApiError(503, "Supplier snapshot unavailable.");
    return result;
  } finally {
    await session.endSession();
  }
}
