import mongoose, { Types } from "mongoose";

import { mkdir, writeFile } from "node:fs/promises";

import { join } from "node:path";

import { connectDatabase } from "../config/database.js";

/* -------------------------------------------------------------------------- */
/* CONFIGURATION                                                              */
/* -------------------------------------------------------------------------- */

const APPLY = process.argv.includes("--apply");

const BUSINESS_ID = new Types.ObjectId(
  "6a64e270d5255ec23faeec6c",
);

const BUSINESS_NAME = "Mahendra Tech Solutions";

const EXPECTED_RECORDS = [
  { code: "SUB001", parentCode: "CAT005" },
  { code: "SUBCAT-000002", parentCode: "CAT002" },
  { code: "SUB006", parentCode: "CAT003" },
  { code: "SUBCAT-000004", parentCode: "CAT009" },
  { code: "SUB008", parentCode: "CAT008" },
  { code: "SUBCAT-000005", parentCode: "CAT-000006" },
  { code: "SUBCAT-000003", parentCode: "CAT002" },
  { code: "SUB009", parentCode: "CAT009" },
  { code: "SUB007", parentCode: "CAT007" },
  { code: "SUB011", parentCode: "CAT-000006" },
  { code: "SUB010", parentCode: "CAT004" },
] as const;

/* -------------------------------------------------------------------------- */
/* TYPES                                                                      */
/* -------------------------------------------------------------------------- */

interface BusinessRecord {
  _id: Types.ObjectId;
  name: string;
  owner: Types.ObjectId;
  isActive: boolean;
  status: string;
}

interface CategoryRecord {
  _id: Types.ObjectId;
  name: string;
  categoryCode: string;
  businessId?: Types.ObjectId | null;
  isActive: boolean;
}

