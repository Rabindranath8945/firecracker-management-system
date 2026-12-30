// Phase 13 backend contract. No runtime dependencies; tested on Node 24.
export const entities = [
  "CATEGORY",
  "SUB_CATEGORY",
  "PRODUCT",
  "CUSTOMER",
  "SUPPLIER",
  "PURCHASE",
  "SUPPLIER_PAYMENT",
  "SALE",
  "CUSTOMER_PAYMENT",
  "EXPENSE",
  "STOCK",
  "SETTINGS",
] as const;
export type Entity = (typeof entities)[number];
export type WritableEntity = Exclude<Entity, "STOCK" | "SETTINGS">;
export type Operation = "CREATE" | "UPDATE" | "DELETE";
export type JsonObject = Record<string, unknown>;
export type Scope = { userId: string; businessId: string; epoch?: number };
export type Change = {
  id: string;
  entity: WritableEntity;
  operation: Operation;
  data: JsonObject;
  createdAt: string;
};
export type RecordSnapshot = {
  entity: Entity;
  serverId: string;
  revision: string;
  fields: JsonObject;
};
export type Cursor = { afterId: string; throughId: string };
export type Page = { records: RecordSnapshot[]; nextCursor: Cursor | null };
export type Ack = {
  id: string;
  entity: WritableEntity;
  serverId: string;
  status: "APPLIED" | "REPLAYED";
  committedAt: string;
  revision?: string;
};
export const objectId = (v: unknown): v is string =>
  typeof v === "string" && /^[a-f0-9]{24}$/.test(v);
export const revision = (v: unknown): v is string =>
  typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
export const uuid = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
    v,
  );
export const object = (v: unknown): v is JsonObject =>
  !!v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;
export const master = (e: Entity) =>
  ["CATEGORY", "SUB_CATEGORY", "PRODUCT", "CUSTOMER", "SUPPLIER"].includes(e);
export const writable = (e: Entity): e is WritableEntity =>
  e !== "STOCK" && e !== "SETTINGS";
