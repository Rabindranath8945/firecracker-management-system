import { z } from "zod";
import { PURCHASE_PAYMENT_METHODS } from "../constants/purchase.constants.js";
const money = z.number().finite().min(0);
const date = z
  .union([z.string().trim().min(1), z.date()])
  .pipe(z.coerce.date());
const optionalDate = z.preprocess(
  (value) => (value === "" || value === null ? undefined : value),
  date.optional(),
);
const id = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, "Invalid ObjectId.");
const PurchaseItemFields = {
  quantity: z.number().finite().min(1, "Quantity must be at least 1"),
  purchasePrice: money,
  sellingPrice: money,
  discount: z.number().finite().min(0).max(100, "Discount cannot exceed 100%"),
};
export const PurchaseItemSchema = z.object({
  productId: z.string().trim().min(1, "Product required"),
  ...PurchaseItemFields,
});
export const PurchaseSchema = z.object({
  supplierId: z.string().trim().min(1, "Supplier required"),
  purchaseDate: z.string().min(1, "Purchase date required"),
  dueDate: z.string().optional(),
  paymentMethod: z.enum(PURCHASE_PAYMENT_METHODS),
  transportCharge: money,
  paidAmount: money,
  notes: z.string().max(1000).optional(),
  items: z.array(PurchaseItemSchema).min(1, "Add at least one product"),
});
export type PurchaseForm = z.infer<typeof PurchaseSchema>;
const BackendPurchaseItemSchema = z.object({
  product: id,
  ...PurchaseItemFields,
});
export const createPurchaseSchema = z.object({
  supplier: id,
  purchaseDate: date,
  dueDate: optionalDate,
  items: z.array(BackendPurchaseItemSchema).min(1).max(500),
  transportCharge: money,
  paidAmount: money,
  paymentMethod: z.enum(PURCHASE_PAYMENT_METHODS),
  notes: z.string().trim().max(1000).optional(),
});
export const updatePurchaseSchema = createPurchaseSchema
  .partial()
  .extend({ isActive: z.boolean().optional() });
export type CreatePurchaseInput = z.infer<typeof createPurchaseSchema>;
export type UpdatePurchaseInput = z.infer<typeof updatePurchaseSchema>;
