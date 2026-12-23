import mongoose from "mongoose";

import { connectDatabase } from "../config/database.js";

async function auditCategories() {
  try {
    await connectDatabase();

    const db = mongoose.connection.db;

    if (!db) {
      throw new Error("Database unavailable.");
    }

    const categories = await db
      .collection("categories")
      .find({})
      .sort({ name: 1 })
      .toArray();

    const businesses = await db
      .collection("businesses")
      .find({})
      .project({
        _id: 1,
        name: 1,
        businessId: 1,
        owner: 1,
      })
      .toArray();

    /* ---------------------------------------------------------------------- */
    /* SHOW BUSINESSES                                                        */
    /* ---------------------------------------------------------------------- */

    console.log("\nAVAILABLE BUSINESSES\n");

    console.table(
      businesses.map((business) => ({
        name: business.name,
        businessCode: business.businessId,
        mongoId: String(business._id),
      })),
    );

    /* ---------------------------------------------------------------------- */
    /* CHECK CATEGORY OWNERSHIP                                               */
    /* ---------------------------------------------------------------------- */

    const results = [];

    for (const category of categories) {
      const creator = category.createdBy
        ? await db.collection("users").findOne(
            {
              _id: category.createdBy,
            },
            {
              projection: {
                _id: 1,
                owner: 1,
              },
            },
          )
        : null;

      const candidates = creator
        ? businesses.filter(
            (business) =>
              String(business.owner) === String(creator._id) ||
              (creator.owner &&
                String(business.owner) === String(creator.owner)),
          )
        : [];

      results.push({
        category: category.name,

        code: category.categoryCode,

        possibleBusiness:
          candidates.map((business) => business.name).join(", ") ||
          "UNRESOLVED",

        status: category.businessId
          ? "ASSIGNED"
          : candidates.length === 1
            ? "REVIEW REQUIRED"
            : "UNRESOLVED",
      });
    }

    console.log("\nCATEGORY OWNERSHIP AUDIT\n");

    console.table(results);
  } finally {
    await mongoose.disconnect();
  }
}

auditCategories().catch(() => {
  console.error("Category audit failed.");

  process.exitCode = 1;
});
