import mongoose from "mongoose";

import { env } from "../config/env.js";

/* ========================================================================== */
/* TYPES                                                                      */
/* ========================================================================== */

type IndexKey = Record<string, number>;

type IndexRequirement = {
  collection: string;
  key: IndexKey;
  purpose: string;
  unique?: boolean;
};

/* ========================================================================== */
/* COLLECTIONS                                                                */
/* ========================================================================== */

const COLLECTIONS = [
  "businesses",
  "users",
  "settings",
  "categories",
  "subcategories",
  "products",
  "customers",
  "suppliers",
  "supplierpayments",
  "purchases",
  "sales",
  "stocktransactions",
];

/* ========================================================================== */
/* PROPOSED INDEX REQUIREMENTS                                                */
/* ========================================================================== */

const REQUIREMENTS: IndexRequirement[] = [
  // SUPPLIERS

  {
    collection: "suppliers",
    key: {
      businessId: 1,
      isDeleted: 1,
      isActive: 1,
      name: 1,
    },
    purpose: "Business-scoped supplier listing",
  },

  {
    collection: "suppliers",
    key: {
      businessId: 1,
      mobile: 1,
    },
    purpose: "Business-scoped mobile lookup",
  },

  {
    collection: "suppliers",
    key: {
      businessId: 1,
      supplierCode: 1,
    },
    purpose: "Business-scoped supplier code lookup",
  },

  // SUPPLIER PAYMENTS

  {
    collection: "supplierpayments",
    key: {
      businessId: 1,
      supplier: 1,
      isActive: 1,
      paymentDate: -1,
      _id: -1,
    },
    purpose: "Supplier payment history",
  },

  {
    collection: "supplierpayments",
    key: {
      businessId: 1,
      supplier: 1,
      paymentType: 1,
      isActive: 1,
    },
    purpose: "Supplier balance aggregation",
  },

  {
    collection: "supplierpayments",
    key: {
      businessId: 1,
      referencePurchase: 1,
      paymentType: 1,
    },
    purpose: "Purchase payment reconciliation",
  },

  {
    collection: "supplierpayments",
    key: {
      businessId: 1,
      isActive: 1,
      paymentDate: -1,
      _id: -1,
    },
    purpose: "Business payment listing",
  },

  // PURCHASES

  {
    collection: "purchases",
    key: {
      businessId: 1,
      isActive: 1,
      purchaseDate: -1,
      _id: -1,
    },
    purpose: "Business-scoped purchase listing",
  },

  {
    collection: "purchases",
    key: {
      businessId: 1,
      supplier: 1,
      isActive: 1,
      purchaseDate: -1,
    },
    purpose: "Supplier purchase history",
  },

  {
    collection: "purchases",
    key: {
      businessId: 1,
      paymentStatus: 1,
      isActive: 1,
      purchaseDate: -1,
    },
    purpose: "Purchase payment status reports",
  },

  {
    collection: "purchases",
    key: {
      purchaseNo: 1,
    },
    unique: true,
    purpose: "Existing global purchase number uniqueness",
  },

  {
    collection: "purchases",
    key: {
      invoiceNo: 1,
    },
    unique: true,
    purpose: "Existing global purchase invoice uniqueness",
  },

  // STOCK TRANSACTIONS

  {
    collection: "stocktransactions",
    key: {
      businessId: 1,
      product: 1,
      createdAt: -1,
      _id: -1,
    },
    purpose: "Product stock movement history",
  },

  {
    collection: "stocktransactions",
    key: {
      businessId: 1,
      createdAt: -1,
      _id: -1,
    },
    purpose: "Business stock movement listing",
  },

  {
    collection: "stocktransactions",
    key: {
      businessId: 1,
      referenceId: 1,
      type: 1,
    },
    purpose: "Document stock reconciliation",
  },

  {
    collection: "stocktransactions",
    key: {
      businessId: 1,
      type: 1,
      createdAt: -1,
    },
    purpose: "Stock movement type reports",
  },

  // SALES — PRELIMINARY

  {
    collection: "sales",
    key: {
      businessId: 1,
      isActive: 1,
      saleDate: -1,
      _id: -1,
    },
    purpose: "Business-scoped sales listing",
  },

  // SETTINGS

  {
    collection: "settings",
    key: {
      "users.businessId": 1,
    },
    unique: true,
    purpose: "One settings record per public business ID",
  },
];

/* ========================================================================== */
/* HELPERS                                                                    */
/* ========================================================================== */

