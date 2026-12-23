import { z } from "zod";
import {
  SUPPLIER_PAYMENT_METHODS,
  SUPPLIER_PAYMENT_TYPES,
} from "../constants/supplier-payment.constants.js";

const objectId = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, "Invalid record ID.");
const amount = z
  .number()
  .finite()
  .min(0.01, "Payment amount must be at least 0.01")
  .refine((value) => {
    const cents = Math.round(value * 100);
    return (
      Number.isSafeInteger(cents) && Math.abs(value * 100 - cents) < 0.000001
    );
  }, "Payment amount must have at most two decimal places.");
const date = z
  .union([z.string().trim().min(1), z.date()])
  .pipe(z.coerce.date());

export const createSupplierPaymentSchema = z.object({
  supplier: objectId,
  amount,
  paymentMethod: z.enum(SUPPLIER_PAYMENT_METHODS),
  paymentType: z.enum(SUPPLIER_PAYMENT_TYPES),
  paymentDate: date,
  referencePurchase: objectId.or(z.literal("")).optional(),
  notes: z.string().trim().max(1000).optional(),
});
export const updateSupplierPaymentSchema =
  createSupplierPaymentSchema.partial();
export type CreateSupplierPaymentDto = z.infer<
  typeof createSupplierPaymentSchema
>;
export type UpdateSupplierPaymentDto = z.infer<
  typeof updateSupplierPaymentSchema
>;
