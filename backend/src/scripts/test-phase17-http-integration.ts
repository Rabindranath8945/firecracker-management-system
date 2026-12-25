// Local disposable HTTP integration test. Never start the production server.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import mongoose, { Types } from "mongoose";

const dbName = "onehub_http_test_" + randomUUID().replace(/-/g, "");
const uri =
  "mongodb://127.0.0.1:27018/" +
  dbName +
  "?replicaSet=onehubTestRS&directConnection=true";
const originalCwd = process.cwd();
let tempDir: string | undefined;
let server: Server | undefined;
let safeDatabase = false;
let base = "";
let requests = 0;
const configOrigin = "https://onehub-test.example.invalid";

function record(value: unknown): Record<string, unknown> {
  assert.ok(
    value && typeof value === "object" && !Array.isArray(value),
    "Expected response object",
  );
  return value as Record<string, unknown>;
}
function text(value: unknown): string {
  assert.equal(typeof value, "string");
  return value as string;
}
async function request(
  method: string,
  path: string,
  status: number,
  token?: string,
  body?: unknown,
  origin?: string,
  raw?: string,
) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (origin) headers.Origin = origin;
  if (body !== undefined || raw !== undefined)
    headers["Content-Type"] = "application/json";
  const response = await fetch(base + path, {
    method,
    headers,
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    signal: AbortSignal.timeout(20000),
  });
  requests++;
  const payload: unknown = await response.json();
  const data = record(payload);
  assert.equal(
    response.status,
    status,
    method + " " + path + ": " + String(data.message ?? response.status),
  );
  assert.equal(
    data.success,
    status < 400,
    method + " " + path + " success envelope",
  );
  assert.equal(response.headers.get("x-powered-by"), null);
  assert.ok(
    response.headers.get("x-content-type-options"),
    "Security headers missing",
  );
  if (path.startsWith("/api/v1/"))
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  return { data: data.data, headers: response.headers, payload: data };
}
const api = "/api/v1";
const dup = (e: unknown) =>
  !!e && typeof e === "object" && "code" in e && e.code === 11000;
