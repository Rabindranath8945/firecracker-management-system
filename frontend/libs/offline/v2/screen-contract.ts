import type { ModuleEntity } from "./module-contract";
import type { JsonObject, RecordSnapshot } from "./protocol";
export type View = ModuleEntity | "ACCOUNTS" | "REPORTS";
export type Intent = "list" | "create" | "view" | "edit" | "readonly";
export type Screen = {
  view: View;
  intent: Intent;
  id: string | null;
  party: string | null;
  reference: string | null;
  title: string | null;
  section: string | null;
  readOnly: boolean;
  issue: string | null;
};
type Identity = {
  id: string;
  currentBusiness: string;
  role: string;
  isActive: true;
  appLockEnabled: false;
};
const isId = (v: unknown): v is string =>
  typeof v === "string" && /^[a-f0-9]{24}$/i.test(v);
const obj = (v: unknown): v is JsonObject =>
  !!v && typeof v === "object" && !Array.isArray(v);
function identity(v: unknown): v is Identity {
  return (
    obj(v) &&
    isId(v.id) &&
    isId(v.currentBusiness) &&
    v.isActive === true &&
    v.appLockEnabled === false &&
    typeof v.role === "string"
  );
}
export function sameVerifiedIdentity(
  a: unknown,
  b: unknown,
  business: unknown,
): boolean {
  return (
    identity(a) &&
    identity(b) &&
    a.id === b.id &&
    a.currentBusiness === business &&
    b.currentBusiness === business &&
    a.role === b.role
  );
}
export function validCachedDashboard(v: unknown): boolean {
  if (
    !obj(v) ||
    !obj(v.business) ||
    !obj(v.owner) ||
    typeof v.business.name !== "string" ||
    typeof v.business.businessId !== "string" ||
    typeof v.owner.name !== "string" ||
    typeof v.owner.role !== "string"
  )
    return false;
  return (
    [
      "todaySales",
      "todayProfit",
      "monthlyRevenue",
      "outstandingPayments",
      "totalCustomers",
      "lowStock",
      "weeklySales",
      "salesGrowth",
    ].every((k) => typeof v[k] === "number" && Number.isFinite(v[k])) &&
    ["salesChart", "lowStockProducts", "recentActivities", "insights"].every(
      (k) => Array.isArray(v[k]),
    )
  );
}
export function validOfflineMetadata(
  value: unknown,
  storedUser: unknown,
  now: number,
): boolean {
  if (
    !obj(value) ||
    !sameVerifiedIdentity(value.user, storedUser, value.businessId) ||
    !validCachedDashboard(value.dashboard) ||
    typeof value.verifiedAt !== "number" ||
    typeof value.sessionFingerprint !== "string" ||
    !/^[a-f0-9]{64}$/.test(value.sessionFingerprint)
  )
    return false;
  const age = now - value.verifiedAt;
  return Number.isFinite(age) && age >= 0 && age <= 7 * 24 * 60 * 60 * 1000;
}
const lists: Record<string, View> = {
  "/accounts": "ACCOUNTS",
  "/products": "PRODUCT",
  "/stock": "STOCK",
  "/customers": "CUSTOMER",
  "/suppliers": "SUPPLIER",
  "/purchases": "PURCHASE",
  "/sales": "SALE",
  "/expenses": "EXPENSE",
  "/reports": "REPORTS",
  "/settings": "SETTINGS",
  "/invoices": "SALE",
};
const reports: Record<string, { view: View; title: string }> = {
  "/reports/customers": {
    view: "CUSTOMER",
    title: "Customer balances (cached)",
  },
  "/reports/suppliers": { view: "SUPPLIER", title: "Supplier dues (cached)" },
  "/reports/stock": { view: "STOCK", title: "Stock movements (cached)" },
  "/reports/sales": { view: "SALE", title: "Sales records (cached)" },
  "/reports/purchases": {
    view: "PURCHASE",
    title: "Purchase records (cached)",
  },
  "/reports/expenses": { view: "EXPENSE", title: "Expense records (cached)" },
};
const settings: Record<string, string> = {
  "/settings/business": "business",
  "/settings/invoice": "invoice",
  "/settings/tax": "tax",
  "/settings/number-series": "numbering",
  "/settings/preferences": "system",
};
const paths: Record<string, View> = {
  "/products": "PRODUCT",
  "/customers": "CUSTOMER",
  "/suppliers": "SUPPLIER",
  "/purchases": "PURCHASE",
  "/sales": "SALE",
  "/expenses": "EXPENSE",
};
export function resolveScreen(
  path: string,
  query: URLSearchParams,
): Screen | null {
  path = path.replace(/\/$/, "") || "/";
  const make = (view: View, patch: Partial<Screen> = {}): Screen => ({
    view,
    intent: "list",
    id: null,
    party: null,
    reference: null,
    title: null,
    section: null,
    readOnly: false,
    issue: null,
    ...patch,
  });
  if (Object.hasOwn(reports, path)) {
    const r = reports[path]!;
    return make(r.view, { title: r.title, readOnly: true, intent: "readonly" });
  }
  if (path === "/reports/profit")
    return make("REPORTS", {
      readOnly: true,
      title: "Profit report",
      issue:
        "Profit requires the authoritative online report. No offline profit is estimated.",
    });
  if (Object.hasOwn(settings, path))
    return make("SETTINGS", {
      section: settings[path]!,
      readOnly: true,
      intent: "readonly",
    });
  if (path === "/payments") {
    const supplier = query.get("kind") === "supplier",
      party = query.get("party"),
      reference = query.get("reference");
    const create = query.get("action") === "new";
    const invalid =
      ["kind", "party", "reference", "action"].some(
        (k) => query.getAll(k).length > 1,
      ) ||
      (party !== null && !isId(party)) ||
      (reference !== null && !isId(reference)) ||
      (reference !== null && party === null);
    return make(supplier ? "SUPPLIER_PAYMENT" : "CUSTOMER_PAYMENT", {
      intent: create && !invalid ? "create" : "list",
      party: isId(party) ? party.toLowerCase() : null,
      reference: isId(reference) ? reference.toLowerCase() : null,
      issue: invalid
        ? "Invalid payment link. Select an existing record."
        : null,
    });
  }
  if (Object.hasOwn(lists, path))
    return make(lists[path]!, {
      readOnly: [
        "/accounts",
        "/reports",
        "/settings",
        "/stock",
        "/invoices",
      ].includes(path),
      title: path === "/invoices" ? "Downloaded sale records" : null,
    });
  for (const [base, view] of Object.entries(paths)) {
    if (path === base + "/new") return make(view, { intent: "create" });
    if (path === base + "/view" || path === base + "/edit") {
      const id = query.get("id"),
        edit = path.endsWith("/edit");
      const supported = ["PRODUCT", "CUSTOMER", "SUPPLIER"].includes(view);
      return make(view, {
        id:
          isId(id) && query.getAll("id").length === 1 ? id.toLowerCase() : null,
        intent: edit && supported ? "edit" : "view",
        readOnly: edit && !supported,
        issue:
          !isId(id) || query.getAll("id").length !== 1
            ? "Record link is missing or invalid."
            : edit && !supported
              ? "Existing financial records cannot be edited offline."
              : null,
      });
    }
  }
  if (
    [
      "/sales/review",
      "/sales/payment",
      "/sales/print",
      "/sales/edit/share",
    ].includes(path)
  )
    return make("SALE", {
      intent: "readonly",
      readOnly: true,
      issue:
        "Online sale workflow cannot be resumed offline. Open New sale for a separate local draft only after confirming no earlier request was submitted.",
    });
  return null;
}
export function selectedRecord(
  rows: readonly RecordSnapshot[] | undefined,
  id: string | null,
): RecordSnapshot | undefined {
  return id ? rows?.find((r) => r.serverId === id) : undefined;
}
export function partyPayload(
  entity: "CUSTOMER" | "SUPPLIER",
  values: JsonObject,
  old?: JsonObject,
): JsonObject {
  if (values.type !== entity || values.openingBalance !== 0)
    throw new Error(
      "Opening balance and cross-party type changes require online verification.",
    );
  const result: JsonObject = {};
  for (const key of [
    "name",
    "mobile",
    "email",
    "address",
    "city",
    "state",
    "pinCode",
    "gstNo",
    "isActive",
  ]) {
    const v = values[key];
    if (typeof v === "string") {
      const trimmed = v.trim();
      if (
        key === "name" ||
        key === "mobile" ||
        trimmed !== "" ||
        (old && typeof old[key] === "string" && old[key] !== "")
      )
        result[key] = trimmed;
    } else if (key === "isActive" && typeof v === "boolean") result[key] = v;
  }
  return old
    ? Object.fromEntries(
        Object.entries(result).filter(([k, v]) => v !== old[k]),
      )
    : result;
}
export function expensePayload(v: JsonObject): JsonObject {
  if (v.status !== "PAID")
    throw new Error("Only new expense drafts are supported offline.");
  return {
    title: typeof v.title === "string" ? v.title.trim() : v.title,
    category: v.category,
    expenseDate: v.date,
    notes: typeof v.description === "string" ? v.description.trim() : "",
    amount: v.amount,
    paymentMethod: v.paymentMethod,
  };
}

