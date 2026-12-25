import { Router } from "express";
import PurchaseController from "../controllers/purchase.controller.js";
import PurchaseOCRController from "../controllers/purchase-ocr.controller.js";
import { authenticate } from "../../auth/middleware/auth.middleware.js";
import { requireBusinessWorkspace } from "../../business/middleware/business-workspace.middleware.js";
import { asyncHandler } from "../../../common/utils/async-handler.js";
import { ocrUpload } from "../../../common/middleware/upload.middleware.js";
const router = Router();
router.use(authenticate, requireBusinessWorkspace("PURCHASES"));
router.post("/", asyncHandler(PurchaseController.create));
router.post(
  "/ocr",
  requireBusinessWorkspace("OCR"),
  ocrUpload.single("file"),
  asyncHandler(PurchaseOCRController.extract),
);
router.get("/", asyncHandler(PurchaseController.getAll));
router.get("/:id", asyncHandler(PurchaseController.getById));
router.put("/:id", asyncHandler(PurchaseController.update));
router.delete("/:id", asyncHandler(PurchaseController.delete));
export default router;
