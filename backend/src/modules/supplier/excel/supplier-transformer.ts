import { parseOptionalExcelMoney } from "../../../common/excel/utils/excel-money.js";
import type { SupplierExcelRow } from "../../../common/excel/types/supplier-excel-row.types.js";
const optionalText = (value: unknown) =>
  value == null || String(value).trim() === ""
    ? undefined
    : String(value).trim();

export function transformSupplierRows(
  rows: Record<string, unknown>[],
): SupplierExcelRow[] {
  return rows.map((row) => {
    const status = String(row.status ?? row.isActive ?? "active")
      .trim()
      .toLowerCase();
    if (!["active", "inactive", "true", "false", ""].includes(status)) {
      throw new Error("Supplier Status must be Active or Inactive.");
    }
    return {
      supplierCode: String(row.supplierCode ?? "")
        .trim()
        .toUpperCase(),
      name: String(row.name ?? "").trim(),
      mobile: String(row.mobile ?? "").trim(),
      alternateMobile: optionalText(row.alternateMobile),
      email: optionalText(row.email),
      gstNo: optionalText(row.gstNo),
      address: optionalText(row.address),
      city: optionalText(row.city),
      state: optionalText(row.state),
      pinCode: optionalText(row.pinCode),
      openingBalance: parseOptionalExcelMoney(row.openingBalance),
      notes: optionalText(row.notes),
      isActive: status === "active" || status === "true" || status === "",
    };
  });
}
