import { Types } from "mongoose";

import Business from "../models/business.model.js";

import { User } from "../../user/models/user.model.js";

import type { UserPermission } from "../../user/constants/user.constants.js";

export interface BusinessWorkspace {
  userId: string;
  businessId: string;
  ownerId: string;
}

/* -------------------------------------------------------------------------- */
/* RESOLVE VERIFIED BUSINESS WORKSPACE                                        */
/* -------------------------------------------------------------------------- */

export async function resolveBusinessWorkspace(
  userId: string,
  permission?: UserPermission,
): Promise<BusinessWorkspace | null> {
  if (!Types.ObjectId.isValid(userId)) {
    return null;
  }

  /* ------------------------------------------------------------------------ */
  /* VERIFY USER                                                              */
  /* ------------------------------------------------------------------------ */

  const user = await User.findById(userId)
    .select("_id owner currentBusiness role permissions status isActive")
    .lean();

  if (
    !user ||
    !user.isActive ||
    user.status !== "ACTIVE" ||
    !user.currentBusiness
  ) {
    return null;
  }

  /* ------------------------------------------------------------------------ */
  /* VERIFY BUSINESS                                                          */
  /* ------------------------------------------------------------------------ */

  const business = await Business.findOne({
    _id: user.currentBusiness,

    isActive: true,

    status: "ACTIVE",
  })
    .select("_id owner")
    .lean();

  if (!business) {
    return null;
  }

  const ownerId = String(business.owner);

  /* ------------------------------------------------------------------------ */
  /* VERIFY MEMBERSHIP                                                        */
  /* ------------------------------------------------------------------------ */

  const isOwner = ownerId === String(user._id);

  const isMember =
    user.role !== "OWNER" &&
    Boolean(user.owner) &&
    String(user.owner) === ownerId;

  if (!isOwner && !isMember) {
    return null;
  }

  /* ------------------------------------------------------------------------ */
  /* VERIFY PERMISSION                                                        */
  /* ------------------------------------------------------------------------ */
  if (
    !isOwner &&
    permission &&
    (!Array.isArray(user.permissions) || !user.permissions.includes(permission))
  ) {
    return null;
  }

  /* ------------------------------------------------------------------------ */
  /* RETURN VERIFIED WORKSPACE                                                */
  /* ------------------------------------------------------------------------ */

  return {
    userId: String(user._id),

    businessId: String(business._id),

    ownerId,
  };
}
