import mongoose, { Types } from "mongoose";
import { createHash } from "node:crypto";
import { verifyGoogleToken } from "../providers/google.provider.js";
import { jwtProvider, type JwtPayload } from "../providers/jwt.providers.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import UserService from "../../user/services/user.service.js";
import { User, type IUser } from "../../user/models/user.model.js";
import { Session } from "../models/session.model.js";

export const hashRefreshToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const active = { isActive: true, status: "ACTIVE" as const };
const revoke = {
  $set: { isActive: false },
  $unset: { refreshToken: 1, refreshTokenHash: 1 },
};
function profile(user: IUser) {
  return {
    id: String(user._id),
    email: user.email,
    role: user.role,
    currentBusiness: user.currentBusiness ?? null,
    profilePicture: user.profilePicture,
    onboardingCompleted: user.onboardingCompleted,
    appLockEnabled: user.appLockEnabled,
    isActive: user.isActive,
  };
}
function tokens(payload: JwtPayload) {
  const accessToken = jwtProvider.generateAccessToken(payload),
    refreshToken = jwtProvider.generateRefreshToken(payload);
  return {
    accessToken,
    refreshToken,
    expiresAt: new Date(
      jwtProvider.verifyRefreshToken(refreshToken).exp * 1000,
    ),
  };
}
function claims(token: unknown) {
  if (typeof token !== "string" || token.length > 8192)
    throw new ApiError(401, "Invalid refresh token.");
  try {
    return jwtProvider.verifyRefreshToken(token);
  } catch {
    throw new ApiError(401, "Invalid or expired refresh token.");
  }
}
function sessionScope(p: JwtPayload) {
  return {
    _id: p.sessionId,
    userId: p.userId,
    deviceId: p.deviceId,
    isActive: true,
    expiresAt: { $gt: new Date() },
  };
}
export async function verifyLiveAccess(token: string) {
  let p: JwtPayload;
  try {
    p = jwtProvider.verifyAccessToken(token);
  } catch {
    throw new ApiError(401, "Invalid or expired token.");
  }
  if (
    !(await Session.exists({
      ...sessionScope(p),
      refreshTokenHash: { $type: "string" },
    }))
  )
    throw new ApiError(401, "Session expired or revoked.");
  const user = await User.findOne({ _id: p.userId, ...active }).select("role");
  if (!user) throw new ApiError(403, "User account is inactive.");
  return { userId: p.userId, deviceId: p.deviceId, role: user.role };
}
export default class AuthService {
  async googleLogin(credential: string, deviceId: string) {
    if (
      typeof credential !== "string" ||
      !credential ||
      credential.length > 16000 ||
      typeof deviceId !== "string" ||
      !deviceId.trim() ||
      deviceId.length > 256
    )
      throw new ApiError(400, "Valid credential and device ID required.");
    const g = await verifyGoogleToken(credential);
    let user = await User.findOne({ googleId: g.googleId });
    if (!user) {
      try {
        user = await User.create({
          googleId: g.googleId,
          email: g.email,
          firstName: g.firstName,
          lastName: g.lastName,
          profilePicture: g.picture,
          deviceId,
        });
      } catch (e) {
        if ((e as { code?: number }).code !== 11000) throw e;
        user = await User.findOne({ googleId: g.googleId });
        if (!user) throw new ApiError(409, "Account identity conflict.");
      }
    }
    return this.startVerifiedSession(String(user._id), deviceId);
  }
  // Internal only: called after trusted identity verification, never exposed as an endpoint.
  async startVerifiedSession(userId: string, deviceId: string) {
    if (
      !Types.ObjectId.isValid(userId) ||
      typeof deviceId !== "string" ||
      !deviceId.trim() ||
      deviceId.length > 256
    )
      throw new ApiError(400, "Invalid identity or device.");
    return mongoose.connection.transaction(async (s) => {
      const user = await User.findOneAndUpdate(
        { _id: userId, ...active },
        {
          $inc: { tokenVersion: 1 },
          $set: { lastLogin: new Date(), deviceId },
        },
        { session: s, returnDocument: "after" },
      );
      if (!user) throw new ApiError(403, "User account is inactive.");
      const id = new Types.ObjectId();
      const t = tokens({
        userId,
        deviceId,
        role: user.role,
        sessionId: String(id),
      });
      await Session.updateMany({ userId, isActive: true }, revoke, {
        session: s,
      });
      await Session.create(
        [
          {
            _id: id,
            userId,
            deviceId,
            refreshTokenHash: hashRefreshToken(t.refreshToken),
            expiresAt: t.expiresAt,
            isActive: true,
          },
        ],
        { session: s },
      );
      return {
        user: profile(user),
        accessToken: t.accessToken,
        refreshToken: t.refreshToken,
      };
    });
  }
  async refresh(refreshToken: string) {
    const p = claims(refreshToken);
    const user = await User.findOne({ _id: p.userId, ...active });
    if (!user) throw new ApiError(403, "User account is inactive.");
    const t = tokens({
      userId: p.userId,
      deviceId: p.deviceId,
      role: user.role,
      sessionId: p.sessionId,
    });
    const changed = await Session.findOneAndUpdate(
      { ...sessionScope(p), refreshTokenHash: hashRefreshToken(refreshToken) },
      {
        $set: {
          refreshTokenHash: hashRefreshToken(t.refreshToken),
          expiresAt: t.expiresAt,
        },
        $unset: { refreshToken: 1 },
      },
      { returnDocument: "after" },
    );
    if (!changed)
      throw new ApiError(
        401,
        "Session expired, revoked or refresh token already used.",
      );
    return { accessToken: t.accessToken, refreshToken: t.refreshToken };
  }
  async logout(refreshToken: string) {
    const p = claims(refreshToken);
    await Session.updateOne(
      { ...sessionScope(p), refreshTokenHash: hashRefreshToken(refreshToken) },
      revoke,
    );
    return true;
  }
  async me(userId: string) {
    const user = await User.findOne({ _id: userId, ...active });
    if (!user) throw new ApiError(401, "User not found.");
    return profile(user);
  }
  async completeOnboarding(userId: string) {
    const user = await UserService.completeOnboarding(userId);
    if (!user) throw new ApiError(401, "User not found.");
    return user;
  }
}
export const authService = new AuthService();
