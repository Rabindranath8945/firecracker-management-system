"use strict";
// No application imports, implicit schema/index creation, or data writes on Atlas.
// Explicit apply changes only eight named indexes and three empty collections.
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const ARCHIVE = "D:\\OneHub-Backups\\onehub-20261228.archive.gz";
const EXPECTED_HASH =
  "c40de38ea6f297e0a2ffe0e421f4a5ff325e8c3aba88b0c2b891776068fbbdd7";
const MANIFEST = "D:\\OneHub-Backups\\onehub-phase21-verified.json";
const LIVE = "firecracker_management";
const HOST = "cluster0.pxwai6u.mongodb.net";
const LOCAL =
  "mongodb://127.0.0.1:27018/?directConnection=true&replicaSet=onehubTestRS";
const COUNTS = {
  appsetups: 0,
  backups: 0,
  businesses: 2,
  categories: 11,
  customerpayments: 5,
  customers: 5,
  expenses: 0,
  invitations: 2,
  joinrequests: 0,
  notifications: 39,
  products: 17,
  purchases: 8,
  sales: 31,
  securities: 0,
  sessions: 2,
  settings: 2,
  stocktransactions: 81,
  subcategories: 11,
  supplierpayments: 3,
  suppliers: 4,
  users: 2,
};
const ORIGINAL = Object.keys(COUNTS).sort();
const INTERNAL = [
  "sync_receipts",
  "sync_product_guards",
  "sync_supplier_guards",
];
const RETIRE = {
  categories: { categoryCode_1: { categoryCode: 1 }, name_1: { name: 1 } },
  subcategories: {
    category_1_name_1: { category: 1, name: 1 },
    subCategoryCode_1: { subCategoryCode: 1 },
  },
  products: {
    productCode_1: { productCode: 1 },
    barcode_1: { barcode: 1 },
    subCategory_1_name_1: { subCategory: 1, name: 1 },
  },
  suppliers: { supplierCode_1: { supplierCode: 1 } },
};
const REQUIRED = {
  categories: [
    ["businessId", "name"],
    ["businessId", "categoryCode"],
  ],
  subcategories: [
    ["businessId", "subCategoryCode"],
    ["businessId", "category", "name"],
  ],
  products: [
    ["businessId", "productCode"],
    ["businessId", "category", "subCategory", "name"],
    ["businessId", "barcode"],
  ],
  customers: [
    ["businessId", "customerCode"],
    ["businessId", "mobile"],
  ],
  suppliers: [["businessId", "supplierCode"]],
  purchases: [
    ["businessId", "purchaseNo"],
    ["businessId", "invoiceNo"],
  ],
  sales: [
    ["businessId", "saleNo"],
    ["businessId", "invoiceNo"],
  ],
  expenses: [["businessId", "expenseNo"]],
};
let EJSON;
class GuardError extends Error {}
function requireThat(condition, message) {
  if (!condition) throw new GuardError(message);
}
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function archiveHash() {
  requireThat(fs.existsSync(ARCHIVE), "Original archive not found.");
  const h = createHash("sha256");
  // Stream the actual archive; no credentials or record contents are logged.
  const fd = fs.openSync(ARCHIVE, "r");
  const buffer = Buffer.alloc(65536);
  try {
    for (;;) {
      const n = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (!n) break;
      h.update(buffer.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  const digest = h.digest("hex");
  requireThat(
    digest === EXPECTED_HASH,
    "Backup SHA-256 differs from the supplied verified checksum. Stop.",
  );
  return digest;
}
function canon(value) {
  if (Array.isArray(value)) return value.map(canon);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canon(value[k])]),
    );
  return value;
}
function sameKeys(k, fields) {
  return equal(
    Object.entries(k),
    fields.map((x) => [x, 1]),
  );
}
function normalizedIndexes(list) {
  return list
    .map((index) => {
      const { key, ns, ...rest } = index;
      return {
        key: Object.entries(key),
        options: canon(EJSON.serialize(rest, { relaxed: false })),
      };
    })
    .sort((a, b) =>
      String(a.options.name).localeCompare(String(b.options.name)),
    );
}
function verifyIndexPlan(indexes, requireLegacy) {
  for (const [name, fields] of Object.entries(REQUIRED)) {
    const found = indexes[name] ?? [];
    for (const keys of fields) {
      const barcode = name === "products" && keys.includes("barcode");
      requireThat(
        found.some((i) => {
          if (
            !sameKeys(i.key, keys) ||
            i.unique !== true ||
            i.sparse ||
            i.collation ||
            i.hidden ||
            i.expireAfterSeconds !== undefined
          )
            return false;
          if (!barcode) return !i.partialFilterExpression;
          const f = i.partialFilterExpression,
            c = f?.barcode;
          return (
            !!c &&
            Object.keys(f).length === 1 &&
            Object.keys(c).length === 2 &&
            (c.$type === "string" || c.$type === 2) &&
            c.$gt === ""
          );
        }),
        "Required business-scoped unique index missing: " +
          name +
          " [" +
          keys.join(",") +
          "]",
      );
    }
  }
  for (const [name, retired] of Object.entries(RETIRE)) {
    for (const [indexName, key] of Object.entries(retired)) {
      const found = (indexes[name] ?? []).find((i) => i.name === indexName);
      if (!found) {
        requireThat(
          !requireLegacy,
          "Reviewed legacy index is missing: " + name + "." + indexName,
        );
        continue;
      }
      requireThat(
        found.unique === true &&
          equal(Object.entries(found.key), Object.entries(key)) &&
          !found.partialFilterExpression &&
          !found.collation &&
          found.expireAfterSeconds === undefined &&
          !!found.sparse === (name === "products" && indexName === "barcode_1"),
        "Unexpected definition for reviewed index: " + name + "." + indexName,
      );
    }
  }
}
function assertFinal(indexes) {
  verifyIndexPlan(indexes, false);
  for (const [name, retired] of Object.entries(RETIRE)) {
    for (const i of indexes[name])
      requireThat(
        !(i.name in retired),
        "Legacy index still present: " + name + "." + i.name,
      );
    const global = indexes[name].filter(
      (i) =>
        i.unique === true &&
        !("businessId" in i.key) &&
        Object.keys(i.key).some((k) =>
          Object.values(retired).some((key) => k in key),
        ),
    );
    requireThat(
      global.length === 0,
      "Another global unique constraint requires review: " + name,
    );
  }
}
async function names(db) {
  const info = await db.listCollections({}, { nameOnly: false }).toArray();
  requireThat(
    info.every((x) => x.type === "collection"),
    "Unexpected non-collection namespace. Manual review required.",
  );
  return info.map((x) => x.name).sort();
}
async function capture(db) {
  const result = {},
    indexes = {};
  for (const n of ORIGINAL) {
    const col = db.collection(n),
      h = createHash("sha256");
    let count = 0;
    // Preserve BSON numeric types; never print records.
    for await (const d of col
      .find({}, { promoteValues: false })
      .sort({ _id: 1 })) {
      const serialized = EJSON.stringify(d, { relaxed: false });
      h.update(String(Buffer.byteLength(serialized)) + ":");
      h.update(serialized);
      count++;
    }
    requireThat(
      count === COUNTS[n],
      "Record count differs from the reported backup for " +
        n +
        "; expected " +
        COUNTS[n] +
        ", found " +
        count +
        ".",
    );
    indexes[n] = await col.listIndexes().toArray();
    result[n] = {
      count,
      sha256: h.digest("hex"),
      indexes: normalizedIndexes(indexes[n]),
    };
  }
  return { result, indexes };
}
async function checkOwnership(db) {
  const businessIds = await db.collection("businesses").distinct("_id");
  for (const n of [
    "categories",
    "subcategories",
    "products",
    "customers",
    "suppliers",
    "purchases",
    "sales",
    "expenses",
    "stocktransactions",
    "customerpayments",
    "supplierpayments",
  ]) {
    const bad = await db
      .collection(n)
      .countDocuments({
        $or: [
          { businessId: { $not: { $type: "objectId" } } },
          { businessId: { $nin: businessIds } },
        ],
      });
    requireThat(
      bad === 0,
      "Unknown or missing business ownership in " +
        n +
        ". No automatic repair.",
    );
  }
}
function manifestData() {
  requireThat(
    fs.existsSync(MANIFEST),
    "Restore verification manifest missing. Run verify first.",
  );
  const m = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  requireThat(
    m.archiveSha256 === EXPECTED_HASH &&
      /^onehub_backup_rehearsal_[a-f0-9]{32}$/.test(m.localDatabase) &&
      equal(Object.keys(m.collections).sort(), ORIGINAL),
    "Invalid restore verification manifest.",
  );
  return m;
}
async function localConnection(MongoClient) {
  const c = new MongoClient(LOCAL, { serverSelectionTimeoutMS: 6000 });
  try {
    await c.connect();
    const hello = await c.db("admin").command({ hello: 1 });
    requireThat(
      hello.setName === "onehubTestRS" && hello.isWritablePrimary === true,
      "Expected dedicated local onehubTestRS primary.",
    );
    return c;
  } catch (e) {
    await c.close();
    throw e;
  }
}
async function verifyBackup(MongoClient) {
  requireThat(
    !fs.existsSync(MANIFEST),
    "Verification manifest already exists; do not overwrite it. Use audit.",
  );
  const local = await localConnection(MongoClient);
  try {
    const target =
      "onehub_backup_rehearsal_" + randomUUID().replaceAll("-", "");
    const database = local.db(target);
    requireThat(
      (await names(database)).length === 0,
      "Generated local recovery database is not empty.",
    );
    const restore = spawnSync(
      "mongorestore",
      [
        "--uri=" + LOCAL,
        "--archive=" + ARCHIVE,
        "--gzip",
        "--nsInclude=" + LIVE + ".*",
        "--nsFrom=" + LIVE + ".*",
        "--nsTo=" + target + ".*",
        "--stopOnError",
      ],
      { stdio: "inherit", shell: false },
    );
    requireThat(
      !restore.error && restore.status === 0,
      "Local restore did not complete successfully. Retained for review.",
    );
    requireThat(
      equal(await names(database), ORIGINAL),
      "Restored collection names differ from the backup inventory.",
    );
    const snap = await capture(database);
    verifyIndexPlan(snap.indexes, true);
    await checkOwnership(database);
    const m = {
      version: 1,
      archiveSha256: archiveHash(),
      localDatabase: target,
      verifiedAt: new Date().toISOString(),
      collections: snap.result,
    };
    fs.writeFileSync(MANIFEST, JSON.stringify(m, null, 2) + "\n", {
      flag: "wx",
    });
    console.log("PHASE 21 BACKUP RESTORE VERIFIED — LOCAL ONLY");
    console.log(
      "Restored collections: " +
        ORIGINAL.length +
        "; documents: " +
        Object.values(COUNTS).reduce((a, b) => a + b, 0),
    );
    console.log("Local recovery database retained: " + target);
    console.log("No Atlas connection made.");
  } finally {
    await local.close();
  }
}
function currentAtlasUri() {
  const config = require("dotenv").parse(
    fs.readFileSync(path.resolve(process.cwd(), ".env")),
  );
  const uri = config.MONGODB_URI;
  requireThat(
    typeof uri === "string",
    "MONGODB_URI missing from backend .env.",
  );
  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    throw new GuardError("Atlas URI format not accepted.");
  }
  requireThat(
    parsed.protocol === "mongodb+srv:" &&
      parsed.hostname === HOST &&
      parsed.pathname === "/" + LIVE &&
      parsed.username &&
      parsed.password &&
      !parsed.hash &&
      !parsed.port,
    "Refusing URI outside the approved Atlas database.",
  );
  for (const [k, v] of parsed.searchParams) {
    requireThat(
      !/^(tlsAllowInvalidCertificates|tlsAllowInvalidHostnames|tlsInsecure)$/i.test(
        k,
      ) || v.toLowerCase() === "false",
      "Unsafe TLS option.",
    );
    requireThat(
      !/^(tls|ssl)$/i.test(k) || v.toLowerCase() === "true",
      "TLS must remain enabled.",
    );
  }
  return uri;
}
function expectedAfter(m, n) {
  const retired = RETIRE[n] ?? {};
  return m.collections[n].indexes.filter(
    (i) => !(String(i.options.name) in retired),
  );
}
async function checkInternals(db, existing) {
  for (const n of INTERNAL.filter((x) => existing.includes(x))) {
    const c = db.collection(n);
    const ix = await c.listIndexes().toArray();
    requireThat(
      (await c.countDocuments({})) === 0,
      "Existing sync collection contains records: " +
        n +
        "; stop for manual review.",
    );
    requireThat(
      ix.length === 1 &&
        ix[0].name === "_id_" &&
        sameKeys(ix[0].key, ["_id"]) &&
        ix[0].expireAfterSeconds === undefined,
      "Unexpected sync collection indexes: " + n,
    );
  }
}
async function liveAudit(MongoClient, apply) {
  const m = manifestData();
  const local = await localConnection(MongoClient);
  try {
    const d = local.db(m.localDatabase);
    requireThat(
      equal(await names(d), ORIGINAL),
      "Recovered database collection set changed.",
    );
    const verified = await capture(d);
    requireThat(
      equal(verified.result, m.collections),
      "Recovered database contents or indexes changed.",
    );
  } finally {
    await local.close();
  }
  const connection = new MongoClient(currentAtlasUri(), {
    serverSelectionTimeoutMS: 10000,
  });
  try {
    await connection.connect();
    const db = connection.db(LIVE);
    requireThat(db.databaseName === LIVE, "Unexpected database.");
    const existing = await names(db);
    requireThat(
      ORIGINAL.every((n) => existing.includes(n)) &&
        existing.every((n) => ORIGINAL.includes(n) || INTERNAL.includes(n)),
      "Unexpected live collection change.",
    );
    const before = await capture(db);
    await checkOwnership(db);
    verifyIndexPlan(before.indexes, false);
    await checkInternals(db, existing);
    // Refuse stale backups, unknown index changes, and unrelated collections.
    // Permit only a partial completion of this exact plan, for safe resumption.
    for (const n of ORIGINAL) {
      const archived = m.collections[n],
        live = before.result[n];
      requireThat(
        archived.count === live.count && archived.sha256 === live.sha256,
        "Live data differs from verified backup: " +
          n +
          ". Stop; obtain a fresh backup.",
      );
      const old = RETIRE[n] ?? {};
      const expected = archived.indexes.filter(
        (i) =>
          !(String(i.options.name) in old) ||
          live.indexes.some((j) => j.options.name === i.options.name),
      );
      requireThat(
        equal(live.indexes, expected),
        "Unexpected index difference: " + n + ". Stop.",
      );
    }
    const pending = [];
    for (const [n, retired] of Object.entries(RETIRE))
      for (const k of Object.keys(retired))
        if (before.indexes[n].some((i) => i.name === k)) pending.push([n, k]);
    const missing = INTERNAL.filter((n) => !existing.includes(n));
    console.log(
      "PHASE 21 LIVE READINESS VERIFIED — original records match the restored backup.",
    );
    console.log("Planned single-index removals: " + pending.length);
    for (const [n, k] of pending) console.log("  " + n + "." + k);
    console.log("Planned empty collections: " + missing.join(", "));
    if (!apply) {
      console.log("READ ONLY — NO ATLAS CHANGES.");
      return;
    }
    requireThat(
      process.env.ONEHUB_PHASE21_CONFIRM === "PAUSED_AND_APPROVED",
      "Apply confirmation missing.",
    );
    for (const [n, k] of pending) {
      const ix = await db.collection(n).listIndexes().toArray();
      const all = { ...before.indexes, [n]: ix };
      verifyIndexPlan(all, false);
      requireThat(
        ix.some((i) => i.name === k),
        "Index changed since preflight: " + n + "." + k,
      );
      await db.collection(n).dropIndex(k);
      console.log("Removed " + n + "." + k);
    }
    for (const n of missing) {
      await db.createCollection(n);
      console.log("Created empty " + n);
    }
    const after = await capture(db);
    assertFinal(after.indexes);
    for (const n of ORIGINAL) {
      requireThat(
        after.result[n].sha256 === m.collections[n].sha256 &&
          equal(after.result[n].indexes, expectedAfter(m, n)),
        "Unexpected post-migration change: " + n,
      );
    }
    const finalNames = await names(db);
    requireThat(
      equal(finalNames, [...ORIGINAL, ...INTERNAL].sort()),
      "Unexpected final collection set.",
    );
    await checkInternals(db, finalNames);
    console.log("PHASE 21 LIVE INDEX AND SYNC COLLECTION MIGRATION PASSED");
    console.log(
      "All 225 original documents unchanged; three internal collections are empty. No sync flags changed.",
    );
  } finally {
    await connection.close();
  }
}
async function main() {
  const mode = process.argv[2];
  requireThat(
    ["verify", "audit", "apply"].includes(mode),
    "Usage: verify | audit | apply",
  );
  archiveHash();
  const { MongoClient, BSON } = require("mongoose").mongo;
  EJSON = BSON.EJSON;
  if (mode === "verify") await verifyBackup(MongoClient);
  else await liveAudit(MongoClient, mode === "apply");
}
module.exports = { verifyIndexPlan, assertFinal, RETIRE, REQUIRED, COUNTS };
if (require.main === module)
  main().catch((e) => {
    console.error(
      "PHASE 21 STOPPED: " +
        (e instanceof GuardError
          ? e.message
          : (e?.name ?? "Unexpected error")) +
        ". Do not bypass checks; review output. If apply began, changes may be partial.",
    );
    process.exitCode = 1;
  });
