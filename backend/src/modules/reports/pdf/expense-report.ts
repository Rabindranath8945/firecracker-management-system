import {
  PdfService,
  type PdfBusinessContext,
  type PdfOptions,
} from "../../../common/pdf/index.js";
import { addCents, moneyCents } from "../helpers/report-values.js";
interface ExpenseReportRow {
  expenseNo: string;
  title: string;
  category: string;
  date: string;
  amount: number;
}
interface ExpenseReportOptions {
  business: PdfBusinessContext;
  generatedBy: string;
  dateRange: string;
  rows: ExpenseReportRow[];
}
export async function generateExpenseReport({
  business,
  generatedBy,
  dateRange,
  rows,
}: ExpenseReportOptions): Promise<Buffer> {
  const total =
    rows.reduce((sum, item) => addCents(sum, moneyCents(item.amount)), 0) / 100;
  const options: PdfOptions = {
    title: "Expense Report",
    company: business,
    generatedBy,
    dateRange,
    columns: [
      { title: "Expense No", key: "expenseNo", width: 95 },
      { title: "Title", key: "title", width: 130 },
      { title: "Category", key: "category", width: 110 },
      { title: "Date", key: "date", width: 85 },
      { title: "Amount", key: "amount", width: 95, align: "right" },
    ],
    rows: rows.map((row) => ({
      ...row,
      amount: "Rs. " + row.amount.toFixed(2),
    })),
    summary: [
      { label: "Expenses", value: rows.length },
      {
        label: "Expense Amount",
        value: "Rs. " + total.toFixed(2),
        highlight: true,
      },
    ],
  };
  return PdfService.generate(options);
}
