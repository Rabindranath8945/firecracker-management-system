import { toCents } from "./sales-money.js";
export interface SaleItemCalculationInput {
  quantity: number;
  purchasePrice: number;
  sellingPrice: number;
  discount: number;
  tax: number;
}
export interface SaleItemCalculationResult {
  subtotal: number;
  taxableAmount: number;
  taxAmount: number;
  total: number;
  profit: number;
}
export function calculateSaleItem(
  item: SaleItemCalculationInput,
): SaleItemCalculationResult {
  if (
    !Number.isFinite(item.quantity) ||
    item.quantity <= 0 ||
    !Number.isFinite(item.tax) ||
    item.tax < 0 ||
    item.tax > 100
  )
    throw new Error("Invalid sale quantity or tax.");
  const subtotal = toCents(item.quantity * item.sellingPrice),
    discount = toCents(item.discount);
  const cost = toCents(item.quantity * item.purchasePrice);
  if (discount > subtotal) throw new Error("Item discount exceeds subtotal.");
  const taxable = subtotal - discount,
    tax = Math.round((taxable * item.tax) / 100),
    total = taxable + tax;
  if (!Number.isSafeInteger(total))
    throw new Error("Sale item total exceeds supported range.");
  return {
    subtotal: subtotal / 100,
    taxableAmount: taxable / 100,
    taxAmount: tax / 100,
    total: total / 100,
    profit: (taxable - cost) / 100,
  };
}
