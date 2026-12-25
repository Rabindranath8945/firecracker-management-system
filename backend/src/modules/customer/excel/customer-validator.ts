import type { CustomerExcelRow } from "../../../common/excel/types/customer-excel-row.types.js";
import type { ExcelValidationError } from "../../../common/excel/services/excel.service.js";
import { createCustomerSchema } from "../validators/customer.validator.js";

export function validateCustomerRows(
  rows: CustomerExcelRow[],
): ExcelValidationError[] {
  const errors: ExcelValidationError[] = [];
  rows.forEach((row, index) => {
    if (!row.customerCode?.trim()) {
      errors.push({
        row: index + 2,
        field: "customerCode",
        message: "Customer Code is required.",
      });
    }
    const validated = createCustomerSchema.safeParse(row);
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
