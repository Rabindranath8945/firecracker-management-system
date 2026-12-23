import mongoose from "mongoose";

import { mkdir, writeFile } from "node:fs/promises";

import { connectDatabase } from "../config/database.js";

/* -------------------------------------------------------------------------- */
/* MIGRATION CONFIGURATION                                                    */
/* -------------------------------------------------------------------------- */

const BUSINESS_ID = "6a64e270d5255ec23faeec6c";

const BUSINESS_CODE = "MTS-C1LZ5H";

const CATEGORY_CODES = [
  "CAT001",
  "CAT002",
  "CAT003",
  "CAT004",
  "CAT005",
  "CAT007",
  "CAT008",
  "CAT009",
  "CAT010",
  "CAT011",
  "CAT-000006",
];

const APPLY = process.argv.includes("--apply");

/* -------------------------------------------------------------------------- */
/* MIGRATION                                                                  */
/* -------------------------------------------------------------------------- */

async function migrateCategoryBusiness() {
  try {
    await connectDatabase();

    const db = mongoose.connection.db;

    if (!db) {
      throw new Error("Database unavailable.");
    }

    const businessId = new mongoose.Types.ObjectId(BUSINESS_ID);

    const categoryCollection = db.collection("categories");

    /* ---------------------------------------------------------------------- */
    /* VERIFY BUSINESS                                                        */
    /* ---------------------------------------------------------------------- */

    const business = await db.collection("businesses").findOne({
      _id: businessId,

      businessId: BUSINESS_CODE,

      isActive: true,

      status: "ACTIVE",
    });

    if (!business) {
      throw new Error("Target business not found or inactive.");
    }

    /* ---------------------------------------------------------------------- */
    /* FIND EXACT CATEGORIES                                                  */
    /* ---------------------------------------------------------------------- */

    const categories = await categoryCollection
      .find({
        categoryCode: {
          $in: CATEGORY_CODES,
        },
      })
      .sort({ name: 1 })
      .toArray();

    const uniqueCodes = new Set(
      categories.map((category) => category.categoryCode),
    );

    if (
      categories.length !== CATEGORY_CODES.length ||
      uniqueCodes.size !== CATEGORY_CODES.length
    ) {
      throw new Error("Category count or codes do not match.");
    }

    /* ---------------------------------------------------------------------- */
    /* VERIFY EXISTING OWNERSHIP                                              */
    /* ---------------------------------------------------------------------- */

    for (const category of categories) {
      if (
        category.businessId != null &&
        String(category.businessId) !== BUSINESS_ID
      ) {
        throw new Error(
          `Category ${category.categoryCode} belongs to another business.`,
        );
      }
    }

    const pending = categories.filter(
      (category) => category.businessId == null,
    );

    /* ---------------------------------------------------------------------- */
    /* PREVIEW                                                                */
    /* ---------------------------------------------------------------------- */

    console.log("\nTARGET BUSINESS:", business.name);

    console.table(
      categories.map((category) => ({
        category: category.name,

        code: category.categoryCode,

        action: category.businessId == null ? "ASSIGN" : "ALREADY ASSIGNED",
      })),
    );

    console.log("\nPending migration:", pending.length);

    if (!APPLY) {
      console.log("\nPREVIEW ONLY. No records modified.");
      return;
    }

    if (pending.length === 0) {
      console.log("\nAll categories are already assigned.");
      return;
    }

    /* ---------------------------------------------------------------------- */
    /* BACKUP PREVIOUS OWNERSHIP                                              */
    /* ---------------------------------------------------------------------- */

    await mkdir("migration-backups", {
      recursive: true,
    });

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");

    const backupPath = `migration-backups/category-business-${timestamp}.json`;

    await writeFile(
      backupPath,
      JSON.stringify(
        pending.map((category) => ({
          _id: String(category._id),

          name: category.name,

          categoryCode: category.categoryCode,

          hadBusinessId: Object.prototype.hasOwnProperty.call(
            category,
            "businessId",
          ),

          previousBusinessId: category.businessId ?? null,
        })),
        null,
        2,
      ),
      {
        flag: "wx",
      },
    );

    console.log("Ownership backup saved:", backupPath);

    /* ---------------------------------------------------------------------- */
    /* ATOMIC MIGRATION                                                       */
    /* ---------------------------------------------------------------------- */

    const session = await mongoose.startSession();

    try {
      await session.withTransaction(async () => {
        for (const category of pending) {
          const result = await categoryCollection.updateOne(
            {
              _id: category._id,

              categoryCode: category.categoryCode,

              businessId: null,
            },
            {
              $set: {
                businessId,
              },
            },
            {
              session,
            },
          );

          if (result.modifiedCount !== 1) {
            throw new Error(`Migration conflict: ${category.categoryCode}`);
          }
        }
      });
    } finally {
      await session.endSession();
    }

    /* ---------------------------------------------------------------------- */
    /* VERIFY RESULT                                                          */
    /* ---------------------------------------------------------------------- */

    const assignedCount = await categoryCollection.countDocuments({
      categoryCode: {
        $in: CATEGORY_CODES,
      },

      businessId,
    });

    console.log("\nMigration completed.");

    console.table({
      expectedCategories: CATEGORY_CODES.length,

      assignedCategories: assignedCount,
    });

    if (assignedCount !== CATEGORY_CODES.length) {
      throw new Error("Migration verification failed.");
    }
  } finally {
    await mongoose.disconnect();
  }
}

migrateCategoryBusiness().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "Category migration failed.",
  );

  process.exitCode = 1;
});
