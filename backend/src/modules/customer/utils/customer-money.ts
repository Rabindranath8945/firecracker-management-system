// Preserve historical binary floating-point noise, but reject actual
// sub-paisa amounts and unsafe integers. No historical balances are rewritten.
export function customerCents(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error("Invalid customer monetary amount.");
  }
  const scaled = value * 100;
  const cents = Math.round(scaled);
  if (!Number.isSafeInteger(cents) || Math.abs(scaled - cents) > 0.000001) {
    throw new Error("Monetary amount must use at most two decimal places.");
  }
  return cents;
}

export function customerMoney(value: number): number {
  return customerCents(value) / 100;
}

export function isCustomerMoney(value: number): boolean {
  try {
    customerCents(value);
    return true;
  } catch {
    return false;
  }
}
