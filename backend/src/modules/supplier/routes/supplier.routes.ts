import { Router } from "express";
import multer from "multer";
import SupplierController from "../controllers/supplier.controller.js";
import { authenticate } from "../../auth/middleware/auth.middleware.js";
import { requireBusinessWorkspace } from "../../business/middleware/business-workspace.middleware.js";
import { asyncHandler } from "../../../common/utils/async-handler.js";

const router = Router();
// Every supplier endpoint, including import/export and ID lookups, uses
// authenticated, server-derived business ownership and SUPPLIERS permission.
router.use(authenticate, requireBusinessWorkspace("SUPPLIERS"));

// Scoped upload until the shared Excel upload export is confirmed. Keep this
// behind authentication/authorization and limit memory usage.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 5, parts: 6 },
  fileFilter(_req, file, callback) {
    if (!/\.xlsx$/i.test(file.originalname)) {
      return callback(new Error("Only .xlsx Excel files are allowed."));
    }
    callback(null, true);
  },
});
router.post("/", asyncHandler(SupplierController.create));
router.get("/", asyncHandler(SupplierController.getAll));
router.get("/export", asyncHandler(SupplierController.exportExcel));
router.post(
  "/import",
  upload.single("file"),
  asyncHandler(SupplierController.importExcel),
);
router.get("/:id/balance", asyncHandler(SupplierController.getBalance));
router.get("/:id", asyncHandler(SupplierController.getById));
router.put("/:id", asyncHandler(SupplierController.update));
router.delete("/:id", asyncHandler(SupplierController.delete));
export default router;
