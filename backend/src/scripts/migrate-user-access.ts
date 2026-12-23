import mongoose, { Types } from "mongoose";

import { mkdir, writeFile } from "node:fs/promises";

import { join } from "node:path";

import { connectDatabase } from "../config/database.js";

/* ========================================================================== */
/* CONFIGURATION                                                              */
/* ========================================================================== */

const APPLY = process.argv.includes("--apply");

const EXPECTED_OWNERS = [
  {
    userId: "6a4e039ddb52c4dba3b0dcd1",

    businessId: "6a64e270d5255ec23faeec6c",

    businessName: "Mahendra Tech Solutions",
  },
  {
    userId: "6a64d5197c007c34aba93eb6",

    businessId: "6b2690d38db181298a8d068c",

    businessName: "Spandan Grocery",
  },
] as const;

/* ========================================================================== */
/* TYPES                                                                      */
/* ========================================================================== */

interface UserRecord {
  _id: Types.ObjectId;

  role?: string;

  status?: string;

  isActive?: boolean;

  isOwner?: boolean;

  owner?: Types.ObjectId | null;

  currentBusiness?: Types.ObjectId | null;

  updatedAt?: Date;
}

interface BusinessRecord {
  _id: Types.ObjectId;

  owner: Types.ObjectId;

  name: string;

  status?: string;

  isActive?: boolean;
}

interface UserAccessUpdate {
  status?: "ACTIVE";

  isOwner?: true;

  owner?: null;
}

interface UserMigrationItem {
  userId: Types.ObjectId;

  businessId: Types.ObjectId;

  businessName: string;

  previous: UserRecord;

  changes: UserAccessUpdate;

  action: "UPDATE" | "ALREADY_MIGRATED";
}

/* ========================================================================== */
/* MIGRATION                                                                  */
/* ========================================================================== */

