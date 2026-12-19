import type { NextFunction, Request, Response } from "express";

import { jwtProvider } from "../providers/jwt.providers.js";

import { User } from "../../user/models/user.model.js";

export async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const authorization = req.headers.authorization;

  if (!authorization?.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized.",
    });
  }

  const token = authorization.slice(7);

  let payload: ReturnType<typeof jwtProvider.verifyAccessToken>;

  try {
    payload = jwtProvider.verifyAccessToken(token);
  } catch {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired token.",
    });
  }

  try {
    const user = await User.findById(payload.userId)
      .select("role isActive status")
      .lean()
      .exec();

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "User not found.",
      });
    }

    if (!user.isActive || user.status !== "ACTIVE") {
      return res.status(403).json({
        success: false,
        message: "Your account is inactive.",
      });
    }

    req.user = {
      userId: user._id.toString(),

      deviceId: payload.deviceId,

      role: user.role,
    };

    return next();
  } catch (error) {
    return next(error);
  }
}
