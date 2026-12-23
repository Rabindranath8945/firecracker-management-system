import multer from "multer";

import { createStorage } from "../utils/createStorage.js";

import { imageFileFilter } from "../utils/file-filter.js";

/* ========================================================================== */
/* UPLOAD LIMITS                                                              */
/* ========================================================================== */

const MAX_FILE_SIZE = 5 * 1024 * 1024;

const MAX_FILES = 1;

const MAX_FIELDS = 10;

const MAX_FIELD_SIZE = 64 * 1024;

/* ========================================================================== */
/* UPLOAD FACTORY                                                             */
/* ========================================================================== */

const createUpload = (folder: string, prefix: string) =>
  multer({
    storage: createStorage(folder, prefix),

    fileFilter: imageFileFilter,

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
/* MODULE UPLOADS                                                             */
/* ========================================================================== */

export const productUpload = createUpload("products", "PRD");

export const categoryUpload = createUpload("categories", "CAT");

export const subCategoryUpload = createUpload("sub-categories", "SUB");

export const customerUpload = createUpload("customers", "CUS");

export const supplierUpload = createUpload("suppliers", "SUP");

export const settingsUpload = createUpload("settings", "LOGO");
