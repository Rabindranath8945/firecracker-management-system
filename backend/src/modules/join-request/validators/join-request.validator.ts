import { z } from "zod";

export const createJoinRequestSchema = z.object({
  businessId: z
    .string()
    .trim()
    .min(1, "Business ID is required.")
    .max(50)
    .transform((value) => value.toUpperCase()),

  role: z
    .enum(["MANAGER", "CASHIER", "INVENTORY", "CUSTOM"])
    .default("CASHIER"),
});
