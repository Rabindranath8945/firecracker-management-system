import { z } from "zod";
import { Types } from "mongoose";
import { customerMoney, isCustomerMoney } from "../utils/customer-money.js";

const objectId = z
  .string()
  .trim()
  .refine((value) => Types.ObjectId.isValid(value), "Invalid record id.");
export const createCustomerPaymentSchema = z.object({
  customerId: objectId,
  amount: z
    .union([z.number(), z.string().trim().min(1).transform(Number)])
    .pipe(
      z
        .number()
        .finite()
        .positive()
        .refine(
          isCustomerMoney,
          "Use a valid amount with at most two decimal places.",
        ),
    )
    .transform(customerMoney)
    .refine(
      (amount) => amount > 0,
      "Payment amount must be greater than zero.",
    ),
  paymentMethod: z.enum(["CASH", "UPI"]),
  referenceSale: z.union([objectId, z.literal("")]).optional(),
  referenceInvoice: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(1000).optional(),
});
export type CreateCustomerPaymentInput = z.infer<
  typeof createCustomerPaymentSchema
>;
