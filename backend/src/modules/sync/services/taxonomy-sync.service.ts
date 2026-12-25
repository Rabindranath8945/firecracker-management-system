import { createHash } from "node:crypto";
import mongoose, { Types, type ClientSession } from "mongoose";
import Category from "../../category/models/category.model.js";
import SubCategory from "../../sub-category/models/sub-category.model.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { serializeSafeMigrationBson } from "../../../common/migration/migration-bson.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import {
  verifySyncWorkspace,
  hasSyncPermission,
} from "../helpers/sync-workspace.js";
import { verifyTransactionWorkspace } from "../helpers/sync-transaction-workspace.js";
import {
  createCategoryInSyncTransaction,
  verifyCategorySyncIndexes,
} from "./category-sync.service.js";
import type { TaxonomyInput } from "../validator/taxonomy-sync.validator.js";

export type TaxonomyEntity = "CATEGORY" | "SUB_CATEGORY";
function db() {
  const value = mongoose.connection.db;
  if (!value) throw new ApiError(503, "Database unavailable.");
  return value;
}
function collection(entity: TaxonomyEntity) {
  return db().collection(
    entity === "CATEGORY"
      ? Category.collection.name
      : SubCategory.collection.name,
  );
}
function revision(record: unknown): string {
  // Full archived BSON state, including timestamps and internal version.
  return createHash("sha256")
    .update(serializeSafeMigrationBson(record))
    .digest("hex");
}
function conflict(message: string): never {
  throw new ApiError(409, message);
}
async function read(
  entity: TaxonomyEntity,
  businessId: Types.ObjectId,
  serverId: string,
  session: ClientSession,
) {
  const record = await collection(entity).findOne(
    { _id: new Types.ObjectId(serverId), businessId },
    { session, promoteValues: false },
  );
  if (!record) conflict("Taxonomy record is unavailable in this business.");
  return record;
}

async function verifySubIndexes() {
  const indexes = await collection("SUB_CATEGORY")
    .listIndexes()
    .toArray()
    .catch(() => []);
  const unique = (keys: string[]) =>
    indexes.some(
      (index) =>
        index.unique === true &&
        !index.sparse &&
        !index.partialFilterExpression &&
        !index.collation &&
        Object.keys(index.key).length === keys.length &&
        keys.every((key) => index.key[key] === 1),
    );
  const global = indexes.some(
    (index) =>
      index.unique === true &&
      Object.keys(index.key).length === 1 &&
      index.key.subCategoryCode === 1,
  );
  if (
    !unique(["businessId", "subCategoryCode"]) ||
    !unique(["businessId", "category", "name"]) ||
    global
  )
    throw new ApiError(
      503,
      "Business-scoped subcategory indexes must be verified before sync writes.",
    );
}

// A child create/reactivation takes a transactional write fence on its parent.
// This serializes that operation against category deactivation through sync.
// No parent metadata, timestamps or financial fields are changed.
async function fenceActiveParent(
  businessId: Types.ObjectId,
  parentId: Types.ObjectId,
  session: ClientSession,
) {
  const updated = await collection("CATEGORY").updateOne(
    { _id: parentId, businessId, isActive: true },
    { $inc: { __v: 1 } },
    { session },
  );
  if (updated.matchedCount !== 1)
    conflict("Parent category is unavailable or inactive in this business.");
}
async function assertNoActiveChildren(
  entity: TaxonomyEntity,
  businessId: Types.ObjectId,
  id: Types.ObjectId,
  session: ClientSession,
) {
  if (
    entity === "CATEGORY" &&
    (await collection("SUB_CATEGORY").findOne(
      { businessId, category: id, isActive: { $ne: false } },
      { session, projection: { _id: 1 } },
    ))
  )
    conflict(
      "Deactivate active subcategories before deactivating this category.",
    );
  const field = entity === "CATEGORY" ? "category" : "subCategory";
  if (
    await db()
      .collection("products")
      .findOne(
        {
          businessId,
          [field]: id,
          isActive: { $ne: false },
          isDeleted: { $ne: true },
        },
        { session, projection: { _id: 1 } },
      )
  )
    conflict("Active products still use this taxonomy record.");
}

