import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  probeNames,
  fixtures,
  fixtureRequest,
  verifyFixture,
} from "../libs/offline/v2/native-probe-contract.ts";
import { schema } from "../libs/offline/v2/schema.ts";
const [a, b] = probeNames("a".repeat(32));
assert.notEqual(a, b);
assert.throws(() => probeNames("onehub_real_db"));
assert.throws(() => probeNames("../../test"));
const f = fixtures[0],
  g = fixtures[1];
const row = {
  id: f.id,
  state: "DRAFT",
  request: JSON.stringify(fixtureRequest(f)),
};
verifyFixture({ user_id: f.user, business_id: f.business }, [row], f);
assert.throws(
  () => verifyFixture({ user_id: g.user, business_id: g.business }, [row], f),
  /ownership/,
);
assert.throws(
  () => verifyFixture({ user_id: f.user, business_id: f.business }, [], f),
  /exactly one/,
);
assert.throws(
  () =>
    verifyFixture(
      { user_id: f.user, business_id: f.business },
      [{ ...row, state: "READY" }],
      f,
    ),
  /persistence/,
);
assert.throws(
  () =>
    verifyFixture(
      { user_id: f.user, business_id: f.business },
      [{ ...row, request: JSON.stringify(fixtureRequest(g)) }],
      f,
    ),
  /persistence/,
);
const db = new DatabaseSync(":memory:");
db.exec(schema);
db.prepare("INSERT INTO sync2_owner(id,user_id,business_id) VALUES(1,?,?)").run(
  f.user,
  f.business,
);
db.prepare(
  "INSERT INTO sync2_outbox(user_id,business_id,id,entity,request,state,created_at,updated_at) VALUES(?,?,?,'CATEGORY',?,'DRAFT','2026-01-01','2026-01-01')",
).run(f.user, f.business, f.id, row.request);
assert.throws(() => db.exec("UPDATE sync2_outbox SET request='invalid'"));
db.exec("BEGIN");
db.prepare(
  "INSERT INTO sync2_scan(user_id,business_id,entity,generation,state) VALUES(?,?,'CATEGORY','probe_rollback','STAGING')",
).run(f.user, f.business);
assert.throws(() =>
  db
    .prepare("INSERT INTO sync2_owner(id,user_id,business_id) VALUES(1,?,?)")
    .run(f.user, f.business),
);
db.exec("ROLLBACK");
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sync2_scan").get().n, 0);
verifyFixture(
  db.prepare("SELECT user_id,business_id FROM sync2_owner").get(),
  db.prepare("SELECT id,state,request FROM sync2_outbox").all(),
  f,
);
db.close();
console.log(
  "ALL PHASE 20A NATIVE PROBE CONTRACT AND TEMPORARY SQLITE ASSERTIONS PASSED — NATIVE DEVICE TEST STILL REQUIRED",
);
