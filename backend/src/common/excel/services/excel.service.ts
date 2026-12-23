import type { Express } from "express";

import { exportExcel } from "../exporters/excel-exporter.js";
import { importExcel } from "../importers/excel-importer.js";
import { mapExcelRows } from "../importers/excel-mapper.js";

import type {
  ExcelExportOptions,
  ExcelImportOptions,
  ExcelImportResult,
  ExcelValidationError,
} from "../types/excel.types.js";

/* ========================================================================== */
/* BACKWARD COMPATIBILITY                                                     */
/* ========================================================================== */

export type { ExcelValidationError } from "../types/excel.types.js";

/* ========================================================================== */
/* EXCEL LIMITS                                                               */
/* ========================================================================== */

const MAX_FILE_SIZE = 10 * 1024 * 1024;

const DEFAULT_MAX_ROWS = 5000;

const ABSOLUTE_MAX_ROWS = 10000;

/* ========================================================================== */
/* EXCEL SERVICE ERROR                                                        */
/* ========================================================================== */

export class ExcelServiceError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);

    this.name = "ExcelServiceError";
  }
}

/* ========================================================================== */
/* EXCEL SERVICE                                                              */
/* ========================================================================== */

class ExcelService {
  /* ======================================================================== */
  /* EXPORT EXCEL                                                             */
  /* ======================================================================== */

  export<T>(options: ExcelExportOptions<T>): Promise<Buffer> {
    if (!options.fileName?.trim() || !options.sheetName?.trim()) {
      throw new ExcelServiceError(
        400,
        "Excel file name and sheet name are required.",
      );
    }

    if (!Array.isArray(options.columns) || options.columns.length === 0) {
      throw new ExcelServiceError(400, "Excel columns are required.");
    }

    if (!Array.isArray(options.data)) {
      throw new ExcelServiceError(400, "Invalid Excel export data.");
    }

    return exportExcel(options);
  }

  /* ======================================================================== */
  /* VALIDATE UPLOADED FILE                                                   */
  /* ======================================================================== */

  private validateFile(file: Express.Multer.File): void {
    if (!file) {
      throw new ExcelServiceError(400, "Excel file is required.");
    }

    if (!Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
      throw new ExcelServiceError(400, "Excel file is empty or invalid.");
    }

    if (file.buffer.length > MAX_FILE_SIZE) {
      throw new ExcelServiceError(413, "Excel file cannot exceed 10 MB.");
    }
  }

  /* ======================================================================== */
  /* VALIDATE ROW LIMIT                                                       */
  /* ======================================================================== */

  private getMaxRows(options?: ExcelImportOptions): number {
    const maxRows = options?.maxRows ?? DEFAULT_MAX_ROWS;

    if (
      !Number.isSafeInteger(maxRows) ||
      maxRows < 1 ||
      maxRows > ABSOLUTE_MAX_ROWS
    ) {
      throw new ExcelServiceError(400, "Invalid Excel import row limit.");
    }

    return maxRows;
  }

  /* ======================================================================== */
  /* IMPORT EXCEL                                                             */
  /* ======================================================================== */

