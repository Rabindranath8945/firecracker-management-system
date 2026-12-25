import { Types, type ClientSession } from "mongoose";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import { denied } from "./backup-errors.js";
import { database } from "../repositories/backup.repositories.js";

// Recheck the actor, current business, business ownership and the explicit
// backup flag within the same read snapshot. Never trust request parameters.
export async function authorizeBackupWorkspace(
  workspace: BusinessWorkspace,
  session: ClientSession,
) {
  if (
    !workspace ||
    workspace.userId !== workspace.ownerId ||
    !/^[a-f0-9]{24}$/.test(workspace.userId) ||
    !/^[a-f0-9]{24}$/.test(workspace.businessId)
  )
    denied();
  const db = database();
  const owner = new Types.ObjectId(workspace.userId);
  const business = new Types.ObjectId(workspace.businessId);
  const user = await db.collection("users").findOne(
    {
      _id: owner,
      currentBusiness: business,
      status: "ACTIVE",
      isActive: true,
    },
    { session, projection: { _id: 1 } },
  );
  const activeBusiness = await db.collection("businesses").findOne(
    {
      _id: business,
      owner,
      status: "ACTIVE",
      isActive: true,
    },
    { session, projection: { businessId: 1 } },
  );
  if (
    !user ||
    !activeBusiness ||
    typeof activeBusiness.businessId !== "string" ||
    !activeBusiness.businessId.trim()
  )
    denied();
  const settings = await db
    .collection("settings")
    .find(
      {
        "users.businessId": activeBusiness.businessId,
        createdBy: owner,
        isActive: true,
      },
      { session, projection: { "dataManagement.backupEnabled": 1 } },
    )
    .limit(2)
    .toArray();
  if (
    settings.length !== 1 ||
    settings[0]?.dataManagement?.backupEnabled !== true
  )
    denied();
  return business;
}
