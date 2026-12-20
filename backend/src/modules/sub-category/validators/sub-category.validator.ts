import { z } from "zod";

/* ========================================================================== */
/* COMMON FIELDS                                                              */
/* ========================================================================== */

const subCategoryFields = z.object({
  name: z.string().trim().min(2).max(100),

  category: z
    .string()
    .trim()
    .regex(/^[a-fA-F0-9]{24}$/, "Invalid category ID."),

  description: z.string().trim().optional(),

  image: z.string().trim().optional(),

  isActive: z.boolean().optional(),
});

/* ========================================================================== */
/* CREATE SCHEMA                                                              */
/* ========================================================================== */

export const createSubCategorySchema = subCategoryFields.extend({
  isActive: z.boolean().default(true),
});

/* ========================================================================== */
/* UPDATE SCHEMA                                                              */
/* ========================================================================== */

export const updateSubCategorySchema = subCategoryFields
  .partial()
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: "At least one update field is required.",
  });

/* ========================================================================== */
/* QUERY SCHEMA                                                               */
/* ========================================================================== */

export const subCategoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),

  limit: z.coerce.number().int().min(1).max(100).default(20),

  search: z.string().trim().max(100).optional(),

  sort: z
    .enum(["name", "subCategoryCode", "createdAt", "updatedAt", "isActive"])
    .default("name"),

  order: z.enum(["asc", "desc"]).default("asc"),

  category: z
    .string()
    .regex(/^[a-fA-F0-9]{24}$/, "Invalid category ID.")
    .optional(),

  isActive: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});

/* ========================================================================== */
/* DTO TYPES                                                                  */
/* ========================================================================== */

export type CreateSubCategoryDto = z.infer<typeof createSubCategorySchema>;

export type UpdateSubCategoryDto = z.infer<typeof updateSubCategorySchema>;

export type SubCategoryQueryDto = z.infer<typeof subCategoryQuerySchema>;
