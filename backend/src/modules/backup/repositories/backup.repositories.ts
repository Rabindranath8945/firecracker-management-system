import mongoose, { type ClientSession } from "mongoose";
import { ApiError } from "../../../common/errors/ApiErrors.js";

export function database() {
  const db = mongoose.connection.db;
  if (!db || mongoose.connection.readyState !== 1)
    throw new ApiError(503, "Database unavailable.");
  return db;
}

// No fallback to an inconsistent non-transactional read. A replica set is required.
export async function snapshot<T>(
  fn: (session: ClientSession) => Promise<T>,
): Promise<T> {
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(() => fn(session), {
      readConcern: { level: "snapshot" },
      readPreference: "primary",
      writeConcern: { w: "majority" },
    });
    if (result === undefined)
      throw new ApiError(503, "Backup snapshot unavailable.");
    return result;
  } finally {
    await session.endSession();
  }
}
