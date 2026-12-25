import { ApiError } from "../../../common/errors/ApiErrors.js";
import {
  resolveBusinessWorkspace,
  type BusinessWorkspace,
} from "../../business/utils/resolve-business-workspace.js";
import type { UserPermission } from "../../user/constants/user.constants.js";

function sameWorkspace(
  expected: BusinessWorkspace,
  actual: BusinessWorkspace | null,
): boolean {
  return (
    !!actual &&
    actual.userId === expected.userId &&
    actual.businessId === expected.businessId &&
    actual.ownerId === expected.ownerId
  );
}

export async function verifySyncWorkspace(
  workspace: BusinessWorkspace,
  requestedBusiness: string,
): Promise<void> {
  if (
    !workspace ||
    typeof workspace.userId !== "string" ||
    workspace.businessId !== requestedBusiness ||
    !sameWorkspace(workspace, await resolveBusinessWorkspace(workspace.userId))
  ) {
    throw new ApiError(
      403,
      "Sync business access denied. Select the queued business before syncing.",
    );
  }
}
export async function hasSyncPermission(
  workspace: BusinessWorkspace,
  permission: UserPermission,
): Promise<boolean> {
  return sameWorkspace(
    workspace,
    await resolveBusinessWorkspace(workspace.userId, permission),
  );
}
