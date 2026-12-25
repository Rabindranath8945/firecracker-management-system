import { OAuth2Client } from "google-auth-library";
import { env } from "../../../config/env.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";
const client = new OAuth2Client();
export interface GoogleProfile {
  googleId: string;
  email: string;
  picture?: string;
  firstName: string;
  lastName: string;
}
export async function verifyGoogleToken(
  credential: string,
): Promise<GoogleProfile> {
  if (!env.GOOGLE_CLIENT_ID)
    throw new ApiError(503, "Google login is not configured.");
  try {
    const p = (
      await client.verifyIdToken({
        idToken: credential,
        audience: env.GOOGLE_CLIENT_ID,
      })
    ).getPayload();
    if (!p?.sub || !p.email || p.email_verified !== true)
      throw new Error("Unverified identity");
    return {
      googleId: p.sub,
      email: p.email.trim().toLowerCase(),
      picture: p.picture,
      firstName: p.given_name || p.name || p.email.split("@")[0] || "User",
      lastName: p.family_name || "",
    };
  } catch {
    throw new ApiError(401, "Invalid or expired Google credential.");
  }
}
