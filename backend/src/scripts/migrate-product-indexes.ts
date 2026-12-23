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

const EXPECTED_PRODUCT_COUNT = 17;

/* ========================================================================== */
/* INDEX DEFINITIONS                                                          */
/* ========================================================================== */

interface ProductIndexDefinition {
  name: string;

  key: Record<string, 1 | -1>;

  unique: boolean;

  partialFilterExpression?: Record<string, unknown>;
}

const PRODUCT_INDEXES: ProductIndexDefinition[] = [
  {
    name: "businessId_1_productCode_1",

    key: {
      businessId: 1,
      productCode: 1,
    },

    unique: true,
  },

  {
    name: "businessId_1_barcode_1",

    key: {
      businessId: 1,
      barcode: 1,
    },

    unique: true,

    partialFilterExpression: {
      barcode: {
        $type: "string",
        $gt: "",
      },
    },
  },

  {
    name: "businessId_1_category_1_subCategory_1_name_1",

    key: {
      businessId: 1,
      category: 1,
      subCategory: 1,
      name: 1,
    },

    unique: true,
  },

  {
    name: "businessId_1_isDeleted_1_isActive_1_name_1",

    key: {
      businessId: 1,
      isDeleted: 1,
      isActive: 1,
      name: 1,
    },

    unique: false,
  },

  {
    name: "businessId_1_category_1",

    key: {
      businessId: 1,
      category: 1,
    },

    unique: false,
  },

  {
    name: "businessId_1_subCategory_1",

    key: {
      businessId: 1,
      subCategory: 1,
    },

    unique: false,
  },

  {
    name: "businessId_1_stock_1",

    key: {
      businessId: 1,
      stock: 1,
    },

    unique: false,
  },
];

const REQUIRED_EXISTING_INDEXES = [
  "_id_",
  "productCode_1",
  "barcode_1",
  "subCategory_1_name_1",
  "category_1",
  "subCategory_1",
  "isDeleted_1_deletedAt_1",
];

/* ========================================================================== */
/* HELPERS                                                                    */
/* ========================================================================== */

function sameId(value: unknown, expected: Types.ObjectId): boolean {
  return value instanceof Types.ObjectId && value.equals(expected);
}

