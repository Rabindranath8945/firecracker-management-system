import jwt, { type SignOptions } from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import { env } from "../../../config/env.js";
export interface JwtPayload {
  userId: string;
  deviceId: string;
  role: string;
  sessionId: string;
}
type Claims = JwtPayload & { exp: number; tokenUse: "access" | "refresh" };
function secret(use: "access" | "refresh") {
  const a = env.ACCESS_TOKEN_SECRET,
    r = env.REFRESH_TOKEN_SECRET;
  if (
    !a ||
    !r ||
    a === r ||
    (env.NODE_ENV === "production" &&
      (Buffer.byteLength(a) < 32 || Buffer.byteLength(r) < 32))
  )
    throw new Error(
      "Configure distinct JWT secrets (32 bytes minimum in production).",
    );
  return use === "access" ? a : r;
}
function sign(payload: JwtPayload, use: "access" | "refresh") {
  return jwt.sign({ ...payload, tokenUse: use }, secret(use), {
    algorithm: "HS256",
    issuer: "onehub",
    audience: "onehub-api",
    jwtid: randomUUID(),
    expiresIn: (use === "access"
      ? env.ACCESS_TOKEN_EXPIRES
      : env.REFRESH_TOKEN_EXPIRES) as SignOptions["expiresIn"],
  });
}
function verify(token: string, use: "access" | "refresh"): Claims {
  const p = jwt.verify(token, secret(use), {
    algorithms: ["HS256"],
    issuer: "onehub",
    audience: "onehub-api",
  });
  if (
    typeof p !== "object" ||
    p.tokenUse !== use ||
    typeof p.userId !== "string" ||
    !/^[a-f0-9]{24}$/i.test(p.userId) ||
    typeof p.sessionId !== "string" ||
    !/^[a-f0-9]{24}$/i.test(p.sessionId) ||
    typeof p.deviceId !== "string" ||
    !p.deviceId ||
    typeof p.role !== "string" ||
    typeof p.exp !== "number" ||
    typeof p.jti !== "string"
  )
    throw new Error("Invalid token claims.");
  return p as Claims;
}
export const jwtProvider = {
  generateAccessToken: (p: JwtPayload) => sign(p, "access"),
  generateRefreshToken: (p: JwtPayload) => sign(p, "refresh"),
  verifyAccessToken: (t: string) => verify(t, "access"),
  verifyRefreshToken: (t: string) => verify(t, "refresh"),
  decode: (t: string) => jwt.decode(t),
};
