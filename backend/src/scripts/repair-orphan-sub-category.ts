import mongoose, { Types } from "mongoose";

import { mkdir, writeFile } from "node:fs/promises";

import { join } from "node:path";

import { connectDatabase } from "../config/database.js";

/* -------------------------------------------------------------------------- */
/* MIGRATION CONFIGURATION                                                    */
/* -------------------------------------------------------------------------- */

const APPLY = process.argv.includes("--apply");

const BUSINESS_ID = new Types.ObjectId("6a64e270d5255ec23faeec6c");

const OLD_CATEGORY_ID = new Types.ObjectId("6a6b73a0687c9127f3d0e98b");

const NEW_CATEGORY_ID = new Types.ObjectId("6a75c31553f685d9ccdea341");

const SUB_CATEGORY_ID = new Types.ObjectId("6a6b73b5687c9127f3d0e98c");

const SUB_CATEGORY_CODE = "SUBCAT-000004";

const PRODUCT_CODE = "PRD-000009";

/* -------------------------------------------------------------------------- */
/* OWNERSHIP VALIDATION                                                       */
/* -------------------------------------------------------------------------- */

function verifyOwnership(businessId: unknown, recordName: string) {
  if (businessId == null) {
    return;
  }

  if (
    !(businessId instanceof Types.ObjectId) ||
    !businessId.equals(BUSINESS_ID)
  ) {
    throw new Error(`${recordName} has conflicting business ownership.`);
  }
}

/* -------------------------------------------------------------------------- */
/* REPAIR MIGRATION                                                           */
/* -------------------------------------------------------------------------- */

