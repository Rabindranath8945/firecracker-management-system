import mongoose from "mongoose";

import { mkdir, writeFile } from "node:fs/promises";

import { join } from "node:path";

import { connectDatabase } from "../config/database.js";

const APPLY = process.argv.includes("--apply");

/* -------------------------------------------------------------------------- */
/* MIGRATE CATEGORY INDEXES                                                   */
/* -------------------------------------------------------------------------- */

async function migrateCategoryIndexes() {
  try {
    await connectDatabase();

    const db = mongoose.connection.db;

    if (!db) {
      throw new Error("Database unavailable.");
    }

    const categories = db.collection("categories");

    /* ---------------------------------------------------------------------- */
    /* VERIFY OWNERSHIP                                                       */
    /* ---------------------------------------------------------------------- */

    const invalidCategories = await categories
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
            $or: [
              {
                $expr: {
                  $ne: [{ $type: "$businessId" }, "objectId"],
                },
              },
              {
                business: { $size: 0 },
              },
            ],
          },
        },
        {
          $count: "total",
        },
      ])
      .toArray();

    if ((invalidCategories[0]?.total ?? 0) > 0) {
      throw new Error(
        "Invalid category ownership detected. Migration aborted.",
      );
    }

    /* ---------------------------------------------------------------------- */
    /* VERIFY DUPLICATES                                                      */
    /* ---------------------------------------------------------------------- */

    for (const field of ["name", "categoryCode"]) {
      const duplicates = await categories
        .aggregate([
          {
            $group: {
              _id: {
                businessId: "$businessId",
                value: `$${field}`,
              },
              count: { $sum: 1 },
            },
          },
          {
            $match: {
              count: { $gt: 1 },
            },
          },
          {
            $limit: 1,
          },
        ])
        .toArray();

      if (duplicates.length > 0) {
        throw new Error(`Duplicate ${field} detected. Migration aborted.`);
      }
    }

    /* ---------------------------------------------------------------------- */
    /* EXISTING INDEXES                                                       */
    /* ---------------------------------------------------------------------- */

    const existingIndexes = await categories.indexes();

    console.log("\nEXISTING INDEXES\n");

    console.table(
      existingIndexes.map((index) => ({
        name: index.name,
        fields: JSON.stringify(index.key),
        unique: index.unique ?? index.name === "_id_",
      })),
    );

    /* ---------------------------------------------------------------------- */
    /* MIGRATION PLAN                                                        */
    /* ---------------------------------------------------------------------- */

    console.log("\nPLANNED INDEXES\n");

    console.table([
      {
        name: "businessId_1_name_1",
        unique: true,
      },
      {
        name: "businessId_1_categoryCode_1",
        unique: true,
      },
      {
        name: "businessId_1_isActive_1_name_1",
        unique: false,
      },
    ]);

    if (!APPLY) {
      console.log("\nPREVIEW MODE: No database changes made.");

      console.log("Run with --apply to create indexes.");

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* BACKUP                                                                */
    /* ---------------------------------------------------------------------- */

    const records = await categories.find({}).toArray();

    const backupDirectory = join(process.cwd(), "migration-backups");

    await mkdir(backupDirectory, {
      recursive: true,
    });

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");

    const backupPath = join(
      backupDirectory,
      `category-indexes-${timestamp}.json`,
    );

    await writeFile(
      backupPath,
      JSON.stringify(
        {
          createdAt: new Date(),
          totalCategories: records.length,
          indexes: existingIndexes,
          categories: records,
        },
        null,
        2,
      ),
      "utf8",
    );

    console.log("\nBackup saved:", backupPath);

    /* ---------------------------------------------------------------------- */
    /* CREATE BUSINESS NAME INDEX                                             */
    /* ---------------------------------------------------------------------- */

    await categories.createIndex(
      {
        businessId: 1,
        name: 1,
      },
      {
        name: "businessId_1_name_1",
        unique: true,
      },
    );

    /* ---------------------------------------------------------------------- */
    /* CREATE BUSINESS CODE INDEX                                             */
    /* ---------------------------------------------------------------------- */

    await categories.createIndex(
      {
        businessId: 1,
        categoryCode: 1,
      },
      {
        name: "businessId_1_categoryCode_1",
        unique: true,
      },
    );

    /* ---------------------------------------------------------------------- */
    /* CREATE BUSINESS SEARCH INDEX                                           */
    /* ---------------------------------------------------------------------- */

    await categories.createIndex(
      {
        businessId: 1,
        isActive: 1,
        name: 1,
      },
      {
        name: "businessId_1_isActive_1_name_1",
      },
    );

    /* ---------------------------------------------------------------------- */
    /* FINAL VERIFICATION                                                     */
    /* ---------------------------------------------------------------------- */

    const finalIndexes = await categories.indexes();

    console.log("\nFINAL CATEGORY INDEXES\n");

    console.table(
      finalIndexes.map((index) => ({
        name: index.name,
        fields: JSON.stringify(index.key),
        unique: index.unique ?? index.name === "_id_",
      })),
    );

    console.log("\nTotal categories:", await categories.countDocuments());

    console.log("\nSUCCESS: Business-specific indexes created.");

    console.log("Existing global indexes have been preserved.");
  } finally {
    await mongoose.disconnect();
  }
}

migrateCategoryIndexes().catch((error) => {
  console.error("Category index migration failed:", error);

  process.exitCode = 1;
});
