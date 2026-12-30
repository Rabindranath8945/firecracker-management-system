// Local Android acceptance server. Never import app/config before isolating env.
import { randomUUID } from "node:crypto";
import { readFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import mongoose from "mongoose";
import { parse } from "dotenv";

const host = process.env.ONEHUB_ANDROID_BIND ?? "";
const id = process.env.ONEHUB_ANDROID_TEST_ID ?? randomUUID().replace(/-/g, "");
const prefix = "onehub_android_test_";
const name = prefix + id;
const uri =
  "mongodb://127.0.0.1:27018/" +
  name +
  "?replicaSet=onehubTestRS&directConnection=true";
const port = 5001;
const flags = [
  "CATEGORY_CREATE",
  "TAXONOMY",
  "PRODUCT",
  "CUSTOMER",
  "SUPPLIER",
  "PURCHASE",
  "SUPPLIER_PAYMENT",
  "SALE",
  "CUSTOMER_PAYMENT",
  "EXPENSE",
];
const markerName = "onehub_android_test_marker";
let server: Server | undefined;
function privateHost(s: string) {
  const a = s.split(".").map(Number);
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(s) || a.some((n) => n < 0 || n > 255))
    return false;
  return (
    a[0] === 10 ||
    (a[0] === 192 && a[1] === 168) ||
    (a[0] === 172 && a[1] !== undefined && a[1] >= 16 && a[1] <= 31) ||
    s === "127.0.0.1"
  );
}
async function main() {
  if (!privateHost(host))
    throw new Error(
      "Set ONEHUB_ANDROID_BIND to the PC's actual private LAN IPv4 address (ipconfig).",
    );
  if (!/^[a-f0-9]{32}$/.test(id))
    throw new Error("Invalid local acceptance identifier.");
  // Read only the public OAuth audience from the original env. No token secret,
  // Atlas URI, email or other production config is copied or printed.
  const raw = await readFile(join(process.cwd(), ".env"), "utf8").catch(
    () => "",
  );
  const google = process.env.GOOGLE_CLIENT_ID || parse(raw).GOOGLE_CLIENT_ID;
  if (
    !google ||
    !/^[a-zA-Z0-9._-]+\.apps\.googleusercontent\.com$/.test(google)
  )
    throw new Error(
      "Valid Google OAuth client ID required (same audience as test app).",
    );
  const cwd = await mkdtemp(join(tmpdir(), "onehub-android-local-"));
  process.chdir(cwd);
  process.env.NODE_ENV = "test";
  process.env.PORT = String(port);
  process.env.MONGODB_URI = uri;
  process.env.GOOGLE_CLIENT_ID = google;
  process.env.ACCESS_TOKEN_SECRET =
    "local-test-access-" + randomUUID() + randomUUID();
  process.env.REFRESH_TOKEN_SECRET =
    "local-test-refresh-" + randomUUID() + randomUUID();
  process.env.ACCESS_TOKEN_EXPIRES = "15m";
  process.env.REFRESH_TOKEN_EXPIRES = "30d";
  process.env.CLIENT_URL = "http://localhost:3000";
  process.env.CORS_ORIGINS =
    "http://localhost,https://localhost,capacitor://localhost,http://localhost:3000";
  for (const key of Object.keys(process.env))
    if (key.startsWith("ONEHUB_SYNC_")) process.env[key] = "false";
  // This Phase 20 acceptance backend will not accept sync writes. Phase 21
  // explicitly enables these flags later in a separate verified operation.
  for (const flag of flags)
    process.env["ONEHUB_SYNC_" + flag + "_ENABLED"] = "false";
  await mongoose.connect(uri, {
    dbName: name,
    autoCreate: false,
    autoIndex: false,
    serverSelectionTimeoutMS: 5000,
  });
  const db = mongoose.connection.db;
  if (
    !db ||
    db.databaseName !== name ||
    mongoose.connection.host !== "127.0.0.1" ||
    mongoose.connection.port !== 27018 ||
    !/^onehub_android_test_[a-f0-9]{32}$/.test(name)
  )
    throw new Error("Unsafe database connection.");
  const hello = await db.admin().command({ hello: 1 });
  if (hello.setName !== "onehubTestRS" || hello.isWritablePrimary !== true)
    throw new Error("Expected writable local onehubTestRS primary.");
  const collections = await db.listCollections().toArray();
  if (collections.length) {
    if (!collections.some((c) => c.name === markerName))
      throw new Error("Refusing existing unmarked database.");
    const marker = await db
      .collection(markerName)
      .findOne({ kind: "onehub-android-acceptance", testId: id });
    if (!marker)
      throw new Error("Refusing database with incorrect acceptance marker.");
  } else {
    await db.createCollection(markerName);
    await db.collection(markerName).insertOne({
      kind: "onehub-android-acceptance",
      testId: id,
      createdAt: new Date(),
    });
  }
  // Import actual app after local-only DB and environment verified.
  const { default: app } = await import("../app.js");
  const { env } = await import("../config/env.js");
  if (env.MONGODB_URI !== uri || env.NODE_ENV !== "test")
    throw new Error("Unexpected loaded application environment.");
  const { SYNC_RECEIPT_COLLECTION, verifyReceiptStore } =
    await import("../modules/sync/repositories/sync-receipt.repository.js");
  if (SYNC_RECEIPT_COLLECTION !== "sync_receipts")
    throw new Error("Unexpected receipt collection name.");
  // App imports register model schemas. Provision on marked local DB only.
  const models = mongoose.modelNames();
  if (!models.length) throw new Error("Application models not loaded.");
  for (const modelName of models) {
    const model = mongoose.model(modelName);
    try {
      await model.createCollection();
    } catch (e) {
      if ((e as { code?: number }).code !== 48) throw e;
    }
    await model.createIndexes();
  }
  if (
    !(await db.listCollections({ name: SYNC_RECEIPT_COLLECTION }).toArray())
      .length
  )
    await db.createCollection(SYNC_RECEIPT_COLLECTION);
  await verifyReceiptStore();
  // Pull requires an actual collection, even for an empty entity.
  const expected = [
    "categories",
    "products",
    "customers",
    "suppliers",
    "purchases",
    "sales",
    "expenses",
    "settings",
    "users",
    "businesses",
  ];
  const actual = new Set(
    (await db.listCollections().toArray()).map((c) => c.name),
  );
  for (const key of expected)
    if (!actual.has(key))
      throw new Error("Required test collection missing: " + key);
  await new Promise<void>((resolve, reject) => {
    const listener = app.listen(port, host, () => resolve());
    server = listener;
    listener.once("error", reject);
  });
  console.log("ONEHUB ANDROID ACCEPTANCE — VERIFIED LOCAL ONLY");
  console.log("Database: " + name);
  console.log("Acceptance ID (reuse after backend restart): " + id);
  console.log("API: http://" + host + ":" + port + "/api/v1");
  console.log("Health: http://" + host + ":" + port + "/api/v1/health");
  console.log(
    "Registered models provisioned: " +
      models.length +
      "; sync upload flags OFF.",
  );
  console.log(
    "Use real Google login only on the test phone. Press Ctrl+C to stop; test records are retained.",
  );
}
async function stop() {
  if (server) await new Promise<void>((r) => server!.close(() => r()));
  await mongoose.disconnect();
}
main().catch(async (e) => {
  // Avoid printing URIs, token secrets or stack traces.
  console.error(
    "ANDROID ACCEPTANCE START FAILED:",
    e instanceof Error ? e.message : "Unknown failure",
  );
  await stop().catch(() => undefined);
  process.exitCode = 1;
});
process.once("SIGINT", () => {
  void stop().then(
    () => process.exit(0),
    () => process.exit(1),
  );
});
process.once("SIGTERM", () => {
  void stop().then(
    () => process.exit(0),
    () => process.exit(1),
  );
});
