import mongoose, { Types, type ClientSession } from "mongoose";
import { User } from "../../user/models/user.model.js";
import Settings from "../models/settings.model.js";
import { findSettingsBusiness } from "./settings-scope.js";
import { createDefaultSettings } from "./default-settings.js";

// Called for a verified owner or by the trusted new-business workflow.
// An existing record is returned unchanged. An inactive/wrong-owner
// record with the same public code is an explicit integrity failure.
export async function ensureOwnedBusinessSettings(
  businessId: string,
  ownerId: string,
  session?: ClientSession,
) {
  async function work(tx: ClientSession) {
    const business = await findSettingsBusiness(businessId, ownerId, tx);
    const existing = await Settings.findOne({
      "users.businessId": business.businessId,
    })
      .session(tx)
      .exec();
    if (existing) {
      if (String(existing.createdBy) !== ownerId || !existing.isActive)
        throw new Error(
          "Existing settings ownership or status requires review.",
        );
      return existing;
    }
    const owner = await User.findOne({
      _id: new Types.ObjectId(ownerId),
      status: "ACTIVE",
      isActive: true,
    })
      .session(tx)
      .lean()
      .exec();
    if (!owner) throw new Error("Active business owner not found.");
    const ownerName = owner.email?.trim();
    if (!ownerName) throw new Error("Business owner profile is incomplete.");
    const defaults = await createDefaultSettings(
      business.name,
      ownerName,
      business.phone ?? "",
      business.businessId,
    );
    const [created] = await Settings.create(
      [
        {
          ...defaults,
          business: {
            ...defaults.business,
            name: business.name,
            ownerName,
            phone: business.phone ?? "",
            email: business.email ?? "",
            address: business.address ?? "",
            businessType: business.type ?? "",
            logo: business.logo ?? "",
          },
          createdBy: new Types.ObjectId(ownerId),
        },
      ],
      { session: tx },
    );
    if (!created) throw new Error("Settings initialization failed.");
    return created;
  }
  if (session) {
    if (!session.inTransaction())
      throw new Error("Active settings transaction required.");
    return work(session);
  }
  const tx = await mongoose.startSession();
  try {
    return await tx.withTransaction(() => work(tx), {
      readPreference: "primary",
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" },
    });
  } catch (error) {
    // Concurrent initialization can win the existing unique public-code
    // constraint. Only return its record after verifying business/owner.
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 11000
    ) {
      const business = await findSettingsBusiness(businessId, ownerId);
      const settings = await Settings.findOne({
        "users.businessId": business.businessId,
        createdBy: ownerId,
        isActive: true,
      });
      if (settings) return settings;
    }
    throw error;
  } finally {
    await tx.endSession();
  }
}
