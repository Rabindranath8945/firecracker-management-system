import { createWorkbook } from "../utils/workbook.js";

import { createWorksheet } from "../utils/worksheet.js";

import type { ExcelExportOptions } from "../types/excel.types.js";

/* ========================================================================== */
/* EXPORT THEME                                                               */
/* ========================================================================== */

const ALTERNATE_ROW_BACKGROUND = "FFF8F9FA";

/* ========================================================================== */
/* EXCEL EXPORTER                                                             */
/* ========================================================================== */

export async function exportExcel<T>(
  options: ExcelExportOptions<T>,
): Promise<Buffer> {
  /* ------------------------------------------------------------------------ */
  /* CREATE WORKBOOK                                                          */
  /* ------------------------------------------------------------------------ */

  const workbook = createWorkbook({
    author: options.author ?? "OneHub ERP",

    company: options.company ?? "OneHub ERP",

    title: options.fileName,

    subject: options.sheetName,
  });

  /* ------------------------------------------------------------------------ */
  /* CREATE WORKSHEET                                                         */
  /* ------------------------------------------------------------------------ */

  const worksheet = createWorksheet(
    workbook,

    options.sheetName,

    options.columns,

    options.data,
  );

  /* ------------------------------------------------------------------------ */
  /* FORMAT WORKSHEET DATA                                                    */
  /* ------------------------------------------------------------------------ */

  worksheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) {
      return;
    }

    row.eachCell(
      { includeEmpty: true },

      (cell, columnNumber) => {
        const column = options.columns[columnNumber - 1];

        if (!column) {
          return;
        }

        /* ------------------------------------------------------------------ */
        /* COLUMN FORMAT                                                      */
        /* ------------------------------------------------------------------ */

        switch (column.type) {
          case "string":
            cell.numFmt = "@";
            break;

          case "currency":
            cell.numFmt = '"₹"#,##0.00';
            break;

          case "number":
            cell.numFmt = "#,##0.########";
            break;

          case "date":
            cell.numFmt = "dd-mmm-yyyy hh:mm";
            break;
        }

        /* ------------------------------------------------------------------ */
        /* ALTERNATE ROW STYLE                                                */
        /* ------------------------------------------------------------------ */

        if (rowNumber % 2 === 0) {
          cell.fill = {
            type: "pattern",

            pattern: "solid",

            fgColor: {
              argb: ALTERNATE_ROW_BACKGROUND,
            },
          };
        }
      },
    );
  });

  /* ------------------------------------------------------------------------ */
  /* GENERATE EXCEL BUFFER                                                    */
  /* ------------------------------------------------------------------------ */

  const buffer = await workbook.xlsx.writeBuffer();

  return Buffer.from(buffer);
}
