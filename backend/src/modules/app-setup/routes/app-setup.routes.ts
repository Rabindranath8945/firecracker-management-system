import { Router } from "express";
import AppSetup from "../models/app-setup.model.js";
import { Types } from "mongoose";
import { ApiError } from "../../../common/errors/ApiErrors.js";
import { requireOwnedWorkspace } from "../../business/utils/require-owned-workspace.js";
import {
  languageSchema,
  businessInfoSchema,
  appSetupSchema,
} from "../validators/app-setup.validator.js";

import AppSetupController from "../controllers/app-setup.controller.js";

import { authenticate } from "../../auth/middleware/auth.middleware.js";

import { asyncHandler } from "../../../common/utils/async-handler.js";

const router = Router();
const own = asyncHandler(async (req, res, next) => {
  const actor = req.user!.userId;
  if (req.params.userId && String(req.params.userId) !== actor)
    throw new ApiError(404, "App setup not found.");
  if (
    req.params.id &&
    (!Types.ObjectId.isValid(String(req.params.id)) ||
      !(await AppSetup.exists({
        _id: String(req.params.id),
        user: actor,
        isActive: true,
      })))
  )
    throw new ApiError(404, "App setup not found.");
  next();
});

/* -------------------------------------------------------------------------- */
/*                                  Basic                                     */
/* -------------------------------------------------------------------------- */

router.get("/", authenticate, asyncHandler(AppSetupController.get));

router.get("/:id", authenticate, own, asyncHandler(AppSetupController.getById));

router.get(
  "/user/:userId",
  authenticate,
  own,
  asyncHandler(AppSetupController.getByUser),
);

router.get(
  "/status/:userId",
  authenticate,
  own,
  asyncHandler(AppSetupController.getStatus),
);

router.put("/:id", authenticate, own, () => {
  throw new ApiError(403, "Use specific setup endpoints.");
});

/* -------------------------------------------------------------------------- */
/*                              Setup Process                                 */
/* -------------------------------------------------------------------------- */

router.patch(
  "/:id/language",
  authenticate,
  own,
  asyncHandler(async (req, res) => {
    req.body = languageSchema.strict().parse(req.body);
    await AppSetupController.updateLanguage(req, res);
  }),
);

router.patch(
  "/:id/business",
  authenticate,
  own,
  asyncHandler(async (req, res) => {
    req.body = businessInfoSchema.strict().parse(req.body);
    await AppSetupController.updateBusiness(req, res);
  }),
);

router.post(
  "/:id/initialize",
  authenticate,
  own,
  asyncHandler(async (req, res) => {
    await requireOwnedWorkspace(req.user!.userId);
    req.body = appSetupSchema.strict().parse(req.body);
    await AppSetupController.initialize(req, res);
  }),
);

router.post("/start", authenticate, asyncHandler(AppSetupController.start));

router.post("/:id/reset", authenticate, asyncHandler(AppSetupController.reset));

export default router;