async function repairOrphanSubCategory() {
  try {
    await connectDatabase();

    const db = mongoose.connection.db;

    if (!db) {
      throw new Error("Database unavailable.");
    }

    const businesses = db.collection("businesses");
    const categories = db.collection("categories");
    const subCategories = db.collection("subcategories");
    const products = db.collection("products");

    /* ---------------------------------------------------------------------- */
    /* VERIFY TARGET BUSINESS                                                 */
    /* ---------------------------------------------------------------------- */

    const business = await businesses.findOne({
      _id: BUSINESS_ID,
      name: "Mahendra Tech Solutions",
      isActive: true,
      status: "ACTIVE",
    });

    if (!business) {
      throw new Error("Target business not found or inactive.");
    }

    /* ---------------------------------------------------------------------- */
    /* VERIFY TARGET CATEGORY                                                 */
    /* ---------------------------------------------------------------------- */

    const targetCategory = await categories.findOne({
      _id: NEW_CATEGORY_ID,
      categoryCode: "CAT009",
      name: "Chain",
      businessId: BUSINESS_ID,
      isActive: true,
    });

    if (!targetCategory) {
      throw new Error("Target Chain category verification failed.");
    }

    /* ---------------------------------------------------------------------- */
    /* VERIFY ORIGINAL CATEGORY                                               */
    /* ---------------------------------------------------------------------- */

    const originalCategory = await categories.findOne({
      _id: OLD_CATEGORY_ID,
    });

    if (originalCategory) {
      throw new Error("Original category exists. Repair aborted.");
    }

    /* ---------------------------------------------------------------------- */
    /* VERIFY SUB CATEGORY                                                    */
    /* ---------------------------------------------------------------------- */

    const subCategory = await subCategories.findOne({
      _id: SUB_CATEGORY_ID,
      subCategoryCode: SUB_CATEGORY_CODE,
      name: "Hero Chain",
      isActive: true,
    });

    if (!subCategory) {
      throw new Error("Hero Chain verification failed.");
    }

    verifyOwnership(subCategory.businessId, "Hero Chain");

    /* ---------------------------------------------------------------------- */
    /* VERIFY RELATED PRODUCT                                                 */
    /* ---------------------------------------------------------------------- */

    const relatedProducts = await products
      .find({
        subCategory: SUB_CATEGORY_ID,
      })
      .toArray();

    if (relatedProducts.length !== 1) {
      throw new Error("Expected exactly one related product.");
    }

    const product = relatedProducts[0];

    if (
      product.productCode !== PRODUCT_CODE ||
      product.name !== "TI Chain" ||
      product.isActive !== false
    ) {
      throw new Error("TI Chain verification failed.");
    }

    verifyOwnership(product.businessId, "TI Chain");

    /* ---------------------------------------------------------------------- */
    /* CHECK WHETHER ALREADY REPAIRED                                         */
    /* ---------------------------------------------------------------------- */

    const alreadyRepaired =
      String(subCategory.category) === String(NEW_CATEGORY_ID) &&
      String(product.category) === String(NEW_CATEGORY_ID) &&
      String(subCategory.businessId) === String(BUSINESS_ID) &&
      String(product.businessId) === String(BUSINESS_ID);

    if (alreadyRepaired) {
      console.log("\nALREADY REPAIRED: No changes required.");

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* VERIFY ORIGINAL REFERENCES                                             */
    /* ---------------------------------------------------------------------- */

    if (
      String(subCategory.category) !== String(OLD_CATEGORY_ID) ||
      String(product.category) !== String(OLD_CATEGORY_ID)
    ) {
      throw new Error("Unexpected category references. Repair aborted.");
    }

    /* ---------------------------------------------------------------------- */
    /* CHECK DUPLICATE SUB CATEGORY                                            */
    /* ---------------------------------------------------------------------- */

    const duplicate = await subCategories.findOne({
      _id: { $ne: SUB_CATEGORY_ID },
      category: NEW_CATEGORY_ID,
      name: subCategory.name,
    });

    if (duplicate) {
      throw new Error("Hero Chain already exists under Chain.");
    }

    /* ---------------------------------------------------------------------- */
    /* DISPLAY MIGRATION PLAN                                                 */
    /* ---------------------------------------------------------------------- */

    console.log("\nORPHAN REPAIR PLAN\n");

    console.table([
      {
        entity: "SUB_CATEGORY",
        name: subCategory.name,
        code: subCategory.subCategoryCode,
        newCategory: targetCategory.name,
        business: business.name,
        isActive: subCategory.isActive,
      },
      {
        entity: "PRODUCT",
        name: product.name,
        code: product.productCode,
        newCategory: targetCategory.name,
        business: business.name,
        isActive: product.isActive,
      },
    ]);

    if (!APPLY) {
      console.log("\nPREVIEW MODE: No database changes made.");

      console.log("Run with --apply to repair both records.");

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* BACKUP ORIGINAL RECORDS                                                */
    /* ---------------------------------------------------------------------- */

    const backupDirectory = join(process.cwd(), "migration-backups");

    await mkdir(backupDirectory, {
      recursive: true,
    });

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");

    const backupPath = join(
      backupDirectory,
      `orphan-sub-category-repair-${timestamp}.json`,
    );

    await writeFile(
      backupPath,
      JSON.stringify(
        {
          createdAt: new Date(),

          business,

          targetCategory,

          originalSubCategory: subCategory,

          originalProduct: product,
        },
        null,
        2,
      ),
      "utf8",
    );

    console.log("\nBackup saved:", backupPath);

    /* ---------------------------------------------------------------------- */
    /* TRANSACTION                                                            */
    /* ---------------------------------------------------------------------- */

    const session = await mongoose.startSession();

    try {
      await session.withTransaction(
        async () => {
          const now = new Date();

          /* -------------------------------------------------------------- */
          /* REVERIFY TARGET CATEGORY                                       */
          /* -------------------------------------------------------------- */

          const verifiedCategory = await categories.findOne(
            {
              _id: NEW_CATEGORY_ID,
              categoryCode: "CAT009",
              name: "Chain",
              businessId: BUSINESS_ID,
              isActive: true,
            },
            { session },
          );

          if (!verifiedCategory) {
            throw new Error("Target category changed.");
          }

          /* -------------------------------------------------------------- */
          /* REPAIR SUB CATEGORY                                            */
          /* -------------------------------------------------------------- */

          const subCategoryResult = await subCategories.updateOne(
            {
              _id: SUB_CATEGORY_ID,

              subCategoryCode: SUB_CATEGORY_CODE,

              name: "Hero Chain",

              category: OLD_CATEGORY_ID,

              isActive: true,

              updatedAt: subCategory.updatedAt,

              $or: [{ businessId: null }, { businessId: BUSINESS_ID }],
            },
            {
              $set: {
                category: NEW_CATEGORY_ID,
                businessId: BUSINESS_ID,
                updatedAt: now,
              },
            },
            { session },
          );

          if (
            subCategoryResult.matchedCount !== 1 ||
            subCategoryResult.modifiedCount !== 1
          ) {
            throw new Error("Sub category repair conflict.");
          }

          /* -------------------------------------------------------------- */
          /* REPAIR PRODUCT                                                 */
          /* -------------------------------------------------------------- */

          const productResult = await products.updateOne(
            {
              _id: product._id,

              productCode: PRODUCT_CODE,

              name: "TI Chain",

              category: OLD_CATEGORY_ID,

              subCategory: SUB_CATEGORY_ID,

              isActive: false,

              updatedAt: product.updatedAt,

              $or: [{ businessId: null }, { businessId: BUSINESS_ID }],
            },
            {
              $set: {
                category: NEW_CATEGORY_ID,
                businessId: BUSINESS_ID,
                updatedAt: now,
              },
            },
            { session },
          );

          if (
            productResult.matchedCount !== 1 ||
            productResult.modifiedCount !== 1
          ) {
            throw new Error("Product repair conflict.");
          }

          /* -------------------------------------------------------------- */
          /* VERIFY REPAIRED SUB CATEGORY                                   */
          /* -------------------------------------------------------------- */

          const repairedSubCategory = await subCategories.findOne(
            {
              _id: SUB_CATEGORY_ID,
              category: NEW_CATEGORY_ID,
              businessId: BUSINESS_ID,
              isActive: true,
            },
            { session },
          );

          /* -------------------------------------------------------------- */
          /* VERIFY REPAIRED PRODUCT                                        */
          /* -------------------------------------------------------------- */

          const repairedProduct = await products.findOne(
            {
              _id: product._id,
              category: NEW_CATEGORY_ID,
              subCategory: SUB_CATEGORY_ID,
              businessId: BUSINESS_ID,
              isActive: false,
            },
            { session },
          );

          if (!repairedSubCategory || !repairedProduct) {
            throw new Error("Final verification failed.");
          }
        },
        {
          readConcern: { level: "snapshot" },
          writeConcern: { w: "majority" },
        },
      );
    } finally {
      await session.endSession();
    }

    /* ---------------------------------------------------------------------- */
    /* FINAL REPORT                                                           */
    /* ---------------------------------------------------------------------- */

    console.log("\nREPAIR COMPLETED SUCCESSFULLY\n");

    console.table({
      repairedSubCategories: 1,
      repairedProducts: 1,
      deletedRecords: 0,
      productReactivated: false,
      targetCategory: targetCategory.name,
      business: business.name,
    });

    console.log("\nBoth records repaired in a single transaction.");
  } finally {
    await mongoose.disconnect();
  }
}

repairOrphanSubCategory().catch((error) => {
  console.error("\nREPAIR FAILED:", error);

  process.exitCode = 1;
});
