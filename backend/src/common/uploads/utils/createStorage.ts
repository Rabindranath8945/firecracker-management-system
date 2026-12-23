import multer from "multer";

import path from "node:path";

import fs from "node:fs";

import { randomUUID } from "node:crypto";

/* ========================================================================== */
/* UPLOAD ROOT DIRECTORY                                                      */
/* ========================================================================== */

const UPLOAD_ROOT = path.resolve(process.cwd(), "uploads");

/* ========================================================================== */
/* ALLOWED FILE EXTENSIONS                                                    */
/* ========================================================================== */

const MIME_EXTENSIONS: Readonly<Record<string, string>> = Object.freeze({
  "image/jpeg": ".jpg",

  "image/png": ".png",

  "image/webp": ".webp",

  "application/pdf": ".pdf",

  "application/vnd.ms-excel": ".xls",

  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
});

/* ========================================================================== */
/* STORAGE FACTORY                                                            */
/* ========================================================================== */

export function createStorage(folder: string, prefix: string) {
  /* ------------------------------------------------------------------------ */
  /* VALIDATE STORAGE CONFIGURATION                                           */
  /* ------------------------------------------------------------------------ */

  if (!/^[a-zA-Z0-9_-]+$/.test(folder)) {
    throw new Error("Invalid upload folder configuration.");
  }

  if (!/^[a-zA-Z0-9_-]+$/.test(prefix)) {
    throw new Error("Invalid upload prefix configuration.");
  }

  /* ------------------------------------------------------------------------ */
  /* RESOLVE UPLOAD DIRECTORY                                                 */
  /* ------------------------------------------------------------------------ */

  const uploadDir = path.resolve(UPLOAD_ROOT, folder);

  /* ------------------------------------------------------------------------ */
  /* CREATE DIRECTORY                                                         */
  /* ------------------------------------------------------------------------ */

  fs.mkdirSync(uploadDir, {
    recursive: true,
  });

  /* ------------------------------------------------------------------------ */
  /* MULTER DISK STORAGE                                                      */
  /* ------------------------------------------------------------------------ */

  return multer.diskStorage({
    destination(_req, _file, callback) {
      callback(null, uploadDir);
    },

    filename(_req, file, callback) {
      /* -------------------------------------------------------------------- */
      /* SAFE FILE EXTENSION                                                  */
      /* -------------------------------------------------------------------- */

      const extension = MIME_EXTENSIONS[file.mimetype];

      if (!extension) {
        callback(new Error("Unsupported upload file type."), "");

        return;
      }

      /* -------------------------------------------------------------------- */
      /* UNIQUE FILE NAME                                                     */
      /* -------------------------------------------------------------------- */

      const filename = [prefix.toUpperCase(), Date.now(), randomUUID()].join(
        "_",
      );

      /* -------------------------------------------------------------------- */
      /* FINAL FILE NAME                                                      */
      /* -------------------------------------------------------------------- */

      callback(null, `${filename}${extension}`);
    },
  });
}