  async import<T>(
    file: Express.Multer.File,

    mapping: Record<string, string>,

    transformer?: (rows: Record<string, unknown>[]) => T[],

    validator?: (rows: T[]) => ExcelValidationError[],

    options?: ExcelImportOptions,
  ): Promise<ExcelImportResult<T>> {
    /* ---------------------------------------------------------------------- */
    /* VALIDATE FILE                                                          */
    /* ---------------------------------------------------------------------- */

    this.validateFile(file);

    /* ---------------------------------------------------------------------- */
    /* RESOLVE MAXIMUM ROW LIMIT                                              */
    /* ---------------------------------------------------------------------- */

    const maxRows = this.getMaxRows(options);

    /* ---------------------------------------------------------------------- */
    /* VALIDATE COLUMN MAPPING                                                */
    /* ---------------------------------------------------------------------- */

    if (!mapping || Object.keys(mapping).length === 0) {
      throw new ExcelServiceError(400, "Excel column mapping is required.");
    }

    /* ---------------------------------------------------------------------- */
    /* READ EXCEL WORKBOOK                                                    */
    /* ---------------------------------------------------------------------- */

    let rows: Awaited<ReturnType<typeof importExcel>>;

    try {
      rows = await importExcel(file.buffer);
    } catch (error) {
      console.error("Excel workbook parsing error:", error);

      throw new ExcelServiceError(
        400,
        "Unable to read Excel workbook. Check the file format, headers, formulas and worksheet limits.",
      );
    }

    /* ---------------------------------------------------------------------- */
    /* VALIDATE ROW COUNT                                                     */
    /* ---------------------------------------------------------------------- */

    if (!Array.isArray(rows) || rows.length === 0) {
      throw new ExcelServiceError(400, "Excel file contains no data rows.");
    }

    if (rows.length > maxRows) {
      throw new ExcelServiceError(
        413,
        `Excel import cannot exceed ${maxRows} rows.`,
      );
    }

    /* ---------------------------------------------------------------------- */
    /* MAP EXCEL COLUMNS                                                      */
    /* ---------------------------------------------------------------------- */

    let mappedRows: Record<string, unknown>[];

    try {
      mappedRows = mapExcelRows(rows, mapping, options?.requiredFields ?? []);
    } catch (error) {
      throw new ExcelServiceError(
        400,
        error instanceof Error
          ? error.message
          : "Invalid Excel column mapping.",
      );
    }

    /* ---------------------------------------------------------------------- */
    /* VALIDATE MAPPED ROW COUNT                                              */
    /* ---------------------------------------------------------------------- */

    if (!Array.isArray(mappedRows) || mappedRows.length !== rows.length) {
      throw new ExcelServiceError(
        500,
        "Excel row mapping produced an inconsistent result.",
      );
    }

    /* ---------------------------------------------------------------------- */
    /* TRANSFORM EXCEL ROWS                                                   */
    /* ---------------------------------------------------------------------- */

    const transformedRows = transformer
      ? transformer(mappedRows)
      : (mappedRows as T[]);

    /* ---------------------------------------------------------------------- */
    /* VALIDATE TRANSFORMED ROW COUNT                                         */
    /* ---------------------------------------------------------------------- */

    if (
      !Array.isArray(transformedRows) ||
      transformedRows.length !== mappedRows.length
    ) {
      throw new ExcelServiceError(
        500,
        "Excel row transformation produced an inconsistent result.",
      );
    }

    /* ---------------------------------------------------------------------- */
    /* VALIDATE EXCEL ROWS                                                    */
    /* ---------------------------------------------------------------------- */

    const errors = validator ? validator(transformedRows) : [];

    if (!Array.isArray(errors)) {
      throw new ExcelServiceError(
        500,
        "Excel validator returned an invalid result.",
      );
    }

    /* ---------------------------------------------------------------------- */
    /* COUNT UNIQUE INVALID ROWS                                              */
    /* ---------------------------------------------------------------------- */

    const invalidRows = new Set<number>();

    for (const error of errors) {
      if (
        !Number.isSafeInteger(error.row) ||
        error.row < 2 ||
        error.row > transformedRows.length + 1
      ) {
        throw new ExcelServiceError(
          500,
          "Excel validator returned an invalid row reference.",
        );
      }

      invalidRows.add(error.row);
    }

    /* ---------------------------------------------------------------------- */
    /* GENERATE VALIDATION SUMMARY                                            */
    /* ---------------------------------------------------------------------- */

    const total = transformedRows.length;

    const invalid = invalidRows.size;

    const valid = total - invalid;

    /* ---------------------------------------------------------------------- */
    /* RETURN IMPORT RESULT                                                   */
    /* ---------------------------------------------------------------------- */

    return {
      success: errors.length === 0,

      rows: transformedRows,

      totalRows: total,

      errors,

      summary: {
        total,
        valid,
        invalid,
      },
    };
  }
}

/* ========================================================================== */
/* EXPORT                                                                     */
/* ========================================================================== */

export default new ExcelService();
