import { Types } from "mongoose";
import Security from "../models/security.model.js";
import { Session } from "../../auth/models/session.model.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { hashPin, verifyPin } from "../helpers/pin.js";
import { z } from "zod";
import {
  SECURITY_AUTO_LOCK,
  SECURITY_LOCK_TYPE,
  SECURITY_PLATFORM,
} from "../constants/security.constants.js";
const pin = z.string().regex(/^\d{4,6}$/);
const preferences = z
  .object({
    lockType: z.enum(SECURITY_LOCK_TYPE).optional(),
    appLockEnabled: z.boolean().optional(),
    autoLock: z.enum(SECURITY_AUTO_LOCK).optional(),
    requireSecurityForSensitiveActions: z.literal(true).optional(),
    currentPin: pin.optional(),
  })
  .strict();
const device = z
  .object({
    deviceId: z.string().max(256).optional(),
    deviceName: z.string().max(100).optional(),
    platform: z.enum(SECURITY_PLATFORM).optional(),
    osVersion: z.string().max(100).optional(),
    appVersion: z.string().max(100).optional(),
  })
  .strict();
const revoke = {
  $set: { isActive: false },
  $unset: { refreshToken: 1, refreshTokenHash: 1 },
};
function validId(id: string) {
  if (!Types.ObjectId.isValid(id))
    throw new ApiError(404, "Security settings not found.");
  return id;
}
class SecurityService {
  async initialize(data: {
    user: Types.ObjectId;
    businessId: string;
    createdBy: Types.ObjectId;
  }) {
    const s = await Security.findOneAndUpdate(
      { user: data.user },
      { $setOnInsert: data },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true },
    );
    return this.getById(String(s!._id), String(data.user));
  }
  private async own(user: string, id?: string) {
    const s = await Security.findOne({
      user,
      isActive: true,
      ...(id ? { _id: validId(id) } : {}),
    });
    if (!s) throw new ApiError(404, "Security settings not found.");
    return s;
  }
  async get(user: string, id?: string) {
    const s = await this.own(user, id);
    const sessions = await Session.find({
      userId: user,
      isActive: true,
      expiresAt: { $gt: new Date() },
      refreshTokenHash: { $type: "string" },
    })
      .select("_id deviceId expiresAt updatedAt")
      .lean();
    return {
      _id: s._id,
      user: s.user,
      businessId: s.businessId,
      lockType: s.lockType,
      appLockEnabled: s.appLockEnabled,
      autoLock: s.autoLock,
      requireSecurityForSensitiveActions: s.requireSecurityForSensitiveActions,
      hasPin: !!s.pinHash,
      devices: s.devices.map((d) => ({
        deviceId: d.deviceId,
        deviceName: d.deviceName,
        platform: d.platform,
        osVersion: d.osVersion,
        appVersion: d.appVersion,
        biometricEnabled: false,
        trusted: false,
        status: sessions.some((x) => x.deviceId === d.deviceId)
          ? "ACTIVE"
          : "LOGGED_OUT",
        lastLoginAt: d.lastLoginAt,
        lastActiveAt: d.lastActiveAt,
      })),
      sessions: sessions.map((x) => ({
        sessionId: String(x._id),
        deviceId: x.deviceId,
        expiresAt: x.expiresAt,
        status: "ACTIVE",
        loginProvider: "GOOGLE",
      })),
      isActive: s.isActive,
    };
  }
  async getById(id: string, user: string) {
    return this.get(user, id);
  }
  async getByUser(user: string) {
    return this.get(user);
  }
  private async reserve(user: string, id: string, value: string) {
    for (let i = 0; i < 5; i++) {
      const s = await this.own(user, id);
      if (!s.pinHash) throw new ApiError(409, "PIN not configured.");
      const now = new Date(),
        expired = !s.pinAttemptUntil || s.pinAttemptUntil <= now;
      const n = expired ? 0 : (s.pinAttempts ?? 0);
      if (n >= 5)
        throw new ApiError(429, "Too many PIN attempts. Wait 15 minutes.");
      const until = expired
        ? new Date(now.getTime() + 900000)
        : s.pinAttemptUntil;
      const filter = {
        _id: s._id,
        user,
        isActive: true,
        pinHash: s.pinHash,
        pinAttempts: s.pinAttempts ?? { $exists: false },
        pinAttemptUntil: s.pinAttemptUntil ?? null,
      };
      const update = await Security.updateOne(filter, {
        $set: { pinAttempts: n + 1, pinAttemptUntil: until },
      });
      if (!update.modifiedCount) continue;
      if (!(await verifyPin(value, s.pinHash)))
        throw new ApiError(403, "Invalid PIN.");
      await Security.updateOne(
        { ...filter, pinAttempts: n + 1, pinAttemptUntil: until },
        { $set: { pinAttempts: 0, pinAttemptUntil: null } },
      );
      return s.pinHash;
    }
    throw new ApiError(409, "Concurrent PIN attempt. Retry later.");
  }
  async verifyPin(id: string, user: string, body: unknown) {
    const b = z.object({ pin }).strict().parse(body);
    await this.reserve(user, id, b.pin);
    return { success: true, message: "PIN verified successfully." };
  }
  async setPin(id: string, user: string, body: unknown) {
    const b = z
        .object({ pin, currentPin: pin.optional() })
        .strict()
        .parse(body),
      s = await this.own(user, id);
    const old = s.pinHash;
    if (old) {
      if (!b.currentPin) throw new ApiError(403, "Current PIN required.");
      if ((await this.reserve(user, id, b.currentPin)) !== old)
        throw new ApiError(409, "PIN changed.");
    }
    const result = await Security.updateOne(
      { _id: s._id, user, isActive: true, pinHash: old },
      {
        $set: {
          pinHash: await hashPin(b.pin),
          pinAttempts: 0,
          pinAttemptUntil: null,
        },
      },
    );
    if (!result.modifiedCount) throw new ApiError(409, "PIN changed.");
    return this.get(user, id);
  }
  async update(id: string, user: string, body: unknown) {
    const { currentPin, ...b } = preferences.parse(body),
      s = await this.own(user, id);
    if (s.pinHash) {
      if (!currentPin) throw new ApiError(403, "Current PIN required.");
      if ((await this.reserve(user, id, currentPin)) !== s.pinHash)
        throw new ApiError(409, "PIN changed.");
    }
    if (
      (b.lockType === "PIN" || b.lockType === "PIN_AND_BIOMETRIC") &&
      !s.pinHash
    )
      throw new ApiError(409, "Set a PIN first.");
    const r = await Security.updateOne(
      { _id: s._id, user, isActive: true, pinHash: s.pinHash },
      { $set: { ...b, updatedBy: user } },
      { runValidators: true },
    );
    if (!r.matchedCount) throw new ApiError(409, "Security settings changed.");
    return this.get(user, id);
  }
  async registerDevice(
    id: string,
    user: string,
    current: string,
    body: unknown,
  ) {
    const b = device.parse(body);
    await this.own(user, id);
    if (b.deviceId && b.deviceId !== current)
      throw new ApiError(403, "Only current device may be registered.");
    const data = {
      deviceId: current,
      deviceName: b.deviceName ?? "Device",
      platform: b.platform ?? "WEB",
      osVersion: b.osVersion ?? "",
      appVersion: b.appVersion ?? "",
      trusted: false,
      biometricEnabled: false,
      pinEnabled: false,
      current: false,
      status: "ACTIVE",
      ipAddress: "",
      lastLoginAt: new Date(),
      lastActiveAt: new Date(),
    };
    // Atomic replacement avoids duplicate devices on concurrent registration.
    await Security.collection.updateOne(
      {
        _id: new Types.ObjectId(id),
        user: new Types.ObjectId(user),
        isActive: true,
      },
      [
        {
          $set: {
            devices: {
              $concatArrays: [
                {
                  $filter: {
                    input: { $ifNull: ["$devices", []] },
                    as: "d",
                    cond: { $ne: ["$$d.deviceId", { $literal: current }] },
                  },
                },
                { $literal: [data] },
              ],
            },
          },
        },
      ],
    );
    return this.get(user, id);
  }
  async removeDevice(id: string, user: string, deviceId?: string) {
    await this.own(user, id);
    await Session.updateMany(
      { userId: user, ...(deviceId ? { deviceId } : {}) },
      revoke,
    );
    await Security.updateOne(
      { _id: id, user },
      deviceId
        ? { $pull: { devices: { deviceId } } }
        : { $set: { devices: [] } },
    );
    return this.get(user, id);
  }
  async logoutAll(id: string, user: string, sessionId?: string) {
    await this.own(user, id);
    await Session.updateMany(
      { userId: user, ...(sessionId ? { _id: validId(sessionId) } : {}) },
      revoke,
    );
    return this.get(user, id);
  }
}
export default new SecurityService();
