import { ApiError } from "../../../common/errors/ApiErrors.js";
import {
  resolveBusinessWorkspace,
  type BusinessWorkspace,
} from "../../business/utils/resolve-business-workspace.js";
import type { UserPermission } from "../../user/constants/user.constants.js";

// Route guards are retained. Verify the actor again at the service boundary.
export async function verifyExcelWorkspace(
  workspace: BusinessWorkspace,
  permission: UserPermission,
): Promise<void> {
  const verified = workspace?.userId
    ? await resolveBusinessWorkspace(workspace.userId, permission)
    : null;
  if (
    !verified ||
    verified.userId !== workspace.userId ||
    verified.businessId !== workspace.businessId ||
    verified.ownerId !== workspace.ownerId
  ) {
    throw new ApiError(403, "Import/export business access denied.");
  }
}

export function assertExcelRows(rows: unknown): void {
  if (
    !Array.isArray(rows) ||
    rows.length === 0 ||
    rows.length > 5000 ||
    rows.some((row) => !row || typeof row !== "object" || Array.isArray(row))
  ) {
    throw new ApiError(400, "Import requires 1–5000 valid rows.");
  }
}
