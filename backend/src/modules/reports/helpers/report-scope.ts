import { Types } from "mongoose";
import type { BusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import Business from "../../business/models/business.model.js";
import { ReportRequestError } from "./report-values.js";

export async function reportScope(workspace: BusinessWorkspace) {
  if (
    !workspace ||
    !Types.ObjectId.isValid(workspace.businessId) ||
    !Types.ObjectId.isValid(workspace.ownerId) ||
    !Types.ObjectId.isValid(workspace.userId)
  ) {
    throw new ReportRequestError(
      "Verified report business workspace required.",
      403,
    );
  }
  const businessId = new Types.ObjectId(workspace.businessId);
  const business = await Business.exists({
    _id: businessId,
    owner: new Types.ObjectId(workspace.ownerId),
    isActive: true,
    status: "ACTIVE",
  });
  if (!business)
    throw new ReportRequestError("Active report business not found.", 403);
  return { businessId };
}
