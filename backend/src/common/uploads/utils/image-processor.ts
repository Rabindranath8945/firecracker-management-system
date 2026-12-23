import sharp from "sharp";

import { UploadValidationError } from "./file-filter.js";

/* ========================================================================== */
/* IMAGE CONFIGURATION                                                        */
/* ========================================================================== */

const MAX_FILE_SIZE = 5 * 1024 * 1024;

const MAX_INPUT_PIXELS = 16_000_000;

const MAX_IMAGE_WIDTH = 2048;

const MAX_IMAGE_HEIGHT = 2048;

/* ========================================================================== */
/* SUPPORTED IMAGE FORMATS                                                    */
/* ========================================================================== */

const IMAGE_FORMATS = new Map([
  ["image/jpeg", "jpeg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

/* ========================================================================== */
/* PROCESSED IMAGE RESULT                                                     */
/* ========================================================================== */

export interface ProcessedImage {
  buffer: Buffer;

  mimeType: string;

  extension: string;

  width: number;

  height: number;

  size: number;
}

/* ========================================================================== */
/* PROCESS IMAGE                                                              */
/* ========================================================================== */

export async function processImage(
  buffer: Buffer,

  mimeType: string,
): Promise<ProcessedImage> {
  /* ------------------------------------------------------------------------ */
  /* VALIDATE BUFFER                                                          */
  /* ------------------------------------------------------------------------ */

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new UploadValidationError("Uploaded image is empty or invalid.");
  }

  if (buffer.length > MAX_FILE_SIZE) {
    throw new UploadValidationError("Image exceeds the maximum allowed size.");
  }

  /* ------------------------------------------------------------------------ */
  /* VALIDATE DECLARED FORMAT                                                 */
  /* ------------------------------------------------------------------------ */

  const expectedFormat = IMAGE_FORMATS.get(mimeType);

  if (!expectedFormat) {
    throw new UploadValidationError("Unsupported image format.");
  }

  try {
    /* ---------------------------------------------------------------------- */
    /* INITIALIZE IMAGE PROCESSOR                                             */
    /* ---------------------------------------------------------------------- */

    const image = sharp(buffer, {
      failOn: "warning",

      limitInputPixels: MAX_INPUT_PIXELS,

      animated: false,
    });

    /* ---------------------------------------------------------------------- */
    /* READ IMAGE METADATA                                                    */
    /* ---------------------------------------------------------------------- */

    const metadata = await image.metadata();

    if (metadata.format !== expectedFormat) {
      throw new UploadValidationError(
        "Actual image format does not match the declared file type.",
      );
    }

    /* ---------------------------------------------------------------------- */
    /* VALIDATE DIMENSIONS                                                    */
    /* ---------------------------------------------------------------------- */

    if (
      !metadata.width ||
      !metadata.height ||
      metadata.width <= 0 ||
      metadata.height <= 0 ||
      metadata.width * metadata.height > MAX_INPUT_PIXELS
    ) {
      throw new UploadValidationError("Invalid image dimensions.");
    }

    /* ---------------------------------------------------------------------- */
    /* REJECT ANIMATED IMAGES                                                 */
    /* ---------------------------------------------------------------------- */

    if ((metadata.pages ?? 1) > 1) {
      throw new UploadValidationError("Animated images are not supported.");
    }

    /* ---------------------------------------------------------------------- */
    /* CORRECT ORIENTATION AND RESIZE                                         */
    /* ---------------------------------------------------------------------- */

    const pipeline = image.rotate().resize({
      width: MAX_IMAGE_WIDTH,

      height: MAX_IMAGE_HEIGHT,

      fit: "inside",

      withoutEnlargement: true,
    });

    /* ---------------------------------------------------------------------- */
    /* RE-ENCODE IMAGE                                                        */
    /* ---------------------------------------------------------------------- */

    let extension: string;

    switch (expectedFormat) {
      case "jpeg":
        pipeline.jpeg({
          quality: 85,

          mozjpeg: true,
        });

        extension = ".jpg";
        break;

      case "png":
        pipeline.png({
          compressionLevel: 6,
        });

        extension = ".png";
        break;

      case "webp":
        pipeline.webp({
          quality: 85,
        });

        extension = ".webp";
        break;

      default:
        throw new UploadValidationError("Unsupported image format.");
    }

    /* ---------------------------------------------------------------------- */
    /* GENERATE VERIFIED IMAGE                                                */
    /* ---------------------------------------------------------------------- */

    const { data, info } = await pipeline.toBuffer({
      resolveWithObject: true,
    });

    if (data.length === 0 || data.length > MAX_FILE_SIZE) {
      throw new UploadValidationError(
        "Processed image exceeds the allowed size.",
      );
    }

    /* ---------------------------------------------------------------------- */
    /* RETURN PROCESSED IMAGE                                                 */
    /* ---------------------------------------------------------------------- */

    return {
      buffer: data,

      mimeType,

      extension,

      width: info.width,

      height: info.height,

      size: data.length,
    };
  } catch (error) {
    if (error instanceof UploadValidationError) {
      throw error;
    }

    throw new UploadValidationError(
      "Unable to process image. The file may be corrupted, invalid or too large.",
    );
  }
}
