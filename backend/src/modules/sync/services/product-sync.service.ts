import { createHash } from "node:crypto";
import mongoose, { Types, type ClientSession } from "mongoose";
import Product from "../../product/models/product.model.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { serializeSafeMigrationBson } from "../../../common/migration/migration-bson.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import {
  verifySyncWorkspace,
  hasSyncPermission,
} from "../helpers/sync-workspace.js";
import { verifyTransactionWorkspace } from "../helpers/sync-transaction-workspace.js";
import type { ProductSyncInput } from "../validator/product-sync.validator.js";

export const PRODUCT_GUARD_COLLECTION = "sync_product_guards";
function db() {
  if (!mongoose.connection.db) throw new ApiError(503, "Database unavailable.");
  return mongoose.connection.db;
}
function products() {
  return db().collection(Product.collection.name);
}
function conflict(message: string): never {
  throw new ApiError(409, message);
}
function revision(record: unknown) {
  return createHash("sha256")
    .update(serializeSafeMigrationBson(record))
    .digest("hex");
}
function reference(value: unknown): Types.ObjectId | null {
  if (value == null) return null;
  if (value instanceof mongoose.mongo.BSON.ObjectId)
    return new Types.ObjectId(value.toHexString());
  if (typeof value === "string" && /^[a-f0-9]{24}$/.test(value))
    return new Types.ObjectId(value);
  return conflict("Invalid stored product reference.");
}
async function read(
  businessId: Types.ObjectId,
  serverId: string,
  session: ClientSession,
) {
  const row = await products().findOne(
    { _id: new Types.ObjectId(serverId), businessId },
    { session, promoteValues: false },
  );
  if (!row) conflict("Product is unavailable in this business.");
  return row;
}

async function verifyIndexes() {
  const indexes = await products()
    .listIndexes()
    .toArray()
    .catch(() => []);
  const equalKeys = (index: (typeof indexes)[number], keys: string[]) =>
    Object.keys(index.key).length === keys.length &&
    keys.every((key) => index.key[key] === 1);
  const normal = (keys: string[]) =>
    indexes.some(
      (i) =>
        i.unique === true &&
        !i.sparse &&
        !i.partialFilterExpression &&
        !i.collation &&
        equalKeys(i, keys),
    );
  const barcode = indexes.some((i) => {
    const filter = i.partialFilterExpression as
      | Record<string, unknown>
      | undefined;
    const clause = filter?.barcode as Record<string, unknown> | undefined;
    return (
      i.unique === true &&
      !i.sparse &&
      !i.collation &&
      equalKeys(i, ["businessId", "barcode"]) &&
      filter &&
      Object.keys(filter).length === 1 &&
      clause &&
      Object.keys(clause).length === 2 &&
      (clause.$type === "string" || clause.$type === 2) &&
      clause.$gt === ""
    );
  });
  const legacy = indexes.some(
    (i) =>
      i.unique === true &&
      !("businessId" in i.key) &&
      ["productCode", "barcode", "name"].some((k) => k in i.key),
  );
  if (
    !normal(["businessId", "productCode"]) ||
    !normal(["businessId", "category", "subCategory", "name"]) ||
    !barcode ||
    legacy
  )
    throw new ApiError(
      503,
      "Business-scoped product indexes must be verified before synchronization.",
    );
  const guards = await db()
    .collection(PRODUCT_GUARD_COLLECTION)
    .listIndexes()
    .toArray()
    .catch(() => []);
  if (
    !guards.some((i) => i.name === "_id_" && equalKeys(i, ["_id"])) ||
    guards.some((i) => i.expireAfterSeconds !== undefined)
  )
    throw new ApiError(
      503,
      "Product sync guard collection is not provisioned.",
    );
}

