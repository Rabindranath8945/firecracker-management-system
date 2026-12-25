// Local-only Steps 5–7 integration tests. No dotenv or production URI.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { ApiError } from "../common/errors/ApiErrors.js";
import { serializeSafeMigrationBson } from "../common/migration/migration-bson.js";
import SyncService from "../modules/sync/services/sync.service.js";
import {
  pullSyncPage,
  inspectSyncRecords,
  PULL_COLLECTIONS,
} from "../modules/sync/services/pull-sync.service.js";
import { recoverSyncReceipts } from "../modules/sync/services/sync-recovery.service.js";
import {
  PULL_ENTITIES,
  type PullEntity,
} from "../modules/sync/validator/pull-sync.validator.js";
import { SYNC_RECEIPT_COLLECTION } from "../modules/sync/repositories/sync-receipt.repository.js";
import { readTaxonomyForSync } from "../modules/sync/services/taxonomy-sync.service.js";
import type { SyncChange } from "../modules/sync/types/sync.types.js";

const stage = process.argv[2] ?? "7";
const dbName = "onehub_pull_test_" + randomUUID().replace(/-/g, "");
const pattern = /^onehub_pull_test_[a-f0-9]{32}$/;
const oid = () => new Types.ObjectId();
const status = (n: number) => (e: unknown) =>
  e instanceof ApiError && e.statusCode === n;
