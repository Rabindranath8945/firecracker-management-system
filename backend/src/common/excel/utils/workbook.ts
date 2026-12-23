import ExcelJS from "exceljs";

/* ========================================================================== */
/* WORKBOOK METADATA OPTIONS                                                  */
/* ========================================================================== */

export interface WorkbookOptions {
  author?: string;

  company?: string;

  subject?: string;

  title?: string;
}

/* ========================================================================== */
/* DEFAULT WORKBOOK METADATA                                                  */
/* ========================================================================== */

const DEFAULT_AUTHOR = "OneHub ERP";

const DEFAULT_COMPANY = "OneHub ERP";

const DEFAULT_SUBJECT = "Business Report";

const DEFAULT_TITLE = "ERP Export";

/* ========================================================================== */
/* CREATE WORKBOOK                                                            */
/* ========================================================================== */

export function createWorkbook(
  options: WorkbookOptions = {},
): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();

  const now = new Date();

  const author = options.author?.trim() || DEFAULT_AUTHOR;

  /* ------------------------------------------------------------------------ */
  /* WORKBOOK INFORMATION                                                     */
  /* ------------------------------------------------------------------------ */

  workbook.creator = author;

  workbook.lastModifiedBy = author;

  workbook.company = options.company?.trim() || DEFAULT_COMPANY;

  workbook.subject = options.subject?.trim() || DEFAULT_SUBJECT;

  workbook.title = options.title?.trim() || DEFAULT_TITLE;

  /* ------------------------------------------------------------------------ */
  /* WORKBOOK TIMESTAMPS                                                      */
  /* ------------------------------------------------------------------------ */

  workbook.created = now;

  workbook.modified = now;

  /* ------------------------------------------------------------------------ */
  /* RETURN WORKBOOK                                                          */
  /* ------------------------------------------------------------------------ */

  return workbook;
}
