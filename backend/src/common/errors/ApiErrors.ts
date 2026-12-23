/* ========================================================================== */
/* API ERROR                                                                  */
/* ========================================================================== */

export class ApiError extends Error {
  public readonly statusCode: number;

  public readonly isOperational: boolean;

  constructor(
    statusCode: number,

    message: string,

    isOperational = true,
  ) {
    /* ---------------------------------------------------------------------- */
    /* VALIDATE STATUS CODE                                                   */
    /* ---------------------------------------------------------------------- */

    const validStatusCode =
      Number.isInteger(statusCode) && statusCode >= 400 && statusCode <= 599
        ? statusCode
        : 500;

    /* ---------------------------------------------------------------------- */
    /* INITIALIZE ERROR                                                       */
    /* ---------------------------------------------------------------------- */

    super(message?.trim() || "An unexpected error occurred.");

    this.name = "ApiError";

    this.statusCode = validStatusCode;

    this.isOperational = isOperational && validStatusCode === statusCode;

    /* ---------------------------------------------------------------------- */
    /* CAPTURE STACK TRACE                                                    */
    /* ---------------------------------------------------------------------- */

    Error.captureStackTrace(
      this,

      this.constructor,
    );
  }
}
