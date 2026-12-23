import mongoose, { Types } from "mongoose";

import { mkdir, writeFile } from "node:fs/promises";

import { join } from "node:path";

import { connectDatabase } from "../config/database.js";

/* -------------------------------------------------------------------------- */
/* CONFIGURATION                                                              */
/* -------------------------------------------------------------------------- */

const APPLY = process.argv.includes("--apply");

/* -------------------------------------------------------------------------- */
/* INDEX TYPES                                                                */
/* -------------------------------------------------------------------------- */

interface SubCategoryIndexDefinition {
  name: string;
  key: Record<string, 1 | -1>;
  unique: boolean;
}

/* -------------------------------------------------------------------------- */
/* BUSINESS SPECIFIC INDEXES                                                  */
/* -------------------------------------------------------------------------- */

const INDEXES: SubCategoryIndexDefinition[] = [
  {
    name: "businessId_1_subCategoryCode_1",

    key: {
      businessId: 1,
      subCategoryCode: 1,
    },

    unique: true,
  },
  {
    name: "businessId_1_category_1_name_1",

    key: {
      businessId: 1,
      category: 1,
      name: 1,
    },

    unique: true,
  },
  {
    name: "businessId_1_category_1_isActive_1_name_1",

    key: {
      businessId: 1,
      category: 1,
      isActive: 1,
      name: 1,
    },

    unique: false,
  },
];

/* -------------------------------------------------------------------------- */
/* MIGRATION                                                                  */
/* -------------------------------------------------------------------------- */

