export function expenseCents(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error("Expense amount must be greater than zero.");
  }
  const scaled = value * 100;
  const cents = Math.round(scaled);
  if (
    !Number.isSafeInteger(cents) ||
    cents <= 0 ||
    Math.abs(scaled - cents) > 0.000001
  ) {
    throw new Error("Expense amount must have at most two decimal places.");
  }
  return cents;
}
export function isValidExpenseAmount(value: number): boolean {
  try {
    expenseCents(value);
    return true;
  } catch {
    return false;
  }
}
export function normalizeExpenseAmount(value: number): number {
  return expenseCents(value) / 100;
}
export function normalizeExpenseNo(value: string): string {
  return value.trim().toUpperCase();
}

// Do not silently turn a blank date into today's date or a null into 1970.
// Accept genuine Date objects and ISO calendar dates/timestamps.
export function parseExpenseDate(value: unknown): Date {
  if (value instanceof Date) return new Date(value.getTime());
  if (typeof value !== "string") return new Date(NaN);
  const str = value.trim();
  const match =
    /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/.exec(
      str,
    );
  if (!match) return new Date(NaN);
  const day = match[1]!;
  const calendar = new Date(day + "T00:00:00.000Z");
  if (
    !Number.isFinite(calendar.getTime()) ||
    calendar.toISOString().slice(0, 10) !== day
  )
    return new Date(NaN);
  return new Date(str);
}
