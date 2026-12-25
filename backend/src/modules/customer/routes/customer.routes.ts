import { Router } from "express";
import multer from "multer";
import CustomerController from "../controllers/customer.controller.js";
import { authenticate } from "../../auth/middleware/auth.middleware.js";
import { requireBusinessWorkspace } from "../../business/middleware/business-workspace.middleware.js";
import { asyncHandler } from "../../../common/utils/async-handler.js";

const router = Router();
// Every customer endpoint, including import/export and ID lookups, uses
// authenticated, server-derived business ownership and CUSTOMERS permission.
router.use(authenticate, requireBusinessWorkspace("CUSTOMERS"));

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
router.post("/", asyncHandler(CustomerController.create));
router.get("/", asyncHandler(CustomerController.getAll));
router.get("/export", asyncHandler(CustomerController.exportExcel));
router.post(
  "/import",
  upload.single("file"),
  asyncHandler(CustomerController.importExcel),
);
router.get("/:id", asyncHandler(CustomerController.getById));
router.put("/:id", asyncHandler(CustomerController.update));
router.delete("/:id", asyncHandler(CustomerController.delete));
export default router;