async function migrateSubCategoryIndexes(): Promise<void> {
  try {
    await connectDatabase();

    const db = mongoose.connection.db;

    if (!db) {
      throw new Error("Database unavailable.");
    }

    const subCategories = db.collection("subcategories");

    const categories = db.collection("categories");

    const businesses = db.collection("businesses");

    /* ---------------------------------------------------------------------- */
    /* VERIFY OWNERSHIP                                                       */
    /* ---------------------------------------------------------------------- */

    const records = await subCategories.find({}).toArray();

    if (records.length === 0) {
      throw new Error("No sub categories found. Migration aborted.");
    }

    for (const record of records) {
      if (!(record.businessId instanceof Types.ObjectId)) {
        throw new Error(`Invalid business ownership: ${record.name}`);
      }

      if (!(record.category instanceof Types.ObjectId)) {
        throw new Error(`Invalid parent category: ${record.name}`);
      }

      const business = await businesses.findOne({
        _id: record.businessId,
      });

      if (!business) {
        throw new Error(`Business not found: ${record.name}`);
      }

      const parentCategory = await categories.findOne({
        _id: record.category,
        businessId: record.businessId,
      });

      if (!parentCategory) {
        throw new Error(`Parent ownership conflict: ${record.name}`);
      }
    }

    /* ---------------------------------------------------------------------- */
    /* CHECK DUPLICATE BUSINESS CODES                                         */
    /* ---------------------------------------------------------------------- */

    const duplicateCodes = await subCategories
      .aggregate([
        {
          $group: {
            _id: {
              businessId: "$businessId",
              subCategoryCode: "$subCategoryCode",
            },

            count: {
              $sum: 1,
            },
          },
        },
        {
          $match: {
            count: {
              $gt: 1,
            },
          },
        },
      ])
      .toArray();

    /* ---------------------------------------------------------------------- */
    /* CHECK DUPLICATE BUSINESS NAMES                                         */
    /* ---------------------------------------------------------------------- */

    const duplicateNames = await subCategories
      .aggregate([
        {
          $group: {
            _id: {
              businessId: "$businessId",
              category: "$category",
              name: "$name",
            },

            count: {
              $sum: 1,
            },
          },
        },
        {
          $match: {
            count: {
              $gt: 1,
            },
          },
        },
      ])
      .toArray();

    console.log("\nPRE-MIGRATION AUDIT\n");

    console.table({
      totalSubCategories: records.length,

      verifiedOwnership: records.length,

      duplicateCodes: duplicateCodes.length,

      duplicateNames: duplicateNames.length,
    });

    if (duplicateCodes.length > 0 || duplicateNames.length > 0) {
      console.dir(
        {
          duplicateCodes,
          duplicateNames,
        },
        {
          depth: null,
        },
      );

      throw new Error("Duplicate records detected. Migration aborted.");
    }

    /* ---------------------------------------------------------------------- */
    /* EXISTING INDEXES                                                       */
    /* ---------------------------------------------------------------------- */

    const existingIndexes = await subCategories.indexes();

    console.log("\nEXISTING INDEXES\n");

    console.table(
      existingIndexes.map((index) => ({
        name: index.name,

        fields: JSON.stringify(index.key),

        unique: index.unique ?? index.name === "_id_",
      })),
    );

    /* ---------------------------------------------------------------------- */
    /* PREPARE INDEX PLAN                                                     */
    /* ---------------------------------------------------------------------- */

    const indexPlan = INDEXES.map((index) => {
      const existing = existingIndexes.find((item) => item.name === index.name);

      if (
        existing &&
        (JSON.stringify(existing.key) !== JSON.stringify(index.key) ||
          Boolean(existing.unique) !== index.unique ||
          existing.sparse === true ||
          existing.partialFilterExpression != null)
      ) {
        throw new Error(`Conflicting index definition: ${index.name}`);
      }

      return {
        ...index,

        action: existing ? "ALREADY_EXISTS" : "CREATE",
      };
    });

    console.log("\nINDEX MIGRATION PLAN\n");

    console.table(
      indexPlan.map((index) => ({
        name: index.name,

        unique: index.unique,

        action: index.action,
      })),
    );

    if (!APPLY) {
      console.log("\nPREVIEW MODE: No database changes made.");

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* BACKUP EXISTING INDEX DEFINITIONS                                      */
    /* ---------------------------------------------------------------------- */

    const backupDirectory = join(process.cwd(), "migration-backups");

    await mkdir(backupDirectory, {
      recursive: true,
    });

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");

    const backupPath = join(
      backupDirectory,
      `sub-category-indexes-${timestamp}.json`,
    );

    await writeFile(
      backupPath,
      JSON.stringify(
        {
          createdAt: new Date(),

          collection: "subcategories",

          totalRecords: records.length,

          indexes: existingIndexes,
        },
        null,
        2,
      ),
      {
        encoding: "utf8",
        flag: "wx",
      },
    );

    console.log("\nBackup saved:", backupPath);

    /* ---------------------------------------------------------------------- */
    /* CREATE BUSINESS INDEXES                                                */
    /* ---------------------------------------------------------------------- */

    for (const index of indexPlan) {
      if (index.action === "ALREADY_EXISTS") {
        continue;
      }

      await subCategories.createIndex(index.key, {
        name: index.name,
        unique: index.unique,
      });

      console.log("Index created:", index.name);
    }

    /* ---------------------------------------------------------------------- */
    /* VERIFY FINAL INDEXES                                                   */
    /* ---------------------------------------------------------------------- */

    const finalIndexes = await subCategories.indexes();

    for (const expected of INDEXES) {
      const actual = finalIndexes.find((index) => index.name === expected.name);

      if (
        !actual ||
        JSON.stringify(actual.key) !== JSON.stringify(expected.key) ||
        Boolean(actual.unique) !== expected.unique ||
        actual.sparse === true ||
        actual.partialFilterExpression != null
      ) {
        throw new Error(`Index verification failed: ${expected.name}`);
      }
    }

    /* ---------------------------------------------------------------------- */
    /* VERIFY EXISTING INDEXES PRESERVED                                      */
    /* ---------------------------------------------------------------------- */

    for (const previous of existingIndexes) {
      const preserved = finalIndexes.some(
        (index) => index.name === previous.name,
      );

      if (!preserved) {
        throw new Error(`Existing index missing: ${previous.name}`);
      }
    }

    /* ---------------------------------------------------------------------- */
    /* VERIFY RECORD COUNT                                                    */
    /* ---------------------------------------------------------------------- */

    const finalRecordCount = await subCategories.countDocuments();

    if (finalRecordCount !== records.length) {
      throw new Error("Sub category record count changed.");
    }

    console.log("\nFINAL SUB CATEGORY INDEXES\n");

    console.table(
      finalIndexes.map((index) => ({
        name: index.name,

        fields: JSON.stringify(index.key),

        unique: index.unique ?? index.name === "_id_",
      })),
    );

    console.log("\nSUB CATEGORY INDEX MIGRATION COMPLETED\n");

    console.table({
      totalRecords: finalRecordCount,

      previousIndexes: existingIndexes.length,

      finalIndexes: finalIndexes.length,

      businessIndexesVerified: INDEXES.length,

      removedIndexes: 0,
    });
  } finally {
    await mongoose.disconnect();
  }
}

migrateSubCategoryIndexes().catch((error: unknown) => {
  console.error("\nINDEX MIGRATION FAILED:", error);

  process.exitCode = 1;
});
