import type { Change, JsonObject, Entity } from "./protocol";
import type { Entry } from "./store";
import type { Views } from "./module-contract";

type Invoice = "SALE" | "PURCHASE";
export type Totals = {
  subtotal: number;
  discount: number;
  taxAmount: number;
  grandTotal: number;
};
function record(v: unknown): JsonObject {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw new Error("Incomplete financial fields.");
  return v as JsonObject;
}
function number(v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max)
    throw new Error("Invalid financial amount or quantity.");
  return v;
}
function cents(v: unknown, exact = true): number {
  const amount = number(v),
    n = Math.round((amount + Number.EPSILON) * 100);
  if (!Number.isSafeInteger(n) || (exact && Math.abs(amount * 100 - n) > 1e-6))
    throw new Error("Invalid monetary precision or range.");
  return n;
}
function sum(...values: number[]): number {
  let n = 0;
  for (const v of values) {
    n += v;
    if (!Number.isSafeInteger(n))
      throw new Error("Financial amount exceeds supported range.");
  }
  return n;
}
export function draftSnapshots(entity: Entity, base: Entity[]): Entity[] {
  return entity === "SALE" || entity === "PURCHASE"
    ? [...new Set<Entity>([...base, "SETTINGS"])]
    : base;
}
export function calculateExpected(
  entity: Invoice,
  data: JsonObject,
  views: Views,
): Totals {
  const settings = views.SETTINGS;
  if (settings?.length !== 1 || settings[0]?.entity !== "SETTINGS")
    throw new Error("Download verified business tax settings.");
  const tax = record(settings[0].fields.tax);
  if (typeof tax.enabled !== "boolean")
    throw new Error("GST configuration unavailable.");
  const fallback = tax.enabled ? number(tax.defaultGST, 0, 100) : 0;
  if (
    !Array.isArray(data.items) ||
    data.items.length < 1 ||
    data.items.length > 500
  )
    throw new Error("Select 1–500 products.");
  let subtotal = 0,
    discount = 0,
    taxAmount = 0;
  const seen = new Set<string>();
  for (const raw of data.items) {
    const line = record(raw),
      id = line.product;
    if (typeof id !== "string" || seen.has(id))
      throw new Error("Select a unique product per line.");
    seen.add(id);
    const p = views.PRODUCT?.find(
      (x) => x.entity === "PRODUCT" && x.serverId === id,
    );
    if (!p || p.fields.isActive !== true || p.fields.isDeleted === true)
      throw new Error("Product unavailable in downloaded workspace.");
    const qty = number(line.quantity, entity === "SALE" ? 0.000001 : 1, 1e9);
    const price = entity === "SALE" ? line.price : line.purchasePrice;
    cents(price);
    if (entity === "SALE" && price !== p.fields.sellingPrice)
      throw new Error("Selling price differs from downloaded product.");
    if (entity === "PURCHASE") cents(line.sellingPrice);
    const rate = tax.enabled ? number(p.fields.tax, 0, 100) || fallback : 0;
    const gross = cents(qty * number(price), false);
    const reduction =
      entity === "PURCHASE"
        ? Math.round((gross * number(line.discount, 0, 100)) / 100)
        : 0;
    subtotal = sum(subtotal, gross);
    discount = sum(discount, reduction);
    taxAmount = sum(taxAmount, Math.round(((gross - reduction) * rate) / 100));
  }
  if (entity === "SALE") discount = cents(data.discount);
  if (discount > subtotal) throw new Error("Discount exceeds subtotal.");
  const grand = sum(
    subtotal,
    -discount,
    taxAmount,
    entity === "PURCHASE" ? cents(data.transportCharge) : 0,
  );
  return {
    subtotal: subtotal / 100,
    discount: discount / 100,
    taxAmount: taxAmount / 100,
    grandTotal: grand / 100,
  };
}
export function validateExpected(change: Change, views: Views) {
  if (change.entity !== "SALE" && change.entity !== "PURCHASE") return;
  const calculated = calculateExpected(change.entity, change.data, views),
    entered = record(change.data.expected);
  for (const key of Object.keys(calculated) as (keyof Totals)[]) {
    if (cents(entered[key]) !== cents(calculated[key]))
      throw new Error(
        "Expected " + key + " does not match downloaded financial calculation.",
      );
  }
}
// No ledger writes or speculative stock additions. Projections are derived only from
// outstanding immutable requests; uncertain submissions are counted separately.
export function pendingSummary(entries: readonly Entry[]) {
  const stock: Record<string, number> = Object.create(null);
  let sales = 0,
    purchases = 0,
    customerPayments = 0,
    supplierPayments = 0,
    expenses = 0,
    uncertain = 0,
    blocked = 0;
  for (const entry of entries) {
    if (entry.state === "COMMITTED") continue;
    if (entry.state === "BLOCKED") {
      blocked++;
      continue;
    }
    if (entry.state === "ATTEMPTED") uncertain++;
    const { entity, data } = entry.change;
    if (entity === "SALE" || entity === "PURCHASE") {
      const expected = cents(record(data.expected).grandTotal);
      if (entity === "SALE") {
        sales = sum(sales, expected);
        if (Array.isArray(data.items))
          for (const item of data.items) {
            const line = record(item);
            if (typeof line.product !== "string")
              throw new Error("Invalid pending product.");
            stock[line.product] =
              (stock[line.product] ?? 0) + number(line.quantity, 0.000001, 1e9);
          }
      } else purchases = sum(purchases, expected);
    } else if (entity === "CUSTOMER_PAYMENT")
      customerPayments = sum(customerPayments, cents(data.amount));
    else if (entity === "SUPPLIER_PAYMENT")
      supplierPayments = sum(supplierPayments, cents(data.amount));
    else if (entity === "EXPENSE") expenses = sum(expenses, cents(data.amount));
  }
  return {
    sales,
    purchases,
    customerPayments,
    supplierPayments,
    expenses,
    uncertain,
    blocked,
    stock,
  };
}
function renderDraftDocument(entry: Entry): string | null {
  const { entity, id, createdAt, data } = entry.change;
  if (entity !== "SALE" && entity !== "PURCHASE") return null;
  const totals = record(data.expected),
    paid = cents(data.paidAmount),
    grand = cents(totals.grandTotal);
  const format = (v: number) => "INR " + (v / 100).toFixed(2);
  return [
    "PROVISIONAL " +
      (entity === "SALE" ? "SALE" : "PURCHASE") +
      " — NOT A TAX INVOICE",
    "Local request: " + id,
    "Created: " + createdAt,
    "Status: " + entry.state,
    ...(entry.receipt
      ? [
          "Server record ID: " + entry.receipt.serverId,
          "See downloaded official record for invoice number.",
        ]
      : []),
    "Party reference: " + String(data.customer ?? data.supplier ?? "Walk-in"),
    ...(Array.isArray(data.items) ? data.items : []).map((raw) => {
      const line = record(raw);
      return (
        String(line.product) +
        " × " +
        String(line.quantity) +
        " @ " +
        format(cents(line.price ?? line.purchasePrice))
      );
    }),
    "Subtotal: " + format(cents(totals.subtotal)),
    "Discount: " + format(cents(totals.discount)),
    "GST: " + format(cents(totals.taxAmount)),
    ...(entity === "PURCHASE"
      ? ["Transport: " + format(cents(data.transportCharge))]
      : []),
    "Total: " + format(grand),
    "Entered payment: " + format(paid),
    "Unconfirmed due: " + format(Math.max(0, grand - paid)),
    "Amounts are draft values, not evidence of payment or finalized stock.",
  ].join("\n");
}
export function draftDocument(entry: Entry): string | null {
  try {
    return renderDraftDocument(entry);
  } catch {
    return "Provisional document unavailable; verify original request and receipts.";
  }
}
export function nextApproved(
  entries: readonly Entry[],
): { id: string; action: "RECOVER" | "SUBMIT" } | null {
  const pending = entries.find((e) => e.state === "ATTEMPTED");
  if (pending) return { id: pending.change.id, action: "RECOVER" };
  const ready = entries.find((e) => e.state === "READY");
  return ready ? { id: ready.change.id, action: "SUBMIT" } : null;
}

// Both timestamps come from the same local SQLite/workspace clock. Equality
// is conservative; a completed financial receipt needs a later product scan.
export function needsFreshStock(
  completedAt: string,
  committedAt: unknown,
): boolean {
  if (committedAt == null) return false;
  const scan = Date.parse(completedAt),
    receipt = typeof committedAt === "string" ? Date.parse(committedAt) : NaN;
  return !Number.isFinite(scan) || !Number.isFinite(receipt) || scan <= receipt;
}
