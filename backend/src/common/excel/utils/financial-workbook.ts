import ExcelJS from "exceljs";
import { importExcel } from "../importers/excel-importer.js";

// Spreadsheet cells are data only. Never construct formulas from user text.
export async function writeFinancialWorkbook(
  data: unknown[][],
  sheetName: string,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName);
  for (const row of data) {
    sheet.addRow(
      row.map((value) => {
        if (value === null || value === undefined) return "";
        if (typeof value === "string") {
          if (value.length > 32767)
            throw new Error(
              "Financial export cell exceeds Excel's 32767-character limit.",
            );
          return value;
        }
        if (typeof value === "number" && Number.isFinite(value)) return value;
        if (typeof value === "boolean") return value;
        if (value instanceof Date && Number.isFinite(value.getTime()))
          return value;
        throw new Error("Unsupported financial spreadsheet cell value.");
      }),
    );
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function readFinancialWorkbook(
  buffer: Buffer,
): Promise<Record<string, unknown>[]> {
  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length === 0 ||
    buffer.length > 10 * 1024 * 1024
  )
    throw new Error("A nonempty XLSX file up to 10 MB is required.");
  return importExcel(buffer, {
    maxRows: 5000,
    maxCellLength: 32767,
    allowEmpty: true,
  });
}
