import type multer from "multer";

import path from "node:path";

/* ========================================================================== */
/* UPLOAD VALIDATION ERROR                                                    */
/* ========================================================================== */

export class UploadValidationError extends Error {
  public readonly statusCode = 400;

  constructor(message: string) {
    super(message);

    this.name = "UploadValidationError";
  }
}

/* ========================================================================== */
/* IMAGE FILE TYPES                                                           */
/* ========================================================================== */

const IMAGE_TYPES: ReadonlyMap<string, readonly string[]> = new Map([
  ["image/jpeg", [".jpg", ".jpeg"]],

  ["image/png", [".png"]],

  ["image/webp", [".webp"]],
]);

/* ========================================================================== */
/* EXCEL FILE TYPES                                                           */
/* ========================================================================== */

const EXCEL_TYPES: ReadonlyMap<string, readonly string[]> = new Map([
  [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",

    [".xlsx"],
  ],
]);

/* ========================================================================== */
/* OCR FILE TYPES                                                             */
/* ========================================================================== */

const OCR_TYPES: ReadonlyMap<string, readonly string[]> = new Map([
  ...IMAGE_TYPES,

  ["application/pdf", [".pdf"]],
]);

/* ========================================================================== */
/* FILE FILTER FACTORY                                                        */
/* ========================================================================== */

function createFileFilter(
  allowedTypes: ReadonlyMap<string, readonly string[]>,

  errorMessage: string,
): NonNullable<multer.Options["fileFilter"]> {
  return (_req, file, callback) => {
    /* ---------------------------------------------------------------------- */
    /* VALIDATE ORIGINAL FILE NAME                                            */
    /* ---------------------------------------------------------------------- */

    if (
      typeof file.originalname !== "string" ||
      !file.originalname.trim() ||
      file.originalname.length > 255 ||
      /[\u0000-\u001F\u007F]/.test(file.originalname)
    ) {
      callback(new UploadValidationError("Invalid uploaded filename."));

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* VALIDATE DECLARED MIME TYPE                                            */
    /* ---------------------------------------------------------------------- */

    const allowedExtensions = allowedTypes.get(file.mimetype);

    if (!allowedExtensions) {
      callback(new UploadValidationError(errorMessage));

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* VALIDATE FILE EXTENSION                                                */
    /* ---------------------------------------------------------------------- */

    const extension = path.extname(file.originalname).toLowerCase();

    if (!allowedExtensions.includes(extension)) {
      callback(
        new UploadValidationError(
          "File extension does not match the declared file type.",
        ),
      );

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* ACCEPT FILE FOR CONTENT VALIDATION                                     */
    /* ---------------------------------------------------------------------- */

    callback(null, true);
  };
}

/* ========================================================================== */
/* IMAGE FILE FILTER                                                          */
/* ========================================================================== */

export const imageFileFilter = createFileFilter(
  IMAGE_TYPES,

  "Only JPG, JPEG, PNG and WEBP images are allowed.",
);

/* ========================================================================== */
/* EXCEL FILE FILTER                                                          */
/* ========================================================================== */

export const excelFileFilter = createFileFilter(
  EXCEL_TYPES,

  "Only Excel (.xlsx) files are allowed.",
);

/* ========================================================================== */
/* OCR FILE FILTER                                                            */
/* ========================================================================== */

export const ocrFileFilter = createFileFilter(
  OCR_TYPES,

  "Only JPG, JPEG, PNG, WEBP and PDF files are allowed.",
);