// All product sync mutations in one business touch this internal guard. The
// database's current name index is case sensitive, while product name policy
// compares without case; serializing sync writes protects that policy.
async function guard(businessId: Types.ObjectId, session: ClientSession) {
  await db()
    .collection(PRODUCT_GUARD_COLLECTION)
    .updateOne(
      { _id: businessId },
      { $inc: { version: 1 } },
      { upsert: true, session },
    );
}
async function validateParents(
  businessId: Types.ObjectId,
  category: Types.ObjectId | null,
  subCategory: Types.ObjectId | null,
  requireActive: boolean,
  fence: boolean,
  session: ClientSession,
) {
  if (subCategory && !category)
    conflict("Category is required for a subcategory.");
  if (category) {
    const filter = {
      _id: category,
      businessId,
      ...(requireActive ? { isActive: true } : {}),
    };
    if (fence) {
      if (
        (
          await db()
            .collection("categories")
            .updateOne(filter, { $inc: { __v: 1 } }, { session })
        ).matchedCount !== 1
      )
        conflict("Category is unavailable or inactive in this business.");
    } else if (
      !(await db()
        .collection("categories")
        .findOne(filter, { session, projection: { _id: 1 } }))
    )
      conflict("Category is unavailable or inactive in this business.");
  }
  if (subCategory) {
    const filter = {
      _id: subCategory,
      businessId,
      category,
      ...(requireActive ? { isActive: true } : {}),
    };
    if (fence) {
      if (
        (
          await db()
            .collection("subcategories")
            .updateOne(filter, { $inc: { __v: 1 } }, { session })
        ).matchedCount !== 1
      )
        conflict(
          "Subcategory is unavailable, inactive or belongs to another category.",
        );
    } else if (
      !(await db()
        .collection("subcategories")
        .findOne(filter, { session, projection: { _id: 1 } }))
    )
      conflict(
        "Subcategory is unavailable, inactive or belongs to another category.",
      );
  }
}

async function productSettings(
  workspace: BusinessWorkspace,
  session: ClientSession,
) {
  const owner = new Types.ObjectId(workspace.ownerId);
  const business = await db()
    .collection("businesses")
    .findOne(
      {
        _id: new Types.ObjectId(workspace.businessId),
        owner,
        status: "ACTIVE",
        isActive: true,
      },
      { session, projection: { businessId: 1 } },
    );
  if (
    !business ||
    typeof business.businessId !== "string" ||
    !business.businessId.trim()
  )
    conflict("Business settings scope is unavailable.");
  const settings = await db()
    .collection("settings")
    .find(
      {
        "users.businessId": business.businessId,
        createdBy: owner,
        isActive: true,
      },
      { session, projection: { numbering: 1, tax: 1 } },
    )
    .limit(2)
    .toArray();
  if (settings.length !== 1)
    conflict("Exactly one active business settings record is required.");
  const prefix = settings[0].numbering?.product;
  if (typeof prefix !== "string" || !prefix.trim() || prefix.trim().length > 30)
    conflict("Product numbering prefix is invalid.");
  const enabled = settings[0].tax?.enabled;
  if (typeof enabled !== "boolean")
    conflict("Business GST setting is invalid.");
  const tax = enabled ? settings[0].tax?.defaultGST : 0;
  if (typeof tax !== "number" || !Number.isFinite(tax) || tax < 0 || tax > 100)
    conflict("Business GST settings are invalid.");
  return { prefix: prefix.trim().toUpperCase(), tax };
}
async function code(
  businessId: Types.ObjectId,
  prefix: string,
  session: ClientSession,
) {
  let high = 0;
  const cursor = products().find(
    { businessId },
    { session, projection: { productCode: 1 } },
  );
  try {
    for await (const row of cursor) {
      const suffix =
        typeof row.productCode === "string"
          ? row.productCode.match(/\d+$/)
          : null;
      if (!suffix) continue;
      const n = Number(suffix[0]);
      if (!Number.isSafeInteger(n) || n >= Number.MAX_SAFE_INTEGER)
        conflict("Product code series requires review.");
      high = Math.max(high, n);
    }
  } finally {
    await cursor.close();
  }
  return prefix + "-" + String(high + 1).padStart(4, "0");
}
function escapeRegex(value: string) {
  const special = "\\^$.*+?()[]{}|";
  return [...value].map((c) => (special.includes(c) ? "\\" + c : c)).join("");
}
async function unique(
  businessId: Types.ObjectId,
  name: string,
  category: Types.ObjectId | null,
  subCategory: Types.ObjectId | null,
  barcode: string | undefined,
  exclude: Types.ObjectId | null,
  session: ClientSession,
) {
  const scope = { businessId, ...(exclude ? { _id: { $ne: exclude } } : {}) };
  // Include inactive/deleted records: they retain their reserved identifiers.
  if (
    await products().findOne(
      {
        ...scope,
        category,
        subCategory,
        name: new RegExp("^" + escapeRegex(name) + "$", "i"),
      },
      { session, projection: { _id: 1 } },
    )
  )
    conflict("Product name already exists in this category/subcategory.");
  if (
    barcode &&
    (await products().findOne(
      { ...scope, barcode },
      { session, projection: { _id: 1 } },
    ))
  )
    conflict("Barcode is already in use in this business.");
}

