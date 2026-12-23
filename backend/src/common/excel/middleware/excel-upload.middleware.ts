import multer from "multer";

import { excelFileFilter } from "../../uploads/utils/file-filter.js";

/* ========================================================================== */
/* EXCEL UPLOAD LIMITS                                                        */
/* ========================================================================== */

const MAX_FILE_SIZE = 10 * 1024 * 1024;

const MAX_FILES = 1;

const MAX_FIELDS = 10;

const MAX_FIELD_SIZE = 64 * 1024;

/* ========================================================================== */
/* MEMORY STORAGE                                                             */
/* ========================================================================== */

const storage = multer.memoryStorage();

/* ========================================================================== */
/* EXCEL UPLOAD MIDDLEWARE                                                    */
/* ========================================================================== */

const excelUploadMiddleware = multer({
  storage,

  fileFilter: excelFileFilter,

  limits: {
    fileSize: MAX_FILE_SIZE,

    files: MAX_FILES,

    fields: MAX_FIELDS,

    fieldSize: MAX_FIELD_SIZE,

    fieldNameSize: 100,

    parts: MAX_FILES + MAX_FIELDS,
  },
});

/* ========================================================================== */
/* EXPORT                                                                     */
/* ========================================================================== */

export default excelUploadMiddleware;
