import mongoose from "mongoose";

import { connectDatabase } from "../config/database.js";

async function auditCategoryIndexes() {
  try {
    await connectDatabase();

    const db = mongoose.connection.db;

    if (!db) {
      throw new Error("Database unavailable.");
    }

    const categories = db.collection("categories");

    /* -------------------------------------------------------------- */
    /* EXISTING INDEXES                                               */
    /* -------------------------------------------------------------- */

    const indexes = await categories.indexes();

    console.log("\nEXISTING CATEGORY INDEXES\n");

    console.table(
      indexes.map((index) => ({
        name: index.name,
        fields: JSON.stringify(index.key),
        unique: index.unique ?? index.name === "_id_",
      })),
    );

    /* -------------------------------------------------------------- */
    /* BUSINESS OWNERSHIP                                             */
    /* -------------------------------------------------------------- */

    const totalCategories = await categories.countDocuments();

    const invalidOwnership = await categories
      .aggregate([
        {
          $match: {
            $expr: {
              $ne: [{ $type: "$businessId" }, "objectId"],
            },
          },
        },
        {
          $count: "total",
        },
      ])
      .toArray();

    /* -------------------------------------------------------------- */
    /* ORPHAN BUSINESS REFERENCES                                     */
    /* -------------------------------------------------------------- */

    const orphanCategories = await categories
      .aggregate([
        {
          $lookup: {
            from: "businesses",
            localField: "businessId",
            foreignField: "_id",
            as: "business",
          },
        },
        {
          $match: {
            business: { $size: 0 },
          },
        },
        {
          $project: {
            name: 1,
            categoryCode: 1,
            businessId: 1,
          },
        },
      ])
      .toArray();

    /* -------------------------------------------------------------- */
    /* DUPLICATE CATEGORY NAMES                                       */
    /* -------------------------------------------------------------- */

    const duplicateNames = await categories
      .aggregate([
        {
          $group: {
            _id: {
              businessId: "$businessId",
              name: "$name",
            },
            count: { $sum: 1 },
          },
        },
        {
          $match: {
            count: { $gt: 1 },
          },
        },
      ])
      .toArray();

    /* -------------------------------------------------------------- */
    /* DUPLICATE CATEGORY CODES                                       */
    /* -------------------------------------------------------------- */

    const duplicateCodes = await categories
      .aggregate([
        {
          $group: {
            _id: {
              businessId: "$businessId",
              categoryCode: "$categoryCode",
            },
            count: { $sum: 1 },
          },
        },
        {
          $match: {
            count: { $gt: 1 },
          },
        },
      ])
      .toArray();

    /* -------------------------------------------------------------- */
    /* FINAL REPORT                                                   */
    /* -------------------------------------------------------------- */

    const invalidCount = invalidOwnership[0]?.total ?? 0;

    console.log("\nCATEGORY INDEX AUDIT\n");

    console.table({
      totalCategories,
      invalidOwnership: invalidCount,
      orphanCategories: orphanCategories.length,
      duplicateNames: duplicateNames.length,
      duplicateCodes: duplicateCodes.length,
    });

    if (orphanCategories.length) {
      console.log("\nORPHAN CATEGORIES");
      console.dir(orphanCategories, { depth: null });
    }

    if (duplicateNames.length) {
      console.log("\nDUPLICATE NAMES");
      console.dir(duplicateNames, { depth: null });
    }

    if (duplicateCodes.length) {
      console.log("\nDUPLICATE CODES");
      console.dir(duplicateCodes, { depth: null });
    }

    const passed =
      invalidCount === 0 &&
      orphanCategories.length === 0 &&
      duplicateNames.length === 0 &&
      duplicateCodes.length === 0;

    console.log(
      passed
        ? "\nAUDIT PASSED: Category data checks passed."
        : "\nAUDIT FAILED: Corrections required.",
    );

    if (!passed) {
      process.exitCode = 1;
    }
  } finally {
    await mongoose.disconnect();
  }
}

auditCategoryIndexes().catch((error) => {
  console.error("Category index audit failed:", error);
  process.exitCode = 1;
});
