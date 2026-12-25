// Optional monetary fields may be blank, but booleans, dates and arbitrary
// strings must not silently become financial values.
export function isExcelMoney(value: number): boolean {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    return false;
  const scaled = value * 100;
  const cents = Math.round(scaled);
  return Number.isSafeInteger(cents) && Math.abs(scaled - cents) <= 0.000001;
}
export function parseOptionalExcelMoney(value: unknown): number {
  if (value == null || (typeof value === "string" && !value.trim())) return 0;
  const numeric =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d+(?:\.\d{1,2})?$/.test(value.trim())
        ? Number(value.trim())
        : NaN;
  return isExcelMoney(numeric) ? Math.round(numeric * 100) / 100 : NaN;
}