function normalize(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function trackUnique(values: Set<string>, key: string, message: string): void {
  if (values.has(key)) {
    throw new Error(message);
  }

  values.add(key);
}

/* ========================================================================== */
/* MIGRATION                                                                  */
/* ========================================================================== */

async function migrateProductIndexes(): Promise<void> {
  try {
    await connectDatabase();

    const db = mongoose.connection.db;

    if (!db) {
      throw new Error("Database unavailable.");
    }

    const products = db.collection("products");

    const categories = db.collection("categories");

    const subCategories = db.collection("subcategories");

    const businesses = db.collection("businesses");

    /* ---------------------------------------------------------------------- */
    /* VERIFY TARGET BUSINESS                                                 */
    /* ---------------------------------------------------------------------- */

    const business = await businesses.findOne({
      _id: BUSINESS_ID,

      name: "Mahendra Tech Solutions",

      status: "ACTIVE",

      isActive: true,
    });

    if (!business) {
      throw new Error("Target business verification failed.");
    }

    /* ---------------------------------------------------------------------- */
    /* LOAD DATABASE RECORDS                                                  */
    /* ---------------------------------------------------------------------- */

    const [
      productRecords,
      categoryRecords,
      subCategoryRecords,
      previousIndexes,
    ] = await Promise.all([
      products.find({}).toArray(),

      categories.find({}).toArray(),

      subCategories.find({}).toArray(),

      products.indexes(),
    ]);

    if (productRecords.length !== EXPECTED_PRODUCT_COUNT) {
      throw new Error(
        `Expected ${EXPECTED_PRODUCT_COUNT} products, found ${productRecords.length}.`,
      );
    }

    const categoryMap = new Map(
      categoryRecords.map((category) => [category._id.toString(), category]),
    );

    const subCategoryMap = new Map(
      subCategoryRecords.map((subCategory) => [
        subCategory._id.toString(),
        subCategory,
      ]),
    );

    /* ---------------------------------------------------------------------- */
    /* VALIDATE PRODUCT RECORDS                                               */
    /* ---------------------------------------------------------------------- */

    const productCodes = new Set<string>();

    const barcodes = new Set<string>();

    const productNames = new Set<string>();

    let activeProducts = 0;

    let inactiveProducts = 0;

    for (const product of productRecords) {
      const code = normalize(product.productCode);

      const name = normalize(product.name);

      const barcode = normalize(product.barcode);

      if (!sameId(product.businessId, BUSINESS_ID)) {
        throw new Error(`Invalid business ownership: ${product.productCode}`);
      }

      if (!code || !name) {
        throw new Error(`Missing Product code or name: ${product._id}`);
      }

      if (
        product.isDeleted !== false ||
        product.deletedAt !== null ||
        product.deletedBy !== null
      ) {
        throw new Error(`Unexpected deletion status: ${product.productCode}`);
      }

      if (product.isActive === true) {
        activeProducts++;
      } else if (product.isActive === false) {
        inactiveProducts++;
      } else {
        throw new Error(`Invalid active status: ${product.productCode}`);
      }

      /* CATEGORY VALIDATION */

      if (!(product.category instanceof Types.ObjectId)) {
        throw new Error(`Invalid category: ${product.productCode}`);
      }

      const category = categoryMap.get(product.category.toString());

      if (!category || !sameId(category.businessId, BUSINESS_ID)) {
        throw new Error(`Category ownership conflict: ${product.productCode}`);
      }

      /* SUBCATEGORY VALIDATION */

      if (!(product.subCategory instanceof Types.ObjectId)) {
        throw new Error(`Invalid subcategory: ${product.productCode}`);
      }

      const subCategory = subCategoryMap.get(product.subCategory.toString());

      if (
        !subCategory ||
        !sameId(subCategory.businessId, BUSINESS_ID) ||
        !sameId(subCategory.category, product.category)
      ) {
        throw new Error(
          `Subcategory relationship conflict: ${product.productCode}`,
        );
      }

      /* DUPLICATE PRODUCT CODE */

      trackUnique(
        productCodes,

        code,

        `Duplicate Product code: ${product.productCode}`,
      );

      /* DUPLICATE BARCODE */

      if (product.barcode != null && typeof product.barcode !== "string") {
        throw new Error(`Invalid barcode type: ${product.productCode}`);
      }

      if (barcode) {
        trackUnique(
          barcodes,

          barcode,

          `Duplicate barcode: ${product.productCode}`,
        );
      }

      /* DUPLICATE PRODUCT NAME */

      const nameKey = JSON.stringify([
        BUSINESS_ID.toString(),

        product.category.toString(),

        product.subCategory.toString(),

        name,
      ]);

      trackUnique(
        productNames,

        nameKey,

        `Duplicate Product name: ${product.name}`,
      );
    }

    if (activeProducts !== 6 || inactiveProducts !== 11) {
      throw new Error("Product active/inactive distribution changed.");
    }

    /* ---------------------------------------------------------------------- */
    /* VERIFY EXISTING INDEXES                                                */
    /* ---------------------------------------------------------------------- */

    for (const name of REQUIRED_EXISTING_INDEXES) {
      const existing = previousIndexes.find((index) => index.name === name);

      if (!existing) {
        throw new Error(`Required existing index missing: ${name}`);
      }
    }

    /* ---------------------------------------------------------------------- */
    /* VALIDATE COLLECTION COLLATION                                          */
    /* ---------------------------------------------------------------------- */

    const collectionInfo = await db
      .listCollections(
        {
          name: "products",
        },
        {
          nameOnly: false,
        },
      )
      .next();

    if (!collectionInfo) {
      throw new Error("Product collection metadata unavailable.");
    }

    const collectionCollation = collectionInfo.options?.collation;

    if (collectionCollation && collectionCollation.locale !== "simple") {
      throw new Error(
        "Non-simple collection collation requires manual review.",
      );
    }

    /* ---------------------------------------------------------------------- */
    /* INDEX PLAN                                                             */
    /* ---------------------------------------------------------------------- */

    const plan = PRODUCT_INDEXES.map((definition) => {
      const existing = previousIndexes.find(
        (index) => index.name === definition.name,
      );

      if (!existing) {
        const equivalent = previousIndexes.find((index) =>
          isDeepStrictEqual(
            Object.entries(index.key),

            Object.entries(definition.key),
          ),
        );

        if (equivalent) {
          throw new Error(
            `Equivalent index requires review: ${equivalent.name}`,
          );
        }

        return {
          definition,

          action: "CREATE" as const,
        };
      }

      const sameKey = isDeepStrictEqual(
        Object.entries(existing.key),

        Object.entries(definition.key),
      );

      const sameUnique = (existing.unique ?? false) === definition.unique;

      const samePartialFilter = isDeepStrictEqual(
        existing.partialFilterExpression ?? null,

        definition.partialFilterExpression ?? null,
      );

      if (
        !sameKey ||
        !sameUnique ||
        !samePartialFilter ||
        existing.sparse === true ||
        existing.hidden === true ||
        (existing.collation && existing.collation.locale !== "simple") ||
        existing.expireAfterSeconds !== undefined
      ) {
        throw new Error(
          `Existing index definition conflict: ${definition.name}`,
        );
      }

      return {
        definition,

        action: "ALREADY_EXISTS" as const,
      };
    });

    const pending = plan.filter((item) => item.action === "CREATE");

    /* ---------------------------------------------------------------------- */
    /* PREVIEW                                                                */
    /* ---------------------------------------------------------------------- */

    console.log("\nPRODUCT INDEX MIGRATION PLAN\n");

    console.table(
      plan.map(({ definition, action }) => ({
        name: definition.name,

        key: JSON.stringify(definition.key),

        unique: definition.unique,

        partial: JSON.stringify(definition.partialFilterExpression ?? null),

        action,
      })),
    );

    console.log("\nVALIDATION SUMMARY\n");

    console.table({
      totalProducts: productRecords.length,

      assignedBusiness: productRecords.length,

      activeProducts,

      inactiveProducts,

      duplicateCodeGroups: 0,

      duplicateBarcodeGroups: 0,

      duplicateNameGroups: 0,

      existingIndexes: previousIndexes.length,

      indexesToCreate: pending.length,

      alreadyExists: plan.length - pending.length,

      expectedFinalIndexes: previousIndexes.length + pending.length,
    });

    if (!APPLY) {
      console.log("\nPREVIEW MODE: No database changes made.");

      return;
    }

    if (pending.length === 0) {
      console.log("\nAll required Product indexes already exist.");

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* BACKUP INDEX DEFINITIONS                                               */
    /* ---------------------------------------------------------------------- */

    const backupDirectory = join(
      process.cwd(),

      "migration-backups",
    );

    await mkdir(backupDirectory, {
      recursive: true,
    });

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");

    const backupPath = join(
      backupDirectory,

      `product-indexes-${timestamp}.json`,
    );

    await writeFile(
      backupPath,

      JSON.stringify(
        {
          createdAt: new Date(),

          collection: "products",

          productCount: productRecords.length,

          previousIndexes,

          proposedIndexes: PRODUCT_INDEXES,

          migrationPlan: plan,
        },

        null,

        2,
      ),

      {
        encoding: "utf8",

        flag: "wx",
      },
    );

    console.log("\nIndex backup saved:", backupPath);

    /* ---------------------------------------------------------------------- */
    /* CREATE MISSING INDEXES                                                 */
    /* ---------------------------------------------------------------------- */

    for (const { definition } of pending) {
      console.log(`\nCreating index: ${definition.name}`);

      await products.createIndex(
        definition.key,

        {
          name: definition.name,

          unique: definition.unique,

          ...(definition.partialFilterExpression
            ? {
                partialFilterExpression: definition.partialFilterExpression,
              }
            : {}),
        },
      );

      console.log(`Index created: ${definition.name}`);
    }

    /* ---------------------------------------------------------------------- */
    /* FINAL INDEX VERIFICATION                                               */
    /* ---------------------------------------------------------------------- */

    const finalIndexes = await products.indexes();

    for (const previous of previousIndexes) {
      const current = finalIndexes.find(
        (index) => index.name === previous.name,
      );

      if (!current || !isDeepStrictEqual(previous, current)) {
        throw new Error(`Existing index changed: ${previous.name}`);
      }
    }

    for (const definition of PRODUCT_INDEXES) {
      const current = finalIndexes.find(
        (index) => index.name === definition.name,
      );

      if (!current) {
        throw new Error(`Required index missing: ${definition.name}`);
      }

      if (
        !isDeepStrictEqual(
          Object.entries(current.key),

          Object.entries(definition.key),
        ) ||
        (current.unique ?? false) !== definition.unique ||
        !isDeepStrictEqual(
          current.partialFilterExpression ?? null,

          definition.partialFilterExpression ?? null,
        ) ||
        current.sparse === true ||
        current.hidden === true ||
        (current.collation && current.collation.locale !== "simple") ||
        current.expireAfterSeconds !== undefined
      ) {
        throw new Error(`Index verification failed: ${definition.name}`);
      }
    }

    const expectedFinalCount = previousIndexes.length + pending.length;

    if (finalIndexes.length !== expectedFinalCount) {
      throw new Error("Unexpected final index count.");
    }

    /* ---------------------------------------------------------------------- */
    /* VERIFY PRODUCT DATA REMAINS UNCHANGED                                  */
    /* ---------------------------------------------------------------------- */

    const finalProducts = await products.find({}).toArray();

    const originalProducts = new Map(
      productRecords.map((product) => [product._id.toString(), product]),
    );

    if (finalProducts.length !== productRecords.length) {
      throw new Error("Product count changed during migration.");
    }

    for (const product of finalProducts) {
      const original = originalProducts.get(product._id.toString());

      if (!original || !isDeepStrictEqual(original, product)) {
        throw new Error(`Product data changed: ${product.productCode}`);
      }
    }

    /* ---------------------------------------------------------------------- */
    /* FINAL OUTPUT                                                           */
    /* ---------------------------------------------------------------------- */

    console.log("\nFINAL PRODUCT DATABASE INDEXES\n");

    console.table(
      finalIndexes.map((index) => ({
        name: index.name,

        key: JSON.stringify(index.key),

        unique: index.name === "_id_" || index.unique === true,

        sparse: index.sparse ?? false,

        partial: JSON.stringify(index.partialFilterExpression ?? null),
      })),
    );

    console.log("\nPRODUCT INDEX MIGRATION COMPLETED\n");

    console.table({
      totalProducts: finalProducts.length,

      previousIndexes: previousIndexes.length,

      newIndexesCreated: pending.length,

      finalIndexes: finalIndexes.length,

      removedIndexes: 0,

      modifiedProductRecords: 0,

      missingRequiredIndexes: 0,
    });
  } finally {
    await mongoose.disconnect();
  }
}

/* ========================================================================== */
/* EXECUTE                                                                    */
/* ========================================================================== */

migrateProductIndexes().catch((error: unknown) => {
  console.error("\nPRODUCT INDEX MIGRATION FAILED:", error);

  process.exitCode = 1;
});
