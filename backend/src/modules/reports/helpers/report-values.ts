export const REPORT_TIME_ZONE = "Asia/Kolkata";
const OFFSET = 330 * 60_000;
const DAY = 86400000;

export class ReportRequestError extends Error {
  readonly status: 400 | 403 | 409;
  constructor(message: string, status: 400 | 403 | 409 = 400) {
    super(message);
    this.name = "ReportRequestError";
    this.status = status;
  }
}

export interface ReportRange {
  from: Date;
  to: Date;
} // half-open, end exclusive
function parseReportBoundary(value: unknown, end: boolean): Date {
  if (typeof value !== "string" || !value.trim() || value.length > 40) {
    throw new ReportRequestError(
      "Invalid report " + (end ? "end" : "start") + " date.",
    );
  }
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const timestamp =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(
      value,
    );
  if (!dateOnly && !timestamp)
    throw new ReportRequestError(
      "Use YYYY-MM-DD or a timezone-qualified ISO timestamp.",
    );
  const calendar = new Date(value.slice(0, 10) + "T00:00:00.000Z");
  const parsed = new Date(value);
  if (
    !Number.isFinite(calendar.getTime()) ||
    calendar.toISOString().slice(0, 10) !== value.slice(0, 10) ||
    !Number.isFinite(parsed.getTime()) ||
    (timestamp && Number(value.slice(11, 13)) > 23)
  ) {
    throw new ReportRequestError("Invalid report calendar date.");
  }
  return new Date(
    dateOnly
      ? calendar.getTime() - OFFSET + (end ? DAY : 0)
      : parsed.getTime() + (end ? 1 : 0),
  );
}

export function reportRange(
  from: unknown,
  to: unknown,
  now = new Date(),
): ReportRange {
  const start =
    from === undefined
      ? parseReportBoundary("2000-01-01", false)
      : parseReportBoundary(from, false);
  const end =
    to === undefined
      ? new Date(now.getTime() + 1)
      : parseReportBoundary(to, true);
  assertReportRange({ from: start, to: end });
  return { from: start, to: end };
}
export function assertReportRange(range: ReportRange): void {
  if (
    !(range.from instanceof Date) ||
    !(range.to instanceof Date) ||
    !Number.isFinite(range.from.getTime()) ||
    !Number.isFinite(range.to.getTime()) ||
    range.from.getTime() >= range.to.getTime()
  ) {
    throw new ReportRequestError("Report start date cannot be after end date.");
  }
}

export function reportDate(date: Date): string {
  return date.toLocaleDateString("en-IN", { timeZone: REPORT_TIME_ZONE });
}
export function reportDateRange(range: ReportRange): string {
  return (
    reportDate(range.from) +
    " - " +
    reportDate(new Date(range.to.getTime() - 1))
  );
}
export function reportMonth(date: Date): string {
  return new Date(date.getTime() + OFFSET).toISOString().slice(0, 7);
}
export function reportMonthLabel(month: string): string {
  return new Date(month + "-01T12:00:00Z").toLocaleDateString("en-IN", {
    timeZone: REPORT_TIME_ZONE,
    month: "long",
    year: "numeric",
  });
}

export function moneyCents(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new Error("Invalid report money value.");
  // Round signed values to paise. Tolerate historical binary floating noise.
  const rounded = Math.round((Math.abs(value) + Number.EPSILON) * 100);
  if (!Number.isSafeInteger(rounded))
    throw new Error("Report amount exceeds safe currency range.");
  return rounded === 0 ? 0 : rounded * Math.sign(value);
}
export function addCents(...values: number[]): number {
  let total = 0;
  for (const value of values) {
    if (!Number.isSafeInteger(value) || !Number.isSafeInteger(total + value))
      throw new Error("Report amount exceeds safe currency range.");
    total += value;
  }
  return total;
}
export function reportMoney(value: number): number {
  return moneyCents(value) / 100;
}
export function supplierBalance(
  opening: number,
  purchaseDue: number,
  previousDuePaid: number,
): number {
  return (
    Math.max(
      0,
      addCents(
        moneyCents(opening),
        moneyCents(purchaseDue),
        -moneyCents(previousDuePaid),
      ),
    ) / 100
  );
}
export function customerBalance(runningBalance: number): number {
  return Math.max(0, moneyCents(runningBalance)) / 100;
}

export interface SaleFinancialSnapshot {
  grandTotal: number;
  taxAmount: number;
  items: readonly { quantity: number; purchasePrice: number }[];
}
export function saleFinancials(sale: SaleFinancialSnapshot) {
  const billed = moneyCents(sale.grandTotal);
  const tax = moneyCents(sale.taxAmount);
  if (!Array.isArray(sale.items) || sale.items.length === 0)
    throw new Error("Sale cost snapshot is missing.");
  let cost = 0;
  for (const item of sale.items) {
    if (
      !Number.isFinite(item.quantity) ||
      item.quantity <= 0 ||
      !Number.isFinite(item.purchasePrice) ||
      item.purchasePrice < 0
    ) {
      throw new Error("Invalid sale cost snapshot.");
    }
    cost = addCents(cost, moneyCents(item.quantity * item.purchasePrice));
  }
  const netSales = addCents(billed, -tax);
  return {
    billed,
    tax,
    cost,
    netSales,
    grossProfit: addCents(netSales, -cost),
  };
}
export function gstLine(item: {
  quantity: number;
  sellingPrice: number;
  discount?: number;
  tax: number;
}) {
  if (
    !Number.isFinite(item.quantity) ||
    item.quantity <= 0 ||
    !Number.isFinite(item.sellingPrice) ||
    item.sellingPrice < 0 ||
    !Number.isFinite(item.tax) ||
    item.tax < 0 ||
    item.tax > 100
  )
    throw new Error("Invalid GST line snapshot.");
  const discount = moneyCents(item.discount ?? 0);
  const taxableAmount = addCents(
    moneyCents(item.quantity * item.sellingPrice),
    -discount,
  );
  if (discount < 0 || taxableAmount < 0)
    throw new Error("Invalid GST line discount.");
  const gstAmount = Math.round((taxableAmount * item.tax) / 100);
  if (!Number.isSafeInteger(gstAmount))
    throw new Error("GST amount exceeds safe currency range.");
  return { rate: item.tax, taxableAmount, gstAmount };
}
