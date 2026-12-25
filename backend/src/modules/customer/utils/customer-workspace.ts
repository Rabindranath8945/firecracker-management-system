import { Types } from "mongoose";
import type { Request, Response } from "express";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";

export function customerScope(businessId: string) {
  if (typeof businessId !== "string" || !Types.ObjectId.isValid(businessId)) {
    throw new Error("Verified customer business scope required.");
  }
  return { businessId: new Types.ObjectId(businessId) };
}

export function assertCustomerWorkspace(
  workspace: BusinessWorkspace,
): BusinessWorkspace {
  if (
    !workspace ||
    !Types.ObjectId.isValid(workspace.userId) ||
    !Types.ObjectId.isValid(workspace.ownerId)
  ) {
    throw new Error("Verified business workspace required.");
  }
  customerScope(workspace.businessId);
  return workspace;
}

export function customerWorkspaceFor(
  req: Request,
  res: Response,
): BusinessWorkspace | null {
  if (!req.user?.userId) {
    res.status(401).json({ success: false, message: "Unauthorized" });
    return null;
  }
  const workspace = res.locals.businessWorkspace as
    | BusinessWorkspace
    | undefined;
  if (
    !workspace ||
    workspace.userId !== req.user.userId ||
    !Types.ObjectId.isValid(workspace.businessId) ||
    !Types.ObjectId.isValid(workspace.ownerId)
  ) {
    res
      .status(403)
      .json({ success: false, message: "Business access denied." });
    return null;
  }
  return workspace;
}
