import mongoose, { Types } from "mongoose";

import { mkdir, writeFile } from "node:fs/promises";

import { join } from "node:path";

import { isDeepStrictEqual } from "node:util";

import { connectDatabase } from "../config/database.js";

/* ========================================================================== */
/* CONFIGURATION                                                              */
/* ========================================================================== */

const APPLY = process.argv.includes("--apply");

const BUSINESS_ID = new Types.ObjectId("6a64e270d5255ec23faeec6c");

const BUSINESS_NAME = "Mahendra Tech Solutions";

const EXPECTED_PRODUCTS = [
  {
    id: "6a698c3f443297fc1bdf57ee",
    code: "PRD-000001",
  },
  {
    id: "6a6994f6665bb5d595deb5c9",
    code: "PRD-000002",
  },
  {
    id: "6a6998b2665bb5d595deb5ca",
    code: "PRD-000003",
  },
  {
    id: "6a69a252b29fc27efa6b854d",
    code: "PRD-000004",
  },
  {
    id: "6a69a3fcb29fc27efa6b854e",
    code: "PRD-000005",
  },
  {
    id: "6a6b6e65ad69c70a10b83529",
    code: "PRD-000006",
  },
  {
    id: "6a6b6eb1ad69c70a10b8352a",
    code: "PRD-000007",
  },
  {
    id: "6a6b7095ad69c70a10b8352d",
    code: "PRD-000008",
  },
  {
    id: "6a6b73c8687c9127f3d0e98e",
    code: "PRD-000009",
  },
  {
    id: "6a6b8b0e0692f4aa9c0e1579",
    code: "PRD-000010",
  },
  {
    id: "6a6b908112b284fb4650632f",
    code: "PRD011",
  },
  {
    id: "6a6b912912b284fb46506334",
    code: "PRD013",
  },
  {
    id: "6a6de25e36e89ed812061fdd",
    code: "PRD014",
  },
  {
    id: "6a75c5d390462b9b80022189",
    code: "PRD015",
  },
  {
    id: "6a80845bc262fe2040815ace",
    code: "PRD016",
  },
  {
    id: "6a8095125f6d24076b692448",
    code: "PRD017",
  },
  {
    id: "6a8332e72d46ff2a5c2a0261",
    code: "PRD018",
  },
] as const;

/* ========================================================================== */
/* TYPES                                                                      */
/* ========================================================================== */

interface ProductRecord {
  _id: Types.ObjectId;

  businessId?: Types.ObjectId | null;

  productCode: string;

  name: string;

  category?: Types.ObjectId;

  subCategory?: Types.ObjectId;

  stock: number;

  minimumStock: number;

  purchasePrice: number;

  sellingPrice: number;

  tax: number;

  isActive: boolean;

  isDeleted?: boolean;

  deletedAt?: Date | null;

  deletedBy?: Types.ObjectId | null;

  createdBy: Types.ObjectId;

  updatedAt?: Date;
}

interface CategoryRecord {
  _id: Types.ObjectId;

  businessId?: Types.ObjectId;

  name: string;

  isActive?: boolean;
}

interface SubCategoryRecord {
  _id: Types.ObjectId;

  businessId?: Types.ObjectId;

  category: Types.ObjectId;

  name: string;

  isActive?: boolean;
}

interface BusinessRecord {
  _id: Types.ObjectId;

  owner: Types.ObjectId;

  name: string;

  status?: string;

  isActive?: boolean;
}

interface UserRecord {
  _id: Types.ObjectId;

  role?: string;

  owner?: Types.ObjectId | null;

  isOwner?: boolean;
}

interface ProductMigrationChanges {
  businessId?: Types.ObjectId;

  isDeleted?: false;

  deletedAt?: null;

  deletedBy?: null;
}

interface MigrationItem {
  previous: ProductRecord;

  changes: ProductMigrationChanges;

  action: "UPDATE" | "ALREADY_MIGRATED";
}

/* ========================================================================== */
/* HELPERS                                                                    */
/* ========================================================================== */

function sameId(value: unknown, expected: Types.ObjectId): boolean {
  return value instanceof Types.ObjectId && value.equals(expected);
}

function validNumber(value: unknown, min = 0, max = Number.MAX_VALUE): boolean {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
  );
}

function protectedFields(product: ProductRecord): Record<string, unknown> {
  const {
    businessId: _businessId,
    isDeleted: _isDeleted,
    deletedAt: _deletedAt,
    deletedBy: _deletedBy,
    updatedAt: _updatedAt,
    ...remaining
  } = product;

  return remaining;
}

