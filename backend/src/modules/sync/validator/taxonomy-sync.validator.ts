import { z } from "zod";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { createSubCategorySchema } from "../../sub-category/validators/sub-category.validator.js";
import { parseCategorySyncCreate } from "./category-sync.validator.js";
import type { SyncChange } from "../types/sync.types.js";

const serverId = z.string().regex(/^[a-f0-9]{24}$/);
const expectedRevision = z.string().regex(/^[a-f0-9]{64}$/);
const fields = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    description: z.string().trim().max(2000).optional(),
    image: z.string().trim().max(2048).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0);
const update = z.object({ serverId, expectedRevision, patch: fields }).strict();
const remove = z.object({ serverId, expectedRevision }).strict();
const subCreate = createSubCategorySchema
  .extend({
    category: serverId,
    description: z.string().trim().max(2000).optional(),
    image: z.string().trim().max(2048).optional(),
  })
  .strict();

export type TaxonomyInput =
  | {
      kind: "CATEGORY_CREATE";
      data: ReturnType<typeof parseCategorySyncCreate>;
    }
  | { kind: "SUB_CREATE"; data: z.infer<typeof subCreate> }
  | { kind: "UPDATE"; data: z.infer<typeof update> }
  | { kind: "DELETE"; data: z.infer<typeof remove> };

export function parseTaxonomyChange(change: SyncChange): TaxonomyInput {
  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      change.id,
    )
  )
    throw new ApiError(
      400,
      "Taxonomy change requires a persisted lowercase UUID v4.",
    );
  if (change.entity !== "CATEGORY" && change.entity !== "SUB_CATEGORY")
    throw new ApiError(400, "Unsupported taxonomy entity.");
  if (change.operation === "CREATE" && change.entity === "CATEGORY")
    return {
      kind: "CATEGORY_CREATE",
      data: parseCategorySyncCreate(change.data, change.id),
    };
  if (change.operation === "CREATE") {
    const parsed = subCreate.safeParse(change.data);
    if (parsed.success) return { kind: "SUB_CREATE", data: parsed.data };
  }
  if (change.operation === "UPDATE") {
    const parsed = update.safeParse(change.data);
    if (parsed.success) return { kind: "UPDATE", data: parsed.data };
  }
  if (change.operation === "DELETE") {
    const parsed = remove.safeParse(change.data);
    if (parsed.success) return { kind: "DELETE", data: parsed.data };
  }
  throw new ApiError(
    400,
    "Invalid taxonomy data. Updates and deletes require serverId and expectedRevision.",
  );
}
