import { z } from "zod";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { isExcelMoney } from "../../../common/excel/utils/excel-money.js";
import { createPurchaseSchema } from "../../purchase/validators/purchase.validator.js";
import {
  createSaleSchema,
  paymentSchema,
} from "../../sales/validators/sales.validator.js";
import { createSupplierPaymentSchema } from "../../supplier/validators/supplier-payment.validator.js";
import { createCustomerPaymentSchema } from "../../customer/validators/customer-payment.validator.js";
import { createExpenseSchema } from "../../expense/validators/expense.validator.js";
import type { SyncChange, SyncEntity } from "../types/sync.types.js";

export const FINANCIAL_ENTITIES = [
  "PURCHASE",
  "SUPPLIER_PAYMENT",
  "SALE",
  "CUSTOMER_PAYMENT",
  "EXPENSE",
] as const;
export type FinancialEntity = (typeof FINANCIAL_ENTITIES)[number];
export function isFinancialEntity(
  entity: SyncEntity,
): entity is FinancialEntity {
  return (FINANCIAL_ENTITIES as readonly string[]).includes(entity);
}
export const financialFlag = (entity: FinancialEntity) =>
  "ONEHUB_SYNC_" + entity + "_ENABLED";
const money = z.number().refine(isExcelMoney, "Use valid paise amounts.");
const quantity = z.number().finite().min(0.000001).max(1e9);
const id = z.string().regex(/^[a-f0-9]{24}$/);
const date = z
  .string()
  .refine((value) => {
    if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}\.\d{3}Z)?$/.test(value))
      return false;
    const d = new Date(value);
    if (!Number.isFinite(d.getTime())) return false;
    return (
      (value.length === 10 ? d.toISOString().slice(0, 10) : d.toISOString()) ===
      value
    );
  })
  .transform((value) => new Date(value));
const expected = z
  .object({
    subtotal: money,
    taxAmount: money,
    discount: money,
    grandTotal: money,
  })
  .strict();
const purchaseItem = createPurchaseSchema.shape.items.element
  .extend({
    product: id,
    quantity: quantity.min(1),
    purchasePrice: money,
    sellingPrice: money,
  })
  .strict();
const purchase = createPurchaseSchema
  .extend({
    supplier: id,
    purchaseDate: date,
    dueDate: date.optional(),
    items: z.array(purchaseItem).min(1).max(500),
    transportCharge: money,
    paidAmount: money,
    expected,
  })
  .strict();
const saleItem = createSaleSchema.shape.items.element
  .extend({ product: id, quantity, price: money })
  .strict();
const sale = createSaleSchema
  .extend({
    customer: id.or(z.literal("")).optional(),
    items: z.array(saleItem).min(1).max(500),
    discount: money,
    paidAmount: money,
    payment: paymentSchema
      .extend({
        cash: money,
        upi: money,
        card: money,
        bank: money,
        credit: money,
      })
      .strict()
      .optional(),
    notes: z.string().max(1000).optional(),
    expected,
  })
  .strict();
const supplierPayment = createSupplierPaymentSchema
  .extend({
    supplier: id,
    amount: money.refine((v) => v > 0),
    paymentDate: date,
    referencePurchase: id.or(z.literal("")).optional(),
  })
  .strict();
const customerPayment = createCustomerPaymentSchema
  .extend({
    customerId: id,
    amount: money.refine((v) => v > 0),
    referenceSale: id.or(z.literal("")).optional(),
  })
  .strict()
  .refine(
    (data) => !data.referenceInvoice || !!data.referenceSale,
    "Reference invoice requires its server sale ID.",
  );
const expense = createExpenseSchema
  .omit({ expenseNo: true, isActive: true })
  .extend({
    amount: money.refine((v) => v > 0),
    expenseDate: date,
  })
  .strict();

export type FinancialInput =
  | { entity: "PURCHASE"; data: z.infer<typeof purchase> }
  | { entity: "SALE"; data: z.infer<typeof sale> }
  | { entity: "SUPPLIER_PAYMENT"; data: z.infer<typeof supplierPayment> }
  | { entity: "CUSTOMER_PAYMENT"; data: z.infer<typeof customerPayment> }
  | { entity: "EXPENSE"; data: z.infer<typeof expense> };

export function parseFinancialChange(change: SyncChange): FinancialInput {
  if (
    change.operation !== "CREATE" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      change.id,
    )
  )
    throw new ApiError(
      400,
      "Financial sync accepts CREATE with a persisted lowercase UUID v4 only.",
    );
  if (change.entity === "PURCHASE") {
    const parsed = purchase.safeParse(change.data);
    if (parsed.success) return { entity: "PURCHASE", data: parsed.data };
  } else if (change.entity === "SALE") {
    const parsed = sale.safeParse(change.data);
    if (parsed.success) return { entity: "SALE", data: parsed.data };
  } else if (change.entity === "SUPPLIER_PAYMENT") {
    const parsed = supplierPayment.safeParse(change.data);
    if (parsed.success)
      return { entity: "SUPPLIER_PAYMENT", data: parsed.data };
  } else if (change.entity === "CUSTOMER_PAYMENT") {
    const parsed = customerPayment.safeParse(change.data);
    if (parsed.success)
      return { entity: "CUSTOMER_PAYMENT", data: parsed.data };
  } else if (change.entity === "EXPENSE") {
    const parsed = expense.safeParse(change.data);
    if (parsed.success) return { entity: "EXPENSE", data: parsed.data };
  }
  throw new ApiError(
    400,
    "Invalid financial payload, amount, date, or server-owned field.",
  );
}
