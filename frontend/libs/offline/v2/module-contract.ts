import type {
  Ack,
  Change,
  Entity,
  JsonObject,
  RecordSnapshot,
  Operation,
  WritableEntity,
} from "./protocol";
export type ModuleEntity = Exclude<Entity, "CATEGORY" | "SUB_CATEGORY">;
export type ModuleWrite = Exclude<ModuleEntity, "STOCK" | "SETTINGS">;
export type Field = {
  key: string;
  label: string;
  kind: "text" | "number" | "money" | "bool" | "date" | "select" | "ref";
  required?: boolean;
  options?: readonly string[];
  ref?: Entity;
  max?: number;
  min?: number;
  nullable?: boolean;
};
const t = (key: string, label: string, max: number, min = 0): Field => ({
  key,
  label,
  kind: "text",
  max,
  min,
  required: min > 0,
});
const n = (
  key: string,
  label: string,
  min = 0,
  max = 1e9,
  required = true,
): Field => ({ key, label, kind: "number", min, max, required });
const m = (key: string, label: string, min = 0, required = true): Field => ({
  key,
  label,
  kind: "money",
  min,
  max: 1e12,
  required,
});
const b = (key: string, label: string): Field => ({ key, label, kind: "bool" });
const r = (
  key: string,
  label: string,
  ref: Entity,
  required = true,
  nullable = false,
): Field => ({ key, label, kind: "ref", ref, required, nullable });
const d = (key: string, label: string, required = true): Field => ({
  key,
  label,
  kind: "date",
  required,
});
const s = (key: string, label: string, options: readonly string[]): Field => ({
  key,
  label,
  kind: "select",
  options,
  required: true,
});
const payment = ["CASH", "BANK", "UPI", "CARD", "CHEQUE"] as const;
const parties = [
  t("name", "Name", 100, 2),
  t("mobile", "Mobile", 15, 10),
  t("alternateMobile", "Alternate mobile", 15),
  t("email", "Email", 254),
  t("gstNo", "GST number", 20),
  t("address", "Address", 500),
  t("city", "City", 100),
  t("state", "State", 100),
  t("pinCode", "PIN code", 10),
  t("notes", "Notes", 1000),
  b("isActive", "Active"),
];
export const moduleFields: Record<ModuleWrite, Field[]> = {
  PRODUCT: [
    t("name", "Name", 150, 2),
    r("category", "Category", "CATEGORY", false, true),
    r("subCategory", "Subcategory", "SUB_CATEGORY", false, true),
    t("barcode", "Barcode", 100),
    t("hsnCode", "HSN code", 30),
    t("brand", "Brand", 100),
    t("unit", "Unit", 30, 1),
    m("purchasePrice", "Purchase price"),
    m("sellingPrice", "Selling price"),
    n("minimumStock", "Minimum stock", 0, 1e9, false),
    n("tax", "GST %", 0, 100, false),
    t("description", "Description", 2000),
    t("image", "Image URL", 2048),
    b("isActive", "Active"),
  ],
  CUSTOMER: [...parties, m("creditLimit", "Credit limit", 0, false)],
  SUPPLIER: parties,
  PURCHASE: [
    r("supplier", "Supplier", "SUPPLIER"),
    d("purchaseDate", "Purchase date"),
    d("dueDate", "Due date", false),
    m("transportCharge", "Transport charge"),
    m("paidAmount", "Paid amount"),
    s("paymentMethod", "Payment method", [...payment, "CREDIT"]),
    t("notes", "Notes", 1000),
  ],
  SALE: [
    r("customer", "Customer (blank means walk-in)", "CUSTOMER", false),
    s("paymentMethod", "Payment method", [
      "CASH",
      "UPI",
      "CARD",
      "BANK",
      "CREDIT",
    ]),
    m("discount", "Discount amount"),
    m("paidAmount", "Paid amount"),
    t("notes", "Notes", 1000),
  ],
  SUPPLIER_PAYMENT: [
    r("supplier", "Supplier", "SUPPLIER"),
    m("amount", "Amount", 0.01),
    s("paymentMethod", "Payment method", payment),
    s("paymentType", "Payment type", ["CURRENT_PURCHASE", "PREVIOUS_DUE"]),
    d("paymentDate", "Payment date"),
    r("referencePurchase", "Reference purchase", "PURCHASE", false),
    t("notes", "Notes", 1000),
  ],
  CUSTOMER_PAYMENT: [
    r("customerId", "Customer", "CUSTOMER"),
    m("amount", "Amount", 0.01),
    s("paymentMethod", "Payment method", ["CASH", "UPI"]),
    r("referenceSale", "Reference sale", "SALE", false),
    t("notes", "Notes", 1000),
  ],
  EXPENSE: [
    t("title", "Title", 150, 2),
    s("category", "Category", [
      "Rent",
      "Salary",
      "Electricity",
      "Transport",
      "Internet",
      "Fuel",
      "Office",
      "Repair",
      "Maintenance",
      "Miscellaneous",
    ]),
    m("amount", "Amount", 0.01),
    s("paymentMethod", "Payment method", payment),
    d("expenseDate", "Expense date"),
    t("notes", "Notes", 1000),
  ],
};
export const itemFields: Record<"SALE" | "PURCHASE", Field[]> = {
  SALE: [
    r("product", "Product", "PRODUCT"),
    n("quantity", "Quantity", 0.000001),
    m("price", "Selling price"),
  ],
  PURCHASE: [
    r("product", "Product", "PRODUCT"),
    n("quantity", "Quantity", 1),
    m("purchasePrice", "Purchase price"),
    m("sellingPrice", "Selling price"),
    n("discount", "Discount %", 0, 100),
  ],
};
export const totalFields = [
  m("subtotal", "Expected subtotal"),
  m("taxAmount", "Expected tax"),
  m("discount", "Expected discount"),
  m("grandTotal", "Expected grand total"),
];
export const moduleTitles: Record<ModuleEntity, string> = {
  PRODUCT: "Products",
  CUSTOMER: "Customers",
  SUPPLIER: "Suppliers",
  PURCHASE: "Purchases",
  SALE: "Sales",
  SUPPLIER_PAYMENT: "Supplier payments",
  CUSTOMER_PAYMENT: "Customer payments",
  EXPENSE: "Expenses",
  STOCK: "Stock movements",
  SETTINGS: "Settings",
};
export const isModuleWrite = (e: Entity): e is ModuleWrite =>
  Object.hasOwn(moduleFields, e);
