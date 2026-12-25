import { z } from "zod";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import type { SyncChange } from "../types/sync.types.js";

// Mirrors the product module's editable fields; stock, identity, ownership,
// deletion metadata and product code are deliberately excluded.
const objectId = z.string().regex(/^[a-f0-9]{24}$/);
const nonnegative = z.number().finite().min(0);
const fields = z
  .object({
    name: z.string().trim().min(2).max(150),
    category: objectId.nullable().optional(),
    subCategory: objectId.nullable().optional(),
    barcode: z.string().trim().max(100).optional(),
    hsnCode: z
      .string()
      .trim()
      .max(30)
      .transform((v) => v.toUpperCase())
      .optional(),
    brand: z.string().trim().max(100).optional(),
    unit: z
      .string()
      .trim()
      .min(1)
      .max(30)
      .transform((v) => v.toUpperCase()),
    purchasePrice: nonnegative,
    sellingPrice: nonnegative,
    minimumStock: nonnegative.optional(),
    tax: z.number().finite().min(0).max(100).optional(),
    description: z.string().trim().max(2000).optional(),
    image: z.string().trim().max(2048).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();
const create = fields.extend({
  minimumStock: nonnegative.default(0),
  isActive: z.boolean().default(true),
});
const patch = fields.partial().refine((v) => Object.keys(v).length > 0);
const update = z
  .object({
    serverId: objectId,
    expectedRevision: z.string().regex(/^[a-f0-9]{64}$/),
    patch,
  })
  .strict();
const remove = z
  .object({
    serverId: objectId,
    expectedRevision: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

export type ProductSyncInput =
  | { kind: "CREATE"; data: z.infer<typeof create> }
  | { kind: "UPDATE"; data: z.infer<typeof update> }
  | { kind: "DELETE"; data: z.infer<typeof remove> };

export function parseProductChange(change: SyncChange): ProductSyncInput {
  if (
    change.entity !== "PRODUCT" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      change.id,
    )
  )
    throw new ApiError(
      400,
      "Product sync requires a persisted lowercase UUID v4.",
    );
  if (change.operation === "CREATE") {
    const result = create.safeParse(change.data);
    if (result.success) return { kind: "CREATE", data: result.data };
  } else if (change.operation === "UPDATE") {
    const result = update.safeParse(change.data);
    if (result.success) return { kind: "UPDATE", data: result.data };
  } else if (change.operation === "DELETE") {
    const result = remove.safeParse(change.data);
    if (result.success) return { kind: "DELETE", data: result.data };
  }
  throw new ApiError(
    400,
    "Invalid product metadata. Stock and server-owned fields are not accepted.",
  );
}
