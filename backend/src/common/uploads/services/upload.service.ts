import type { Express } from "express";

import path from "node:path";

/* ========================================================================== */
/* UPLOAD RESPONSE                                                            */
/* ========================================================================== */

export interface UploadedFileResult {
  filename: string;

  originalName: string;

  mimeType: string;

  size: number;

  folder: string;

  path: string;
}

/* ========================================================================== */
/* UPLOAD SERVICE                                                             */
/* ========================================================================== */

class UploadService {
  /* ======================================================================== */
  /* GET FILE INFORMATION                                                     */
  /* ======================================================================== */

  getFile(file?: Express.Multer.File): UploadedFileResult {
    if (!file) {
      throw new Error("File is required.");
    }

    if (typeof file.filename !== "string" || !file.filename.trim()) {
      throw new Error("Invalid uploaded filename.");
    }

    if (typeof file.destination !== "string" || !file.destination.trim()) {
      throw new Error("Invalid upload destination.");
    }

    if (!Number.isFinite(file.size) || file.size <= 0) {
      throw new Error("Uploaded file is empty or invalid.");
    }

    const folder = path.basename(file.destination);

    const filename = file.filename;

    /* -------------------------------------------------------------------- */
    /* SAFE PATH COMPONENTS                                                 */
    /* -------------------------------------------------------------------- */

    if (!/^[a-zA-Z0-9_-]+$/.test(folder)) {
      throw new Error("Invalid upload folder.");
    }

    if (
      !/^[a-zA-Z0-9_.-]+$/.test(filename) ||
      filename === "." ||
      filename === ".."
    ) {
      throw new Error("Invalid uploaded filename.");
    }

    /* -------------------------------------------------------------------- */
    /* RESPONSE                                                             */
    /* -------------------------------------------------------------------- */

    return {
      filename,

      originalName: file.originalname,

      mimeType: file.mimetype,

      size: file.size,

      folder,

      path: `/uploads/${folder}/${filename}`,
    };
  }

  /* ======================================================================== */
  /* IMAGE                                                                    */
  /* ======================================================================== */

  getImage(file?: Express.Multer.File): UploadedFileResult {
    if (file && !file.mimetype.startsWith("image/")) {
      throw new Error("Invalid image file.");
    }

    return this.getFile(file);
  }

  /* ======================================================================== */
  /* EXCEL                                                                    */
  /* ======================================================================== */

  getExcel(file?: Express.Multer.File): UploadedFileResult {
    return this.getFile(file);
  }

  /* ======================================================================== */
  /* OCR                                                                      */
  /* ======================================================================== */

  getOcr(file?: Express.Multer.File): UploadedFileResult {
    return this.getFile(file);
  }
}

/* ========================================================================== */
/* EXPORT                                                                     */
/* ========================================================================== */

export default new UploadService();
