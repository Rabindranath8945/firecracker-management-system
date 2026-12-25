import { ApiError } from "../../../common/errors/ApiErrors.js";
import type { UserPermission } from "../../user/constants/user.constants.js";

export const PULL_ENTITIES = [
  "CATEGORY",
  "SUB_CATEGORY",
  "PRODUCT",
  "CUSTOMER",
  "SUPPLIER",
  "PURCHASE",
  "SUPPLIER_PAYMENT",
  "SALE",
  "CUSTOMER_PAYMENT",
  "EXPENSE",
  "STOCK",
  "SETTINGS",
] as const;
export type PullEntity = (typeof PULL_ENTITIES)[number];
export const PULL_PERMISSIONS: Record<PullEntity, UserPermission> = {
  CATEGORY: "CATEGORIES",
  SUB_CATEGORY: "CATEGORIES",
  PRODUCT: "PRODUCTS",
  CUSTOMER: "CUSTOMERS",
  SUPPLIER: "SUPPLIERS",
  PURCHASE: "PURCHASES",
  SUPPLIER_PAYMENT: "SUPPLIERS",
  SALE: "SALES",
  CUSTOMER_PAYMENT: "CUSTOMERS",
  EXPENSE: "EXPENSES",
  STOCK: "PRODUCTS",
  SETTINGS: "SETTINGS",
};
export const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{24}$/.test(value);
export const isPullEntity = (value: unknown): value is PullEntity =>
  typeof value === "string" &&
  (PULL_ENTITIES as readonly string[]).includes(value);
function bad(): never {
  throw new ApiError(400, "Invalid pull request parameters.");
}
function plain(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}
export function parsePullQuery(query: unknown) {
  if (
    !query ||
    typeof query !== "object" ||
    Array.isArray(query) ||
    (Object.getPrototypeOf(query) !== null &&
      Object.getPrototypeOf(query) !== Object.prototype)
  )
    bad();
  const params = query as Record<string, unknown>;
  if (
    Object.keys(params).some(
      (k) =>
        !["businessId", "entity", "limit", "afterId", "throughId"].includes(k),
    ) ||
    !validId(params.businessId) ||
    !isPullEntity(params.entity)
  )
    bad();
  const limit =
    params.limit === undefined
      ? 20
      : typeof params.limit === "string" &&
          /^(?:[1-9]|[1-4][0-9]|50)$/.test(params.limit)
        ? Number(params.limit)
        : 0;
  if (!limit) bad();
  const afterId = params.afterId,
    throughId = params.throughId;
  if (
    (afterId !== undefined || throughId !== undefined) &&
    (!validId(afterId) || !validId(throughId) || afterId >= throughId)
  )
    bad();
  return {
    businessId: params.businessId,
    entity: params.entity,
    limit,
    afterId: afterId as string | undefined,
    throughId: throughId as string | undefined,
  };
}
export function parseInspectRequest(body: unknown) {
  if (
    !plain(body) ||
    Object.keys(body).some(
      (k) => !["businessId", "entity", "records"].includes(k),
    ) ||
    !validId(body.businessId) ||
    !isPullEntity(body.entity) ||
    !Array.isArray(body.records) ||
    body.records.length < 1 ||
    body.records.length > 20
  )
    bad();
  const seen = new Set<string>();
  const records = body.records.map((item) => {
    if (
      !plain(item) ||
      Object.keys(item).some(
        (k) => !["serverId", "expectedRevision"].includes(k),
      ) ||
      !validId(item.serverId) ||
      seen.has(item.serverId) ||
      (item.expectedRevision !== undefined &&
        (typeof item.expectedRevision !== "string" ||
          !/^[a-f0-9]{64}$/.test(item.expectedRevision)))
    )
      bad();
    seen.add(item.serverId);
    return {
      serverId: item.serverId,
      expectedRevision: item.expectedRevision as string | undefined,
    };
  });
  return { businessId: body.businessId, entity: body.entity, records };
}
