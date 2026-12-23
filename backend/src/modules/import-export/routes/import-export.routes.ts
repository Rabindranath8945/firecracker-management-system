import { Router } from "express";

import controller from "../controllers/import-export.controller.js";

import { authenticate } from "../../auth/middleware/auth.middleware.js";

import { requireBusinessWorkspace } from "../../business/middleware/business-workspace.middleware.js";

import { excelUploadMiddleware } from "../../../common/excel/index.js";

/* ========================================================================== */
/* ROUTER                                                                     */
/* ========================================================================== */

const router = Router();

/* ========================================================================== */
/* AUTHENTICATION                                                             */
/* ========================================================================== */

router.use(authenticate);

/* ========================================================================== */
/* IMPORT                                                                     */
/* ========================================================================== */

router.post(
  "/import",

  requireBusinessWorkspace(),

  excelUploadMiddleware.single("file"),

  controller.importFile,
);

/* ========================================================================== */
/* EXPORT                                                                     */
/* ========================================================================== */

router.get(
  "/export",

  requireBusinessWorkspace(),

  controller.exportData,
);

/* ========================================================================== */
/* EXPORT ROUTER                                                              */
/* ========================================================================== */

export default router;
