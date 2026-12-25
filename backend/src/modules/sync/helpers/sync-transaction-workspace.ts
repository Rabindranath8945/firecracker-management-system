import { Types, type ClientSession } from "mongoose";
import mongoose from "mongoose";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import type { UserPermission } from "../../user/constants/user.constants.js";

export async function verifyTransactionWorkspace(
  workspace: BusinessWorkspace,
  permission: UserPermission,
  session: ClientSession,
) {
  const db = mongoose.connection.db;
  if (!db) throw new ApiError(503, "Database unavailable.");
  const user = await db.collection("users").findOne(
    {
      _id: new Types.ObjectId(workspace.userId),
      currentBusiness: new Types.ObjectId(workspace.businessId),
      isActive: true,
      status: "ACTIVE",
    },
    { session, projection: { _id: 1, role: 1, owner: 1, permissions: 1 } },
  );
  const business = await db.collection("businesses").findOne(
    {
      _id: new Types.ObjectId(workspace.businessId),
      owner: new Types.ObjectId(workspace.ownerId),
      isActive: true,
      status: "ACTIVE",
    },
    { session, projection: { _id: 1, owner: 1 } },
  );
  const owner = user && String(user._id) === workspace.ownerId;
  const member =
    user && user.role !== "OWNER" && String(user.owner) === workspace.ownerId;
  if (
    !business ||
    !user ||
    (!owner &&
      (!member ||
        !Array.isArray(user.permissions) ||
        !user.permissions.includes(permission)))
  )
    throw new ApiError(403, "Sync permission denied in transaction.");
}
