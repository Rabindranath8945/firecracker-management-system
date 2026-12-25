import type { ExpenseExcelRow } from "../../../common/excel/types/expense-excel-row.types.js";
import type { ExcelValidationError } from "../../../common/excel/services/excel.service.js";
import { createExpenseSchema } from "../validators/expense.validator.js";

export function validateExpenseRows(
  rows: ExpenseExcelRow[],
): ExcelValidationError[] {
  const errors: ExcelValidationError[] = [];
  rows.forEach((row, index) => {
    if (!row.expenseNo?.trim())
      errors.push({
        row: index + 2,
        field: "expenseNo",
        message: "Expense No is required.",
      });
    const valid = createExpenseSchema.safeParse(row);
    if (!valid.success)
      for (const issue of valid.error.issues) {
        errors.push({
          row: index + 2,
          field: String(issue.path[0] ?? "row"),
          message: issue.message,
        });
      }
  });
  return errors;
}