function sameKey(actual: Record<string, unknown>, expected: IndexKey): boolean {
  const actualEntries = Object.entries(actual);

  const expectedEntries = Object.entries(expected);

  if (actualEntries.length !== expectedEntries.length) {
    return false;
  }

  return expectedEntries.every(
    ([field, direction], index) =>
      actualEntries[index]?.[0] === field &&
      actualEntries[index]?.[1] === direction,
  );
}

function isPrefix(
  shorter: Record<string, unknown>,
  longer: Record<string, unknown>,
): boolean {
  const first = Object.entries(shorter);

  const second = Object.entries(longer);

  if (first.length >= second.length) {
    return false;
  }

  return first.every(
    ([field, direction], index) =>
      second[index]?.[0] === field && second[index]?.[1] === direction,
  );
}

/* ========================================================================== */
/* MAIN AUDIT                                                                 */
/* ========================================================================== */

async function auditPurchaseIndexes(): Promise<void> {
  try {
    await mongoose.connect(env.MONGODB_URI, {
      autoIndex: false,
      autoCreate: false,
      serverSelectionTimeoutMS: 10000,
    });

    const database = mongoose.connection.db;

    if (!database) {
      throw new Error("Database unavailable");
    }

    const db = database;

    console.log("\nDATABASE CONNECTED — READ-ONLY INDEX AUDIT\n");

    const existingCollections = new Set(
      (await db.listCollections({}, { nameOnly: true }).toArray()).map(
        (collection) => collection.name,
      ),
    );

    const collectionSummary = [];

    const indexRows = [];

    const uniqueIndexRows = [];

    const prefixOverlapRows = [];

    const missingCollections: string[] = [];

    const indexesByCollection = new Map<
      string,
      Awaited<ReturnType<ReturnType<typeof db.collection>["indexes"]>>
    >();

    let totalIndexes = 0;

    let totalUniqueIndexes = 0;

    let totalBusinessIndexes = 0;

    /* ---------------------------------------------------------------------- */
    /* INSPECT EXISTING INDEXES                                               */
    /* ---------------------------------------------------------------------- */

    for (const name of COLLECTIONS) {
      if (!existingCollections.has(name)) {
        missingCollections.push(name);

        continue;
      }

      const collection = db.collection(name);

      const indexes = await collection.indexes();

      indexesByCollection.set(name, indexes);

      const documents = await collection.countDocuments({});

      let uniqueCount = 0;

      let businessScopedCount = 0;

      for (const index of indexes) {
        const key = index.key;

        const unique = index.name === "_id_" || index.unique === true;

        const businessScoped =
          Object.keys(key)[0] === "businessId" ||
          Object.keys(key)[0] === "users.businessId";

        if (unique) {
          uniqueCount++;

          totalUniqueIndexes++;
        }

        if (businessScoped) {
          businessScopedCount++;

          totalBusinessIndexes++;
        }

        totalIndexes++;

        indexRows.push({
          collection: name,
          index: index.name,
          key: JSON.stringify(key),
          unique,
          businessScoped,
          sparse: index.sparse ?? false,
          hidden: index.hidden ?? false,
          partial: JSON.stringify(index.partialFilterExpression ?? null),
          collation: JSON.stringify(index.collation ?? null),
          expireAfterSeconds: index.expireAfterSeconds ?? null,
        });

        if (unique && index.name !== "_id_") {
          uniqueIndexRows.push({
            collection: name,
            index: index.name,
            key: JSON.stringify(key),
            scope: businessScoped ? "BUSINESS_PREFIXED" : "GLOBAL_OR_OTHER",
            sparse: index.sparse ?? false,
            partial: JSON.stringify(index.partialFilterExpression ?? null),
            collation: JSON.stringify(index.collation ?? null),
          });
        }
      }

      collectionSummary.push({
        collection: name,
        documents,
        indexes: indexes.length,
        uniqueIndexes: uniqueCount,
        businessScopedIndexes: businessScopedCount,
      });

      /* -------------------------------------------------------------------- */
      /* POSSIBLE PREFIX OVERLAPS                                             */
      /* -------------------------------------------------------------------- */

      for (const first of indexes) {
        for (const second of indexes) {
          if (first.name === second.name) continue;

          if (first.name === "_id_") continue;

          if (
            first.unique ||
            second.unique ||
            first.sparse ||
            second.sparse ||
            first.partialFilterExpression ||
            second.partialFilterExpression ||
            first.collation ||
            second.collation ||
            first.hidden ||
            second.hidden ||
            first.expireAfterSeconds != null ||
            second.expireAfterSeconds != null
          ) {
            continue;
          }

          if (isPrefix(first.key, second.key)) {
            prefixOverlapRows.push({
              collection: name,
              shorterIndex: first.name,
              longerIndex: second.name,
              shorterKey: JSON.stringify(first.key),
              longerKey: JSON.stringify(second.key),
              status: "REVIEW_ONLY",
            });
          }
        }
      }
    }

    /* ---------------------------------------------------------------------- */
    /* COMPARE PROPOSED INDEX REQUIREMENTS                                    */
    /* ---------------------------------------------------------------------- */

    const requirementRows = [];

    let matchingRequirements = 0;

    let missingRequirements = 0;

    let optionMismatches = 0;

    let unavailableRequirements = 0;

    for (const requirement of REQUIREMENTS) {
      const indexes = indexesByCollection.get(requirement.collection);

      if (!indexes) {
        unavailableRequirements++;

        requirementRows.push({
          collection: requirement.collection,
          expectedKey: JSON.stringify(requirement.key),
          purpose: requirement.purpose,
          existingIndex: "NONE",
          status: "COLLECTION_UNAVAILABLE",
        });

        continue;
      }

      const matchingKeys = indexes.filter((index) =>
        sameKey(index.key, requirement.key),
      );

      const matchingIndex = matchingKeys.find((index) => {
        const uniqueMatches =
          requirement.unique === undefined ||
          (index.unique === true) === requirement.unique;

        return (
          uniqueMatches &&
          index.hidden !== true &&
          index.sparse !== true &&
          !index.partialFilterExpression &&
          !index.collation &&
          index.expireAfterSeconds == null
        );
      });

      let status: string;

      if (matchingIndex) {
        matchingRequirements++;

        status = "MATCHED";
      } else if (matchingKeys.length > 0) {
        optionMismatches++;

        status = "OPTIONS_REQUIRE_REVIEW";
      } else {
        missingRequirements++;

        status = "PROPOSED_INDEX_NOT_PRESENT";
      }

      requirementRows.push({
        collection: requirement.collection,
        expectedKey: JSON.stringify(requirement.key),
        expectedUnique: requirement.unique ?? "NOT_REQUIRED",
        existingIndex:
          matchingIndex?.name ??
          (matchingKeys.map((index) => index.name).join(", ") || "NONE"),
        purpose: requirement.purpose,
        status,
      });
    }

    /* ---------------------------------------------------------------------- */
    /* DISPLAY RESULTS                                                        */
    /* ---------------------------------------------------------------------- */

    console.log("\nCOLLECTION INDEX SUMMARY\n");

    console.table(collectionSummary);

    console.log("\nALL DATABASE INDEXES\n");

    console.table(indexRows);

    console.log("\nUNIQUE INDEX CONSTRAINTS\n");

    console.table(uniqueIndexRows);

    console.log("\nPROPOSED INDEX REQUIREMENTS\n");

    console.table(requirementRows);

    console.log("\nPOSSIBLE PREFIX INDEX OVERLAPS\n");

    console.table(prefixOverlapRows);

    console.log("\nMISSING COLLECTIONS\n");

    console.table(
      missingCollections.map((collection) => ({
        collection,
        status: "NOT_PRESENT",
      })),
    );

    console.log("\nDATABASE INDEX AUDIT SUMMARY\n");

    console.table({
      requestedCollections: COLLECTIONS.length,
      inspectedCollections: collectionSummary.length,
      missingCollections: missingCollections.length,
      totalIndexes,
      totalUniqueIndexes,
      totalBusinessIndexes,
      proposedRequirements: REQUIREMENTS.length,
      matchingRequirements,
      missingRequirements,
      optionMismatches,
      unavailableRequirements,
      possiblePrefixOverlaps: prefixOverlapRows.length,
    });

    console.log("\nAUDIT COMPLETED: No database changes made.");
  } finally {
    await mongoose.disconnect();
  }
}

/* ========================================================================== */
/* EXECUTION                                                                  */
/* ========================================================================== */

auditPurchaseIndexes().catch((error: unknown) => {
  if (error instanceof Error) {
    const safeMessage = error.message.replace(
      /mongodb(?:\+srv)?:\/\/[^\s"'`]+/gi,
      "[REDACTED_MONGODB_URI]",
    );

    console.error("\nDATABASE INDEX AUDIT FAILED");

    console.error("Error name:", error.name);

    console.error("Error message:", safeMessage);
  } else {
    console.error("\nDATABASE INDEX AUDIT FAILED: Unknown error");
  }

  process.exitCode = 1;
});
