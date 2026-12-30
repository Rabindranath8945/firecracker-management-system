import type {
  Change,
  JsonObject,
  Operation,
  RecordSnapshot,
  Ack,
} from "./protocol";
export type TaxonomyEntity = "CATEGORY" | "SUB_CATEGORY";
export const isTaxonomy = (e: string): e is TaxonomyEntity =>
  e === "CATEGORY" || e === "SUB_CATEGORY";
const id = (v: unknown): v is string =>
  typeof v === "string" && /^[a-f0-9]{24}$/.test(v);
const rev = (v: unknown): v is string =>
  typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const obj = (v: unknown): v is JsonObject =>
  !!v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;
function fail(message: string): never {
  throw new Error(message);
}
function fields(e: TaxonomyEntity, op: Operation, raw: JsonObject) {
  const out: JsonObject = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === "isActive") {
      if (typeof v !== "boolean") fail("Invalid status.");
      out[k] = v;
    } else if (k === "category" && e === "SUB_CATEGORY" && op === "CREATE") {
      if (!id(v)) fail("Select a verified parent category.");
      out[k] = v;
    } else if (k === "name" || k === "description" || k === "image") {
      if (typeof v !== "string") fail("Invalid " + k + ".");
      const t = v.trim(),
        max = k === "name" ? 100 : k === "description" ? 2000 : 2048;
      if (t.length > max || (k === "name" && t.length < 2))
        fail("Invalid " + k + " length.");
      out[k] = t;
    } else fail("Unsupported taxonomy field: " + k);
  }
  if (
    op === "CREATE" &&
    (typeof out.name !== "string" ||
      (e === "SUB_CATEGORY" && !id(out.category)))
  )
    fail("Name and required parent must be provided.");
  if (op === "UPDATE" && !Object.keys(out).length) fail("No changes provided.");
  return out;
}
export function prepareTaxonomy(
  e: TaxonomyEntity,
  op: Operation,
  raw: JsonObject = {},
  serverId?: string,
  revision?: string,
): JsonObject {
  if (op === "CREATE") return fields(e, op, raw);
  if (!id(serverId) || !rev(revision))
    fail(
      "A current verified snapshot revision is required. Download before editing.",
    );
  if (op === "DELETE") {
    if (Object.keys(raw).length) fail("Invalid deactivation payload.");
    return { serverId, expectedRevision: revision };
  }
  return { serverId, expectedRevision: revision, patch: fields(e, op, raw) };
}
type Ledger = { change: Change; state: string; receipt: Ack | null };
const key = (v: unknown) =>
  typeof v === "string" ? v.trim().toLowerCase() : "";
export function validateTaxonomy(
  c: Change,
  categories: RecordSnapshot[],
  children: RecordSnapshot[],
  ledger: Ledger[],
) {
  if (!isTaxonomy(c.entity)) fail("Invalid taxonomy entity.");
  const e = c.entity,
    rows = e === "CATEGORY" ? categories : children;
  const d = c.data;
  const raw =
    c.operation === "CREATE" ? d : c.operation === "UPDATE" ? d.patch : {};
  if (!obj(raw)) fail("Invalid taxonomy fields.");
  if (
    c.operation !== "CREATE" &&
    Object.keys(d).length !== (c.operation === "UPDATE" ? 3 : 2)
  )
    fail("Unexpected taxonomy fields.");
  const normalized = prepareTaxonomy(
    e,
    c.operation,
    raw,
    typeof d.serverId === "string" ? d.serverId : undefined,
    typeof d.expectedRevision === "string" ? d.expectedRevision : undefined,
  );
  // Generic draft editor must use the exact validated values; do not silently change an immutable request.
  const equalFields = (a: JsonObject, b: JsonObject) =>
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((k) => a[k] === b[k]);
  if (
    !equalFields(
      c.operation === "UPDATE" ? raw : d,
      c.operation === "UPDATE" ? (normalized.patch as JsonObject) : normalized,
    )
  )
    fail("Normalize taxonomy values before saving.");
  const target =
    c.operation === "CREATE"
      ? undefined
      : rows.find((r) => r.serverId === d.serverId);
  if (
    c.operation !== "CREATE" &&
    (!target || target.revision !== d.expectedRevision)
  )
    fail("Record or revision is no longer available; download and reopen.");
  const parent =
    e === "SUB_CATEGORY" ? (target?.fields.category ?? raw.category) : null;
  const active =
    c.operation === "DELETE"
      ? false
      : (raw.isActive ?? target?.fields.isActive ?? true);
  if (
    e === "SUB_CATEGORY" &&
    !categories.some(
      (r) =>
        r.serverId === parent &&
        ((active === false && c.operation !== "CREATE") ||
          r.fields.isActive === true),
    )
  )
    fail("Parent category is unavailable or inactive.");
  const name = key(raw.name ?? target?.fields.name);
  if (
    c.operation !== "DELETE" &&
    rows.some(
      (r) =>
        r.serverId !== target?.serverId &&
        key(r.fields.name) === name &&
        (e === "CATEGORY" || r.fields.category === parent),
    )
  )
    fail("A category with this name already exists in this scope.");
  for (const entry of ledger) {
    const p = entry.change;
    if (p.entity !== e) continue;
    const previous = rows.find(
      (r) =>
        r.serverId === p.data.serverId ||
        r.serverId === entry.receipt?.serverId,
    );
    // Committed entries are superseded only when a different authoritative revision is present.
    if (
      entry.state === "COMMITTED" &&
      previous &&
      previous.revision === entry.receipt?.revision
    )
      continue;
    if (
      entry.state === "COMMITTED" &&
      previous &&
      p.operation !== "CREATE" &&
      previous.revision !== p.data.expectedRevision
    )
      continue;
    if (target && p.data.serverId === target.serverId)
      fail("An existing draft or unrefreshed receipt requires review.");
    const f =
      p.operation === "CREATE" ? p.data : obj(p.data.patch) ? p.data.patch : {};
    if (
      c.operation !== "DELETE" &&
      key(f.name) === name &&
      (e === "CATEGORY" || (f.category ?? previous?.fields.category) === parent)
    )
      fail("A matching draft or receipt already exists.");
  }
}
