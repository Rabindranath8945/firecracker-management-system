import ExcelJS from "exceljs";

import type { ExcelColumn } from "../types/excel.types.js";

/* ========================================================================== */
/* WORKSHEET LIMITS                                                           */
/* ========================================================================== */

const MAX_COLUMNS = 100;

const MAX_DATA_ROWS = 100000;

const MAX_SHEET_NAME_LENGTH = 31;

const DEFAULT_COLUMN_WIDTH = 20;

const MAX_COLUMN_WIDTH = 100;

/* ========================================================================== */
/* WORKSHEET THEME                                                            */
/* ========================================================================== */

const HEADER_BACKGROUND = "FF1F4E78";

const HEADER_TEXT = "FFFFFFFF";

const BORDER_COLOR = "FFE2E8F0";

/* ========================================================================== */
/* VALIDATE WORKSHEET NAME                                                    */
/* ========================================================================== */

function validateSheetName(sheetName: string): string {
  const name = sheetName.trim();

  if (!name) {
    throw new Error("Worksheet name is required.");
  }

  if (name.length > MAX_SHEET_NAME_LENGTH) {
    throw new Error("Worksheet name cannot exceed 31 characters.");
  }

  if (/[\\/*?:[\]]/.test(name)) {
    throw new Error("Worksheet name contains invalid characters.");
  }

  if (name.startsWith("'") || name.endsWith("'")) {
    throw new Error("Worksheet name cannot start or end with an apostrophe.");
  }

  if (name.toLowerCase() === "history") {
    throw new Error("History is a reserved worksheet name.");
  }

  return name;
}

/* ========================================================================== */
/* VALIDATE COLUMN CONFIGURATION                                              */
/* ========================================================================== */

function validateColumns(columns: ExcelColumn[]): void {
  if (!Array.isArray(columns) || columns.length === 0) {
    throw new Error("Worksheet columns are required.");
  }

  if (columns.length > MAX_COLUMNS) {
    throw new Error(`Worksheet cannot exceed ${MAX_COLUMNS} columns.`);
  }

  const keys = new Set<string>();

  const headers = new Set<string>();

  for (const column of columns) {
    /* ---------------------------------------------------------------------- */
    /* VALIDATE COLUMN KEY                                                    */
    /* ---------------------------------------------------------------------- */

    if (
      typeof column.key !== "string" ||
      !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(column.key) ||
      ["__proto__", "prototype", "constructor"].includes(column.key)
    ) {
      throw new Error("Invalid worksheet column key.");
    }

    if (keys.has(column.key)) {
      throw new Error(`Duplicate worksheet column key: ${column.key}.`);
    }

    keys.add(column.key);

    /* ---------------------------------------------------------------------- */
    /* VALIDATE COLUMN HEADER                                                 */
    /* ---------------------------------------------------------------------- */

    if (typeof column.header !== "string" || !column.header.trim()) {
      throw new Error("Worksheet column header is required.");
    }

    const normalizedHeader = column.header
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();

    if (headers.has(normalizedHeader)) {
      throw new Error(`Duplicate worksheet header: ${column.header}.`);
    }

    headers.add(normalizedHeader);

    /* ---------------------------------------------------------------------- */
    /* VALIDATE COLUMN WIDTH                                                  */
    /* ---------------------------------------------------------------------- */

    if (
      column.width !== undefined &&
      (!Number.isFinite(column.width) ||
        column.width <= 0 ||
        column.width > MAX_COLUMN_WIDTH)
    ) {
      throw new Error(`Invalid column width for ${column.header}.`);
    }
  }
}

/* ========================================================================== */
/* NORMALIZE CELL VALUE                                                       */
/* ========================================================================== */

function normalizeCellValue(
  value: unknown,
  column: ExcelColumn,
): ExcelJS.CellValue {
  if (value === undefined || value === null) {
    return null;
  }

  /* ------------------------------------------------------------------------ */
  /* TEXT VALUES                                                              */
  /* ------------------------------------------------------------------------ */

  if (column.type === "string") {
    if (typeof value === "string" || typeof value === "boolean") {
      return String(value);
    }

    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }

    if (value instanceof Date && Number.isFinite(value.getTime())) {
      return value.toISOString();
    }

    throw new Error(`Invalid text value for ${column.header}.`);
  }

  /* ------------------------------------------------------------------------ */
  /* NUMERIC VALUES                                                           */
  /* ------------------------------------------------------------------------ */

  if (column.type === "number" || column.type === "currency") {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Error(`Invalid numeric value for ${column.header}.`);
    }

    return value;
  }

  /* ------------------------------------------------------------------------ */
  /* DATE VALUES                                                              */
  /* ------------------------------------------------------------------------ */

  if (column.type === "date") {
    if (!(value instanceof Date) && typeof value !== "string") {
      throw new Error(`Invalid date value for ${column.header}.`);
    }

    const date = value instanceof Date ? value : new Date(value);

    if (!Number.isFinite(date.getTime())) {
      throw new Error(`Invalid date value for ${column.header}.`);
    }

    return date;
  }

  /* ------------------------------------------------------------------------ */
  /* GENERAL CELL VALUES                                                      */
  /* ------------------------------------------------------------------------ */

  if (typeof value === "string" || typeof value === "boolean") {
    return value;
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value;
  }

  throw new Error(`Unsupported cell value for ${column.header}.`);
}

/* ========================================================================== */
/* CREATE WORKSHEET                                                           */
/* ========================================================================== */

export function createWorksheet<T>(
  workbook: ExcelJS.Workbook,

  sheetName: string,

  columns: ExcelColumn[],

  data: T[],
): ExcelJS.Worksheet {
  /* ------------------------------------------------------------------------ */
  /* VALIDATE WORKSHEET CONFIGURATION                                         */
  /* ------------------------------------------------------------------------ */

  const validatedSheetName = validateSheetName(sheetName);

  validateColumns(columns);

  if (!Array.isArray(data)) {
    throw new Error("Invalid worksheet data.");
  }

  if (data.length > MAX_DATA_ROWS) {
    throw new Error(`Worksheet cannot exceed ${MAX_DATA_ROWS} data rows.`);
  }

  const existingWorksheet = workbook.worksheets.some(
    (worksheet) =>
      worksheet.name.toLowerCase() === validatedSheetName.toLowerCase(),
  );

  if (existingWorksheet) {
    throw new Error("Worksheet name already exists.");
  }

  /* ------------------------------------------------------------------------ */
  /* CREATE WORKSHEET                                                         */
  /* ------------------------------------------------------------------------ */

  const worksheet = workbook.addWorksheet(validatedSheetName, {
    views: [
      {
        state: "frozen",

        ySplit: 1,
      },
    ],
  });

  /* ------------------------------------------------------------------------ */
  /* CONFIGURE COLUMNS                                                        */
  /* ------------------------------------------------------------------------ */

  worksheet.columns = columns.map((column) => ({
    header: column.header.trim(),

    key: column.key,

    width: column.width ?? DEFAULT_COLUMN_WIDTH,
  }));

  /* ------------------------------------------------------------------------ */
  /* HEADER STYLE                                                             */
  /* ------------------------------------------------------------------------ */

  const header = worksheet.getRow(1);

  header.height = 24;

  header.font = {
    bold: true,

    color: {
      argb: HEADER_TEXT,
    },
  };

  header.alignment = {
    horizontal: "center",

    vertical: "middle",

    wrapText: true,
  };

  header.eachCell((cell) => {
    cell.fill = {
      type: "pattern",

      pattern: "solid",

      fgColor: {
        argb: HEADER_BACKGROUND,
      },
    };

    cell.border = {
      top: {
        style: "thin",
        color: { argb: BORDER_COLOR },
      },

      left: {
        style: "thin",
        color: { argb: BORDER_COLOR },
      },

      right: {
        style: "thin",
        color: { argb: BORDER_COLOR },
      },

      bottom: {
        style: "thin",
        color: { argb: BORDER_COLOR },
      },
    };
  });

  /* ------------------------------------------------------------------------ */
  /* AUTO FILTER                                                              */
  /* ------------------------------------------------------------------------ */

  worksheet.autoFilter = {
    from: {
      row: 1,

      column: 1,
    },

    to: {
      row: 1,

      column: columns.length,
    },
  };

  /* ------------------------------------------------------------------------ */
  /* ADD DATA ROWS                                                            */
  /* ------------------------------------------------------------------------ */

  for (const item of data) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new Error("Invalid worksheet data row.");
    }

    const record = item as Record<string, unknown>;

    const values = columns.map((column) =>
      normalizeCellValue(
        Object.hasOwn(record, column.key) ? record[column.key] : undefined,

        column,
      ),
    );

    const row = worksheet.addRow(values);

    row.height = 20;

    /* ---------------------------------------------------------------------- */
    /* DATA CELL STYLE                                                        */
    /* ---------------------------------------------------------------------- */

    row.eachCell(
      { includeEmpty: true },

      (cell) => {
        cell.border = {
          top: {
            style: "thin",
            color: { argb: BORDER_COLOR },
          },

          left: {
            style: "thin",
            color: { argb: BORDER_COLOR },
          },

          right: {
            style: "thin",
            color: { argb: BORDER_COLOR },
          },

          bottom: {
            style: "thin",
            color: { argb: BORDER_COLOR },
          },
        };

        cell.alignment = {
          vertical: "middle",
        };
      },
    );
  }

  /* ------------------------------------------------------------------------ */
  /* RETURN WORKSHEET                                                         */
  /* ------------------------------------------------------------------------ */

  return worksheet;
}
