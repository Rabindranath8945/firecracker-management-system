import mongoose, { Types, type ClientSession } from "mongoose";
import Category from "../../category/models/category.model.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import type { parseCategorySyncCreate } from "../validator/category-sync.validator.js";

type CategoryInput = ReturnType<typeof parseCategorySyncCreate>;

export async function verifyCategorySyncIndexes(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) throw new ApiError(503, "Database unavailable.");
  const indexes = await db
    .collection(Category.collection.name)
    .listIndexes()
    .toArray()
    .catch(() => []);
  const uniqueFor = (field: string) =>
    indexes.some(
      (index) =>
        index.unique === true &&
        !index.sparse &&
        !index.partialFilterExpression &&
        !index.collation &&
        Object.keys(index.key).length === 2 &&
        index.key.businessId === 1 &&
        index.key[field] === 1,
    );
  const oldGlobal = indexes.some(
    (index) =>
      index.unique === true &&
      Object.keys(index.key).length === 1 &&
      (index.key.name === 1 || index.key.categoryCode === 1),
  );
  if (!uniqueFor("name") || !uniqueFor("categoryCode") || oldGlobal)
    throw new ApiError(
      503,
      "Business-scoped category indexes must be verified before sync writes.",
    );
}

export async function createCategoryInSyncTransaction(
  workspace: BusinessWorkspace,
  data: CategoryInput,
  session: ClientSession,
): Promise<string> {
  const businessId = new Types.ObjectId(workspace.businessId);
  // Existing inactive categories retain their identity and unique name.
  const existing = await Category.findOne({ businessId, name: data.name })
    .select("_id")
    .session(session)
    .lean();
  if (existing)
    throw new ApiError(409, "Category name already exists in this business.");
  // Match the existing CAT number series, but only read codes in this business.
  // Avoid an unbounded array or mutable counter outside the transaction.
  let high = 0;
  const cursor = Category.find({ businessId })
    .select("categoryCode")
    .session(session)
    .lean()
    .cursor();
  try {
    for await (const row of cursor) {
      const suffix =
        typeof row.categoryCode === "string"
          ? row.categoryCode.match(/\d+$/)
          : null;
      if (!suffix) continue;
      const n = Number(suffix[0]);
      if (!Number.isSafeInteger(n) || n >= Number.MAX_SAFE_INTEGER)
        throw new ApiError(409, "Category code series requires review.");
      high = Math.max(high, n);
    }
  } finally {
    await cursor.close();
  }
  const categoryCode = "CAT-" + String(high + 1).padStart(4, "0");
  const [created] = await Category.create(
    [
      {
        name: data.name,
        description: data.description,
        image: data.image,
        isActive: data.isActive,
        categoryCode,
        businessId,
        createdBy: new Types.ObjectId(workspace.userId),
      },
    ],
    { session },
  );
  return String(created._id);
}