async function main() {
  // An empty working directory prevents dotenv from loading the real backend .env and
  // keeps app-created upload directories out of the installed source tree.
  tempDir = await mkdtemp(join(tmpdir(), "onehub-http-"));
  process.chdir(tempDir);
  process.env.NODE_ENV = "test";
  process.env.MONGODB_URI = uri;
  process.env.ACCESS_TOKEN_SECRET = "test-access-only-" + randomUUID();
  process.env.REFRESH_TOKEN_SECRET = "test-refresh-only-" + randomUUID();
  process.env.ACCESS_TOKEN_EXPIRES = "15m";
  process.env.REFRESH_TOKEN_EXPIRES = "30d";
  process.env.GOOGLE_CLIENT_ID = "test-only.invalid";
  process.env.CORS_ORIGINS = configOrigin;
  for (const name of Object.keys(process.env))
    if (name.startsWith("ONEHUB_SYNC_")) process.env[name] = "false";
  const { default: app } = await import("../app.js");
  const { User } = await import("../modules/user/models/user.model.js");
  const { default: Business } =
    await import("../modules/business/models/business.model.js");
  const { Session } = await import("../modules/auth/models/session.model.js");
  const { default: Category } =
    await import("../modules/category/models/category.model.js");
  const { default: SubCategory } =
    await import("../modules/sub-category/models/sub-category.model.js");
  const { default: Settings } =
    await import("../modules/settings/models/settings.model.js");
  const { default: Security } =
    await import("../modules/security/models/security.model.js");
  const { default: Notification } =
    await import("../modules/notification/models/notification.model.js");
  const { authService } =
    await import("../modules/auth/services/auth.service.js");
  const { default: security } =
    await import("../modules/security/services/security.service.js");
  const { default: notifications } =
    await import("../modules/notification/services/notification.service.js");

  await mongoose.connect(uri, {
    dbName,
    autoCreate: false,
    autoIndex: false,
    serverSelectionTimeoutMS: 5000,
  });
  const db = mongoose.connection.db!;
  const hello = await db.admin().command({ hello: 1 });
  assert.equal(hello.setName, "onehubTestRS");
  assert.equal(hello.isWritablePrimary, true);
  assert.equal(mongoose.connection.host, "127.0.0.1");
  assert.equal(mongoose.connection.port, 27018);
  assert.equal(db.databaseName, dbName);
  assert.match(dbName, /^onehub_http_test_[a-f0-9]{32}$/);
  assert.equal((await db.listCollections().toArray()).length, 0);
  safeDatabase = true;
  console.log("ONEHUB PHASE 17 HTTP TEST — LOCAL ONLY:", dbName);

  // Explicitly provision only test collections/indexes. No syncIndexes or drops of indexes.
  for (const model of [
    User,
    Business,
    Session,
    Category,
    SubCategory,
    Settings,
    Security,
    Notification,
  ]) {
    await model.createCollection();
    await model.createIndexes();
  }
  const ownerA = await User.create({
    googleId: "phase17-owner-a",
    email: "owner-a@example.test",
    firstName: "Owner A",
    deviceId: "a",
    isOwner: true,
  });
  const ownerB = await User.create({
    googleId: "phase17-owner-b",
    email: "owner-b@example.test",
    firstName: "Owner B",
    deviceId: "b",
    isOwner: true,
  });
  const a = await Business.create({
    businessId: "PH17-A",
    name: "Phase17 A",
    owner: ownerA._id,
  });
  const b = await Business.create({
    businessId: "PH17-B",
    name: "Phase17 B",
    owner: ownerB._id,
  });
  const a2 = await Business.create({
    businessId: "PH17-A2",
    name: "Phase17 A2",
    owner: ownerA._id,
  });
  const aid = String(a._id),
    bid = String(b._id),
    a2id = String(a2._id);
  await User.updateOne(
    { _id: ownerA._id },
    { $set: { currentBusiness: a._id } },
  );
  await User.updateOne(
    { _id: ownerB._id },
    { $set: { currentBusiness: b._id } },
  );
  const cashier = await User.create({
    googleId: "phase17-cashier",
    email: "cashier@example.test",
    firstName: "Cashier",
    deviceId: "c",
    owner: ownerA._id,
    role: "CASHIER",
    permissions: ["SALES"],
    currentBusiness: a._id,
  });
  const catA = await Category.create({
    businessId: a._id,
    createdBy: ownerA._id,
    categoryCode: "CAT0001",
    name: "Shared Category",
  });
  const catB = await Category.create({
    businessId: b._id,
    createdBy: ownerB._id,
    categoryCode: "CAT0001",
    name: "Shared Category",
  });
  await assert.rejects(
    Category.create({
      businessId: a._id,
      createdBy: ownerA._id,
      categoryCode: "CAT0002",
      name: "Shared Category",
    }),
    dup,
  );
  await assert.rejects(
    Category.create({
      businessId: a._id,
      createdBy: ownerA._id,
      categoryCode: "CAT0001",
      name: "Other Category",
    }),
    dup,
  );
  await SubCategory.create({
    businessId: a._id,
    category: catA._id,
    createdBy: ownerA._id,
    subCategoryCode: "SUB0001",
    name: "Shared Subcategory",
  });
  await SubCategory.create({
    businessId: b._id,
    category: catB._id,
    createdBy: ownerB._id,
    subCategoryCode: "SUB0001",
    name: "Shared Subcategory",
  });
  await assert.rejects(
    SubCategory.create({
      businessId: a._id,
      category: catA._id,
      createdBy: ownerA._id,
      subCategoryCode: "SUB0002",
      name: "Shared Subcategory",
    }),
    dup,
  );
  for (const [collection, keys] of [
    ["categories", ["businessId_1_name_1", "businessId_1_categoryCode_1"]],
    [
      "subcategories",
      ["businessId_1_subCategoryCode_1", "businessId_1_category_1_name_1"],
    ],
  ] as const) {
    const indexes = await db.collection(collection).indexes();
    for (const name of keys)
      assert.ok(
        indexes.some((i) => i.name === name && i.unique === true),
        "Missing unique index " + name,
      );
    assert.ok(
      !indexes.some(
        (i) =>
          i.unique === true && i.name !== "_id_" && !("businessId" in i.key),
      ),
      "Unexpected global unique index " + collection,
    );
  }
  console.log("STEP 17A — TAXONOMY INDEX AND DUPLICATE ASSERTIONS PASSED");

  // Trusted internal login is used only to construct real signed sessions for synthetic users.
  // This deliberately does not call external Google OAuth.
  const ta = await authService.startVerifiedSession(String(ownerA._id), "a");
  const tb = await authService.startVerifiedSession(String(ownerB._id), "b");
  const tc = await authService.startVerifiedSession(String(cashier._id), "c");
  const at = ta.accessToken,
    bt = tb.accessToken,
    ct = tc.accessToken;
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server!.once("listening", resolve);
    server!.once("error", reject);
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  base = "http://127.0.0.1:" + addr.port;

  await request("GET", "/api", 200);
  const health = await request(
    "GET",
    api + "/health",
    200,
    undefined,
    undefined,
    configOrigin,
  );
  assert.equal(health.payload.status, "UP");
  assert.equal(health.headers.get("access-control-allow-origin"), configOrigin);
  const foreign = await request(
    "GET",
    api + "/health",
    200,
    undefined,
    undefined,
    "https://foreign.invalid",
  );
  assert.equal(foreign.headers.get("access-control-allow-origin"), null);
  await request("GET", api + "/phase17-nonexistent", 404);
  await request(
    "POST",
    api + "/auth/google",
    400,
    undefined,
    undefined,
    undefined,
    "{",
  );
  const privatePaths = [
    "/auth/me",
    "/users/me",
    "/business/current",
    "/categories",
    "/sub-categories",
    "/products",
    "/customers",
    "/customer-payments",
    "/suppliers",
    "/supplier-payments",
    "/api/supplier-payments",
    "/purchases",
    "/sales",
    "/expenses",
    "/reports/overview",
    "/dashboard",
    "/settings",
    "/security",
    "/app-setup",
    "/notifications",
    "/invitations",
    "/sync/pull",
    "/import-export/export",
    "/backup/download",
    "/invoice/" + new Types.ObjectId() + "/pdf",
  ];
  for (const path of privatePaths) await request("GET", api + path, 401);
  await request("GET", api + "/auth/me", 401, "not-a-token");
  await request("GET", api + "/auth/me", 401, ta.refreshToken);
  const me = record((await request("GET", api + "/auth/me", 200, at)).data);
  assert.equal(me.id, String(ownerA._id));
  console.log(
    "STEP 17B — HTTP AUTHENTICATION, ROUTING AND ERROR ASSERTIONS PASSED",
  );

  const rows = record(
    (await request("GET", api + "/categories?businessId=" + bid, 200, at)).data,
  );
  assert.ok(Array.isArray(rows.items));
  const ids = rows.items.map((v) => String(record(v)._id));
  assert.ok(ids.includes(String(catA._id)));
  assert.ok(!ids.includes(String(catB._id)));
  await request("GET", api + "/categories/" + String(catB._id), 404, at);
  await request("PUT", api + "/categories/" + String(catB._id), 404, at, {
    name: "Denied mutation",
  });
  assert.equal((await Category.findById(catB._id))?.name, "Shared Category");
  await request("POST", api + "/categories", 400, at, { name: "" });
  await request("POST", api + "/categories", 403, ct, { name: "Forbidden" });
  await request("PATCH", api + "/business/" + bid + "/switch", 403, at);
  await request("PATCH", api + "/business/" + a2id + "/switch", 200, at);
  await request("GET", api + "/categories/" + String(catA._id), 404, at);
  await request("PATCH", api + "/business/" + aid + "/switch", 200, at);
  await request("GET", api + "/categories/" + String(catA._id), 200, at);
  // Verify settings and dashboard through the actual service/controller middleware.
  await request("POST", api + "/settings/initialize", 200, at, {});
  await request("POST", api + "/settings/initialize", 200, bt, {});
  const settingA = record(
    (await request("GET", api + "/settings", 200, at)).data,
  );
  const settingB = record(
    (await request("GET", api + "/settings", 200, bt)).data,
  );
  assert.equal(record(settingA.users).businessId, "PH17-A");
  assert.equal(record(settingB.users).businessId, "PH17-B");
  for (const path of [
    "/products",
    "/sub-categories",
    "/customers",
    "/suppliers",
    "/expenses",
    "/purchases",
    "/sales",
  ])
    await request("GET", api + path, 200, at);
  const dashboard = record(
    (await request("GET", api + "/dashboard", 200, at)).data,
  );
  assert.equal(record(dashboard.business).businessId, "PH17-A");
  await request("GET", api + "/reports/overview", 200, at);
  const canonical = await request("GET", api + "/supplier-payments", 200, at);
  const legacy = await request("GET", api + "/api/supplier-payments", 200, at);
  assert.deepEqual(canonical.data, legacy.data);
  for (const path of [
    "/reports/overview",
    "/dashboard",
    "/settings",
    "/expenses",
    "/customers",
    "/suppliers",
    "/supplier-payments",
    "/purchases",
    "/backup/download",
  ])
    await request("GET", api + path, 403, ct);
  await request("POST", api + "/backup/restore", 409, at, {});
  await request("POST", api + "/sync", 400, at, {});
  await request("POST", api + "/sync", 403, at, {
    businessId: bid,
    changes: [],
  });
  const empty = record(
    (
      await request("POST", api + "/sync", 200, at, {
        businessId: aid,
        changes: [],
      })
    ).data,
  );
  assert.equal(empty.syncedCount, 0);
  console.log(
    "STEP 17C — WORKSPACE, MODULE PERMISSION AND SYNC BOUNDARY ASSERTIONS PASSED",
  );

  const secA = await security.initialize({
    user: ownerA._id as Types.ObjectId,
    businessId: "PH17-A",
    createdBy: ownerA._id as Types.ObjectId,
  });
  const secB = await security.initialize({
    user: ownerB._id as Types.ObjectId,
    businessId: "PH17-B",
    createdBy: ownerB._id as Types.ObjectId,
  });
  const ownSecurity = await request(
    "GET",
    api + "/security/" + String(secA._id),
    200,
    at,
  );
  assert.ok(!JSON.stringify(ownSecurity.data).includes("pinHash"));
  await request("GET", api + "/security/" + String(secB._id), 404, at);
  const n = await notifications.create(
    String(ownerA._id),
    { type: "SYSTEM", title: "Test", message: "Local test notice" },
    aid,
    "phase17",
  );
  assert.ok(n);
  await request("GET", api + "/notifications/" + String(n._id), 200, at);
  await request("GET", api + "/notifications/" + String(n._id), 404, bt);
  await request(
    "PATCH",
    api + "/notifications/" + String(n._id) + "/read",
    404,
    bt,
    {},
  );
  await request("POST", api + "/notifications", 403, at, { title: "Injected" });
  await request(
    "PATCH",
    api + "/notifications/" + String(n._id) + "/read",
    200,
    at,
    {},
  );
  assert.equal((await Notification.findById(n._id))?.read, true);
  const rotated = record(
    (
      await request("POST", api + "/auth/refresh", 200, undefined, {
        refreshToken: ta.refreshToken,
      })
    ).data,
  );
  const access = text(rotated.accessToken),
    refresh = text(rotated.refreshToken);
  await request("POST", api + "/auth/refresh", 401, undefined, {
    refreshToken: ta.refreshToken,
  });
  await request("GET", api + "/auth/me", 200, access);
  await request("POST", api + "/auth/logout", 200, undefined, {
    refreshToken: refresh,
  });
  await request("GET", api + "/auth/me", 401, access);
  await request("GET", api + "/categories", 401, access);
  await request("GET", api + "/auth/me", 200, bt);
  console.log(
    "STEP 17D — SECURITY, NOTIFICATION AND SESSION REVOCATION ASSERTIONS PASSED",
  );
  console.log(
    "ALL PHASE 17 HTTP INTEGRATION ASSERTIONS PASSED — " +
      requests +
      " requests",
  );
}
main()
  .catch((error) => {
    // Do not dump request headers, JWTs, connection strings or full server payloads.
    console.error(error instanceof Error ? error.message : "Phase 17 failed");
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      if (server) {
        await new Promise<void>((resolve) => {
          server!.close(() => resolve());
          server!.closeAllConnections();
        });
      }
      if (
        safeDatabase &&
        mongoose.connection.db?.databaseName === dbName &&
        /^onehub_http_test_[a-f0-9]{32}$/.test(dbName) &&
        mongoose.connection.host === "127.0.0.1" &&
        mongoose.connection.port === 27018
      ) {
        await mongoose.connection.dropDatabase();
        console.log("Temporary HTTP test database removed.");
      }
    } finally {
      await mongoose.disconnect();
      process.chdir(originalCwd);
      if (tempDir) await rm(tempDir, { recursive: true, force: true });
    }
  });
