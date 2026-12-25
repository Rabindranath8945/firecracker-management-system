import type { NextFunction, Request, Response } from "express";
import { verifyLiveAccess } from "../services/auth.service.js";
export async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const match = /^Bearer ([^\s]+)$/.exec(req.headers.authorization ?? "");
  if (!match)
    return res.status(401).json({ success: false, message: "Unauthorized." });
  try {
    req.user = await verifyLiveAccess(match[1]);
    return next();
  } catch (e) {
    return next(e);
  }
}
