import { ApiError } from "../../../common/errors/ApiErrors.js";

export function invalid(): never {
  throw new ApiError(400, "Invalid or damaged OneHub backup.");
}
export function denied(): never {
  throw new ApiError(
    403,
    "Backup requires the active business owner and enabled backups.",
  );
}
export function sizeExceeded(): never {
  throw new ApiError(
    413,
    "Backup exceeds the supported record or file size limit.",
  );
}
