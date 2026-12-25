import type { Request, Response } from "express";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import {
  createBusinessBackup,
  previewBusinessRestore,
} from "../services/backup.service.js";

export async function downloadBackup(
  _req: Request,
  res: Response,
): Promise<void> {
  const file = await createBusinessBackup(res.locals.businessWorkspace);
  res.attachment("onehub-business-records.json");
  res.type("application/json").send(file);
}

export async function previewRestore(
  req: Request,
  res: Response,
): Promise<void> {
  if (!req.file) throw new ApiError(400, "A backup file is required.");
  const data = await previewBusinessRestore(
    res.locals.businessWorkspace,
    req.file.buffer,
  );
  res.json({ success: true, data });
}

export function restoreDisabled(_req: Request, res: Response): void {
  res.status(409).json({
    success: false,
    message: "Restore execution is disabled. Use restore preview.",
  });
}