interface SubCategoryRecord {
  _id: Types.ObjectId;
  name: string;
  subCategoryCode: string;
  category: Types.ObjectId;
  businessId?: Types.ObjectId | null;
  createdBy: Types.ObjectId;
  updatedBy?: Types.ObjectId | null;
  description?: string;
  image?: string;
  isActive: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

interface UserRecord {
  _id: Types.ObjectId;
  owner?: Types.ObjectId | null;
}

type MigrationAction =
  | "ASSIGN"
  | "ALREADY_ASSIGNED";

interface SubCategoryMigrationItem {
  record: SubCategoryRecord;
  parentCategory: CategoryRecord;
  action: MigrationAction;
}

/* -------------------------------------------------------------------------- */
/* MIGRATION                                                                  */
/* -------------------------------------------------------------------------- */

async function migrateSubCategoryBusiness(): Promise<void> {
  try {
    await connectDatabase();

    const db = mongoose.connection.db;

    if (!db) {
      throw new Error("Database unavailable.");
    }

    const businesses =
      db.collection<BusinessRecord>("businesses");

    const categories =
      db.collection<CategoryRecord>("categories");

    const subCategories =
      db.collection<SubCategoryRecord>("subcategories");

    const users =
      db.collection<UserRecord>("users");

    /* ---------------------------------------------------------------------- */
    /* VERIFY TARGET BUSINESS                                                 */
    /* ---------------------------------------------------------------------- */

    const business = await businesses.findOne({
      _id: BUSINESS_ID,
      name: BUSINESS_NAME,
      isActive: true,
      status: "ACTIVE",
    });

    if (!business) {
      throw new Error(
        "Target business not found or inactive.",
      );
    }

    if (!(business.owner instanceof Types.ObjectId)) {
      throw new Error("Invalid business owner.");
    }

    /* ---------------------------------------------------------------------- */
    /* LOAD EXPECTED RECORDS                                                  */
    /* ---------------------------------------------------------------------- */

    const expectedCodes = EXPECTED_RECORDS.map(
      (item) => item.code,
    );

    const records = await subCategories
      .find({
        subCategoryCode: {
          $in: expectedCodes,
        },
      })
      .toArray();

    if (records.length !== EXPECTED_RECORDS.length) {
      throw new Error(
        "Unexpected sub category count. Migration aborted.",
      );
    }

    /* ---------------------------------------------------------------------- */
    /* PREPARE MIGRATION PLAN                                                 */
    /* ---------------------------------------------------------------------- */

    const migrationPlan: SubCategoryMigrationItem[] = [];

    for (const expected of EXPECTED_RECORDS) {
      const matches = records.filter(
        (record) =>
          record.subCategoryCode === expected.code,
      );

      if (matches.length !== 1) {
        throw new Error(
          `Missing or duplicate code: ${expected.code}`,
        );
      }

      const record = matches[0];

      if (!record) {
        throw new Error(
          `Record not found: ${expected.code}`,
        );
      }

      /* ------------------------------------------------------------------ */
      /* VERIFY PARENT CATEGORY                                             */
      /* ------------------------------------------------------------------ */

      if (!(record.category instanceof Types.ObjectId)) {
        throw new Error(
          `Invalid parent category: ${record.name}`,
        );
      }

      const parentCategory = await categories.findOne({
        _id: record.category,
        categoryCode: expected.parentCode,
        businessId: BUSINESS_ID,
      });

      if (!parentCategory) {
        throw new Error(
          `Parent verification failed: ${record.name}`,
        );
      }

      /* ------------------------------------------------------------------ */
      /* VERIFY EXISTING BUSINESS OWNERSHIP                                 */
      /* ------------------------------------------------------------------ */

      if (
        record.businessId != null &&
        (
          !(record.businessId instanceof Types.ObjectId) ||
          !record.businessId.equals(BUSINESS_ID)
        )
      ) {
        throw new Error(
          `Business ownership conflict: ${record.name}`,
        );
      }

      /* ------------------------------------------------------------------ */
      /* VERIFY CREATOR OWNERSHIP                                           */
      /* ------------------------------------------------------------------ */

      if (record.businessId == null) {
        if (!(record.createdBy instanceof Types.ObjectId)) {
          throw new Error(
            `Invalid creator: ${record.name}`,
          );
        }

        const creator = await users.findOne({
          _id: record.createdBy,
        });

        if (!creator) {
          throw new Error(
            `Creator not found: ${record.name}`,
          );
        }

        const isBusinessOwner =
          creator._id.equals(business.owner);

        const belongsToOwner =
          creator.owner instanceof Types.ObjectId &&
          creator.owner.equals(business.owner);

        if (!isBusinessOwner && !belongsToOwner) {
          throw new Error(
            `Creator ownership requires manual verification: ${record.name}`,
          );
        }
      }

      /* ------------------------------------------------------------------ */
      /* ADD TO MIGRATION PLAN                                              */
      /* ------------------------------------------------------------------ */

      migrationPlan.push({
        record,

        parentCategory,

        action:
          record.businessId == null
            ? "ASSIGN"
            : "ALREADY_ASSIGNED",
      });
    }

    /* ---------------------------------------------------------------------- */
    /* DISPLAY MIGRATION PLAN                                                 */
    /* ---------------------------------------------------------------------- */

    console.log("\nTARGET BUSINESS:", business.name);

    console.log("\nSUB CATEGORY MIGRATION PLAN\n");

    console.table(
      migrationPlan.map((item) => ({
        subCategory: item.record.name,

        code: item.record.subCategoryCode,

        parentCategory: item.parentCategory.name,

        action: item.action,
      })),
    );

    const pending = migrationPlan.filter(
      (item) => item.action === "ASSIGN",
    );

    const previouslyAssigned =
      migrationPlan.length - pending.length;

    console.log(
      "\nExpected records:",
      EXPECTED_RECORDS.length,
    );

    console.log(
      "Already assigned:",
      previouslyAssigned,
    );

    console.log(
      "Pending migration:",
      pending.length,
    );

    /* ---------------------------------------------------------------------- */
    /* ALREADY MIGRATED                                                       */
    /* ---------------------------------------------------------------------- */

    if (pending.length === 0) {
      console.log(
        "\nALL RECORDS ALREADY ASSIGNED.",
      );

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* PREVIEW MODE                                                           */
    /* ---------------------------------------------------------------------- */

    if (!APPLY) {
      console.log(
        "\nPREVIEW MODE: No database changes made.",
      );

      console.log(
        "Run with --apply to migrate ownership.",
      );

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* BACKUP ORIGINAL RECORDS                                                */
    /* ---------------------------------------------------------------------- */

    const backupDirectory = join(
      process.cwd(),
      "migration-backups",
    );

    await mkdir(backupDirectory, {
      recursive: true,
    });

    const timestamp = new Date()
      .toISOString()
      .replace(/[:.]/g, "-");

    const backupPath = join(
      backupDirectory,
      `sub-category-business-${timestamp}.json`,
    );

    await writeFile(
      backupPath,
      JSON.stringify(
        {
          createdAt: new Date(),

          targetBusinessId: BUSINESS_ID.toHexString(),

          targetBusinessName: BUSINESS_NAME,

          totalRecords: records.length,

          pendingRecords: pending.length,

          originalRecords: records,

          parentRelationships: migrationPlan.map(
            (item) => ({
              subCategoryId: item.record._id,

              parentCategoryId:
                item.parentCategory._id,

              parentCategoryCode:
                item.parentCategory.categoryCode,
            }),
          ),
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
    /* START TRANSACTION                                                      */
    /* ---------------------------------------------------------------------- */

    const session = await mongoose.startSession();

    try {
      await session.withTransaction(
        async () => {
          const now = new Date();

          /* -------------------------------------------------------------- */
          /* REVERIFY TARGET BUSINESS                                       */
          /* -------------------------------------------------------------- */

          const verifiedBusiness =
            await businesses.findOne(
              {
                _id: BUSINESS_ID,

                name: BUSINESS_NAME,

                owner: business.owner,

                isActive: true,

                status: "ACTIVE",
              },
              { session },
            );

          if (!verifiedBusiness) {
            throw new Error(
              "Target business changed.",
            );
          }

          /* -------------------------------------------------------------- */
          /* REVERIFY PARENT CATEGORIES                                     */
          /* -------------------------------------------------------------- */

          for (const item of migrationPlan) {
            const verifiedParent =
              await categories.findOne(
                {
                  _id: item.parentCategory._id,

                  categoryCode:
                    item.parentCategory.categoryCode,

                  businessId: BUSINESS_ID,
                },
                { session },
              );

            if (!verifiedParent) {
              throw new Error(
                `Parent changed: ${item.record.name}`,
              );
            }
          }

          /* -------------------------------------------------------------- */
          /* ASSIGN PENDING RECORDS                                         */
          /* -------------------------------------------------------------- */

          for (const item of pending) {
            const creator = await users.findOne(
              {
                _id: item.record.createdBy,
              },
              { session },
            );

            if (
              !creator ||
              (
                !creator._id.equals(business.owner) &&
                !(
                  creator.owner instanceof Types.ObjectId &&
                  creator.owner.equals(business.owner)
                )
              )
            ) {
              throw new Error(
                `Creator ownership changed: ${item.record.name}`,
              );
            }

            const result =
              await subCategories.updateOne(
                {
                  _id: item.record._id,

                  subCategoryCode:
                    item.record.subCategoryCode,

                  category: item.record.category,

                  createdBy: item.record.createdBy,

                  updatedAt:
                    item.record.updatedAt ??
                    { $exists: false },

                  businessId: null,
                },
                {
                  $set: {
                    businessId: BUSINESS_ID,

                    updatedAt: now,
                  },
                },
                { session },
              );

            if (
              result.matchedCount !== 1 ||
              result.modifiedCount !== 1
            ) {
              throw new Error(
                `Migration conflict: ${item.record.name}`,
              );
            }
          }

          /* -------------------------------------------------------------- */
          /* VERIFY ALL EXPECTED RECORDS                                    */
          /* -------------------------------------------------------------- */

          for (const item of migrationPlan) {
            const verified =
              await subCategories.findOne(
                {
                  _id: item.record._id,

                  subCategoryCode:
                    item.record.subCategoryCode,

                  category: item.parentCategory._id,

                  businessId: BUSINESS_ID,
                },
                { session },
              );

            if (!verified) {
              throw new Error(
                `Final verification failed: ${item.record.name}`,
              );
            }
          }

          /* -------------------------------------------------------------- */
          /* VERIFY FINAL OWNERSHIP COUNT                                   */
          /* -------------------------------------------------------------- */

          const assignedCount =
            await subCategories.countDocuments(
              {
                subCategoryCode: {
                  $in: expectedCodes,
                },

                businessId: BUSINESS_ID,
              },
              { session },
            );

          if (
            assignedCount !== EXPECTED_RECORDS.length
          ) {
            throw new Error(
              "Final ownership count mismatch.",
            );
          }
        },
        {
          readConcern: {
            level: "snapshot",
          },

          writeConcern: {
            w: "majority",
          },
        },
      );
    } finally {
      await session.endSession();
    }

    /* ---------------------------------------------------------------------- */
    /* FINAL REPORT                                                           */
    /* ---------------------------------------------------------------------- */

    console.log(
      "\nSUB CATEGORY MIGRATION COMPLETED\n",
    );

    console.table({
      expectedRecords: EXPECTED_RECORDS.length,

      previouslyAssigned,

      newlyAssigned: pending.length,

      totalAssigned: EXPECTED_RECORDS.length,

      deletedRecords: 0,

      business: BUSINESS_NAME,
    });
  } finally {
    await mongoose.disconnect();
  }
}

/* -------------------------------------------------------------------------- */
/* EXECUTE                                                                    */
/* -------------------------------------------------------------------------- */

migrateSubCategoryBusiness().catch(
  (error: unknown) => {
    console.error(
      "\nSUB CATEGORY MIGRATION FAILED:",
      error,
    );

    process.exitCode = 1;
  },
);