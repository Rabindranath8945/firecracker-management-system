import { z } from "zod";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import {
  createSupplierSchema,
  updateSupplierSchema,
} from "../../supplier/validators/supplier.validator.js";
import type { SyncChange } from "../types/sync.types.js";

// Existing supplier amount/contact rules, except the server-generated code
// and historical opening payable are never client-editable through sync.
const create = createSupplierSchema
  .omit({ supplierCode: true, openingBalance: true })
  .strict();
const patch = updateSupplierSchema
  .omit({ supplierCode: true, openingBalance: true })
  .strict()
  .refine((data) => Object.keys(data).length > 0);
const serverId = z.string().regex(/^[a-f0-9]{24}$/);
const expectedRevision = z.string().regex(/^[a-f0-9]{64}$/);
const update = z.object({ serverId, expectedRevision, patch }).strict();
const remove = z.object({ serverId, expectedRevision }).strict();
export type SupplierSyncInput =
  | { kind: "CREATE"; data: z.infer<typeof create> }
  | { kind: "UPDATE"; data: z.infer<typeof update> }
  | { kind: "DELETE"; data: z.infer<typeof remove> };

export function parseSupplierChange(change: SyncChange): SupplierSyncInput {
  if (
    change.entity !== "SUPPLIER" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      change.id,
    )
  )
    throw new ApiError(
      400,
      "Supplier sync requires a persisted lowercase UUID v4.",
    );
  if (change.operation === "CREATE") {
    const parsed = create.safeParse(change.data);
    if (parsed.success) return { kind: "CREATE", data: parsed.data };
  } else if (change.operation === "UPDATE") {
    const parsed = update.safeParse(change.data);
    if (parsed.success) return { kind: "UPDATE", data: parsed.data };
  } else if (change.operation === "DELETE") {
    const parsed = remove.safeParse(change.data);
    if (parsed.success) return { kind: "DELETE", data: parsed.data };
  }
  throw new ApiError(
    400,
    "Invalid supplier metadata. Balance and server-owned fields are not accepted.",
  );
}
