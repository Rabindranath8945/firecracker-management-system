import { Router } from "express";
import { rateLimit } from "express-rate-limit";

import { authController } from "../controllers/auth.controller.js";

import { authenticate } from "../middleware/auth.middleware.js";
import { asyncHandler } from "../../../common/utils/async-handler.js";

const router = Router();
const loginLimit = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});
const refreshLimit = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});

/* -------------------------------------------------------------------------- */
/*                                Authentication                              */
/* -------------------------------------------------------------------------- */

router.post("/google", loginLimit, asyncHandler(authController.googleLogin));

router.post("/refresh", refreshLimit, asyncHandler(authController.refresh));

router.post("/logout", asyncHandler(authController.logout));

router.get("/me", authenticate, asyncHandler(authController.me));

/* -------------------------------------------------------------------------- */
/*                           Complete Onboarding                              */
/* -------------------------------------------------------------------------- */

router.patch(
  "/onboarding",
  authenticate,
  asyncHandler(authController.completeOnboarding),
);

export default router;
