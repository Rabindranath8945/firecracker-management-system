import ExcelJS from "exceljs";

/* ========================================================================== */
/* EXCEL IMPORT LIMITS                                                        */
/* ========================================================================== */

const MAX_ROWS = 10000;

const MAX_COLUMNS = 100;

const MAX_CELL_LENGTH = 10000;

/* ========================================================================== */
/* CELL VALUE NORMALIZATION                                                   */
/* ========================================================================== */

function getCellValue(cell: ExcelJS.Cell, maxCellLength: number): unknown {
  const value = cell.value;

  if (value === null || value === undefined) {
    return undefined;
  }

  /* ------------------------------------------------------------------------ */
  /* REJECT FORMULAS                                                          */
  /* ------------------------------------------------------------------------ */

  if (cell.type === ExcelJS.ValueType.Formula) {
    throw new Error(`Formula cells are not allowed: ${cell.address}.`);
  }

  /* ------------------------------------------------------------------------ */
  /* REJECT EXCEL ERRORS                                                       */
  /* ------------------------------------------------------------------------ */

  if (cell.type === ExcelJS.ValueType.Error) {
    throw new Error(`Invalid Excel cell: ${cell.address}.`);
  }

  /* ------------------------------------------------------------------------ */
  /* NUMBERS                                                                  */
  /* ------------------------------------------------------------------------ */

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(`Invalid number in cell ${cell.address}.`);
    }

    return value;
  }

  /* ------------------------------------------------------------------------ */
  /* BOOLEAN                                                                  */
  /* ------------------------------------------------------------------------ */

  if (typeof value === "boolean") {
    return value;
  }

  /* ------------------------------------------------------------------------ */
  /* DATE                                                                     */
  /* ------------------------------------------------------------------------ */

  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) {
      throw new Error(`Invalid date in cell ${cell.address}.`);
    }

    return value;
  }

  /* ------------------------------------------------------------------------ */
  /* TEXT                                                                     */
  /* ------------------------------------------------------------------------ */

  const text = cell.text.trim();

  if (text.length > maxCellLength) {
    throw new Error(`Cell ${cell.address} exceeds the maximum text length.`);
  }

  return text || undefined;
}

/* ========================================================================== */
/* IMPORT EXCEL WORKBOOK                                                      */
/* ========================================================================== */

