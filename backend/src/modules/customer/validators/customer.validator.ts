import { z } from "zod";
import { customerMoney, isCustomerMoney } from "../utils/customer-money.js";

const money = z
  .union([z.number(), z.string().trim().min(1).transform(Number)])
  .pipe(
    z
      .number()
      .finite()
      .nonnegative()
      .refine(
        isCustomerMoney,
        "Use a valid non-negative amount with at most two decimal places.",
      ),
  )
  .transform(customerMoney);

const fields = z.object({
  customerCode: z.string().trim().min(1).max(30).optional(),
  name: z.string().trim().min(2, "Customer name is required.").max(100),
  mobile: z
    .string()
    .trim()
    .min(10, "Mobile number must be at least 10 digits.")
    .max(15),
  alternateMobile: z.string().trim().max(15).optional().or(z.literal("")),
  email: z.string().trim().email("Invalid email.").optional().or(z.literal("")),
  gstNo: z.string().trim().max(20).optional().or(z.literal("")),
  address: z.string().trim().max(500).optional().or(z.literal("")),
  city: z.string().trim().max(100).optional().or(z.literal("")),
  state: z.string().trim().max(100).optional().or(z.literal("")),
  pinCode: z.string().trim().max(10).optional().or(z.literal("")),
  openingBalance: money,
  creditLimit: money,
  notes: z.string().trim().max(1000).optional().or(z.literal("")),
  isActive: z.boolean(),
});

// No defaults on partial updates: an omitted balance must never reset the ledger.
export const createCustomerSchema = fields.extend({
  customerCode: z.string().trim().max(30).optional(),
  openingBalance: money.default(0),
  creditLimit: money.default(0),
  isActive: z.boolean().default(true),
});
export const updateCustomerSchema = fields.partial();
export type CreateCustomerDto = z.infer<typeof createCustomerSchema>;
export type UpdateCustomerDto = z.infer<typeof updateCustomerSchema>;
