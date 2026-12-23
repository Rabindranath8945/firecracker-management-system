/* ========================================================================== */
/* EXCEL COLUMN                                                               */
/* ========================================================================== */

export interface ExcelColumn {
  header: string;

  key: string;

  width?: number;

  type?: "string" | "number" | "currency" | "date";
}

/* ========================================================================== */
/* EXCEL EXPORT OPTIONS                                                       */
/* ========================================================================== */

export interface ExcelExportOptions<T> {
  fileName: string;

  sheetName: string;

  columns: ExcelColumn[];

  data: T[];

  author?: string;

  company?: string;
}

/* ========================================================================== */
/* EXCEL VALIDATION ERROR                                                     */
/* ========================================================================== */

export interface ExcelValidationError {
  row: number;

  field: string;

  message: string;
}

/* ========================================================================== */
/* EXCEL VALIDATION SUMMARY                                                   */
/* ========================================================================== */

export interface ExcelValidationSummary {
  total: number;

  valid: number;

  invalid: number;
}

/* ========================================================================== */
/* EXCEL IMPORT RESULT                                                        */
/* ========================================================================== */

export interface ExcelImportResult<T> {
  success: boolean;

  rows: T[];

  totalRows: number;

  errors: ExcelValidationError[];

  summary: ExcelValidationSummary;
}

/* ========================================================================== */
/* EXCEL IMPORT SUMMARY                                                       */
/* ========================================================================== */

export interface ExcelImportSummary {
  total: number;

  imported: number;

  skipped: number;

  errors: ExcelValidationError[];
}

/* ========================================================================== */
/* EXCEL IMPORT OPTIONS                                                       */
/* ========================================================================== */

export interface ExcelImportOptions {
  maxRows?: number;

  requiredFields?: readonly string[];
}