export async function importExcel(
  buffer: Buffer,
  options: {
    maxRows?: number;
    maxCellLength?: number;
    allowEmpty?: boolean;
  } = {},
): Promise<Record<string, unknown>[]> {
  const maxRows = options.maxRows ?? MAX_ROWS;
  const maxCellLength = options.maxCellLength ?? MAX_CELL_LENGTH;
  if (
    !Number.isInteger(maxRows) ||
    maxRows < 1 ||
    maxRows > MAX_ROWS ||
    !Number.isInteger(maxCellLength) ||
    maxCellLength < 1 ||
    maxCellLength > 32767
  ) {
    throw new Error("Invalid Excel import limits.");
  }
  /* ------------------------------------------------------------------------ */
  /* VALIDATE BUFFER                                                          */
  /* ------------------------------------------------------------------------ */

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error("Excel file is empty or invalid.");
  }

  /* ------------------------------------------------------------------------ */
  /* BASIC XLSX SIGNATURE CHECK                                                */
  /* ------------------------------------------------------------------------ */

  const isZipFile =
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04;

  if (!isZipFile) {
    throw new Error("Only valid XLSX workbooks are supported.");
  }

  /* ------------------------------------------------------------------------ */
  /* LOAD WORKBOOK                                                            */
  /* ------------------------------------------------------------------------ */

  const workbook = new ExcelJS.Workbook();

  const arrayBuffer = buffer.buffer.slice(
    buffer.byteOffset,

    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer;

  await workbook.xlsx.load(arrayBuffer);

  /* ------------------------------------------------------------------------ */
  /* SELECT FIRST WORKSHEET                                                   */
  /* ------------------------------------------------------------------------ */

  const worksheet = workbook.worksheets[0];

  if (!worksheet) {
    throw new Error("Worksheet not found.");
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE WORKSHEET DIMENSIONS                                            */
  /* ------------------------------------------------------------------------ */

  if (worksheet.rowCount > maxRows + 1) {
    throw new Error(`Excel worksheet cannot exceed ${maxRows} data rows.`);
  }

  if (worksheet.columnCount > MAX_COLUMNS) {
    throw new Error(`Excel worksheet cannot exceed ${MAX_COLUMNS} columns.`);
  }

  /* ------------------------------------------------------------------------ */
  /* READ HEADER ROW                                                          */
  /* ------------------------------------------------------------------------ */

  const headerRow = worksheet.getRow(1);

  const headers = new Map<number, string>();

  const uniqueHeaders = new Set<string>();

  headerRow.eachCell((cell, columnNumber) => {
    if (cell.type === ExcelJS.ValueType.Formula) {
      throw new Error("Formula cells are not allowed in Excel headers.");
    }

    const header = cell.text.trim();

    if (!header) {
      return;
    }

    if (header.length > 150) {
      throw new Error("Excel column header is too long.");
    }

    const normalizedHeader = header.toLowerCase();

    if (uniqueHeaders.has(normalizedHeader)) {
      throw new Error(`Duplicate Excel header: ${header}.`);
    }

    if (["__proto__", "prototype", "constructor"].includes(normalizedHeader)) {
      throw new Error("Invalid Excel column header.");
    }

    uniqueHeaders.add(normalizedHeader);

    headers.set(columnNumber, header);
  });

  if (headers.size === 0) {
    throw new Error("Excel header row is empty.");
  }

  /* ------------------------------------------------------------------------ */
  /* READ DATA ROWS                                                           */
  /* ------------------------------------------------------------------------ */

  const rows: Record<string, unknown>[] = [];

  let hasDataRows = false;

  for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber++) {
    const row = worksheet.getRow(rowNumber);

    const item: Record<string, unknown> = Object.create(null);

    let hasData = false;

    /* ---------------------------------------------------------------------- */
    /* REJECT DATA UNDER UNNAMED HEADERS                                      */
    /* ---------------------------------------------------------------------- */

    row.eachCell((cell, columnNumber) => {
      if (!headers.has(columnNumber) && cell.text.trim() !== "") {
        throw new Error(`Missing column header for cell ${cell.address}.`);
      }
    });

    /* ---------------------------------------------------------------------- */
    /* MAP VALUES USING ACTUAL COLUMN NUMBERS                                 */
    /* ---------------------------------------------------------------------- */

    for (const [columnNumber, header] of headers) {
      const cell = row.getCell(columnNumber);

      const value = getCellValue(cell, maxCellLength);

      item[header] = value;

      if (value !== undefined && value !== null && value !== "") {
        hasData = true;
      }
    }

    if (hasData) {
      hasDataRows = true;
    }

    /* ---------------------------------------------------------------------- */
    /* PRESERVE ORIGINAL ROW POSITIONS                                        */
    /* ---------------------------------------------------------------------- */

    rows.push(item);
  }

  if (!hasDataRows) {
    if (options.allowEmpty) return [];
    throw new Error("Excel worksheet contains no data.");
  }

  /* ------------------------------------------------------------------------ */
  /* REMOVE TRAILING EMPTY ROWS                                               */
  /* ------------------------------------------------------------------------ */

  while (rows.length > 0) {
    const lastRow = rows[rows.length - 1];

    if (
      lastRow &&
      Object.values(lastRow).some(
        (value) => value !== undefined && value !== null && value !== "",
      )
    ) {
      break;
    }

    rows.pop();
  }

  /* ------------------------------------------------------------------------ */
  /* REJECT INTERNAL EMPTY ROWS                                               */
  /* ------------------------------------------------------------------------ */

  rows.forEach((row, index) => {
    const hasData = Object.values(row).some(
      (value) => value !== undefined && value !== null && value !== "",
    );

    if (!hasData) {
      throw new Error(`Empty data row found at Excel row ${index + 2}.`);
    }
  });

  return rows;
}
