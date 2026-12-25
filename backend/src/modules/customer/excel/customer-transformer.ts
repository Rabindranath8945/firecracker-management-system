import type { CustomerExcelRow } from "../../../common/excel/types/customer-excel-row.types.js";
import { parseOptionalExcelMoney } from "../../../common/excel/utils/excel-money.js";

const optionalText = (value: unknown) =>
  value == null || String(value).trim() === ""
    ? undefined
    : String(value).trim();

export function transformCustomerRows(
  rows: Record<string, unknown>[],
): CustomerExcelRow[] {
  return rows.map((row) => {
    const status = String(row.status ?? row.isActive ?? "active")
      .trim()
      .toLowerCase();

    if (!["active", "inactive", "true", "false", ""].includes(status)) {
      throw new Error("Customer Status must be Active or Inactive.");
    }

    return {
      customerCode: String(row.customerCode ?? "")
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
      creditLimit: parseOptionalExcelMoney(row.creditLimit),

      notes: optionalText(row.notes),
      isActive: ["active", "true", ""].includes(status),
    };
  });
}
