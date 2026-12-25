import type { UserPermission } from "../../user/constants/user.constants.js";

export const SYNC_ENTITIES = [
  "PRODUCT",
  "CATEGORY",
  "SUB_CATEGORY",
  "CUSTOMER",
  "SUPPLIER",
  "PURCHASE",
  "SALE",
  "EXPENSE",
  "STOCK",
  "PAYMENT",
  "CUSTOMER_PAYMENT",
  "SUPPLIER_PAYMENT",
] as const;
export const SYNC_OPERATIONS = ["CREATE", "UPDATE", "DELETE"] as const;
export const MAX_SYNC_CHANGES = 100;
export const MAX_SYNC_BYTES = 512 * 1024;
export const MAX_SYNC_DEPTH = 16;
export const MAX_SYNC_NODES = 20_000;

// Generic PAYMENT is ambiguous and deliberately unsupported. Stock must
// eventually be changed by the inventory/transaction workflow, not raw data.
export const SYNC_PERMISSIONS: Record<
  (typeof SYNC_ENTITIES)[number],
  UserPermission | null
> = {
  PRODUCT: "PRODUCTS",
  CATEGORY: "CATEGORIES",
  SUB_CATEGORY: "CATEGORIES",
  CUSTOMER: "CUSTOMERS",
  SUPPLIER: "SUPPLIERS",
  PURCHASE: "PURCHASES",
  SALE: "SALES",
  EXPENSE: "EXPENSES",
  STOCK: "PRODUCTS",
  PAYMENT: null,
  CUSTOMER_PAYMENT: "CUSTOMERS",
  SUPPLIER_PAYMENT: "SUPPLIERS",
};