async function migrateUserAccess(): Promise<void> {
  try {
    await connectDatabase();

    const db = mongoose.connection.db;

    if (!db) {
      throw new Error("Database unavailable.");
    }

    const users = db.collection<UserRecord>("users");

    const businesses = db.collection<BusinessRecord>("businesses");

    /* ---------------------------------------------------------------------- */
    /* PREPARE MIGRATION PLAN                                                 */
    /* ---------------------------------------------------------------------- */

    const migrationPlan: UserMigrationItem[] = [];

    for (const expected of EXPECTED_OWNERS) {
      const userId = new Types.ObjectId(expected.userId);

      const businessId = new Types.ObjectId(expected.businessId);

      const user = await users.findOne({
        _id: userId,
      });

      if (!user) {
        throw new Error(`Expected user not found: ${expected.userId}`);
      }

      /* VERIFY OWNER ROLE */

      if (user.role !== "OWNER") {
        throw new Error(`Unexpected user role: ${expected.userId}`);
      }

      /* NEVER ACTIVATE DISABLED USERS */

      if (user.isActive !== true) {
        throw new Error(`User is not active: ${expected.userId}`);
      }

      /* NEVER OVERRIDE EXISTING INACTIVE STATUS */

      if (user.status !== undefined && user.status !== "ACTIVE") {
        throw new Error(`Existing account status conflict: ${expected.userId}`);
      }

      /* NEVER OVERRIDE CONFLICTING OWNER FLAG */

      if (user.isOwner !== undefined && user.isOwner !== true) {
        throw new Error(`Existing owner flag conflict: ${expected.userId}`);
      }

      /* VERIFY OWNER RELATIONSHIP */

      if (user.owner !== undefined && user.owner !== null) {
        throw new Error(`Unexpected owner relationship: ${expected.userId}`);
      }

      /* VERIFY CURRENT BUSINESS */

      if (
        !(user.currentBusiness instanceof Types.ObjectId) ||
        !user.currentBusiness.equals(businessId)
      ) {
        throw new Error(`Current business mismatch: ${expected.userId}`);
      }

      /* VERIFY ACTUAL BUSINESS OWNERSHIP */

      const business = await businesses.findOne({
        _id: businessId,

        owner: userId,

        name: expected.businessName,

        isActive: true,

        status: "ACTIVE",
      });

      if (!business) {
        throw new Error(
          `Business ownership verification failed: ${expected.businessName}`,
        );
      }

      /* PREPARE ONLY MISSING FIELDS */

      const changes: UserAccessUpdate = {};

      if (user.status === undefined) {
        changes.status = "ACTIVE";
      }

      if (user.isOwner === undefined) {
        changes.isOwner = true;
      }

      if (user.owner === undefined) {
        changes.owner = null;
      }

      migrationPlan.push({
        userId,

        businessId,

        businessName: business.name,

        previous: user,

        changes,

        action: Object.keys(changes).length > 0 ? "UPDATE" : "ALREADY_MIGRATED",
      });
    }

    /* ---------------------------------------------------------------------- */
    /* DISPLAY MIGRATION PLAN                                                 */
    /* ---------------------------------------------------------------------- */

    console.log("\nUSER ACCESS MIGRATION PLAN\n");

    console.table(
      migrationPlan.map((item) => ({
        userId: item.userId.toString(),

        business: item.businessName,

        previousStatus: item.previous.status ?? "MISSING",

        previousIsOwner: item.previous.isOwner ?? "MISSING",

        changes: JSON.stringify(item.changes),

        action: item.action,
      })),
    );

    const pending = migrationPlan.filter((item) => item.action === "UPDATE");

    console.table({
      verifiedOwners: migrationPlan.length,

      pendingMigration: pending.length,

      alreadyMigrated: migrationPlan.length - pending.length,
    });

    /* ---------------------------------------------------------------------- */
    /* PREVIEW MODE                                                           */
    /* ---------------------------------------------------------------------- */

    if (!APPLY) {
      console.log("\nPREVIEW MODE: No database changes made.");

      return;
    }

    if (pending.length === 0) {
      console.log("\nAll expected owners are already migrated.");

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* BACKUP ACCESS FIELDS                                                   */
    /* ---------------------------------------------------------------------- */

    const backupDirectory = join(process.cwd(), "migration-backups");

    await mkdir(backupDirectory, {
      recursive: true,
    });

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");

    const backupPath = join(backupDirectory, `user-access-${timestamp}.json`);

    await writeFile(
      backupPath,

      JSON.stringify(
        {
          createdAt: new Date(),

          collection: "users",

          records: migrationPlan.map((item) => ({
            userId: item.userId.toString(),

            businessId: item.businessId.toString(),

            previous: {
              role: item.previous.role,

              isActive: item.previous.isActive,

              status: item.previous.status,

              isOwner: item.previous.isOwner,

              owner: item.previous.owner,

              currentBusiness: item.previous.currentBusiness,

              updatedAt: item.previous.updatedAt,
            },

            missingFields: ["status", "isOwner", "owner"].filter(
              (field) =>
                !Object.prototype.hasOwnProperty.call(item.previous, field),
            ),

            changes: item.changes,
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
          for (const item of migrationPlan) {
            /* REVERIFY BUSINESS OWNERSHIP */

            const business = await businesses.findOne(
              {
                _id: item.businessId,

                owner: item.userId,

                name: item.businessName,

                status: "ACTIVE",

                isActive: true,
              },
              {
                session,
              },
            );

            if (!business) {
              throw new Error(
                `Business ownership changed: ${item.businessName}`,
              );
            }

            /* UPDATE ONLY PENDING RECORDS */

            if (item.action === "ALREADY_MIGRATED") {
              continue;
            }

            const result = await users.updateOne(
              {
                _id: item.userId,

                role: "OWNER",

                isActive: true,

                currentBusiness: item.businessId,

                status:
                  item.previous.status === undefined
                    ? { $exists: false }
                    : item.previous.status,

                isOwner:
                  item.previous.isOwner === undefined
                    ? { $exists: false }
                    : item.previous.isOwner,

                owner:
                  item.previous.owner === undefined
                    ? { $exists: false }
                    : {
                        $eq: null,
                        $exists: true,
                      },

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
              throw new Error(
                `User migration failed or record changed: ${item.userId}`,
              );
            }
          }

          /* VERIFY BEFORE COMMIT */

          for (const item of migrationPlan) {
            const verified = await users.findOne(
              {
                _id: item.userId,

                role: "OWNER",

                status: "ACTIVE",

                isActive: true,

                isOwner: true,

                owner: {
                  $eq: null,
                  $exists: true,
                },

                currentBusiness: item.businessId,
              },
              {
                session,
              },
            );

            if (!verified) {
              throw new Error(`Final user verification failed: ${item.userId}`);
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
    /* POST MIGRATION VERIFICATION                                            */
    /* ---------------------------------------------------------------------- */

    const migratedUsers = await users
      .find({
        _id: {
          $in: migrationPlan.map((item) => item.userId),
        },
      })
      .toArray();

    console.log("\nFINAL USER ACCESS AUDIT\n");

    console.table(
      migratedUsers.map((user) => ({
        userId: user._id.toString(),

        role: user.role,

        status: user.status,

        isActive: user.isActive,

        isOwner: user.isOwner,

        owner: user.owner,

        currentBusiness: user.currentBusiness?.toString(),
      })),
    );

    const verifiedUsers = migratedUsers.filter(
      (user) =>
        user.role === "OWNER" &&
        user.status === "ACTIVE" &&
        user.isActive === true &&
        user.isOwner === true &&
        user.owner === null &&
        migrationPlan.some(
          (item) =>
            item.userId.equals(user._id) &&
            user.currentBusiness instanceof Types.ObjectId &&
            user.currentBusiness.equals(item.businessId),
        ),
    );

    if (verifiedUsers.length !== EXPECTED_OWNERS.length) {
      throw new Error("Post-migration verification failed.");
    }

    console.log("\nUSER ACCESS MIGRATION COMPLETED\n");

    console.table({
      expectedOwners: EXPECTED_OWNERS.length,

      verifiedOwners: verifiedUsers.length,

      migratedUsers: pending.length,

      pendingMigration: 0,
    });
  } finally {
    await mongoose.disconnect();
  }
}

/* ========================================================================== */
/* EXECUTE                                                                    */
/* ========================================================================== */

migrateUserAccess().catch((error: unknown) => {
  console.error("\nUSER ACCESS MIGRATION FAILED:", error);

  process.exitCode = 1;
});
