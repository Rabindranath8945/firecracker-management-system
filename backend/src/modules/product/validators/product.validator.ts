import { z } from "zod";

/* ========================================================================== */
/* COMMON VALIDATORS                                                          */
/* ========================================================================== */

const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, "Invalid ObjectId.");

const nonNegativeNumber = z.number().finite().min(0);

const gstSchema = z.number().finite().min(0).max(100);

/* ========================================================================== */
/* PRODUCT FIELDS                                                             */
/* ========================================================================== */

const productFields = z.object({
  name: z.string().trim().min(2).max(150),

  category: objectIdSchema.optional(),

  subCategory: objectIdSchema.optional(),

  barcode: z.string().trim().max(100).optional(),

  hsnCode: z.string().trim().max(30).optional(),

  brand: z.string().trim().max(100).optional(),

  unit: z
    .string()
    .trim()
    .min(1)
    .max(30)
    .transform((value) => value.toUpperCase()),

  purchasePrice: nonNegativeNumber,

  sellingPrice: nonNegativeNumber,

  stock: nonNegativeNumber.optional(),

  minimumStock: nonNegativeNumber.optional(),

  tax: gstSchema.optional(),

  description: z.string().trim().max(2000).optional(),

  image: z.string().trim().optional(),

  isActive: z.boolean().optional(),
});

/* ========================================================================== */
/* CREATE PRODUCT                                                             */
/* ========================================================================== */

export const createProductSchema = productFields
  .extend({
    stock: nonNegativeNumber.default(0),

    minimumStock: nonNegativeNumber.default(0),

    isActive: z.boolean().default(true),
  })
  .superRefine((data, ctx) => {
    if (data.subCategory && !data.category) {
      ctx.addIssue({
        code: "custom",

        path: ["category"],

        message: "Category is required when selecting a Subcategory.",
      });
    }
  });

/* ========================================================================== */
/* UPDATE PRODUCT                                                             */
/* ========================================================================== */

export const updateProductSchema = productFields
  .partial()
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: "At least one Product field must be supplied.",
  });

/* ========================================================================== */
/* PRODUCT QUERY                                                              */
/* ========================================================================== */

export const productQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(1_000_000).default(1),

    limit: z.coerce.number().int().min(1).max(100).default(20),

    search: z.string().trim().max(100).optional(),

    category: objectIdSchema.optional(),

    subCategory: objectIdSchema.optional(),

    sort: z
      .enum([
        "NAME_ASC",
        "NAME_DESC",
        "PRICE_ASC",
        "PRICE_DESC",
        "STOCK_ASC",
        "STOCK_DESC",
      ])
      .default("NAME_ASC"),

    stock: z.enum(["IN_STOCK", "LOW_STOCK", "OUT_OF_STOCK"]).optional(),

    isActive: z
      .enum(["true", "false"])
      .transform((value) => value === "true")
      .optional(),

    includeInactive: z
      .enum(["true", "false"])
      .transform((value) => value === "true")
      .optional(),

    minPrice: z.coerce.number().finite().min(0).optional(),

    maxPrice: z.coerce.number().finite().min(0).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.minPrice !== undefined &&
      data.maxPrice !== undefined &&
      data.minPrice > data.maxPrice
    ) {
      ctx.addIssue({
        code: "custom",

        path: ["maxPrice"],

        message: "Maximum price cannot be less than minimum price.",
      });
    }
  });

/* ========================================================================== */
/* PRODUCT ID VALIDATOR                                                       */
/* ========================================================================== */

export const productIdSchema = objectIdSchema;

/* ========================================================================== */
/* DTO TYPES                                                                  */
/* ========================================================================== */

export type CreateProductDto = z.infer<typeof createProductSchema>;

export type UpdateProductDto = z.infer<typeof updateProductSchema>;

export type ProductQueryDto = z.infer<typeof productQuerySchema>;
