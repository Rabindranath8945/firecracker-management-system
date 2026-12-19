export const BUSINESS_STATUS = ["ACTIVE", "INACTIVE", "SUSPENDED"] as const;

export const BUSINESS_TYPES = [
  "GENERAL_STORE",
  "MEDICAL",
  "GROCERY",
  "HARDWARE",
  "STATIONERY",
  "ELECTRONICS",
  "CLOTHING",
  "RESTAURANT",
  "OTHER",
] as const;

export type BusinessType = (typeof BUSINESS_TYPES)[number];
export type BusinessStatus = (typeof BUSINESS_STATUS)[number];