export async function applyProductMutation(
  input: ProductSyncInput,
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
    const category = reference(data.category),
      subCategory = reference(data.subCategory);
    await validateParents(
      businessId,
      category,
      subCategory,
      true,
      true,
      session,
    );
    await unique(
      businessId,
      data.name,
      category,
      subCategory,
      data.barcode || undefined,
      null,
      session,
    );
    const settings = await productSettings(workspace, session);
    const productCode = await code(businessId, settings.prefix, session);
    const [created] = await Product.create(
      [
        {
          ...data,
          category: category ?? undefined,
          subCategory: subCategory ?? undefined,
          barcode: data.barcode || undefined,
          tax: data.tax ?? settings.tax,
          stock: 0,
          isDeleted: false,
          productCode,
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
    if (row.isDeleted !== false) conflict("Deleted product cannot be changed.");
    if (revision(row) !== input.data.expectedRevision)
      conflict("Stale product revision. Refresh and resolve the conflict.");
    const updatedAt = new Date(
      Math.max(
        Date.now(),
        row.updatedAt instanceof Date ? row.updatedAt.getTime() + 1 : 0,
      ),
    );
    if (input.kind === "DELETE") {
      // Numeric equality works for BSON numeric types. Never write stock.
      const result = await products().updateOne(
        { _id: row._id, businessId, isDeleted: false, stock: 0 },
        {
          $set: {
            isActive: false,
            isDeleted: true,
            deletedAt: updatedAt,
            deletedBy: actor,
            updatedAt,
            updatedBy: actor,
          },
        },
        { session },
      );
      if (result.matchedCount !== 1)
        conflict("Product cannot be deleted while stock remains.");
    } else {
      const patch = input.data.patch;
      if (
        (row.category != null &&
          !(row.category instanceof mongoose.mongo.BSON.ObjectId)) ||
        (row.subCategory != null &&
          !(row.subCategory instanceof mongoose.mongo.BSON.ObjectId))
      )
        conflict(
          "Stored product category references require migration review.",
        );
      const category = reference(
        patch.category !== undefined ? patch.category : row.category,
      );
      const subCategory = reference(
        patch.subCategory !== undefined ? patch.subCategory : row.subCategory,
      );
      const moved =
        patch.category !== undefined || patch.subCategory !== undefined;
      const active = patch.isActive ?? row.isActive;
      await validateParents(
        businessId,
        category,
        subCategory,
        moved || active === true,
        moved || (active === true && row.isActive !== true),
        session,
      );
      const name = patch.name ?? row.name;
      if (typeof name !== "string" || !name.trim())
        conflict("Existing product name is invalid.");
      const barcode = patch.barcode !== undefined ? patch.barcode : row.barcode;
      if (
        barcode !== undefined &&
        barcode !== null &&
        typeof barcode !== "string"
      )
        conflict("Existing barcode is invalid.");
      await unique(
        businessId,
        name,
        category,
        subCategory,
        barcode || undefined,
        new Types.ObjectId(String(row._id)),
        session,
      );
      const set: Record<string, unknown> = { updatedAt, updatedBy: actor };
      const unset: Record<string, ""> = {};
      for (const [key, value] of Object.entries(patch)) {
        if (key === "category" || key === "subCategory") {
          const ref = key === "category" ? category : subCategory;
          if (ref) set[key] = ref;
          else unset[key] = "";
        } else if (key === "barcode" && value === "") unset.barcode = "";
        else set[key] = value;
      }
      const result = await products().updateOne(
        { _id: row._id, businessId, isDeleted: false },
        {
          $set: set,
          ...(Object.keys(unset).length ? { $unset: unset } : {}),
        },
        { session },
      );
      if (result.matchedCount !== 1)
        conflict("Product changed during synchronization.");
    }
  }
  return {
    serverId,
    revision: revision(await read(businessId, serverId, session)),
  };
}

// Internal reader: caller verifies workspace and entity permission in this transaction.
export async function readProductInSnapshot(
  businessId: string,
  serverId: string,
  session: ClientSession,
) {
  if (!session.inTransaction())
    throw new ApiError(503, "Active read transaction required.");
  const id = new Types.ObjectId(businessId);
  const raw = await read(id, serverId, session);
  // Same snapshot, default numeric promotion for the JSON API.
  const row = await products().findOne(
    { _id: new Types.ObjectId(serverId), businessId: id },
    { session },
  );
  if (!row) conflict("Product is unavailable.");
  for (const key of [
    "purchasePrice",
    "sellingPrice",
    "tax",
    "minimumStock",
    "stock",
  ]) {
    if (typeof row[key] !== "number" || !Number.isFinite(row[key]))
      conflict("Product numeric data requires review.");
  }
  return {
    entity: "PRODUCT",
    serverId,
    revision: revision(raw),
    fields: {
      productCode: row.productCode,
      name: row.name,
      category: row.category ? String(row.category) : null,
      subCategory: row.subCategory ? String(row.subCategory) : null,
      barcode: row.barcode ?? "",
      brand: row.brand ?? "",
      hsnCode: row.hsnCode ?? "",
      unit: row.unit,
      purchasePrice: row.purchasePrice,
      sellingPrice: row.sellingPrice,
      tax: row.tax,
      minimumStock: row.minimumStock,
      description: row.description ?? "",
      image: row.image ?? "",
      isActive: row.isActive,
      stock: row.stock,
      isDeleted: row.isDeleted,
    },
  };
}

export async function readProductForSync(
  workspace: BusinessWorkspace,
  businessId: string,
  serverId: unknown,
) {
  if (
    !/^[a-f0-9]{24}$/.test(businessId) ||
    typeof serverId !== "string" ||
    !/^[a-f0-9]{24}$/.test(serverId)
  )
    throw new ApiError(400, "Invalid product read parameters.");
  await verifySyncWorkspace(workspace, businessId);
  if (!(await hasSyncPermission(workspace, "PRODUCTS")))
    throw new ApiError(403, "Product permission denied.");
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(
      async () => {
        await verifyTransactionWorkspace(workspace, "PRODUCTS", session);
        return readProductInSnapshot(businessId, serverId, session);
      },
      {
        readConcern: { level: "snapshot" },
        readPreference: "primary",
        writeConcern: { w: "majority" },
      },
    );
    if (!result) throw new ApiError(503, "Product snapshot unavailable.");
    return result;
  } finally {
    await session.endSession();
  }
}
