import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
const dbName = "onehub_sec_test_" + randomUUID().replace(/-/g, "");
const uri =
  "mongodb://127.0.0.1:27018/?replicaSet=onehubTestRS&directConnection=true";
process.env.ACCESS_TOKEN_SECRET = "local-test-only-access-" + randomUUID();
process.env.REFRESH_TOKEN_SECRET = "local-test-only-refresh-" + randomUUID();
process.env.MONGODB_URI = uri;
process.env.ACCESS_TOKEN_EXPIRES = "15m";
process.env.REFRESH_TOKEN_EXPIRES = "30d";
const denied = (e: unknown) =>
  e instanceof Error && ("statusCode" in e || e.name === "ZodError");
let safe = false;
async function main() {
  const { User } = await import("../modules/user/models/user.model.js");
  const { default: Business } =
    await import("../modules/business/models/business.model.js");
  const { Session } = await import("../modules/auth/models/session.model.js");
  const { default: Security } =
    await import("../modules/security/models/security.model.js");
  const { default: Invitation } =
    await import("../modules/invitation/models/invitation.model.js");
  const { default: Notification } =
    await import("../modules/notification/models/notification.model.js");
  const { authService, verifyLiveAccess } =
    await import("../modules/auth/services/auth.service.js");
  const { jwtProvider } =
    await import("../modules/auth/providers/jwt.providers.js");
  const { default: security } =
    await import("../modules/security/services/security.service.js");
  const { default: invites } =
    await import("../modules/invitation/services/invitation.service.js");
  const { employeeAccess } =
    await import("../modules/user/services/employee-access.service.js");
  const { default: notifications } =
    await import("../modules/notification/services/notification.service.js");
  await mongoose.connect(uri, {
    dbName,
    serverSelectionTimeoutMS: 5000,
    autoCreate: false,
    autoIndex: false,
  });
  const db = mongoose.connection.db!;
  const hello = await db.admin().command({ hello: 1 });
  assert.equal(hello.setName, "onehubTestRS");
  assert.equal(hello.isWritablePrimary, true);
  assert.equal(db.databaseName, dbName);
  assert.equal((await db.listCollections().toArray()).length, 0);
  safe = true;
  console.log("ONEHUB PHASE 14-16 TEST — LOCAL ONLY:", dbName);
  for (const model of [
    User,
    Business,
    Session,
    Security,
    Invitation,
    Notification,
  ]) {
    await model.createCollection();
    await model.createIndexes();
  }
  const makeUser = (name: string, extra: Record<string, unknown> = {}) =>
    User.create({
      googleId: name,
      email: name + "@example.test",
      firstName: name,
      deviceId: "device-" + name,
      ...extra,
    });
  const a = await makeUser("owner-a", { isOwner: true }),
    b = await makeUser("owner-b", { isOwner: true }),
    c = await makeUser("applicant"),
    d = await makeUser("employee", {
      owner: a._id,
      role: "CASHIER",
      permissions: ["SALES"],
    });
  const ba = await Business.create({
      businessId: "TEST-A",
      name: "A",
      owner: a._id,
    }),
    bb = await Business.create({
      businessId: "TEST-B",
      name: "B",
      owner: b._id,
    });
  const ba2 = await Business.create({
    businessId: "TEST-A2",
    name: "A2",
    owner: a._id,
  });
  await User.updateMany(
    { _id: { $in: [a._id, d._id] } },
    { $set: { currentBusiness: ba._id } },
  );
  await User.updateOne({ _id: b._id }, { $set: { currentBusiness: bb._id } });
  const aid = String(a._id),
    bid = String(b._id),
    cid = String(c._id),
    did = String(d._id),
    business = String(ba._id);
  const sa = await security.initialize({
    user: a._id as Types.ObjectId,
    businessId: "TEST-A",
    createdBy: a._id as Types.ObjectId,
  });
  const sb = await security.initialize({
    user: b._id as Types.ObjectId,
    businessId: "TEST-B",
    createdBy: b._id as Types.ObjectId,
  });
  const sid = String(sa._id);
  await assert.rejects(security.getById(String(sb._id), aid), denied);
  await assert.rejects(
    security.update(String(sb._id), aid, { autoLock: "NEVER" }),
    denied,
  );
  await assert.rejects(security.update(sid, aid, { user: bid }), denied);
  const pinned = await security.setPin(sid, aid, { pin: "1234" });
  assert.equal(pinned.hasPin, true);
  assert.ok(!JSON.stringify(pinned).includes("pinHash"));
  await assert.rejects(security.setPin(sid, aid, { pin: "4321" }), denied);
  for (let i = 0; i < 5; i++)
    await assert.rejects(security.verifyPin(sid, aid, { pin: "0000" }), denied);
  await assert.rejects(
    security.verifyPin(sid, aid, { pin: "1234" }),
    (e) =>
      typeof e === "object" &&
      e !== null &&
      "statusCode" in e &&
      e.statusCode === 429,
  );
  await assert.rejects(employeeAccess.list(did), denied);
  await assert.rejects(employeeAccess.get(bid, did), denied);
  await assert.rejects(
    employeeAccess.update(aid, did, { role: "OWNER" }),
    denied,
  );
  await assert.rejects(
    invites.createInvitation(aid, { role: "OWNER", permissions: ["SALES"] }),
    denied,
  );
  const invite = await invites.createInvitation(aid, {
    role: "CASHIER",
    permissions: ["SALES"],
  });
  const iid = String(invite.invitation._id);
  await assert.rejects(invites.getInvitationById(iid, bid), denied);
  await assert.rejects(invites.attachJoinRequest(iid, cid, "wrong"), denied);
  await assert.rejects(
    invites.attachJoinRequest(iid, did, invite.token),
    denied,
  );
  await invites.attachJoinRequest(iid, cid, invite.token);
  await assert.rejects(invites.approveInvitation(iid, bid), denied);
  await invites.approveInvitation(iid, aid);
  await assert.rejects(invites.approveInvitation(iid, aid), denied);
  assert.equal(String((await User.findById(cid))?.owner), aid);
  console.log("PHASE 14 SECURITY AND PERMISSION ISOLATION ASSERTIONS PASSED");
  const n = await notifications.create(
    aid,
    { title: "Sale", message: "Sale complete", type: "SALES" },
    business,
    "sale-1",
  );
  const n2 = await notifications.create(
    aid,
    { title: "Sale", message: "Sale complete", type: "SALES" },
    business,
    "sale-1",
  );
  assert.ok(n && n2);
  assert.equal(String(n._id), String(n2._id));
  await assert.rejects(notifications.getById(String(n._id), bid), denied);
  await assert.rejects(notifications.markRead(String(n._id), bid), denied);
  const ne = await notifications.create(
    did,
    { title: "Purchase", message: "Restricted", type: "PURCHASE" },
    business,
    "p-1",
  );
  assert.ok(ne);
  await assert.rejects(notifications.getById(String(ne._id), did), denied);
  await User.updateOne({ _id: a._id }, { $set: { currentBusiness: ba2._id } });
  await assert.rejects(notifications.getById(String(n._id), aid), denied);
  await notifications.clear(aid);
  await User.updateOne({ _id: a._id }, { $set: { currentBusiness: ba._id } });
  assert.ok(await notifications.getById(String(n._id), aid));
  await notifications.clear(aid);
  await assert.rejects(notifications.getById(String(n._id), aid), denied);
  assert.ok(await Notification.exists({ _id: n._id }));
  console.log("PHASE 15 NOTIFICATION ISOLATION ASSERTIONS PASSED");
  const t = await authService.startVerifiedSession(aid, "device-a");
  assert.equal((await verifyLiveAccess(t.accessToken)).userId, aid);
  assert.equal(
    await Session.countDocuments({ userId: aid, refreshToken: t.refreshToken }),
    0,
  );
  assert.throws(() => jwtProvider.verifyAccessToken(t.refreshToken));
  const rotations = await Promise.allSettled([
    authService.refresh(t.refreshToken),
    authService.refresh(t.refreshToken),
  ]);
  const successes = rotations.filter((x) => x.status === "fulfilled");
  assert.equal(successes.length, 1);
  const winner = successes[0];
  assert.ok(winner.status === "fulfilled");
  await assert.rejects(authService.refresh(t.refreshToken), denied);
  await authService.logout(winner.value.refreshToken);
  await assert.rejects(verifyLiveAccess(winner.value.accessToken), denied);
  const first = await authService.startVerifiedSession(aid, "device-a");
  const next = await authService.startVerifiedSession(aid, "device-new");
  await assert.rejects(verifyLiveAccess(first.accessToken), denied);
  await security.logoutAll(sid, aid);
  await assert.rejects(verifyLiveAccess(next.accessToken), denied);
  const suspended = await authService.startVerifiedSession(did, "device-d");
  await User.updateOne(
    { _id: d._id },
    { $set: { isActive: false, status: "SUSPENDED" } },
  );
  await assert.rejects(verifyLiveAccess(suspended.accessToken), denied);
  await assert.rejects(authService.refresh(suspended.refreshToken), denied);
  console.log("PHASE 16 AUTHENTICATION AND SESSION ASSERTIONS PASSED");
  console.log("ALL PHASE 14-16 LOCAL ASSERTIONS PASSED");
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      if (
        safe &&
        mongoose.connection.db?.databaseName === dbName &&
        /^onehub_sec_test_[a-f0-9]{32}$/.test(dbName)
      ) {
        await mongoose.connection.dropDatabase();
        console.log("Temporary test database removed.");
      }
    } finally {
      await mongoose.disconnect();
    }
  });
