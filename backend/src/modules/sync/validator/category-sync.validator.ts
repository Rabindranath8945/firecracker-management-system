import { z } from "zod";
import { createCategorySchema } from "../../category/validators/category.validator.js";
import { ApiError } from "../../../common/errors/ApiErrors.js";

// Use the existing module's validation, but accept only user-editable fields;
// server generates categoryCode, owner and audit fields.
const schema = createCategorySchema
  .pick({
    name: true,
    description: true,
    image: true,
    isActive: true,
  })
  .extend({
    description: z.string().max(2000).optional(),
    image: z.string().max(2048).optional(),
  })
  .strict();

export function parseCategorySyncCreate(data: unknown, id: string) {
  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      id,
    )
  )
    throw new ApiError(
      400,
      "Category creation requires a persisted lowercase UUID v4 change ID.",
    );
  const result = schema.safeParse(data);
  if (!result.success) throw new ApiError(400, "Invalid category create data.");
  return result.data;
}
