import { Router } from "express";
import multer from "multer";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { authenticate } from "../../auth/middleware/auth.middleware.js";
import { requireBusinessWorkspace } from "../../business/middleware/business-workspace.middleware.js";
import { MAX_BACKUP_BYTES } from "../constants/backup.constants.js";
import {
  downloadBackup,
  previewRestore,
  restoreDisabled,
} from "../controllers/backup.controller.js";

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BACKUP_BYTES, files: 1, fields: 0, parts: 2 },
});
router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
router.use(authenticate, requireBusinessWorkspace("BACKUP"));
router.use((_req, res, next) => {
  const workspace = res.locals.businessWorkspace;
  if (!workspace || workspace.userId !== workspace.ownerId)
    return next(
      new ApiError(403, "Only the business owner can manage backups."),
    );
  next();
});

router.get("/download", downloadBackup);
router.post("/restore/preview", upload.single("file"), previewRestore);
router.post("/restore", restoreDisabled);
export default router;