export const isMasterModule = (
  e: Entity,
): e is "PRODUCT" | "CUSTOMER" | "SUPPLIER" =>
  ["PRODUCT", "CUSTOMER", "SUPPLIER"].includes(e);
export const isInvoice = (e: Entity): e is "SALE" | "PURCHASE" =>
  e === "SALE" || e === "PURCHASE";
export type Views = Partial<Record<Entity, RecordSnapshot[]>>;
type Ledger = { change: Change; state: string; receipt: Ack | null };
const fail = (message: string): never => {
  throw new Error(message);
};
const id = (v: unknown): v is string =>
  typeof v === "string" && /^[a-f0-9]{24}$/.test(v);
const rev = (v: unknown): v is string =>
  typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const obj = (v: unknown): v is JsonObject =>
  !!v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;
export const minor = (v: unknown): number => {
  if (
    typeof v !== "number" ||
    !Number.isFinite(v) ||
    v < 0 ||
    !Number.isSafeInteger(Math.round(v * 100)) ||
    Math.abs(v * 100 - Math.round(v * 100)) > 1e-6
  )
    fail("Use valid nonnegative amounts with at most two decimal places.");
  return Math.round((v as number) * 100);
};
function checked(def: Field, v: unknown): unknown {
  if (def.kind === "bool") {
    if (typeof v !== "boolean") fail(def.label + " must be boolean.");
    return v;
  }
  if (def.kind === "number" || def.kind === "money") {
    if (
      typeof v !== "number" ||
      !Number.isFinite(v) ||
      v < (def.min ?? 0) ||
      v > (def.max ?? 1e9)
    )
      fail("Invalid " + def.label + ".");
    if (def.kind === "money") minor(v);
    return v;
  }
  if (def.kind === "ref" && def.nullable && v === null) return null;
  if (typeof v !== "string") return fail("Invalid " + def.label + ".");
  if (v !== v.trim()) fail("Trim " + def.label + ".");
  if (def.kind === "select" && !def.options?.includes(v))
    fail("Invalid " + def.label + ".");
  if (def.kind === "ref" && !id(v))
    fail("Select an existing server record for " + def.label + ".");
  if (
    def.kind === "date" &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(v) ||
      !Number.isFinite(Date.parse(v)) ||
      new Date(v).toISOString().slice(0, 10) !== v)
  )
    fail("Invalid " + def.label + ".");
  if (
    def.kind === "text" &&
    (v.length < (def.min ?? 0) || v.length > (def.max ?? 2000))
  )
    fail("Invalid " + def.label + " length.");
  if (def.key === "email" && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))
    fail("Invalid email.");
  return v;
}
function checkFields(
  raw: unknown,
  defs: Field[],
  partial = false,
  extra: string[] = [],
): JsonObject {
  if (!obj(raw)) return fail("Invalid fields.");
  for (const k of Object.keys(raw))
    if (!defs.some((f) => f.key === k) && !extra.includes(k))
      fail("Unsupported field: " + k);
  for (const f of defs) {
    if (Object.hasOwn(raw, f.key)) checked(f, raw[f.key]);
    else if (f.required && !partial) fail(f.label + " is required.");
  }
  return raw;
}
export function requiredSnapshots(e: ModuleWrite): Entity[] {
  const set = new Set<Entity>([e]);
  for (const f of moduleFields[e]) if (f.ref) set.add(f.ref);
  if (isInvoice(e)) set.add("PRODUCT");
  return [...set];
}
function available(views: Views, e: Entity, idValue: unknown, active = true) {
  const row = views[e]?.find((x) => x.serverId === idValue);
  if (
    !row ||
    row.entity !== e ||
    row.fields.isDeleted === true ||
    (active && row.fields.isActive !== true)
  )
    return fail(e + " record is unavailable or inactive in this business.");
  return row;
}
function comparable(e: ModuleWrite, a: JsonObject, b: JsonObject) {
  if (e === "PRODUCT") {
    return (
      (typeof a.barcode === "string" &&
        a.barcode !== "" &&
        a.barcode === b.barcode) ||
      (typeof a.name === "string" &&
        typeof b.name === "string" &&
        a.name.toLowerCase() === b.name.toLowerCase() &&
        (a.category ?? null) === (b.category ?? null) &&
        (a.subCategory ?? null) === (b.subCategory ?? null))
    );
  }
  return typeof a.mobile === "string" && a.mobile === b.mobile;
}
export function validateModule(c: Change, views: Views, ledger: Ledger[]) {
  if (!isModuleWrite(c.entity)) return fail("Unsupported module.");
  const e = c.entity,
    rows = views[e];
  if (!rows) return fail("Download a completed " + e + " snapshot first.");
  if (!isMasterModule(e) && c.operation !== "CREATE")
    fail("Financial history is immutable.");
  const data = c.data;
  let target: RecordSnapshot | undefined;
  let fields = data;
  if (c.operation !== "CREATE") {
    if (
      !id(data.serverId) ||
      !rev(data.expectedRevision) ||
      Object.keys(data).length !== (c.operation === "DELETE" ? 2 : 3)
    )
      return fail("Invalid revision-checked request.");
    target = available(views, e, data.serverId, false);
    if (target.revision !== data.expectedRevision)
      return fail("Stale snapshot revision. Download again.");
    if (c.operation === "DELETE") {
      if (e === "PRODUCT" && target.fields.stock !== 0)
        fail("Product deletion requires zero stock.");
      fields = {};
    } else {
      if (!obj(data.patch) || !Object.keys(data.patch).length)
        return fail("Empty update.");
      fields = data.patch;
    }
  }
  if (c.operation !== "DELETE")
    checkFields(
      fields,
      moduleFields[e],
      c.operation === "UPDATE",
      isInvoice(e) ? ["items", "expected"] : [],
    );
  if (isMasterModule(e)) {
    const next = { ...target?.fields, ...fields };
    if (c.operation !== "DELETE" && e === "PRODUCT") {
      if (next.subCategory && !next.category)
        fail("Subcategory requires its parent category.");
      if (next.category) available(views, "CATEGORY", next.category);
      if (
        next.subCategory &&
        available(views, "SUB_CATEGORY", next.subCategory).fields.category !==
          next.category
      )
        fail("Subcategory belongs to another category.");
    }
    if (
      c.operation !== "DELETE" &&
      rows.some(
        (x) =>
          x.serverId !== target?.serverId &&
          x.fields.isDeleted !== true &&
          comparable(e, next, x.fields),
      )
    )
      fail("Duplicate barcode, scoped product name or mobile.");
    for (const entry of ledger) {
      const p = entry.change;
      if (p.entity !== e) continue;
      const old = rows.find(
        (x) =>
          x.serverId === p.data.serverId ||
          x.serverId === entry.receipt?.serverId,
      );
      if (
        entry.state === "COMMITTED" &&
        old &&
        (old.revision === entry.receipt?.revision ||
          (p.operation !== "CREATE" &&
            old.revision !== p.data.expectedRevision))
      )
        continue;
      if (target && p.data.serverId === target.serverId)
        fail("Existing draft or unrefreshed receipt requires review.");
      const previous = {
        ...old?.fields,
        ...(p.operation === "CREATE"
          ? p.data
          : obj(p.data.patch)
            ? p.data.patch
            : {}),
      };
      if (
        c.operation !== "DELETE" &&
        p.operation !== "DELETE" &&
        comparable(e, next, previous)
      )
        fail("Matching pending draft or receipt exists.");
    }
    return;
  }
  for (const f of moduleFields[e])
    if (f.ref && fields[f.key] !== undefined)
      available(views, f.ref, fields[f.key]);
  if (e === "SUPPLIER_PAYMENT") {
    if (fields.paymentType === "CURRENT_PURCHASE" && !fields.referencePurchase)
      fail("Select the reference purchase.");
    if (
      fields.referencePurchase &&
      available(views, "PURCHASE", fields.referencePurchase).fields.supplier !==
        fields.supplier
    )
      fail("Reference purchase belongs to another supplier.");
  }
  if (
    e === "CUSTOMER_PAYMENT" &&
    fields.referenceSale &&
    available(views, "SALE", fields.referenceSale).fields.customer !==
      fields.customerId
  )
    fail("Reference sale belongs to another customer.");
  if (isInvoice(e)) {
    if (
      !Array.isArray(fields.items) ||
      !fields.items.length ||
      fields.items.length > 500
    )
      return fail("Add 1–500 items.");
    checkFields(fields.expected, totalFields);
    const totals = fields.expected as JsonObject;
    if (minor(fields.paidAmount) > minor(totals.grandTotal))
      fail("Paid amount exceeds expected total.");
    if (
      e === "SALE" &&
      fields.paymentMethod === "CREDIT" &&
      fields.paidAmount !== 0
    )
      fail("Credit sale must not include a cash payment.");
    if (
      e === "SALE" &&
      !fields.customer &&
      minor(fields.paidAmount) < minor(totals.grandTotal)
    )
      fail("Unpaid amount requires a customer.");
    const seen = new Set<string>();
    for (const item of fields.items) {
      const line = checkFields(item, itemFields[e]),
        pid = String(line.product);
      if (seen.has(pid)) fail("Use one line per product.");
      seen.add(pid);
      const product = available(views, "PRODUCT", pid);
      if (e === "SALE") {
        if (line.price !== product.fields.sellingPrice)
          fail("Price does not match the downloaded product.");
        if (
          typeof product.fields.stock !== "number" ||
          Number(line.quantity) > product.fields.stock
        )
          fail("Quantity exceeds cached stock; server stock may also change.");
        // Reserve against outstanding sales only, not unconfirmed purchases.
        let reserved = 0;
        for (const entry of ledger) {
          if (
            entry.change.entity !== "SALE" ||
            entry.state === "BLOCKED" ||
            entry.state === "COMMITTED"
          )
            continue;
          const items = entry.change.data.items;
          if (Array.isArray(items))
            for (const x of items)
              if (obj(x) && x.product === pid && typeof x.quantity === "number")
                reserved += x.quantity;
        }
        if (
          typeof product.fields.stock !== "number" ||
          Number(line.quantity) + reserved > product.fields.stock
        )
          fail("Outstanding sale drafts exceed cached stock.");
      }
    }
  }
  // Financial drafts are never silently repeated. A user can distinguish genuinely new operations with notes.
  const signature = (v: unknown): string =>
    Array.isArray(v)
      ? "[" + v.map(signature).join(",") + "]"
      : obj(v)
        ? "{" +
          Object.keys(v)
            .sort()
            .map((k) => JSON.stringify(k) + ":" + signature(v[k]))
            .join(",") +
          "}"
        : (JSON.stringify(v) ?? "null");
  if (
    ledger.some(
      (x) =>
        x.change.entity === e &&
        signature(x.change.data) === signature(data) &&
        x.state !== "COMMITTED",
    )
  )
    fail(
      "Identical outstanding financial draft already exists. Review its receipt.",
    );
}
export function prepareModule(
  e: ModuleWrite,
  op: Operation,
  raw: JsonObject,
  target?: RecordSnapshot,
): JsonObject {
  if (op === "CREATE") return raw;
  if (
    !isMasterModule(e) ||
    !target ||
    target.entity !== e ||
    !id(target.serverId) ||
    !rev(target.revision)
  )
    return fail("Select a verified revision.");
  return op === "DELETE"
    ? { serverId: target.serverId, expectedRevision: target.revision }
    : {
        serverId: target.serverId,
        expectedRevision: target.revision,
        patch: raw,
      };
}
