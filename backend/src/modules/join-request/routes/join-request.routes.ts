import { Router } from "express";

import JoinRequestController from "../controller/join-request.controller.js";

import { authenticate } from "../../auth/middleware/auth.middleware.js";

import { authorize } from "../../auth/middleware/permission.middleware.js";

import { asyncHandler } from "../../../common/utils/async-handler.js";

const router = Router();

/* Create Join Request */

router.post("/", authenticate, asyncHandler(JoinRequestController.create));

/* Get Pending Requests */

router.get(
  "/pending",
  authenticate,
  authorize("OWNER"),
  asyncHandler(JoinRequestController.pending),
);

/* Approve Request */

router.patch(
  "/:id/approve",
  authenticate,
  authorize("OWNER"),
  asyncHandler(JoinRequestController.approve),
);

/* Reject Request */

router.patch(
  "/:id/reject",
  authenticate,
  authorize("OWNER"),
  asyncHandler(JoinRequestController.reject),
);

export default router;
