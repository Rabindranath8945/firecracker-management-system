import { Capacitor } from "@capacitor/core";
import type { SQLiteDBConnection } from "@capacitor-community/sqlite";
import { nativeSQLite as sqlite } from "../api/native-connection";
import { schema } from "./schema";
import {
  PROBE_KEY,
  diagnosticsEnabled,
  probeNames,
  fixtures,
  fixtureRequest,
  verifyFixture,
  type ProbeFixture,
} from "./native-probe-contract";
let running = false;
function requireProbe() {
  if (
    !diagnosticsEnabled() ||
    Capacitor.getPlatform() !== "android" ||
    !Capacitor.isPluginAvailable("CapacitorSQLite")
  )
    throw new Error("Android diagnostic build with native SQLite required.");
}
function token(create: boolean) {
  const old = localStorage.getItem(PROBE_KEY);
  if (old) {
    probeNames(old);
    return old;
  }
  if (!create) throw new Error("Run initial native checks before restarting.");
  const value = crypto.randomUUID().replace(/-/g, "");
  probeNames(value);
  localStorage.setItem(PROBE_KEY, value);
  return value;
}
async function withProbe<T>(
  name: string,
  create: boolean,
  work: (db: SQLiteDBConnection) => Promise<T>,
): Promise<T> {
  requireProbe();
  if (!/^onehub_native_probe_[a-f0-9]{32}_[ab]$/.test(name))
    throw new Error("Diagnostic database name rejected.");
  if (!create && !(await sqlite.isDatabase(name)).result)
    throw new Error("Diagnostic database missing after reopen.");
  const exists = await sqlite.isConnection(name, false);
  const db = exists.result
    ? await sqlite.retrieveConnection(name, false)
    : await sqlite.createConnection(name, false, "no-encryption", 1, false);
  try {
    if (!(await db.isDBOpen()).result) await db.open();
    return await work(db);
  } finally {
    await sqlite.closeConnection(name, false);
  }
}
async function check(db: SQLiteDBConnection, f: ProbeFixture) {
  const own = (
    await db.query("SELECT user_id,business_id FROM sync2_owner WHERE id=1")
  ).values?.[0];
  const rows =
    (await db.query("SELECT id,state,request FROM sync2_outbox ORDER BY id"))
      .values ?? [];
  verifyFixture(own, rows, f);
}
async function seed(db: SQLiteDBConnection, f: ProbeFixture) {
  await db.execute(schema, true);
  await db.run(
    "INSERT OR IGNORE INTO sync2_owner(id,user_id,business_id) VALUES(1,?,?)",
    [f.user, f.business],
  );
  const own = (
    await db.query("SELECT user_id,business_id FROM sync2_owner WHERE id=1")
  ).values?.[0];
  if (own?.user_id !== f.user || own?.business_id !== f.business)
    throw new Error("Probe ownership mismatch; no draft inserted.");
  const request = fixtureRequest(f);
  await db.run(
    "INSERT OR IGNORE INTO sync2_outbox(user_id,business_id,id,entity,request,state,created_at,updated_at) VALUES(?,?,?,?,?,'DRAFT',?,?)",
    [
      f.user,
      f.business,
      f.id,
      request.entity,
      JSON.stringify(request),
      request.createdAt,
      request.createdAt,
    ],
  );
  await check(db, f);
  let rejected = false;
  try {
    await db.run("UPDATE sync2_outbox SET request='invalid' WHERE id=?", [
      f.id,
    ]);
  } catch {
    rejected = true;
  }
  if (!rejected)
    throw new Error(
      "Immutability trigger did not reject request modification.",
    );
  await check(db, f);
  // Intentionally failing transaction must roll back the first statement.
  rejected = false;
  try {
    await db.executeSet(
      [
        {
          statement:
            "INSERT INTO sync2_scan(user_id,business_id,entity,generation,state) VALUES(?,?,?,'probe_rollback','STAGING')",
          values: [f.user, f.business, "CATEGORY"],
        },
        {
          statement:
            "INSERT INTO sync2_owner(id,user_id,business_id) VALUES(1,?,?)",
          values: [f.user, f.business],
        },
      ],
      true,
    );
  } catch {
    rejected = true;
  }
  if (!rejected)
    throw new Error("Native transaction did not fail as expected.");
  const row = (
    await db.query(
      "SELECT COUNT(*) AS n FROM sync2_scan WHERE generation='probe_rollback'",
    )
  ).values?.[0];
  if (Number(row?.n) !== 0)
    throw new Error("Native transaction did not roll back.");
}
export async function runNativeProbe(create: boolean): Promise<string[]> {
  requireProbe();
  if (running) throw new Error("Native check already running.");
  running = true;
  try {
    const [a, b] = probeNames(token(create));
    if (create) {
      await withProbe(a, true, (db) => seed(db, fixtures[0]));
      await withProbe(b, true, (db) => seed(db, fixtures[1]));
    }
    await withProbe(a, false, (db) => check(db, fixtures[0]));
    await withProbe(b, false, (db) => check(db, fixtures[1]));
    return create
      ? [
          "SQLite native plugin available",
          "Separate synthetic workspace databases",
          "Immutable outbox trigger",
          "Atomic rollback on failed transaction",
          "Close/reopen persistence and isolation",
        ]
      : [
          "Existing synthetic SQLite databases reopened",
          "Original immutable drafts restored",
          "Workspace A/B isolation maintained",
        ];
  } finally {
    running = false;
  }
}
