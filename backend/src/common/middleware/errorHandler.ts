import type { Request, Response, NextFunction } from "express";

import multer from "multer";
import mongoose from "mongoose";

import { ZodError } from "zod";

import { ApiError } from "../errors/ApiErrors.js";

/* ========================================================================== */
/* ERROR INTERFACE                                                            */
/* ========================================================================== */

interface HttpError extends Error {
  status?: number;

  statusCode?: number;

  code?: string | number;

  type?: string;
}

/* ========================================================================== */
/* ERROR RESPONSE                                                             */
/* ========================================================================== */

function sendError(
  res: Response,

  statusCode: number,

  message: string,

  errors?: unknown,
): void {
  res.status(statusCode).json({
    success: false,

    message,

    ...(errors !== undefined ? { errors } : {}),
  });
}

/* ========================================================================== */
/* HTTP STATUS VALIDATION                                                     */
/* ========================================================================== */

function isValidErrorStatus(status: unknown): status is number {
  return (
    typeof status === "number" &&
    Number.isInteger(status) &&
    status >= 400 &&
    status <= 599
  );
}

/* ========================================================================== */
/* GLOBAL ERROR HANDLER                                                       */
/* ========================================================================== */

export function errorHandler(
  err: unknown,

  _req: Request,

  res: Response,

  next: NextFunction,
): void {
  /* ------------------------------------------------------------------------ */
  /* RESPONSE ALREADY STARTED                                                 */
  /* ------------------------------------------------------------------------ */

  if (res.headersSent) {
    next(err);
    return;
  }

  /* ------------------------------------------------------------------------ */
  /* API ERROR                                                                */
  /* ------------------------------------------------------------------------ */

  if (err instanceof ApiError) {
    const statusCode = isValidErrorStatus(err.statusCode)
      ? err.statusCode
      : 500;

    if (statusCode >= 500) {
      console.error("Internal API error:", err.name, statusCode);
    }

    sendError(
      res,

      statusCode,

      statusCode >= 500 ? "Internal Server Error" : err.message,
    );

    return;
  }

  /* ------------------------------------------------------------------------ */
  /* MULTER UPLOAD ERROR                                                      */
  /* ------------------------------------------------------------------------ */

  if (err instanceof multer.MulterError) {
    switch (err.code) {
      case "LIMIT_FILE_SIZE":
        sendError(res, 413, "Uploaded file exceeds the allowed size limit.");
        return;

      case "LIMIT_FILE_COUNT":
        sendError(res, 400, "Too many files uploaded.");
        return;

      case "LIMIT_UNEXPECTED_FILE":
        sendError(res, 400, "Unexpected upload field or file.");
        return;

      case "LIMIT_FIELD_COUNT":
        sendError(res, 400, "Too many form fields.");
        return;

      case "LIMIT_FIELD_KEY":
        sendError(res, 400, "Form field name is too long.");
        return;

      case "LIMIT_FIELD_VALUE":
        sendError(res, 413, "Form field value exceeds the allowed size.");
        return;

      case "LIMIT_PART_COUNT":
        sendError(res, 400, "Too many multipart form sections.");
        return;

      default:
        sendError(res, 400, "Invalid file upload.");
        return;
    }
  }

  /* ------------------------------------------------------------------------ */
  /* ZOD VALIDATION ERROR                                                     */
  /* ------------------------------------------------------------------------ */

  if (err instanceof ZodError) {
    const errors = err.issues.map((issue) => ({
      field: issue.path.map(String).join("."),

      message: issue.message,
    }));

    sendError(
      res,

      400,

      "Request validation failed.",

      errors,
    );

    return;
  }

  /* ------------------------------------------------------------------------ */
  /* MONGOOSE VALIDATION ERROR                                                */
  /* ------------------------------------------------------------------------ */

  if (err instanceof mongoose.Error.ValidationError) {
    const errors = Object.values(err.errors).map((error) => ({
      field: error.path,

      message: "Invalid field value.",
    }));

    sendError(
      res,

      400,

      "Database validation failed.",

      errors,
    );

    return;
  }

  /* ------------------------------------------------------------------------ */
  /* MONGOOSE CAST ERROR                                                      */
  /* ------------------------------------------------------------------------ */

  if (err instanceof mongoose.Error.CastError) {
    sendError(
      res,

      400,

      "Invalid identifier or field value.",
    );

    return;
  }

  /* ------------------------------------------------------------------------ */
  /* STANDARD ERROR PROCESSING                                                */
  /* ------------------------------------------------------------------------ */

  if (err instanceof Error) {
    const error = err as HttpError;

    /* ---------------------------------------------------------------------- */
    /* MONGODB DUPLICATE KEY                                                  */
    /* ---------------------------------------------------------------------- */

    if (error.name === "MongoServerError" && error.code === 11000) {
      sendError(
        res,

        409,

        "A record with the same unique value already exists.",
      );

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* MALFORMED JSON                                                         */
    /* ---------------------------------------------------------------------- */

    if (error.type === "entity.parse.failed") {
      sendError(
        res,

        400,

        "Invalid request body format.",
      );

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* REQUEST BODY TOO LARGE                                                 */
    /* ---------------------------------------------------------------------- */

    if (
      error.type === "entity.too.large" ||
      error.type === "parameters.too.many"
    ) {
      sendError(
        res,

        413,

        "Request exceeds the allowed size or parameter limit.",
      );

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* ABORTED OR INVALID REQUEST                                             */
    /* ---------------------------------------------------------------------- */

    if (
      error.type === "request.aborted" ||
      error.type === "request.size.invalid"
    ) {
      sendError(
        res,

        400,

        "Request body is incomplete or invalid.",
      );

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* CUSTOM HTTP AND SERVICE ERRORS                                         */
    /* ---------------------------------------------------------------------- */

    const statusCode = isValidErrorStatus(error.statusCode)
      ? error.statusCode
      : isValidErrorStatus(error.status)
        ? error.status
        : undefined;

    if (statusCode !== undefined) {
      if (statusCode >= 500) {
        console.error("Internal service error:", error.name, statusCode);
      }

      const trustedErrorNames = [
        "ExcelServiceError",

        "UploadValidationError",

        "ProductServiceError",
      ];

      const message =
        statusCode >= 500
          ? "Internal Server Error"
          : trustedErrorNames.includes(error.name)
            ? error.message
            : getDefaultErrorMessage(statusCode);

      sendError(
        res,

        statusCode,

        message,
      );

      return;
    }

    /* ---------------------------------------------------------------------- */
    /* UNEXPECTED ERROR LOGGING                                               */
    /* ---------------------------------------------------------------------- */

    console.error(
      "Unhandled application error:",

      {
        name: error.name,

        code: error.code,
      },
    );
  } else {
    console.error("Unhandled non-standard application error.");
  }

  /* ------------------------------------------------------------------------ */
  /* INTERNAL SERVER ERROR                                                    */
  /* ------------------------------------------------------------------------ */

  sendError(
    res,

    500,

    "Internal Server Error",
  );
}

/* ========================================================================== */
/* DEFAULT HTTP ERROR MESSAGES                                                */
/* ========================================================================== */

function getDefaultErrorMessage(statusCode: number): string {
  switch (statusCode) {
    case 400:
      return "Invalid request.";

    case 401:
      return "Authentication required.";

    case 403:
      return "Access denied.";

    case 404:
      return "Resource not found.";

    case 405:
      return "Method not allowed.";

    case 409:
      return "Request conflicts with an existing record.";

    case 413:
      return "Request exceeds the allowed size.";

    case 415:
      return "Unsupported media type.";

    case 422:
      return "Unable to process the request.";

    case 429:
      return "Too many requests. Please try again later.";

    default:
      return "Unable to complete the request.";
  }
}
