import { Router } from "express";
import DashboardController from "../controllers/dashboard.controller.js";
import { authenticate } from "../../auth/middleware/auth.middleware.js";
import { requireBusinessWorkspace } from "../../business/middleware/business-workspace.middleware.js";
import { asyncHandler } from "../../../common/utils/async-handler.js";

const router = Router();
router.get(
  "/",
  authenticate,
  requireBusinessWorkspace("DASHBOARD"),
  asyncHandler(DashboardController.getDashboard),
);
export default router;
