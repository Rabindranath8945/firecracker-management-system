// Pure XLSX tests. No environment loading or database imports.
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import {
  readFinancialWorkbook,
  writeFinancialWorkbook,
} from "../common/excel/utils/financial-workbook.js";

async function main() {
  const date = new Date("2026-12-25T00:00:00.000Z");
  const longText = "a".repeat(16000);
  const rows = await readFinancialWorkbook(
    await writeFinancialWorkbook(
      [
        ["code", "amount", "zero", "active", "date", "notes", "items"],
        ["00001", 90.5, 0, false, date, "=1+2", longText],
      ],
      "Purchases",
    ),
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.code, "00001");
  assert.equal(rows[0]?.amount, 90.5);
  assert.equal(rows[0]?.zero, 0);
  assert.equal(rows[0]?.active, false);
  assert.deepEqual(rows[0]?.date, date);
  assert.equal(rows[0]?.notes, "=1+2");
  assert.equal(rows[0]?.items, longText);
  assert.deepEqual(
    await readFinancialWorkbook(
      await writeFinancialWorkbook([["code"]], "Sales"),
    ),
    [],
  );
  await assert.rejects(readFinancialWorkbook(Buffer.from("not xlsx")), /XLSX/);
  await assert.rejects(
    readFinancialWorkbook(
      await writeFinancialWorkbook(
        [
          ["code", "CODE"],
          ["x", "y"],
        ],
        "Sales",
      ),
    ),
    /Duplicate/,
  );
  await assert.rejects(
    readFinancialWorkbook(
      await writeFinancialWorkbook([["__proto__"], ["x"]], "Sales"),
    ),
    /Invalid Excel column/,
  );
  await assert.rejects(
    writeFinancialWorkbook([["items"], ["x".repeat(32768)]], "Sales"),
    /32767/,
  );
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Purchases");
  sheet.addRow(["amount"]);
  sheet.getCell("A2").value = { formula: "1+2", result: 3 };
  await assert.rejects(
    readFinancialWorkbook(Buffer.from(await workbook.xlsx.writeBuffer())),
    /Formula/,
  );
  console.log(
    "ALL PHASE 17 SPREADSHEET DEPENDENCY TESTS PASSED — NO DATABASE CONNECTION",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