export async function applyTaxonomyMutation(
  entity: TaxonomyEntity,
  input: TaxonomyInput,
  workspace: BusinessWorkspace,
  session: ClientSession,
): Promise<{ serverId: string; revision: string }> {
  const businessId = new Types.ObjectId(workspace.businessId);
  const actor = new Types.ObjectId(workspace.userId);
  if (entity === "CATEGORY") await verifyCategorySyncIndexes();
  else await verifySubIndexes();
  let serverId: string;
  if (input.kind === "CATEGORY_CREATE") {
    serverId = await createCategoryInSyncTransaction(
      workspace,
      input.data,
      session,
    );
  } else if (input.kind === "SUB_CREATE") {
    const data = input.data;
    const parentId = new Types.ObjectId(data.category);
    await fenceActiveParent(businessId, parentId, session);
    if (
      await collection("SUB_CATEGORY").findOne(
        { businessId, category: parentId, name: data.name },
        { session },
      )
    )
      conflict("Subcategory name already exists in this parent.");
    let high = 0;
    const cursor = collection("SUB_CATEGORY").find(
      { businessId },
      { session, projection: { subCategoryCode: 1 } },
    );
    try {
      for await (const row of cursor) {
        const match =
          typeof row.subCategoryCode === "string"
            ? row.subCategoryCode.match(/\d+$/)
            : null;
        if (!match) continue;
        const n = Number(match[0]);
        if (!Number.isSafeInteger(n) || n >= Number.MAX_SAFE_INTEGER)
          conflict("Subcategory code series requires review.");
        high = Math.max(high, n);
      }
    } finally {
      await cursor.close();
    }
    const [created] = await SubCategory.create(
      [
        {
          businessId,
          createdBy: actor,
          category: parentId,
          name: data.name,
          subCategoryCode: "SUB-" + String(high + 1).padStart(4, "0"),
          description: data.description,
          image: data.image,
          isActive: data.isActive,
        },
      ],
      { session },
    );
    serverId = String(created._id);
  } else {
    serverId = input.data.serverId;
    const current = await read(entity, businessId, serverId, session);
    if (revision(current) !== input.data.expectedRevision)
      conflict("Stale taxonomy revision. Refresh and resolve the conflict.");
    const patch =
      input.kind === "DELETE" ? { isActive: false } : input.data.patch;
    const active = patch.isActive ?? current.isActive;
    if (active === false)
      await assertNoActiveChildren(entity, businessId, current._id, session);
    if (entity === "SUB_CATEGORY") {
      if (!(current.category instanceof mongoose.mongo.BSON.ObjectId))
        conflict("Existing parent category is invalid.");
      const parent = await collection("CATEGORY").findOne(
        { _id: current.category, businessId },
        { session },
      );
      if (!parent)
        conflict("Existing parent category is unavailable in this business.");
      if (active === true && current.isActive !== true)
        await fenceActiveParent(
          businessId,
          new Types.ObjectId(current.category.toHexString()),
          session,
        );
      else if (active === true && parent.isActive !== true)
        conflict("Parent category is inactive.");
    }
    if ("name" in patch && patch.name !== undefined) {
      const query = {
        businessId,
        name: patch.name,
        _id: { $ne: current._id },
        ...(entity === "SUB_CATEGORY" ? { category: current.category } : {}),
      };
      if (
        await collection(entity).findOne(query, {
          session,
          projection: { _id: 1 },
        })
      )
        conflict("Taxonomy name already exists.");
    }
    // Explicit server-owned patch; the raw MongoDB update receives only
    // validated editable fields, and never changes code, parent or identity.
    const updatedAt = new Date(
      Math.max(
        Date.now(),
        current.updatedAt instanceof Date ? current.updatedAt.getTime() + 1 : 0,
      ),
    );
    const result = await collection(entity).updateOne(
      { _id: current._id, businessId },
      { $set: { ...patch, updatedBy: actor, updatedAt } },
      { session },
    );
    if (result.matchedCount !== 1) conflict("Taxonomy record changed.");
    // Snapshot transaction detects concurrent writes to the same record.
  }
  return {
    serverId,
    revision: revision(await read(entity, businessId, serverId, session)),
  };
}

// Read the editable state and its revision in the SAME snapshot, preventing
// a client from pairing stale values with a separately fetched newer token.
// Internal reader: caller verifies workspace and entity permission in this transaction.
export async function readTaxonomyInSnapshot(
  entity: TaxonomyEntity,
  businessId: string,
  serverId: string,
  session: ClientSession,
) {
  if (!session.inTransaction())
    throw new ApiError(503, "Active read transaction required.");
  const record = await read(
    entity,
    new Types.ObjectId(businessId),
    serverId,
    session,
  );
  return {
    entity,
    serverId,
    revision: revision(record),
    fields: {
      name: record.name,
      description: record.description ?? "",
      image: record.image ?? "",
      isActive: record.isActive,
      ...(entity === "SUB_CATEGORY"
        ? {
            category: String(record.category),
            subCategoryCode: record.subCategoryCode,
          }
        : { categoryCode: record.categoryCode }),
    },
  };
}

export async function readTaxonomyForSync(
  workspace: BusinessWorkspace,
  businessId: string,
  entity: unknown,
  serverId: unknown,
) {
  if (
    typeof businessId !== "string" ||
    !/^[a-f0-9]{24}$/.test(businessId) ||
    (entity !== "CATEGORY" && entity !== "SUB_CATEGORY") ||
    typeof serverId !== "string" ||
    !/^[a-f0-9]{24}$/.test(serverId)
  )
    throw new ApiError(400, "Invalid taxonomy read parameters.");
  await verifySyncWorkspace(workspace, businessId);
  if (!(await hasSyncPermission(workspace, "CATEGORIES")))
    throw new ApiError(403, "Category permission denied.");
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(
      async () => {
        await verifyTransactionWorkspace(workspace, "CATEGORIES", session);
        return readTaxonomyInSnapshot(entity, businessId, serverId, session);
      },
      {
        readConcern: { level: "snapshot" },
        readPreference: "primary",
        writeConcern: { w: "majority" },
      },
    );
    if (!result) throw new ApiError(503, "Taxonomy snapshot unavailable.");
    return result;
  } finally {
    await session.endSession();
  }
}