function fail(message: string): never {
  throw new Error(message);
}
function iso(v: unknown): v is string {
  return (
    typeof v === "string" &&
    Number.isFinite(Date.parse(v)) &&
    new Date(v).toISOString() === v
  );
}
export function dbName(scope: Scope) {
  if (!objectId(scope.userId) || !objectId(scope.businessId))
    fail("Invalid workspace.");
  return "onehub_sync2_" + scope.userId + "_" + scope.businessId;
}
const forbidden = new Set([
  "__proto__",
  "prototype",
  "constructor",
  "businessId",
  "ownerId",
  "userId",
  "createdBy",
  "updatedBy",
  "deletedBy",
]);
function checkJson(v: unknown, depth = 0, budget = { n: 0 }) {
  if (++budget.n > 15000 || depth > 12) fail("Payload too complex.");
  if (v === null || typeof v === "boolean") return;
  if (typeof v === "string" && v.length <= 64000) return;
  if (
    typeof v === "number" &&
    Number.isFinite(v) &&
    (!Number.isInteger(v) || Number.isSafeInteger(v))
  )
    return;
  if (Array.isArray(v)) {
    for (const item of v) checkJson(item, depth + 1, budget);
    return;
  }
  if (!object(v)) fail("Invalid JSON payload.");
  for (const [k, x] of Object.entries(v)) {
    if (
      forbidden.has(k) ||
      k.startsWith("$") ||
      k.includes(".") ||
      k.includes("\0")
    )
      fail("Unsafe or server-owned field.");
    checkJson(x, depth + 1, budget);
  }
}
export function validateChange(c: Change): Change {
  if (
    !uuid(c.id) ||
    !entities.includes(c.entity) ||
    !writable(c.entity) ||
    !["CREATE", "UPDATE", "DELETE"].includes(c.operation) ||
    !iso(c.createdAt) ||
    !object(c.data)
  )
    fail("Invalid sync change.");
  checkJson(c.data);
  if (new TextEncoder().encode(JSON.stringify(c)).length > 240000)
    fail("Change too large.");
  if (c.operation !== "CREATE") {
    if (
      !master(c.entity) ||
      !objectId(c.data.serverId) ||
      !revision(c.data.expectedRevision)
    )
      fail("Only revision-checked master changes can be edited or deleted.");
    const keys = Object.keys(c.data);
    if (c.operation === "DELETE" && (keys.length !== 2 || "patch" in c.data))
      fail("Invalid delete.");
    if (
      c.operation === "UPDATE" &&
      (keys.length !== 3 ||
        !object(c.data.patch) ||
        Object.keys(c.data.patch).length === 0)
    )
      fail("Invalid update.");
  }
  if (
    c.entity === "PRODUCT" &&
    ("stock" in c.data || (object(c.data.patch) && "stock" in c.data.patch))
  )
    fail("Stock is server-authoritative.");
  if (
    (c.entity === "SALE" || c.entity === "PURCHASE") &&
    c.operation === "CREATE"
  ) {
    if (!object(c.data.expected))
      fail("Financial changes require expected totals.");
    for (const k of ["subtotal", "taxAmount", "discount", "grandTotal"]) {
      const a = c.data.expected[k];
      if (
        typeof a !== "number" ||
        a < 0 ||
        !Number.isSafeInteger(Math.round(a * 100)) ||
        Math.abs(a * 100 - Math.round(a * 100)) > 0.000001
      )
        fail("Invalid expected amount.");
    }
  }
  return c;
}
export function parsePage(
  v: unknown,
  businessId: string,
  entity: Entity,
  previous: Cursor | null,
): Page {
  if (
    !object(v) ||
    v.businessId !== businessId ||
    v.entity !== entity ||
    v.scanMode !== "BOUNDED_FULL_SCAN" ||
    v.authoritativeAbsence !== false ||
    v.watermark !== null ||
    !Array.isArray(v.records) ||
    v.records.length > 50 ||
    typeof v.hasMore !== "boolean"
  )
    fail("Invalid pull page.");
  let last = previous?.afterId ?? "";
  const records: RecordSnapshot[] = v.records.map((r: unknown) => {
    if (
      !object(r) ||
      r.entity !== entity ||
      !objectId(r.serverId) ||
      !revision(r.revision) ||
      !object(r.fields) ||
      r.serverId <= last ||
      (previous && r.serverId > previous.throughId)
    )
      fail("Invalid pull record or ordering.");
    last = r.serverId;
    return {
      entity,
      serverId: r.serverId,
      revision: r.revision,
      fields: r.fields,
    };
  });
  if (!v.hasMore) {
    if (v.nextCursor !== null) fail("Unexpected cursor.");
    return { records, nextCursor: null };
  }
  const n = v.nextCursor;
  if (
    !object(n) ||
    !objectId(n.afterId) ||
    !objectId(n.throughId) ||
    !records.length ||
    n.afterId !== last ||
    n.afterId >= n.throughId ||
    (previous && n.throughId !== previous.throughId)
  )
    fail("Invalid continuation.");
  return {
    records,
    nextCursor: { afterId: n.afterId, throughId: n.throughId },
  };
}
export function parseAck(v: unknown, c: Change): Ack {
  if (
    !object(v) ||
    v.id !== c.id ||
    v.entity !== c.entity ||
    !objectId(v.serverId) ||
    !iso(v.committedAt) ||
    (v.status !== "APPLIED" && v.status !== "REPLAYED") ||
    (v.revision !== undefined && !revision(v.revision))
  )
    fail("Invalid acknowledgement; retain original request.");
  return {
    id: c.id,
    entity: c.entity,
    serverId: v.serverId,
    status: v.status,
    committedAt: v.committedAt,
    ...(revision(v.revision) ? { revision: v.revision } : {}),
  };
}
export type Recovery =
  | { kind: "committed"; ack: Ack }
  | { kind: "retry" }
  | { kind: "blocked"; reason: string };
export function parseRecovery(
  v: unknown,
  businessId: string,
  c: Change,
): Recovery {
  if (
    !object(v) ||
    v.businessId !== businessId ||
    v.readOnly !== true ||
    !Array.isArray(v.items) ||
    v.items.length !== 1
  )
    fail("Invalid receipt lookup.");
  const r = v.items[0];
  if (!object(r) || r.id !== c.id || r.entity !== c.entity)
    fail("Receipt identity mismatch.");
  if (r.state === "COMMITTED")
    return { kind: "committed", ack: parseAck(r.acknowledgement, c) };
  if (r.state === "NOT_OBSERVED") return { kind: "retry" };
  if (
    [
      "IDEMPOTENCY_CONFLICT",
      "PERMISSION_DENIED",
      "UNSUPPORTED_ENTITY",
      "RECORD_UNAVAILABLE",
    ].includes(String(r.state))
  )
    return { kind: "blocked", reason: String(r.state) };
  return fail("Unknown receipt state.");
}
export function parsePush(v: unknown, c: Change): Recovery {
  if (
    !object(v) ||
    !Array.isArray(v.acknowledgements) ||
    !Array.isArray(v.conflicts) ||
    v.acknowledgements.length + v.conflicts.length !== 1
  )
    fail("Invalid push response.");
  if (v.acknowledgements.length === 1)
    return { kind: "committed", ack: parseAck(v.acknowledgements[0], c) };
  const r = v.conflicts[0];
  if (
    !object(r) ||
    r.id !== c.id ||
    r.entity !== c.entity ||
    typeof r.code !== "string"
  )
    fail("Invalid conflict.");
  if (
    ["RETRY_REQUIRED", "NOT_READY", "PENDING_IMPLEMENTATION"].includes(r.code)
  )
    return { kind: "retry" };
  return { kind: "blocked", reason: r.code };
}
