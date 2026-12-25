import { Router } from "express";

import InvoiceController from "../controllers/invoice.controller.js";

import { authenticate } from "../../../common/middleware/authenticate.js";

import { requireBusinessWorkspace } from "../../business/middleware/business-workspace.middleware.js";

const router = Router();

router.get(
  "/:id/pdf",
  authenticate,
  requireBusinessWorkspace("SALES"),
  InvoiceController.download,
);

export default router;
