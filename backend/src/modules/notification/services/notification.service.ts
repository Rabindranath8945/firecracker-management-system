import { Types, type ClientSession } from "mongoose";
import { createHash } from "node:crypto";
import Notification from "../models/notification.model.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { resolveBusinessWorkspace } from "../../business/utils/resolve-business-workspace.js";
import { User } from "../../user/models/user.model.js";
import type { UserPermission } from "../../user/constants/user.constants.js";
import {
  createNotificationSchema,
  type CreateNotificationInput,
} from "../validators/notification.validator.js";
const permissions = {
  LOW_STOCK: "PRODUCTS",
  BACKUP: "BACKUP",
  PURCHASE: "PURCHASES",
  SALES: "SALES",
  SYSTEM: "NOTIFICATIONS",
} as const satisfies Record<string, UserPermission>;
const validId = (id: string) => {
  if (!Types.ObjectId.isValid(id))
    throw new ApiError(404, "Notification not found.");
  return id;
};
class NotificationService {
  private async scope(userId: string) {
    const user = await User.findOne({
      _id: validId(userId),
      isActive: true,
      status: "ACTIVE",
    }).select("permissions");
    if (!user) throw new ApiError(403, "Inactive account.");
    const ws = await resolveBusinessWorkspace(userId);
    const clauses: Record<string, unknown>[] = [
      {
        scope: "ACCOUNT",
        type: { $in: ["SECURITY", "SYSTEM"] },
        businessId: null,
      },
    ];
    if (ws) {
      const allowed = Object.entries(permissions)
        .filter(
          ([, p]) => ws.ownerId === userId || user.permissions.includes(p),
        )
        .map(([t]) => t);
      if (allowed.length)
        clauses.push({
          scope: "BUSINESS",
          businessId: ws.businessId,
          type: { $in: allowed },
        });
    }
    return { createdBy: userId, dismissedAt: null, $or: clauses };
  }
  async get(user: string, limit = 100) {
    return this.latest(user, limit);
  }
  async latest(user: string, limit = 20) {
    return Notification.find(await this.scope(user))
      .sort({ createdAt: -1, _id: -1 })
      .limit(Number.isInteger(limit) ? Math.max(1, Math.min(limit, 100)) : 20);
  }
  async latestForUser(user: string, limit = 20) {
    return this.latest(user, limit);
  }
  async getById(id: string, user: string) {
    const n = await Notification.findOne({
      _id: validId(id),
      ...(await this.scope(user)),
    });
    if (!n) throw new ApiError(404, "Notification not found.");
    return n;
  }
  async unread(user: string) {
    return Notification.find({ ...(await this.scope(user)), read: false })
      .sort({ createdAt: -1 })
      .limit(100);
  }
  async unreadCount(user: string) {
    return Notification.countDocuments({
      ...(await this.scope(user)),
      read: false,
    });
  }
  async create(
    userId: string,
    input: CreateNotificationInput,
    businessId?: string,
    eventKey?: string,
    session?: ClientSession,
  ) {
    const data = createNotificationSchema.parse(input);
    validId(userId);
    if (businessId) validId(businessId);
    if (!businessId && data.type !== "SECURITY" && data.type !== "SYSTEM")
      throw new ApiError(400, "Business required for notification.");
    const doc = {
      ...data,
      createdBy: new Types.ObjectId(userId),
      ...(businessId
        ? {
            businessId: new Types.ObjectId(businessId),
            scope: "BUSINESS" as const,
          }
        : { scope: "ACCOUNT" as const }),
      read: false,
    };
    if (!eventKey) {
      const [n] = await Notification.create([doc], { session });
      return n;
    }
    const id = new Types.ObjectId(
      createHash("sha256")
        .update(
          JSON.stringify([userId, businessId ?? null, data.type, eventKey]),
        )
        .digest("hex")
        .slice(0, 24),
    );
    try {
      return await Notification.findOneAndUpdate(
        { _id: id, createdBy: userId, businessId: businessId ?? null },
        {
          $setOnInsert: {
            ...doc,
            eventKey,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        },
        {
          upsert: true,
          returnDocument: "after",
          session,
          setDefaultsOnInsert: true,
          timestamps: false,
        },
      ).exec();
    } catch (e) {
      if ((e as { code?: number }).code !== 11000 || session) throw e;
      const n = await Notification.findOne({
        _id: id,
        createdBy: userId,
        businessId: businessId ?? null,
      });
      if (!n) throw e;
      return n;
    }
  }
  async update(id: string, user: string, input: { read: boolean }) {
    if (typeof input.read !== "boolean")
      throw new ApiError(400, "Read must be boolean.");
    const n = await Notification.findOneAndUpdate(
      { _id: validId(id), ...(await this.scope(user)) },
      { $set: { read: input.read, updatedBy: user } },
      { returnDocument: "after" },
    );
    if (!n) throw new ApiError(404, "Notification not found.");
    return n;
  }
  async markRead(id: string, user: string) {
    return this.update(id, user, { read: true });
  }
  async markAllRead(user: string) {
    return Notification.updateMany(
      { ...(await this.scope(user)), read: false },
      { $set: { read: true, updatedBy: user } },
    );
  }
  async clear(user: string) {
    return Notification.updateMany(await this.scope(user), {
      $set: { dismissedAt: new Date(), updatedBy: user },
    });
  }
  async delete(id: string, user: string) {
    const n = await Notification.findOneAndUpdate(
      { _id: validId(id), ...(await this.scope(user)) },
      { $set: { dismissedAt: new Date(), updatedBy: user } },
      { returnDocument: "after" },
    );
    if (!n) throw new ApiError(404, "Notification not found.");
    return n;
  }
}
export default new NotificationService();
