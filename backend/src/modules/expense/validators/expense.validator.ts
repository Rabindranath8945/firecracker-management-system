import { z } from "zod";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_PAYMENT_METHODS,
} from "../constants/expense.constants.js";
import {
  isValidExpenseAmount,
  normalizeExpenseAmount,
  normalizeExpenseNo,
  parseExpenseDate,
} from "../utils/expense-values.js";

const money = z
  .union([
    z.number(),
    z
      .string()
      .trim()
      .regex(/^\d+(?:\.\d{1,2})?$/, "Invalid expense amount.")
      .transform(Number),
  ])
  .pipe(
    z
      .number()
      .finite()
      .positive()
      .refine(
        isValidExpenseAmount,
        "Use a positive amount with at most two decimal places.",
      ),
  )
  .transform(normalizeExpenseAmount);
const date = z
  .union([z.date(), z.string().trim().min(1)])
  .transform(parseExpenseDate)
  .pipe(z.date());
const fields = z.object({
  expenseNo: z.string().trim().min(1).max(30).transform(normalizeExpenseNo),
  title: z.string().trim().min(2).max(150),
  category: z.enum(EXPENSE_CATEGORIES),
  amount: money,
  paymentMethod: z.enum(EXPENSE_PAYMENT_METHODS),
  expenseDate: date,
  notes: z.string().trim().max(1000).optional(),
  isActive: z.boolean().optional(),
});

// Preserve optional manually/offline supplied numbers. When omitted, the
// service allocates the next number using selected-business settings.
export const createExpenseSchema = fields.extend({
  expenseNo: z.string().trim().max(30).transform(normalizeExpenseNo).optional(),
});
export const updateExpenseSchema = fields.partial();
export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;
export type UpdateExpenseInput = z.infer<typeof updateExpenseSchema>;
