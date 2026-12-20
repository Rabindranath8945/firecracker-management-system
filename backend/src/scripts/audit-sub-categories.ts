import mongoose from "mongoose";

import { connectDatabase } from "../config/database.js";

async function auditSubCategories() {
  try {
    await connectDatabase();

    const db = mongoose.connection.db;

    if (!db) {
      throw new Error("Database unavailable.");
    }

    const subCategories = db.collection("subcategories");

    /* ---------------------------------------------------------------------- */
    /* AUDIT PARENT CATEGORY AND BUSINESS                                     */
    /* ---------------------------------------------------------------------- */

    const records = await subCategories
      .aggregate([
        {
          $lookup: {
            from: "categories",
            localField: "category",
            foreignField: "_id",
            as: "parentCategory",
          },
        },
        {
          $unwind: {
            path: "$parentCategory",
            preserveNullAndEmptyArrays: true,
          },
        },
        {
          $lookup: {
            from: "businesses",
            localField: "parentCategory.businessId",
            foreignField: "_id",
            as: "parentBusiness",
          },
        },
        {
          $unwind: {
            path: "$parentBusiness",
            preserveNullAndEmptyArrays: true,
          },
        },
        {
          $project: {
            name: 1,
            subCategoryCode: 1,
            businessId: 1,

            parentCategoryId: "$parentCategory._id",

            parentCategoryName: "$parentCategory.name",

            expectedBusinessId: "$parentCategory.businessId",

            businessName: "$parentBusiness.name",

            verifiedBusinessId: "$parentBusiness._id",

            createdBy: 1,
          },
        },
        {
          $sort: {
            name: 1,
          },
        },
      ])
      .toArray();

    /* ---------------------------------------------------------------------- */
    /* VERIFY OWNERSHIP                                                       */
    /* ---------------------------------------------------------------------- */

    const results = records.map((record) => {
      let status: string;

      if (!record.parentCategoryId) {
        status = "ORPHAN_CATEGORY";
      } else if (
        !(record.expectedBusinessId instanceof mongoose.Types.ObjectId) ||
        !record.verifiedBusinessId
      ) {
        status = "INVALID_PARENT_BUSINESS";
      } else if (record.businessId == null) {
        status = "PENDING";
      } else if (!(record.businessId instanceof mongoose.Types.ObjectId)) {
        status = "INVALID_OWNERSHIP";
      } else if (
        String(record.businessId) !== String(record.expectedBusinessId)
      ) {
        status = "BUSINESS_CONFLICT";
      } else {
        status = "ASSIGNED";
      }

      return {
        subCategory: record.name,

        code: record.subCategoryCode,

        parentCategory: record.parentCategoryName ?? "NOT FOUND",

        business: record.businessName ?? "UNRESOLVED",

        status,
      };
    });

    /* ---------------------------------------------------------------------- */
    /* AUDIT REPORT                                                           */
    /* ---------------------------------------------------------------------- */

    console.log("\nSUB CATEGORY OWNERSHIP AUDIT\n");

    console.table(results);

    /* ---------------------------------------------------------------------- */
    /* SUMMARY                                                                */
    /* ---------------------------------------------------------------------- */

    const summary = {
      totalSubCategories: results.length,

      assigned: results.filter((item) => item.status === "ASSIGNED").length,

      pending: results.filter((item) => item.status === "PENDING").length,

      orphanCategories: results.filter(
        (item) => item.status === "ORPHAN_CATEGORY",
      ).length,

      invalidParentBusiness: results.filter(
        (item) => item.status === "INVALID_PARENT_BUSINESS",
      ).length,

      invalidOwnership: results.filter(
        (item) => item.status === "INVALID_OWNERSHIP",
      ).length,

      businessConflicts: results.filter(
        (item) => item.status === "BUSINESS_CONFLICT",
      ).length,
    };

    console.log("\nAUDIT SUMMARY\n");

    console.table(summary);

    /* ---------------------------------------------------------------------- */
    /* MIGRATION READINESS                                                    */
    /* ---------------------------------------------------------------------- */

    const ready =
      summary.orphanCategories === 0 &&
      summary.invalidParentBusiness === 0 &&
      summary.invalidOwnership === 0 &&
      summary.businessConflicts === 0;

    console.log(
      ready
        ? "\nAUDIT PASSED: Parent ownership checks passed."
        : "\nAUDIT FAILED: Manual corrections required.",
    );

    if (!ready) {
      process.exitCode = 1;
    }

    /* ---------------------------------------------------------------------- */
    /* EXISTING INDEXES                                                       */
    /* ---------------------------------------------------------------------- */

    const indexes = await subCategories.indexes();

    console.log("\nEXISTING SUB CATEGORY INDEXES\n");

    console.table(
      indexes.map((index) => ({
        name: index.name,

        fields: JSON.stringify(index.key),

        unique: index.unique ?? index.name === "_id_",
      })),
    );
  } finally {
    await mongoose.disconnect();
  }
}

auditSubCategories().catch((error) => {
  console.error("Sub category audit failed:", error);

  process.exitCode = 1;
});
