import type { SupplierExcelRow } from "../../../common/excel/types/supplier-excel-row.types.js";
import type { ExcelValidationError } from "../../../common/excel/services/excel.service.js";
import { createSupplierSchema } from "../validators/supplier.validator.js";

export function validateSupplierRows(
  rows: SupplierExcelRow[],
): ExcelValidationError[] {
  const errors: ExcelValidationError[] = [];
  rows.forEach((row, index) => {
    if (!row.supplierCode?.trim()) {
      errors.push({
        row: index + 2,
        field: "supplierCode",
        message: "Supplier Code is required.",
      });
    }
    const validated = createSupplierSchema.safeParse(row);
    if (!validated.success) {
      for (const issue of validated.error.issues) {
        errors.push({
          row: index + 2,
          field: String(issue.path[0] ?? "row"),
          message: issue.message,
        });
      }
    }
  });
  return errors;
}
