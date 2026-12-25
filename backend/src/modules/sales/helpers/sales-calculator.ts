import { calculateSaleItem } from "./sale-item-calculator.js";
import { toCents, safeSum } from "./sales-money.js";
export interface SaleCalculationItem {
  quantity: number;
  purchasePrice: number;
  sellingPrice: number;
  discount: number;
  tax: number;
  total: number;
}
export interface SaleCalculationInput {
  items: SaleCalculationItem[];
  discount: number;
}
export interface SaleCalculationResult {
  subtotal: number;
  discount: number;
  taxAmount: number;
  grandTotal: number;
  totalProfit: number;
}
export function calculateSaleTotals(
  sale: SaleCalculationInput,
): SaleCalculationResult {
  const calculated = sale.items.map(calculateSaleItem);
  const subtotal = safeSum(calculated.map((x) => toCents(x.taxableAmount)));
  const taxAmount = safeSum(calculated.map((x) => toCents(x.taxAmount)));
  const discount = toCents(sale.discount);
  if (discount > subtotal)
    throw new Error("Invoice discount exceeds subtotal.");
  const grandTotal = safeSum([subtotal, taxAmount, -discount]);
  const totalProfit = safeSum(
    calculated.map((x) => Math.round(x.profit * 100)).concat(-discount),
  );
  // Preserve existing exclusive-GST rule: invoice discount is deducted after item tax.
  return {
    subtotal: subtotal / 100,
    discount: discount / 100,
    taxAmount: taxAmount / 100,
    grandTotal: grandTotal / 100,
    totalProfit: totalProfit / 100,
  };
}