const flags = [
  "ONEHUB_SYNC_CATEGORY_CREATE_ENABLED",
  "ONEHUB_SYNC_TAXONOMY_ENABLED",
] as const;
const priorFlags = new Map(flags.map((flag) => [flag, process.env[flag]]));
let safeToDrop = false;
const change = (
  data: Record<string, unknown>,
  operation: SyncChange["operation"] = "CREATE",
): SyncChange => ({
  id: randomUUID(),
  entity: "CATEGORY",
  operation,
  data,
  createdAt: new Date().toISOString(),
});
async function main() {
  if (!["5", "6", "7"].includes(stage) || process.argv.length > 3)
    throw new Error("Use stage 5, 6 or 7.");
  await mongoose.connect(
    "mongodb://127.0.0.1:27018/" +
      dbName +
      "?replicaSet=onehubTestRS&directConnection=true",
    {
      autoCreate: false,
      autoIndex: false,
      serverSelectionTimeoutMS: 5000,
    },
  );
  const db = mongoose.connection.db;
  if (
    !db ||
    db.databaseName !== dbName ||
    !pattern.test(dbName) ||
    mongoose.connection.host !== "127.0.0.1" ||
    mongoose.connection.port !== 27018
  )
    throw new Error("Unsafe test database.");
  const hello = await db.admin().command({ hello: 1 });
  if (hello.setName !== "onehubTestRS" || !hello.isWritablePrimary)
    throw new Error("Expected local test replica set primary.");
  if ((await db.listCollections().toArray()).length)
    throw new Error("Test database must be empty.");
  safeToDrop = true;
  console.log("ONEHUB PULL/RECOVERY TEST — LOCAL ONLY:", dbName, "STEP", stage);
  const a = oid(),
    b = oid(),
    oa = oid(),
    ob = oid(),
    staff = oid();
  const wa = { businessId: String(a), ownerId: String(oa), userId: String(oa) };
  const wb = { businessId: String(b), ownerId: String(ob), userId: String(ob) };
  const ws = { ...wa, userId: String(staff) };
  await db.collection("businesses").insertMany([
    {
      _id: a,
      businessId: "PULL-A",
      owner: oa,
      isActive: true,
      status: "ACTIVE",
    },
    {
      _id: b,
      businessId: "PULL-B",
      owner: ob,
      isActive: true,
      status: "ACTIVE",
    },
  ]);
  await db.collection("users").insertMany([
    {
      _id: oa,
      currentBusiness: a,
      role: "OWNER",
      status: "ACTIVE",
      isActive: true,
    },
    {
      _id: ob,
      currentBusiness: b,
      role: "OWNER",
      status: "ACTIVE",
      isActive: true,
    },
    {
      _id: staff,
      currentBusiness: a,
      owner: oa,
      role: "CUSTOM",
      permissions: ["CATEGORIES"],
      status: "ACTIVE",
      isActive: true,
    },
  ]);
  for (const entity of PULL_ENTITIES)
    await db.createCollection(PULL_COLLECTIONS[entity]);
  await db.createCollection(SYNC_RECEIPT_COLLECTION);
  const cats = db.collection(PULL_COLLECTIONS.CATEGORY);
  await cats.createIndex({ businessId: 1, name: 1 }, { unique: true });
  await cats.createIndex({ businessId: 1, categoryCode: 1 }, { unique: true });
  const refs = new Map<PullEntity, { a: Types.ObjectId; b: Types.ObjectId }>();
  for (const entity of PULL_ENTITIES) refs.set(entity, { a: oid(), b: oid() });
  const ref = (entity: PullEntity, tenant: "a" | "b") =>
    refs.get(entity)![tenant];
  const at = new Date("2026-01-01T00:00:00.000Z");
  for (const tenant of ["a", "b"] as const) {
    const biz = tenant === "a" ? a : b,
      owner = tenant === "a" ? oa : ob;
    const common = {
      businessId: biz,
      createdBy: owner,
      isActive: true,
      createdAt: at,
      updatedAt: at,
    };
    const seed: Record<
      Exclude<PullEntity, "SETTINGS">,
      Record<string, unknown>
    > = {
      CATEGORY: { name: "Category " + tenant, categoryCode: "CAT-0001" },
      SUB_CATEGORY: {
        name: "Sub " + tenant,
        subCategoryCode: "SUB-0001",
        category: ref("CATEGORY", tenant),
      },
      PRODUCT: {
        productCode: "PRD-1",
        name: "Product " + tenant,
        category: ref("CATEGORY", tenant),
        subCategory: ref("SUB_CATEGORY", tenant),
        unit: "PCS",
        purchasePrice: 10,
        sellingPrice: 15,
        tax: 0,
        minimumStock: 0,
        stock: 5,
        isDeleted: false,
      },
      CUSTOMER: {
        customerCode: "CUS-1",
        name: "Customer " + tenant,
        mobile: "9000000001",
        openingBalance: 20,
        creditLimit: 100,
      },
      SUPPLIER: {
        supplierCode: "SUP-1",
        name: "Supplier " + tenant,
        mobile: "9000000001",
        openingBalance: 10,
      },
      PURCHASE: {
        purchaseNo: "PUR-1",
        invoiceNo: "INV-1",
        supplier: ref("SUPPLIER", tenant),
        purchaseDate: at,
        items: [
          {
            product: ref("PRODUCT", tenant),
            quantity: 2,
            purchasePrice: 10,
            sellingPrice: 15,
            discount: 0,
            gstRate: 0,
            tax: 0,
            subtotal: 20,
            total: 20,
            privateField: "do-not-pull",
          },
        ],
        subtotal: 20,
        discount: 0,
        taxAmount: 0,
        transportCharge: 0,
        grandTotal: 20,
        paidAmount: 5,
        dueAmount: 15,
        paymentStatus: "PARTIAL",
        paymentMethod: "CASH",
      },
      SALE: {
        saleNo: "SAL-1",
        invoiceNo: "SINV-1",
        customer: ref("CUSTOMER", tenant),
        saleDate: at,
        items: [
          {
            product: ref("PRODUCT", tenant),
            productName: "Product " + tenant,
            productCode: "PRD-1",
            quantity: 1,
            purchasePrice: 10,
            sellingPrice: 15,
            total: 15,
            privateField: "do-not-pull",
          },
        ],
        subtotal: 15,
        discount: 0,
        taxAmount: 0,
        grandTotal: 15,
        paidAmount: 0,
        dueAmount: 15,
        paymentStatus: "DUE",
        payment: {
          method: "CREDIT",
          cash: 0,
          upi: 0,
          card: 0,
          bank: 0,
          credit: 0,
          privateField: "do-not-pull",
        },
      },
      SUPPLIER_PAYMENT: {
        supplier: ref("SUPPLIER", tenant),
        amount: 3,
        paymentMethod: "CASH",
        paymentType: "PREVIOUS_DUE",
        paymentDate: at,
      },
      CUSTOMER_PAYMENT: {
        customer: ref("CUSTOMER", tenant),
        amount: 2,
        paymentMethod: "CASH",
        type: "DUE_COLLECTION",
      },
      EXPENSE: {
        expenseNo: "EXP-1",
        title: "Expense " + tenant,
        category: "Rent",
        amount: 5,
        paymentMethod: "CASH",
        expenseDate: at,
      },
      STOCK: {
        product: ref("PRODUCT", tenant),
        referenceId: ref("PURCHASE", tenant),
        type: "PURCHASE",
        direction: "IN",
        quantity: 2,
        previousStock: 3,
        currentStock: 5,
      },
    };
    for (const entity of PULL_ENTITIES) {
      if (entity === "SETTINGS") continue;
      await db.collection(PULL_COLLECTIONS[entity]).insertOne({
        _id: ref(entity, tenant),
        ...common,
        ...seed[entity],
        privateField: "do-not-pull",
      });
    }
    await db.collection(PULL_COLLECTIONS.SETTINGS).insertOne({
      _id: ref("SETTINGS", tenant),
      createdBy: owner,
      isActive: true,
      users: {
        businessId: tenant === "a" ? "PULL-A" : "PULL-B",
        businessQr: "secret",
      },
      business: { name: "Business " + tenant, panNo: "secret" },
      tax: { enabled: false, defaultGST: 0, currency: "INR" },
      invoice: { prefix: "INV", nextNumber: 999 },
      numbering: { product: "PRD" },
      security: { trustedDevices: ["secret"] },
      payment: { upiId: "secret" },
      system: { language: "ENGLISH" },
    });
  }
  const second = oid(),
    third = oid();
  await cats.insertMany([
    {
      _id: second,
      businessId: a,
      categoryCode: "CAT-0002",
      name: "Inactive",
      isActive: false,
      createdBy: oa,
      updatedAt: at,
    },
    {
      _id: third,
      businessId: a,
      categoryCode: "CAT-0003",
      name: "Third",
      isActive: true,
      createdBy: oa,
      updatedAt: at,
    },
  ]);
  const state = async () => {
    const data: Record<string, unknown> = {};
    for (const name of [
      ...new Set([
        ...Object.values(PULL_COLLECTIONS),
        SYNC_RECEIPT_COLLECTION,
        "users",
        "businesses",
      ]),
    ].sort())
      data[name] = await db
        .collection(name)
        .find({}, { promoteValues: false })
        .sort({ _id: 1 })
        .toArray();
    return serializeSafeMigrationBson(data);
  };
  const pull = (
    entity: PullEntity,
    workspace = wa,
    extra: Record<string, unknown> = {},
  ) =>
    pullSyncPage(workspace, {
      businessId: workspace.businessId,
      entity,
      ...extra,
    });
  const inspect = (entity: PullEntity, records: unknown[], workspace = wa) =>
    inspectSyncRecords(workspace, {
      businessId: workspace.businessId,
      entity,
      records,
    });
  const send = (item: SyncChange, workspace = wa) =>
    SyncService.sync(workspace, {
      businessId: workspace.businessId,
      changes: [item],
    });
  const recover = (items: SyncChange[], workspace = wa) =>
    recoverSyncReceipts(workspace, {
      businessId: workspace.businessId,
      changes: items,
    });
  const before = await state();

  // STEP 5: all 12 groups, strict permission and canonical payload.
  for (const entity of PULL_ENTITIES) {
    const page = await pull(entity);
    assert.ok(
      page.records.some((row) => row.serverId === String(ref(entity, "a"))),
    );
    assert.ok(
      page.records.every((row) => row.serverId !== String(ref(entity, "b"))),
    );
    assert.ok(page.records.every((row) => /^[a-f0-9]{64}$/.test(row.revision)));
    assert.equal(page.authoritativeAbsence, false);
    assert.equal(page.watermark, null);
    assert.ok(!JSON.stringify(page).includes("do-not-pull"));
    assert.ok(!JSON.stringify(page).includes("secret"));
    assert.ok(!JSON.stringify(page).includes('"createdBy"'));
    assert.equal((await pull(entity, wb)).records.length, 1);
    if (entity !== "CATEGORY" && entity !== "SUB_CATEGORY")
      await assert.rejects(pull(entity, ws), status(403));
  }
  assert.equal((await pull("SUPPLIER")).records[0].fields.currentDue, 22);
  assert.equal((await pull("PRODUCT")).records[0].fields.stock, 5);
  assert.equal((await pull("SETTINGS")).records[0].fields.security, undefined);
  assert.equal((await pull("SETTINGS")).records[0].fields.payment, undefined);
  const page1 = await pull("CATEGORY", wa, { limit: "1" });
  assert.equal(page1.records.length, 1);
  assert.ok(page1.nextCursor);
  const page2 = await pull("CATEGORY", wa, { limit: "1", ...page1.nextCursor });
  assert.ok(page2.nextCursor);
  const page3 = await pull("CATEGORY", wa, { limit: "1", ...page2.nextCursor });
  assert.equal(page3.hasMore, false);
  assert.equal(page3.nextCursor, null);
  assert.deepEqual(
    [...page1.records, ...page2.records, ...page3.records].map(
      (r) => r.serverId,
    ),
    [String(ref("CATEGORY", "a")), String(second), String(third)].sort(),
  );
  assert.ok(
    [...page1.records, ...page2.records, ...page3.records].some(
      (r) => r.fields.isActive === false,
    ),
  );
  const canonical = await readTaxonomyForSync(
    wa,
    wa.businessId,
    "CATEGORY",
    String(ref("CATEGORY", "a")),
  );
  assert.equal(
    (await pull("CATEGORY")).records.find(
      (r) => r.serverId === canonical.serverId,
    )?.revision,
    canonical.revision,
  );
  // Express query parser can supply a null-prototype object.
  const query = Object.assign(Object.create(null), {
    businessId: wa.businessId,
    entity: "CATEGORY",
  });
  assert.equal((await pullSyncPage(wa, query)).records.length, 3);
  await assert.rejects(
    pullSyncPage(wa, { businessId: wb.businessId, entity: "CATEGORY" }),
    status(403),
  );
  for (const extra of [
    { limit: "0" },
    { limit: "51" },
    { limit: ["1", "2"] },
    { limit: 1 },
    { afterId: String(second) },
    { afterId: String(third), throughId: String(second) },
    { ownerId: String(oa) },
    { entity: "USER" },
    { entity: { $ne: null } },
  ])
    await assert.rejects(pull("CATEGORY", wa, extra), status(400));
  const unavailable = await inspect("CATEGORY", [
    { serverId: String(ref("CATEGORY", "b")) },
    { serverId: String(oid()) },
  ]);
  assert.deepEqual(
    unavailable.records.map((r) => r.state),
    ["UNAVAILABLE", "UNAVAILABLE"],
  );
  assert.ok(unavailable.records.every((r) => r.record === undefined));
  await assert.rejects(
    inspect("SETTINGS", [{ serverId: String(ref("SETTINGS", "a")) }], ws),
    status(403),
  );
  assert.equal(await state(), before, "Read operations mutated source data");

  // Simulate ordinary online changes between scans; no global watermark.
  const late = oid();
  await cats.insertOne({
    _id: late,
    businessId: a,
    categoryCode: "CAT-0004",
    name: "Late arrival",
    isActive: true,
    createdBy: oa,
    updatedAt: at,
  });
  const tail = await pull("CATEGORY", wa, {
    limit: "50",
    ...page1.nextCursor!,
  });
  assert.ok(!tail.records.some((r) => r.serverId === String(late)));
  assert.ok(
    (await pull("CATEGORY")).records.some((r) => r.serverId === String(late)),
  );
  const prior = await inspect("CATEGORY", [{ serverId: String(second) }]);
  const revision = prior.records[0].record!.revision;
  await cats.updateOne(
    { _id: second, businessId: a },
    { $set: { name: "Online edit without updatedAt" } },
  );
  assert.equal(
    (
      await inspect("CATEGORY", [
        { serverId: String(second), expectedRevision: revision },
      ])
    ).records[0].state,
    "STALE",
  );
  await cats.deleteOne({ _id: late, businessId: a }); // synthetic fixture only
  assert.equal(
    (await inspect("CATEGORY", [{ serverId: String(late) }])).records[0].state,
    "UNAVAILABLE",
  );
  const extraSetting = await db
    .collection(PULL_COLLECTIONS.SETTINGS)
    .insertOne({
      createdBy: oa,
      isActive: true,
      users: { businessId: "PULL-A" },
    });
  await assert.rejects(pull("SETTINGS"), status(409));
  await db
    .collection(PULL_COLLECTIONS.SETTINGS)
    .deleteOne({ _id: extraSetting.insertedId });
  console.log("STEP 5 PULL SYNC ISOLATION ASSERTIONS PASSED");
  if (stage === "5") return;

  // STEP 6: actual committed push receipt, lost ACK, changed request, actor,
  // disabled feature flag, stale revision, and no receipt after rollback.
  process.env.ONEHUB_SYNC_CATEGORY_CREATE_ENABLED = "true";
  process.env.ONEHUB_SYNC_TAXONOMY_ENABLED = "true";
  const create = change({ name: "Receipt recovery" });
  const pushed = await send(create);
  assert.equal(pushed.success, true, JSON.stringify(pushed.conflicts));
  const ack = pushed.acknowledgements[0];
  const saved = await state();
  const recovered = (await recover([create])).items[0];
  assert.equal(recovered.state, "COMMITTED");
  assert.equal(recovered.acknowledgement?.serverId, ack.serverId);
  assert.equal(recovered.acknowledgement?.revision, ack.revision);
  assert.equal(recovered.acknowledgement?.committedAt, ack.committedAt);
  assert.equal(
    (await recover([{ ...create, data: { name: "Different" } }])).items[0]
      .state,
    "IDEMPOTENCY_CONFLICT",
  );
  assert.equal(
    (await recover([create], ws)).items[0].state,
    "IDEMPOTENCY_CONFLICT",
  );
  assert.equal((await recover([create], wb)).items[0].state, "NOT_OBSERVED");
  assert.equal(await state(), saved);
  delete process.env.ONEHUB_SYNC_CATEGORY_CREATE_ENABLED;
  assert.equal((await recover([create])).items[0].state, "COMMITTED");
  process.env.ONEHUB_SYNC_CATEGORY_CREATE_ENABLED = "true";
  const edits = await inspect("CATEGORY", [
    { serverId: ack.serverId, expectedRevision: ack.revision! },
  ]);
  assert.equal(edits.records[0].state, "MATCH");
  const edit = change(
    {
      serverId: ack.serverId,
      expectedRevision: ack.revision!,
      patch: { name: "Server renamed" },
    },
    "UPDATE",
  );
  assert.equal((await send(edit)).success, true);
  const stale = change(
    {
      serverId: ack.serverId,
      expectedRevision: ack.revision!,
      patch: { name: "Stale offline name" },
    },
    "UPDATE",
  );
  const rejected = await send(stale);
  assert.equal(rejected.conflicts[0]?.code, "CONFLICT");
  assert.equal(rejected.conflicts[0]?.action, "REFRESH_AND_REVIEW");
  assert.equal(
    (
      await inspect("CATEGORY", [
        { serverId: ack.serverId, expectedRevision: ack.revision! },
      ])
    ).records[0].state,
    "STALE",
  );
  assert.equal((await recover([stale])).items[0].state, "NOT_OBSERVED");
  assert.equal(
    (await recover([create])).items[0].acknowledgement?.revision,
    ack.revision,
  );
  const rollback = change({ name: "Rollback fixture" });
  await db.command({
    collMod: SYNC_RECEIPT_COLLECTION,
    validator: { $jsonSchema: { required: ["testOnlyField"] } },
  });
  try {
    const r = await send(rollback);
    assert.equal(r.success, false);
    assert.equal(r.conflicts[0]?.action, "CHECK_RECEIPT_THEN_RETRY_ORIGINAL");
    assert.equal(
      await cats.countDocuments({ businessId: a, name: "Rollback fixture" }),
      0,
    );
    assert.equal((await recover([rollback])).items[0].state, "NOT_OBSERVED");
  } finally {
    await db.command({ collMod: SYNC_RECEIPT_COLLECTION, validator: {} });
  }
  assert.equal((await send(rollback)).success, true);
  assert.equal((await recover([rollback])).items[0].state, "COMMITTED");
  // Simulated missing record after restore/deletion: never return an ACK.
  await cats.deleteOne({
    _id: new Types.ObjectId(ack.serverId),
    businessId: a,
  });
  const missing = (await recover([create])).items[0];
  assert.equal(missing.state, "RECORD_UNAVAILABLE");
  assert.equal(missing.acknowledgement, undefined);
  const lostTargetState = await state();
  const lostTargetRetry = await send(create);
  assert.equal(lostTargetRetry.conflicts[0]?.code, "CONFLICT");
  assert.equal(lostTargetRetry.acknowledgements.length, 0);
  assert.equal(await state(), lostTargetState);
  await db
    .collection("users")
    .updateOne({ _id: staff }, { $set: { permissions: [] } });
  assert.equal(
    (await recover([create], ws)).items[0].state,
    "PERMISSION_DENIED",
  );
  await assert.rejects(pull("CATEGORY", ws), status(403));
  await db
    .collection("users")
    .updateOne({ _id: oa }, { $set: { currentBusiness: b } });
  await assert.rejects(recover([create]), status(403));
  await assert.rejects(pull("CATEGORY"), status(403));
  await db
    .collection("users")
    .updateOne({ _id: oa }, { $set: { currentBusiness: a } });
  console.log("STEP 6 CONFLICT AND RECEIPT RECOVERY ASSERTIONS PASSED");
  if (stage === "6") return;

  // STEP 7: partial batch, repeated recovery, restart of connection, stable
  // acknowledgement and no foreign writes. Existing 1–4G suite runs separately.
  const good = change({ name: "Partial batch committed" });
  const unsupported = { ...change({ stock: 999 }), entity: "STOCK" as const };
  const mixed = await SyncService.sync(wa, {
    businessId: wa.businessId,
    changes: [good, unsupported],
  });
  assert.equal(mixed.success, false);
  assert.equal(mixed.syncedCount, 1);
  assert.equal(mixed.failedCount, 1);
  assert.equal(mixed.conflicts[0]?.action, "KEEP_QUEUED");
  const mixedRecovery = await recover([good, unsupported]);
  assert.deepEqual(
    mixedRecovery.items.map((x) => x.state),
    ["COMMITTED", "UNSUPPORTED_ENTITY"],
  );
  const durable = mixedRecovery.items[0].acknowledgement;
  const frozen = await state();
  await mongoose.disconnect();
  await mongoose.connect(
    "mongodb://127.0.0.1:27018/" +
      dbName +
      "?replicaSet=onehubTestRS&directConnection=true",
    {
      autoCreate: false,
      autoIndex: false,
      serverSelectionTimeoutMS: 5000,
    },
  );
  assert.deepEqual((await recover([good])).items[0].acknowledgement, durable);
  const repeated = await send(good);
  assert.equal(repeated.acknowledgements[0]?.status, "REPLAYED");
  assert.equal(repeated.acknowledgements[0]?.serverId, durable?.serverId);
  // Use current connection after reconnect; retained db handle is closed.
  const live = mongoose.connection.db!;
  const current: Record<string, unknown> = {};
  for (const name of [
    ...new Set([
      ...Object.values(PULL_COLLECTIONS),
      SYNC_RECEIPT_COLLECTION,
      "users",
      "businesses",
    ]),
  ].sort())
    current[name] = await live
      .collection(name)
      .find({}, { promoteValues: false })
      .sort({ _id: 1 })
      .toArray();
  assert.equal(serializeSafeMigrationBson(current), frozen);
  assert.equal((await pull("CATEGORY", wb)).records.length, 1);
  assert.equal((await pull("PRODUCT", wb)).records[0].fields.stock, 5);
  console.log("STEP 7 SYNC REGRESSION ASSERTIONS PASSED");
  console.log("ALL PULL AND RECOVERY ISOLATION ASSERTIONS PASSED");
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      if (
        safeToDrop &&
        mongoose.connection.db?.databaseName === dbName &&
        pattern.test(dbName) &&
        mongoose.connection.host === "127.0.0.1" &&
        mongoose.connection.port === 27018
      ) {
        await mongoose.connection.dropDatabase();
        console.log("Temporary test database removed.");
      }
    } finally {
      for (const [flag, value] of priorFlags) {
        if (value === undefined) delete process.env[flag];
        else process.env[flag] = value;
      }
      await mongoose.disconnect();
    }
  })
  .catch((e) => {
    console.error("Cleanup failed:", e);
    process.exitCode = 1;
  });
