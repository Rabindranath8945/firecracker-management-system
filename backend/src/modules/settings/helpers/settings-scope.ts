import { Types, type ClientSession } from "mongoose";
import Business from "../../business/models/business.model.js";

// Workspace businessId is the MongoDB _id. Settings.users.businessId is
// the immutable public business code. Never compare those two directly.
export async function findSettingsBusiness(
  businessId: string,
  ownerId: string,
  session?: ClientSession,
) {
  if (!Types.ObjectId.isValid(businessId) || !Types.ObjectId.isValid(ownerId))
    throw new Error("Verified business and owner required.");
  const business = await Business.findOne({
    _id: new Types.ObjectId(businessId),
    owner: new Types.ObjectId(ownerId),
    isActive: true,
    status: "ACTIVE",
  })
    .session(session ?? null)
    .lean()
    .exec();
  if (
    !business ||
    typeof business.businessId !== "string" ||
    !business.businessId.trim()
  )
    throw new Error("Active business not found.");
  return business;
}

export async function settingsScopeForBusiness(
  businessId: string,
  ownerId: string,
  session?: ClientSession,
) {
  const business = await findSettingsBusiness(businessId, ownerId, session);
  return {
    "users.businessId": business.businessId,
    createdBy: new Types.ObjectId(ownerId),
    isActive: true,
  };
}
