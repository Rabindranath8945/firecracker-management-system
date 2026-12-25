// Explicit business record allowlist. Includes inactive records and historical
// transactions. Never include authentication, users, settings or other tenants.
export const BACKUP_COLLECTIONS = [
  "categories",
  "subcategories",
  "products",
  "customers",
  "suppliers",
  "sales",
  "purchases",
  "customerpayments",
  "supplierpayments",
  "expenses",
  "stocktransactions",
] as const;
export const BACKUP_FORMAT = "onehub-business-records-v1";
export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
export const MAX_RECORDS = 50_000;
export const MAX_PAYLOAD_BYTES = 8 * 1024 * 1024;
