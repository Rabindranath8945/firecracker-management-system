import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  dbName,
  validateChange,
  parsePage,
  parseRecovery,
  parsePush,
  parseAck,
} from "../libs/offline/v2/protocol.ts";
import { schema } from "../libs/offline/v2/schema.ts";
import { summarize } from "../libs/offline/v2/report.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const s = { userId: "a".repeat(24), businessId: "b".repeat(24) },
  s2 = { ...s, businessId: "c".repeat(24) };
assert.notEqual(dbName(s), dbName(s2));
assert.notEqual(dbName(s), dbName({ ...s, userId: "d".repeat(24) }));
assert.throws(() => dbName({ ...s, businessId: "../wrong" }));
const change = {
  id: "54da64f7-2c12-47db-8ac7-134c3c450a01",
  entity: "CATEGORY",
  operation: "CREATE",
  data: { name: "Local test" },
  createdAt: "2026-01-01T00:00:00.000Z",
};
assert.equal(validateChange(change), change);
assert.throws(() =>
  validateChange({ ...change, data: { name: "x", businessId: s2.businessId } }),
);
assert.throws(() =>
  validateChange({ ...change, entity: "PRODUCT", data: { stock: 5 } }),
);
assert.throws(() =>
  validateChange({ ...change, entity: "SALE", data: { items: [] } }),
);
assert.throws(() =>
  validateChange({
    ...change,
    entity: "SALE",
    operation: "DELETE",
    data: { serverId: "a".repeat(24), expectedRevision: "0".repeat(64) },
  }),
);
const updated = {
  ...change,
  operation: "UPDATE",
  data: {
    serverId: "1".repeat(24),
    expectedRevision: "0".repeat(64),
    patch: { name: "Changed" },
  },
};
assert.equal(validateChange(updated), updated);
assert.throws(() =>
  validateChange({
    ...updated,
    data: { ...updated.data, expectedRevision: "bad" },
  }),
);
const base = {
  businessId: s.businessId,
  entity: "CATEGORY",
  scanMode: "BOUNDED_FULL_SCAN",
  authoritativeAbsence: false,
  watermark: null,
};
const record = {
  entity: "CATEGORY",
  serverId: "1".repeat(24),
  revision: "0".repeat(64),
  fields: { name: "Test" },
};
const second = { ...record, serverId: "2".repeat(24) };
const page = parsePage(
  {
    ...base,
    records: [record],
    hasMore: true,
    nextCursor: { afterId: record.serverId, throughId: second.serverId },
  },
  s.businessId,
  "CATEGORY",
  null,
);
assert.equal(page.nextCursor.afterId, record.serverId);
assert.deepEqual(
  parsePage(
    { ...base, records: [second], hasMore: false, nextCursor: null },
    s.businessId,
    "CATEGORY",
    page.nextCursor,
  ).records,
  [second],
);
assert.throws(() =>
  parsePage(
    {
      ...base,
      businessId: s2.businessId,
      records: [],
      hasMore: false,
      nextCursor: null,
    },
    s.businessId,
    "CATEGORY",
    null,
  ),
);
assert.throws(() =>
  parsePage(
    { ...base, records: [record], hasMore: false, nextCursor: null },
    s.businessId,
    "CATEGORY",
    page.nextCursor,
  ),
);
assert.throws(() =>
  parsePage(
    { ...base, records: [], hasMore: true, nextCursor: page.nextCursor },
    s.businessId,
    "CATEGORY",
    null,
  ),
);
const ack = {
  id: change.id,
  entity: change.entity,
  serverId: record.serverId,
  status: "REPLAYED",
  committedAt: change.createdAt,
  revision: record.revision,
};
const recovery = {
  businessId: s.businessId,
  readOnly: true,
  items: [
    {
      id: change.id,
      entity: change.entity,
      state: "COMMITTED",
      acknowledgement: ack,
    },
  ],
};
assert.deepEqual(parseRecovery(recovery, s.businessId, change), {
  kind: "committed",
  ack,
});
assert.equal(
  parseRecovery(
    {
      ...recovery,
      items: [
        { id: change.id, entity: change.entity, state: "RECORD_UNAVAILABLE" },
      ],
    },
    s.businessId,
    change,
  ).kind,
  "blocked",
);
assert.equal(
  parseRecovery(
    {
      ...recovery,
      items: [{ id: change.id, entity: change.entity, state: "NOT_OBSERVED" }],
    },
    s.businessId,
    change,
  ).kind,
  "retry",
);
assert.throws(() => parseAck({ ...ack, id: "wrong" }, change));
assert.equal(
  parsePush({ acknowledgements: [ack], conflicts: [] }, change).kind,
  "committed",
);
assert.equal(
  parsePush(
    {
      acknowledgements: [],
      conflicts: [{ id: change.id, entity: change.entity, code: "CONFLICT" }],
    },
    change,
  ).kind,
  "blocked",
);
assert.throws(() =>
  parsePush({ acknowledgements: [ack], conflicts: [{}] }, change),
);
assert.deepEqual(
  summarize("SALE", [
    { grandTotal: 0.1 },
    { grandTotal: 0.2 },
    { grandTotal: 2, isActive: false },
  ]),
  { active: 2, excluded: 1, amountMinor: 30, missingAmounts: 0 },
);
assert.equal(summarize("EXPENSE", [{ amount: 1.001 }]).amountMinor, null);
console.log(
  "PHASE 19 CONTRACT, CURSOR, RECEIPT AND SNAPSHOT SUMMARY TESTS PASSED",
);
const dir = mkdtempSync(join(tmpdir(), "onehub-phase19-test-"));
let a, b;
try {
  const path = join(dir, dbName(s) + ".sqlite"),
    other = join(dir, dbName(s2) + ".sqlite");
  a = new DatabaseSync(path);
  b = new DatabaseSync(other);
  for (const [db, scope] of [
    [a, s],
    [b, s2],
  ]) {
    db.exec(schema);
    db.exec(schema); // additive/repeatable
    db.prepare("INSERT INTO sync2_owner VALUES(1,?,?)").run(
      scope.userId,
      scope.businessId,
    );
  }
  const save = a.prepare(
    "INSERT INTO sync2_outbox(user_id,business_id,id,entity,request,state,created_at,updated_at) VALUES(?,?,?,?,?,'DRAFT',?,?)",
  );
  save.run(
    s.userId,
    s.businessId,
    change.id,
    change.entity,
    JSON.stringify(change),
    change.createdAt,
    change.createdAt,
  );
  assert.equal(b.prepare("SELECT count(*) AS n FROM sync2_outbox").get().n, 0);
  assert.throws(() =>
    save.run(
      s.userId,
      s.businessId,
      change.id,
      change.entity,
      JSON.stringify(change),
      change.createdAt,
      change.createdAt,
    ),
  );
  assert.throws(() =>
    a
      .prepare("UPDATE sync2_outbox SET request=? WHERE id=?")
      .run("{}", change.id),
  );
  a.prepare("UPDATE sync2_outbox SET state='ATTEMPTED' WHERE id=?").run(
    change.id,
  );
  a.close();
  a = new DatabaseSync(path);
  const stored = a
    .prepare("SELECT request,state FROM sync2_outbox WHERE id=?")
    .get(change.id);
  assert.equal(stored.state, "ATTEMPTED");
  assert.deepEqual(JSON.parse(stored.request), change);
  a.prepare(
    "UPDATE sync2_outbox SET state='COMMITTED',receipt=? WHERE id=?",
  ).run(JSON.stringify(ack), change.id);
  a.exec("BEGIN");
  a.prepare("INSERT INTO sync2_scan VALUES(?,?,?,?,?,?)").run(
    s.userId,
    s.businessId,
    "CATEGORY",
    "gen1",
    change.createdAt,
    "COMPLETE",
  );
  a.prepare("INSERT INTO sync2_record VALUES(?,?,?,?,?,?,?)").run(
    s.userId,
    s.businessId,
    "CATEGORY",
    "gen1",
    record.serverId,
    record.revision,
    JSON.stringify(record.fields),
  );
  a.exec("COMMIT");
  a.prepare("INSERT INTO sync2_scan VALUES(?,?,?,?,?,?)").run(
    s.userId,
    s.businessId,
    "CATEGORY",
    "gen2",
    null,
    "STAGING",
  );
  assert.equal(
    a.prepare("SELECT generation FROM sync2_scan WHERE state='COMPLETE'").get()
      .generation,
    "gen1",
  );
  assert.equal(a.prepare("SELECT count(*) AS n FROM sync2_record").get().n, 1);
  assert.equal(b.prepare("SELECT count(*) AS n FROM sync2_record").get().n, 0);
  console.log(
    "PHASE 19 TEMPORARY SQLITE ISOLATION, IMMUTABILITY, MIGRATION AND RESTART ASSERTIONS PASSED",
  );
} finally {
  a?.close();
  b?.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(
  "ALL PHASE 19 LOCAL CONTRACT AND SQLITE ENGINE TESTS PASSED — NO BACKEND OR PRODUCTION CONNECTION",
);
