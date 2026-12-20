import mongoose, { Types } from "mongoose";

import { connectDatabase } from "../config/database.js";

/* ========================================================================== */
/* USER AUDIT                                                                 */
/* ========================================================================== */

async function auditUsers(): Promise<void> {
  try {
    await connectDatabase();

    const db = mongoose.connection.db;

    if (!db) {
      throw new Error("Database unavailable.");
    }

    const users = db.collection("users");

    const businesses = db.collection("businesses");

    const records = await users.find({}).toArray();

    const auditResults = [];

    for (const user of records) {
      const ownedBusinesses = await businesses
        .find({
          owner: user._id,
        })
        .toArray();

      const currentBusiness =
        user.currentBusiness instanceof Types.ObjectId
          ? await businesses.findOne({
              _id: user.currentBusiness,
            })
          : null;

      const verifiedOwner = user.role === "OWNER" && ownedBusinesses.length > 0;

      const missingFields: string[] = [];

      const requiredFields = [
        "status",
        "isOwner",
        "owner",
        "firstName",
        "lastName",
        "mobile",
        "onboardingCompleted",
      ];

      for (const field of requiredFields) {
        if (user[field] === undefined) {
          missingFields.push(field);
        }
      }

      auditResults.push({
        userId: user._id.toString(),

        role: user.role ?? "MISSING",

        isActive: user.isActive ?? "MISSING",

        status: user.status ?? "MISSING",

        isOwner: user.isOwner ?? "MISSING",

        verifiedOwner,

        ownedBusinesses: ownedBusinesses
          .map((business) => business.name)
          .join(", "),

        currentBusiness: currentBusiness?.name ?? "NONE",

        businessStatus: currentBusiness?.status ?? "MISSING",

        businessIsActive: currentBusiness?.isActive ?? "MISSING",

        missingFields: missingFields.join(", "),
      });
    }

    /* ---------------------------------------------------------------------- */
    /* DISPLAY RESULTS                                                        */
    /* ---------------------------------------------------------------------- */

    console.log("\nUSER OWNERSHIP AUDIT\n");

    console.table(auditResults);

    /* ---------------------------------------------------------------------- */
    /* SUMMARY                                                                */
    /* ---------------------------------------------------------------------- */

    console.log("\nAUDIT SUMMARY\n");

    console.table({
      totalUsers: records.length,

      ownerAccounts: records.filter((user) => user.role === "OWNER").length,

      verifiedOwners: auditResults.filter((user) => user.verifiedOwner).length,

      missingStatus: records.filter((user) => user.status === undefined).length,

      missingIsOwner: records.filter((user) => user.isOwner === undefined)
        .length,

      activeUsers: records.filter(
        (user) => user.isActive === true && user.status === "ACTIVE",
      ).length,

      inactiveUsers: records.filter(
        (user) =>
          user.isActive === false ||
          user.status === "INACTIVE" ||
          user.status === "SUSPENDED",
      ).length,

      usersWithMissingFields: auditResults.filter(
        (user) => user.missingFields.length > 0,
      ).length,
    });

    console.log("\nAUDIT COMPLETED: No database changes made.");
  } finally {
    await mongoose.disconnect();
  }
}

auditUsers().catch((error: unknown) => {
  console.error("\nUSER AUDIT FAILED:", error);

  process.exitCode = 1;
});
