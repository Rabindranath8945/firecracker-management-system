import { Router } from "express";
import SyncController from "../controllers/sync.controller.js";
import { authenticate } from "../../auth/middleware/auth.middleware.js";
import { requireBusinessWorkspace } from "../../business/middleware/business-workspace.middleware.js";
import { asyncHandler } from "../../../common/utils/async-handler.js";

const router = Router();
router.get(
  "/taxonomy/record",
  authenticate,
  requireBusinessWorkspace("CATEGORIES"),
  asyncHandler(SyncController.taxonomy),
);
router.get(
  "/product/record",
  authenticate,
  requireBusinessWorkspace("PRODUCTS"),
  asyncHandler(SyncController.product),
);
router.get(
  "/customer/record",
  authenticate,
  requireBusinessWorkspace("CUSTOMERS"),
  asyncHandler(SyncController.customer),
);
router.get(
  "/supplier/record",
  authenticate,
  requireBusinessWorkspace("SUPPLIERS"),
  asyncHandler(SyncController.supplier),
);
router.get(
  "/financial/record",
  authenticate,
  requireBusinessWorkspace(),
  asyncHandler(SyncController.financial),
);
router.get(
  "/inventory/reconciliation",
  authenticate,
  requireBusinessWorkspace("PRODUCTS"),
  asyncHandler(SyncController.inventory),
);
router.get(
  "/pull",
  authenticate,
  requireBusinessWorkspace(),
  asyncHandler(SyncController.pull),
);
router.post(
  "/inspect",
  authenticate,
  requireBusinessWorkspace(),
  asyncHandler(SyncController.inspect),
);
router.post(
  "/recover",
  authenticate,
  requireBusinessWorkspace(),
  asyncHandler(SyncController.recover),
);
router.post(
  "/",
  authenticate,
  requireBusinessWorkspace(),
  asyncHandler(SyncController.sync),
);
export default router;
