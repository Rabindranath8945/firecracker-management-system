import { Router } from "express";
import SupplierPaymentController from "../controllers/supplier-payment.controller.js";
import { authenticate } from "../../auth/middleware/auth.middleware.js";
import { requireBusinessWorkspace } from "../../business/middleware/business-workspace.middleware.js";
import { asyncHandler } from "../../../common/utils/async-handler.js";

const router = Router();
router.use(authenticate, requireBusinessWorkspace("SUPPLIERS"));
router.post("/", asyncHandler(SupplierPaymentController.create));
router.get("/", asyncHandler(SupplierPaymentController.getAll));
router.get(
  "/supplier/:supplierId/total",
  asyncHandler(SupplierPaymentController.getTotalBySupplier),
);
router.get("/:id", asyncHandler(SupplierPaymentController.getById));
router.put("/:id", asyncHandler(SupplierPaymentController.update));
router.delete("/:id", asyncHandler(SupplierPaymentController.delete));
export default router;
