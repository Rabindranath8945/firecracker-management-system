import mongoose from "mongoose";
import { env } from "./env.js";

export async function connectDatabase() {
  try {
    // Schema/index migrations are explicit operations. Never recreate retired
    // unique indexes as a side effect of normal application startup.
    await mongoose.connect(env.MONGODB_URI, {
      autoIndex: false,
      autoCreate: false,
    });

    console.log("✅ MongoDB Connected");
  } catch (error) {
    console.error("❌ MongoDB Connection Failed");

    // Connection errors may contain topology or connection details.
    console.error(
      error instanceof Error ? error.name : "Database connection error",
    );

    process.exit(1);
  }
}
