import type { ExpenseExcelRow } from "../../../common/excel/types/expense-excel-row.types.js";
import {
  normalizeExpenseNo,
  parseExpenseDate,
} from "../utils/expense-values.js";

export function transformExpenseRows(
  rows: Record<string, unknown>[],
): ExpenseExcelRow[] {
  return rows.map((row) => {
    const status = String(row.status ?? row.isActive ?? "Active")
      .trim()
      .toLowerCase();
    if (!["active", "inactive", "true", "false", ""].includes(status))
      throw new Error("Expense Status must be Active or Inactive.");
    const rawAmount = row.amount;
    const amount =
      typeof rawAmount === "number"
        ? rawAmount
        : typeof rawAmount === "string" &&
            /^\d+(?:\.\d{1,2})?$/.test(rawAmount.trim())
          ? Number(rawAmount.trim())
          : NaN;
    return {
      expenseNo: normalizeExpenseNo(String(row.expenseNo ?? "")),
      title: String(row.title ?? "").trim(),
      category: String(row.category ?? "").trim(),
      amount,
      paymentMethod: String(row.paymentMethod ?? "CASH")
        .trim()
        .toUpperCase() as ExpenseExcelRow["paymentMethod"],
      expenseDate: parseExpenseDate(row.expenseDate),
      notes: row.notes == null ? undefined : String(row.notes).trim(),
      isActive: status === "active" || status === "true" || status === "",
    };
  });
}
