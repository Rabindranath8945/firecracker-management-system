import { resolveBusinessWorkspace } from "./resolve-business-workspace.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
export async function requireOwnedWorkspace(userId: string) {
  const ws = await resolveBusinessWorkspace(userId);
  if (!ws || ws.ownerId !== userId)
    throw new ApiError(403, "Selected owned business required.");
  return ws;
}
