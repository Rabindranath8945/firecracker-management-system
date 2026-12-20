import mongoose from "mongoose";

import { connectDatabase } from "../config/database.js";

async function auditOrphanSubCategory() {
  try {
    await connectDatabase();

    const db = mongoose.connection.db;

    if (!db) {
      throw new Error("Database unavailable.");
    }

    const subCategories = db.collection("subcategories");
    const categories = db.collection("categories");
    const products = db.collection("products");

    /* ---------------------------------------------------------------------- */
    /* FIND ORPHAN SUB CATEGORY                                               */
    /* ---------------------------------------------------------------------- */

    const matches = await subCategories
      .find({
        subCategoryCode: "SUBCAT-000004",
      })
      .toArray();

    if (matches.length !== 1) {
      throw new Error("Expected exactly one Hero Chain sub category.");
    }

    const subCategory = matches[0];

    console.log("\nORPHAN SUB CATEGORY\n");

    console.dir(subCategory, {
      depth: null,
    });

    /* ---------------------------------------------------------------------- */
    /* FIND ORIGINAL PARENT                                                   */
    /* ---------------------------------------------------------------------- */

    const originalParent = await categories.findOne({
      _id: subCategory.category,
    });

    console.log("\nORIGINAL PARENT CATEGORY\n");

    console.dir(originalParent, {
      depth: null,
    });

    /* ---------------------------------------------------------------------- */
    /* FIND RELATED PRODUCTS                                                  */
    /* ---------------------------------------------------------------------- */

    const relatedProducts = await products
      .find({
        subCategory: subCategory._id,
      })
      .project({
        name: 1,
        productCode: 1,
        category: 1,
        subCategory: 1,
        businessId: 1,
        createdBy: 1,
        isActive: 1,
      })
      .toArray();

    console.log("\nRELATED PRODUCTS\n");

    console.table(
      relatedProducts.map((product) => ({
        name: product.name,
        code: product.productCode,
        categoryId: String(product.category ?? ""),
        businessId: String(product.businessId ?? ""),
        isActive: product.isActive,
      })),
    );

    /* ---------------------------------------------------------------------- */
    /* AVAILABLE PARENT CATEGORIES                                            */
    /* ---------------------------------------------------------------------- */

    const availableCategories = await categories
      .find({})
      .project({
        name: 1,
        categoryCode: 1,
        businessId: 1,
        isActive: 1,
      })
      .sort({
        name: 1,
      })
      .toArray();

    console.log("\nAVAILABLE PARENT CATEGORIES\n");

    console.table(
      availableCategories.map((category) => ({
        id: String(category._id),
        name: category.name,
        code: category.categoryCode,
        businessId: String(category.businessId ?? ""),
        isActive: category.isActive,
      })),
    );

    /* ---------------------------------------------------------------------- */
    /* CREATOR INFORMATION                                                    */
    /* ---------------------------------------------------------------------- */

    const creator = subCategory.createdBy
      ? await db.collection("users").findOne(
          {
            _id: subCategory.createdBy,
          },
          {
            projection: {
              _id: 1,
              name: 1,
              owner: 1,
              currentBusiness: 1,
              role: 1,
            },
          },
        )
      : null;

    console.log("\nSUB CATEGORY CREATOR\n");

    console.dir(creator, {
      depth: null,
    });

    /* ---------------------------------------------------------------------- */
    /* SUMMARY                                                                */
    /* ---------------------------------------------------------------------- */

    console.log("\nINVESTIGATION SUMMARY\n");

    console.table({
      subCategory: subCategory.name,
      code: subCategory.subCategoryCode,
      originalParentFound: Boolean(originalParent),
      relatedProducts: relatedProducts.length,
      availableCategories: availableCategories.length,
      creatorFound: Boolean(creator),
    });

    console.log("\nREAD ONLY AUDIT: No database changes made.");
  } finally {
    await mongoose.disconnect();
  }
}

auditOrphanSubCategory().catch((error) => {
  console.error("Orphan audit failed:", error);
  process.exitCode = 1;
});
