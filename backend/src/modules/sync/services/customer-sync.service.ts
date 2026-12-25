import { createHash } from "node:crypto";
import mongoose, { Types, type ClientSession } from "mongoose";
import Customer from "../../customer/models/customer.model.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { serializeSafeMigrationBson } from "../../../common/migration/migration-bson.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import {
  verifySyncWorkspace,
  hasSyncPermission,
} from "../helpers/sync-workspace.js";
import { verifyTransactionWorkspace } from "../helpers/sync-transaction-workspace.js";
import type { CustomerSyncInput } from "../validator/customer-sync.validator.js";

function db() {
  if (!mongoose.connection.db) throw new ApiError(503, "Database unavailable.");
  return mongoose.connection.db;
}
function customers() {
  return db().collection(Customer.collection.name);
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
  const row = await customers().findOne(
    { _id: new Types.ObjectId(serverId), businessId },
    { session, promoteValues: false },
  );
  if (!row) conflict("Customer is unavailable in this business.");
  return row;
}

async function verifyIndexes() {
  const indexes = await customers()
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
      ["customerCode", "mobile", "name"].some((k) => k in i.key),
  );
  if (!uniqueFor("customerCode") || !uniqueFor("mobile") || legacy)
    throw new ApiError(
      503,
      "Business-scoped customer indexes must be verified before synchronization.",
    );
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
      { session, projection: { "numbering.customer": 1 } },
    )
    .limit(2)
    .toArray();
  if (settings.length !== 1)
    conflict("Exactly one active business settings record is required.");
  const value = settings[0].numbering?.customer;
  if (typeof value !== "string" || !value.trim() || value.trim().length > 30)
    conflict("Customer numbering prefix is invalid.");
  return value.trim().toUpperCase();
}
async function nextCode(
  businessId: Types.ObjectId,
  series: string,
  session: ClientSession,
) {
  let high = 0;
  const cursor = customers().find(
    { businessId },
    { session, projection: { customerCode: 1 } },
  );
  try {
    for await (const row of cursor) {
      const suffix =
        typeof row.customerCode === "string"
          ? row.customerCode.match(/\d+$/)
          : null;
      if (!suffix) continue;
      const n = Number(suffix[0]);
      if (!Number.isSafeInteger(n) || n >= Number.MAX_SAFE_INTEGER)
        conflict("Customer code series requires review.");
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
  // Match the existing customer module's trimmed exact-mobile policy.
  // Inactive customers retain their mobile and customer code.
  if (
    await customers().findOne(
      { businessId, mobile, ...(exclude ? { _id: { $ne: exclude } } : {}) },
      { session, projection: { _id: 1 } },
    )
  )
    conflict("Mobile number already exists in this business.");
}

export async function applyCustomerMutation(
  input: CustomerSyncInput,
  workspace: BusinessWorkspace,
  session: ClientSession,
) {
  const businessId = new Types.ObjectId(workspace.businessId);
  const actor = new Types.ObjectId(workspace.userId);
  await verifyIndexes();
  let serverId: string;
  if (input.kind === "CREATE") {
    const data = input.data;
    await uniqueMobile(businessId, data.mobile, null, session);
    const customerCode = await nextCode(
      businessId,
      await prefix(workspace, session),
      session,
    );
    const [created] = await Customer.create(
      [
        {
          ...data,
          openingBalance: 0,
          customerCode,
          businessId,
          createdBy: actor,
        },
      ],
      { session },
    );
    serverId = String(created._id);
  } else {
    serverId = input.data.serverId;
    const row = await read(businessId, serverId, session);
    if (revision(row) !== input.data.expectedRevision)
      conflict("Stale customer revision. Refresh and resolve the conflict.");
    const patch =
      input.kind === "DELETE" ? { isActive: false } : input.data.patch;
    if ("mobile" in patch && patch.mobile !== undefined)
      await uniqueMobile(
        businessId,
        patch.mobile,
        new Types.ObjectId(serverId),
        session,
      );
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
    // A concurrent receivable transaction writes the same customer record.
    // The snapshot write conflict + exact zero filter protects deactivation.
    const result = await customers().updateOne(
      {
        _id: row._id,
        businessId,
        ...(patch.isActive === false ? { openingBalance: 0 } : {}),
      },
      { $set: set },
      { session },
    );
    if (result.matchedCount !== 1)
      conflict("Collect outstanding dues before deactivating this customer.");
  }
  return {
    serverId,
    revision: revision(await read(businessId, serverId, session)),
  };
}

// Internal reader: caller verifies workspace and entity permission in this transaction.
export async function readCustomerInSnapshot(
  businessId: string,
  serverId: string,
  session: ClientSession,
) {
  if (!session.inTransaction())
    throw new ApiError(503, "Active read transaction required.");
  const id = new Types.ObjectId(businessId);
  const raw = await read(id, serverId, session);
  const row = await customers().findOne(
    { _id: new Types.ObjectId(serverId), businessId: id },
    { session },
  );
  if (!row) conflict("Customer is unavailable.");
  if (
    typeof row.openingBalance !== "number" ||
    !Number.isFinite(row.openingBalance) ||
    typeof row.creditLimit !== "number" ||
    !Number.isFinite(row.creditLimit)
  )
    conflict("Customer monetary fields require review.");
  return {
    entity: "CUSTOMER",
    serverId,
    revision: revision(raw),
    fields: {
      customerCode: row.customerCode,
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
      creditLimit: row.creditLimit,
      // Legacy openingBalance is the current receivable, not editable.
      openingBalance: row.openingBalance,
    },
  };
}

export async function readCustomerForSync(
  workspace: BusinessWorkspace,
  businessId: string,
  serverId: unknown,
) {
  if (
    !/^[a-f0-9]{24}$/.test(businessId) ||
    typeof serverId !== "string" ||
    !/^[a-f0-9]{24}$/.test(serverId)
  )
    throw new ApiError(400, "Invalid customer read parameters.");
  await verifySyncWorkspace(workspace, businessId);
  if (!(await hasSyncPermission(workspace, "CUSTOMERS")))
    throw new ApiError(403, "Customer permission denied.");
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(
      async () => {
        await verifyTransactionWorkspace(workspace, "CUSTOMERS", session);
        return readCustomerInSnapshot(businessId, serverId, session);
      },
      {
        readConcern: { level: "snapshot" },
        readPreference: "primary",
        writeConcern: { w: "majority" },
      },
    );
    if (!result) throw new ApiError(503, "Customer snapshot unavailable.");
    return result;
  } finally {
    await session.endSession();
  }
}