// Read only backend-provided party balances; never derive a new account balance
// by adding drafts or combining scans taken at different times.
export function cachedPartyBalance(
  entity: "CUSTOMER" | "SUPPLIER",
  rows: readonly RecordSnapshot[] | undefined,
): number | null {
  if (!rows) return null;
  let total = 0;
  for (const row of rows) {
    if (row.entity !== entity) return null;
    const v =
      row.fields[entity === "CUSTOMER" ? "openingBalance" : "currentDue"];
    if (
      typeof v !== "number" ||
      !Number.isFinite(v) ||
      !Number.isSafeInteger(Math.round(v * 100)) ||
      Math.abs(v * 100 - Math.round(v * 100)) > 1e-6
    )
      return null;
    total += Math.round(v * 100);
    if (!Number.isSafeInteger(total)) return null;
  }
  return total;
}
export function partyHistory(
  entity: "CUSTOMER" | "SUPPLIER",
  id: string,
  rows: readonly RecordSnapshot[] | undefined,
) {
  if (!rows) return undefined;
  const allowed =
    entity === "CUSTOMER"
      ? ["SALE", "CUSTOMER_PAYMENT"]
      : ["PURCHASE", "SUPPLIER_PAYMENT"];
  const key = entity === "CUSTOMER" ? "customer" : "supplier";
  return rows.filter((r) => allowed.includes(r.entity) && r.fields[key] === id);
}
