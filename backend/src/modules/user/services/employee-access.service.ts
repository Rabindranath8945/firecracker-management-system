import { Types } from "mongoose";
import { z } from "zod";
import { User } from "../models/user.model.js";
import { Session } from "../../auth/models/session.model.js";
import { requireOwnedWorkspace } from "../../business/utils/require-owned-workspace.js";
import { USER_PERMISSIONS } from "../constants/user.constants.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
const schema = z
  .object({
    firstName: z.string().trim().min(1).max(100).optional(),
    lastName: z.string().trim().max(100).optional(),
    mobile: z.string().trim().max(30).optional(),
    role: z.enum(["MANAGER", "CASHIER", "INVENTORY", "CUSTOM"]).optional(),
    permissions: z
      .array(z.enum(USER_PERMISSIONS))
      .max(USER_PERMISSIONS.length)
      .optional(),
  })
  .strict();
const select = "-googleId -deviceId -tokenVersion";
async function scope(user: string, id?: string) {
  await requireOwnedWorkspace(user);
  if (id && !Types.ObjectId.isValid(id))
    throw new ApiError(404, "Employee not found.");
  return {
    owner: user,
    isOwner: false,
    role: { $ne: "OWNER" as const },
    ...(id ? { _id: id } : {}),
  };
}
export const employeeAccess = {
  async list(user: string) {
    return User.find(await scope(user))
      .select(select)
      .sort({ firstName: 1 })
      .limit(500);
  },
  async get(user: string, id: string) {
    const result = await User.findOne(await scope(user, id)).select(select);
    if (!result) throw new ApiError(404, "Employee not found.");
    return result;
  },
  async update(user: string, id: string, body: unknown) {
    const data = schema.parse(body);
    const result = await User.findOneAndUpdate(
      await scope(user, id),
      { $set: { ...data, updatedBy: user } },
      { returnDocument: "after", runValidators: true },
    ).select(select);
    if (!result) throw new ApiError(404, "Employee not found.");
    return result;
  },
  async setStatus(user: string, id: string, disableOnly = false) {
    const filter = await scope(user, id),
      target = await User.findOne(filter);
    if (!target) throw new ApiError(404, "Employee not found.");
    const enabled = !disableOnly && !target.isActive;
    const result = await User.findOneAndUpdate(
      { ...filter, isActive: target.isActive, status: target.status },
      {
        $set: {
          isActive: enabled,
          status: enabled ? "ACTIVE" : "INACTIVE",
          updatedBy: user,
        },
      },
      { returnDocument: "after" },
    ).select(select);
    if (!result) throw new ApiError(409, "Employee changed; retry.");
    if (!enabled)
      await Session.updateMany(
        { userId: id },
        {
          $set: { isActive: false },
          $unset: { refreshToken: 1, refreshTokenHash: 1 },
        },
      );
    return result;
  },
};
