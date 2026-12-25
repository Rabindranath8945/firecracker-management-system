import { toCents, safeSum } from "./sales-money.js";
export type PaymentMethod =
  | "CASH"
  | "BANK"
  | "UPI"
  | "CARD"
  | "CREDIT"
  | "MIXED";
export interface PaymentBreakdown {
  method: PaymentMethod;
  cash: number;
  upi: number;
  card: number;
  bank: number;
  credit: number;
}
export function validatePayment(
  payment: PaymentBreakdown,
  paidAmount: number,
): true {
  const paid = toCents(paidAmount),
    cash = toCents(payment.cash),
    upi = toCents(payment.upi),
    card = toCents(payment.card),
    bank = toCents(payment.bank),
    credit = toCents(payment.credit);
  if (credit !== 0)
    throw new Error("Credit is outstanding, not a collected payment.");
  if (safeSum([cash, upi, card, bank]) !== paid)
    throw new Error("Payment breakdown must equal collected amount.");
  const active = [cash, upi, card, bank].filter((x) => x > 0).length;
  if (payment.method === "CREDIT") {
    if (paid !== 0)
      throw new Error("Credit sale cannot contain a collected amount.");
  } else if (payment.method === "MIXED") {
    if (active < 2)
      throw new Error(
        "Mixed payment requires at least two collected payment methods.",
      );
  } else {
    const amounts = { CASH: cash, UPI: upi, CARD: card, BANK: bank };
    if (
      !Object.prototype.hasOwnProperty.call(amounts, payment.method) ||
      amounts[payment.method] !== paid ||
      active > 1
    )
      throw new Error("Invalid payment method breakdown.");
  }
  return true;
}