/* ========================================================================== */
/* MIGRATION                                                                  */
/* ========================================================================== */

async function migrateProductBusiness(): Promise<void> {
  try {
    await connectDatabase();

    const db = mongoose.connection.db;

    if (!db) {
      throw new Error("Database unavailable.");
    }

    const products = db.collection<ProductRecord>("products");

    const categories = db.collection<CategoryRecord>("categories");

    const subCategories = db.collection<SubCategoryRecord>("subcategories");

    const businesses = db.collection<BusinessRecord>("businesses");

    const users = db.collection<UserRecord>("users");

    /* ---------------------------------------------------------------------- */
    /* BUILD AND VALIDATE MIGRATION PLAN                                      */
    /* ---------------------------------------------------------------------- */

    async function buildPlan(
      session?: mongoose.ClientSession,
    ): Promise<MigrationItem[]> {
      const business = await businesses.findOne(
        {
          _id: BUSINESS_ID,

          name: BUSINESS_NAME,

          status: "ACTIVE",

          isActive: true,
        },
        { session },
      );

      if (!business) {
        throw new Error("Target business verification failed.");
      }

      const totalProducts = await products.countDocuments({}, { session });

      if (totalProducts !== EXPECTED_PRODUCTS.length) {
        throw new Error(
          `Product count changed. Expected ${
            EXPECTED_PRODUCTS.length
          }, found ${totalProducts}.`,
        );
      }

      const plan: MigrationItem[] = [];

      for (const expected of EXPECTED_PRODUCTS) {
        const product = await products.findOne(
          {
            _id: new Types.ObjectId(expected.id),

            productCode: expected.code,
          },
          { session },
        );

        if (!product) {
          throw new Error(`Expected product not found: ${expected.code}`);
        }

        /* ------------------------------------------------------------------ */
        /* VERIFY EXISTING BUSINESS                                           */
        /* ------------------------------------------------------------------ */

        if (
          product.businessId != null &&
          !sameId(product.businessId, BUSINESS_ID)
        ) {
          throw new Error(
            `Business ownership conflict: ${product.productCode}`,
          );
        }

        /* ------------------------------------------------------------------ */
        /* VERIFY CREATOR                                                     */
        /* ------------------------------------------------------------------ */

        const creator = await users.findOne(
          {
            _id: product.createdBy,
          },
          { session },
        );

        if (!creator) {
          throw new Error(`Creator not found: ${product.productCode}`);
        }

        const isBusinessOwner =
          creator.role === "OWNER" && sameId(creator._id, business.owner);

        const isAuthorizedEmployee =
          typeof creator.role === "string" &&
          creator.role !== "OWNER" &&
          creator.isOwner === false &&
          sameId(creator.owner, business.owner);

        if (!isBusinessOwner && !isAuthorizedEmployee) {
          throw new Error(`Creator ownership conflict: ${product.productCode}`);
        }

        /* ------------------------------------------------------------------ */
        /* VERIFY CATEGORY                                                    */
        /* ------------------------------------------------------------------ */

        if (!(product.category instanceof Types.ObjectId)) {
          throw new Error(`Invalid category: ${product.productCode}`);
        }

        const category = await categories.findOne(
          {
            _id: product.category,

            businessId: BUSINESS_ID,
          },
          { session },
        );

        if (!category) {
          throw new Error(
            `Category ownership conflict: ${product.productCode}`,
          );
        }

        /* ------------------------------------------------------------------ */
        /* VERIFY SUBCATEGORY                                                 */
        /* ------------------------------------------------------------------ */

        if (!(product.subCategory instanceof Types.ObjectId)) {
          throw new Error(`Invalid subcategory: ${product.productCode}`);
        }

        const subCategory = await subCategories.findOne(
          {
            _id: product.subCategory,

            businessId: BUSINESS_ID,

            category: category._id,
          },
          { session },
        );

        if (!subCategory) {
          throw new Error(
            `Subcategory ownership or parent conflict: ${product.productCode}`,
          );
        }

        /* ------------------------------------------------------------------ */
        /* VERIFY INVENTORY AND PRICING                                       */
        /* ------------------------------------------------------------------ */

        if (
          !validNumber(product.stock) ||
          !validNumber(product.minimumStock) ||
          !validNumber(product.purchasePrice) ||
          !validNumber(product.sellingPrice) ||
          !validNumber(product.tax, 0, 100)
        ) {
          throw new Error(
            `Invalid inventory or pricing: ${product.productCode}`,
          );
        }

        if (typeof product.isActive !== "boolean") {
          throw new Error(`Invalid active status: ${product.productCode}`);
        }

        /* ------------------------------------------------------------------ */
        /* VERIFY DELETION STATUS                                             */
        /* ------------------------------------------------------------------ */

        if (product.isDeleted !== undefined && product.isDeleted !== false) {
          throw new Error(`Unexpected deletion status: ${product.productCode}`);
        }

        if (product.deletedAt != null || product.deletedBy != null) {
          throw new Error(`Existing deletion history: ${product.productCode}`);
        }

        /* ------------------------------------------------------------------ */
        /* PREPARE MISSING FIELDS                                             */
        /* ------------------------------------------------------------------ */

        const changes: ProductMigrationChanges = {};

        if (product.businessId == null) {
          changes.businessId = BUSINESS_ID;
        }

        if (product.isDeleted === undefined) {
          changes.isDeleted = false;
        }

        if (product.deletedAt === undefined) {
          changes.deletedAt = null;
        }

        if (product.deletedBy === undefined) {
          changes.deletedBy = null;
        }

        plan.push({
          previous: product,

          changes,

          action:
            Object.keys(changes).length > 0 ? "UPDATE" : "ALREADY_MIGRATED",
        });
      }

      const activeCount = plan.filter(
        (item) => item.previous.isActive === true,
      ).length;

      const inactiveCount = plan.filter(
        (item) => item.previous.isActive === false,
      ).length;

      if (activeCount !== 6 || inactiveCount !== 11) {
        throw new Error("Product active/inactive distribution changed.");
      }

      return plan;
    }

    /* ---------------------------------------------------------------------- */
    /* PREVIEW                                                                */
    /* ---------------------------------------------------------------------- */

    const migrationPlan = await buildPlan();

    const previousIndexes = await products.indexes();

    const pending = migrationPlan.filter((item) => item.action === "UPDATE");

    const ownershipAssignments = migrationPlan.filter(
      (item) => item.changes.businessId !== undefined,
    ).length;

    console.log("\nPRODUCT BUSINESS MIGRATION PLAN\n");

    console.table(
      migrationPlan.map((item) => ({
        productCode: item.previous.productCode,

        name: item.previous.name,

        previousBusiness: item.previous.businessId?.toString() ?? "MISSING",

        targetBusiness: BUSINESS_NAME,

        stock: item.previous.stock,

        isActive: item.previous.isActive,

        changes: Object.keys(item.changes).join(", "),

        action: item.action,
      })),
    );

    console.log("\nMIGRATION SUMMARY\n");

    console.table({
      totalProducts: migrationPlan.length,

      ownershipAssignments,

      deletionStatusInitializations: migrationPlan.filter(
        (item) => item.changes.isDeleted !== undefined,
      ).length,

      deletedAtInitializations: migrationPlan.filter(
        (item) => item.changes.deletedAt !== undefined,
      ).length,

      deletedByInitializations: migrationPlan.filter(
        (item) => item.changes.deletedBy !== undefined,
      ).length,

      activeProducts: 6,

      inactiveProducts: 11,

      pendingUpdates: pending.length,

      alreadyMigrated: migrationPlan.length - pending.length,

      existingIndexes: previousIndexes.length,
    });

    if (!APPLY) {
      console.log("\nPREVIEW MODE: No database changes made.");

      return;
    }

    if (pending.length === 0) {
      console.log("\nAll expected products are already migrated.");

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* CREATE BACKUP                                                          */
    /* ---------------------------------------------------------------------- */

    const backupDirectory = join(process.cwd(), "migration-backups");

    await mkdir(backupDirectory, {
      recursive: true,
    });

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");

    const backupPath = join(
      backupDirectory,
      `product-business-${timestamp}.json`,
    );

    await writeFile(
      backupPath,

      JSON.stringify(
        {
          createdAt: new Date(),

          collection: "products",

          targetBusinessId: BUSINESS_ID.toString(),

          targetBusinessName: BUSINESS_NAME,

          totalProducts: migrationPlan.length,

          indexes: previousIndexes,

          records: migrationPlan.map((item) => ({
            previous: item.previous,

            changes: item.changes,

            missingFields: [
              "businessId",
              "isDeleted",
              "deletedAt",
              "deletedBy",
            ].filter(
              (field) =>
                !Object.prototype.hasOwnProperty.call(item.previous, field),
            ),
          })),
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
    /* TRANSACTIONAL MIGRATION                                                */
    /* ---------------------------------------------------------------------- */

    const session = await mongoose.startSession();

    try {
      await session.withTransaction(
        async () => {
          /* REVALIDATE ALL OWNERSHIP EVIDENCE */

          const transactionPlan = await buildPlan(session);

          /* ABORT IF DATA CHANGED AFTER BACKUP */

          if (!isDeepStrictEqual(migrationPlan, transactionPlan)) {
            throw new Error(
              "Product records changed after backup. Migration aborted.",
            );
          }

          for (const item of transactionPlan) {
            if (item.action === "ALREADY_MIGRATED") {
              continue;
            }

            const result = await products.updateOne(
              {
                _id: item.previous._id,

                productCode: item.previous.productCode,

                businessId:
                  item.previous.businessId === undefined
                    ? { $exists: false }
                    : item.previous.businessId,

                isDeleted:
                  item.previous.isDeleted === undefined
                    ? { $exists: false }
                    : item.previous.isDeleted,

                deletedAt:
                  item.previous.deletedAt === undefined
                    ? { $exists: false }
                    : item.previous.deletedAt,

                deletedBy:
                  item.previous.deletedBy === undefined
                    ? { $exists: false }
                    : item.previous.deletedBy,

                updatedAt: item.previous.updatedAt ?? { $exists: false },
              },
              {
                $set: {
                  ...item.changes,

                  updatedAt: new Date(),
                },
              },
              {
                session,
              },
            );

            if (result.matchedCount !== 1 || result.modifiedCount !== 1) {
              throw new Error(`Migration failed: ${item.previous.productCode}`);
            }
          }

          /* ---------------------------------------------------------------- */
          /* VERIFY ALL PRODUCTS BEFORE COMMIT                                */
          /* ---------------------------------------------------------------- */

          for (const item of transactionPlan) {
            const migrated = await products.findOne(
              {
                _id: item.previous._id,

                businessId: BUSINESS_ID,

                isDeleted: false,

                deletedAt: {
                  $eq: null,
                  $exists: true,
                },

                deletedBy: {
                  $eq: null,
                  $exists: true,
                },
              },
              { session },
            );

            if (!migrated) {
              throw new Error(
                `Migration verification failed: ${item.previous.productCode}`,
              );
            }

            if (
              !isDeepStrictEqual(
                protectedFields(item.previous),
                protectedFields(migrated),
              )
            ) {
              throw new Error(
                `Protected product data changed: ${item.previous.productCode}`,
              );
            }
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
    /* POST-MIGRATION VERIFICATION                                            */
    /* ---------------------------------------------------------------------- */

    const finalPlan = await buildPlan();

    for (const item of finalPlan) {
      const original = migrationPlan.find((entry) =>
        entry.previous._id.equals(item.previous._id),
      );

      if (
        !original ||
        item.action !== "ALREADY_MIGRATED" ||
        !isDeepStrictEqual(
          protectedFields(original.previous),
          protectedFields(item.previous),
        )
      ) {
        throw new Error(
          `Post-migration verification failed: ${item.previous.productCode}`,
        );
      }
    }

    const finalIndexes = await products.indexes();

    if (!isDeepStrictEqual(previousIndexes, finalIndexes)) {
      throw new Error("Product indexes changed during migration.");
    }

    /* ---------------------------------------------------------------------- */
    /* FINAL SUMMARY                                                          */
    /* ---------------------------------------------------------------------- */

    console.log("\nFINAL PRODUCT BUSINESS AUDIT\n");

    console.table(
      finalPlan.map((item) => ({
        productCode: item.previous.productCode,

        name: item.previous.name,

        business: BUSINESS_NAME,

        stock: item.previous.stock,

        isActive: item.previous.isActive,

        isDeleted: item.previous.isDeleted,

        action: item.action,
      })),
    );

    console.log("\nPRODUCT BUSINESS MIGRATION COMPLETED\n");

    console.table({
      totalProducts: finalPlan.length,

      assignedBusiness: finalPlan.filter((item) =>
        sameId(item.previous.businessId, BUSINESS_ID),
      ).length,

      missingBusiness: 0,

      activeProducts: 6,

      inactiveProducts: 11,

      deletedProducts: 0,

      missingIsDeleted: 0,

      missingDeletedAt: 0,

      missingDeletedBy: 0,

      migratedProducts: pending.length,

      pendingMigration: 0,

      previousIndexes: previousIndexes.length,

      finalIndexes: finalIndexes.length,
    });
  } finally {
    await mongoose.disconnect();
  }
}

/* ========================================================================== */
/* EXECUTE                                                                    */
/* ========================================================================== */

migrateProductBusiness().catch((error: unknown) => {
  console.error("\nPRODUCT BUSINESS MIGRATION FAILED:", error);

  process.exitCode = 1;
});
