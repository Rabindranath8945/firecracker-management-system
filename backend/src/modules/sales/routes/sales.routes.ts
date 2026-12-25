import { Router } from "express";

import SalesController from "../controllers/sales.controller.js";

import { authenticate } from "../../../common/middleware/authenticate.js";

import { requireBusinessWorkspace } from "../../business/middleware/business-workspace.middleware.js";

const router = Router();

router.use(authenticate, requireBusinessWorkspace("SALES"));

/* -------------------------------------------------------------------------- */
/*                                   Create                                   */
/* -------------------------------------------------------------------------- */

router.post("/", SalesController.create);

/* -------------------------------------------------------------------------- */
/*                                   Special                                  */
/* -------------------------------------------------------------------------- */

router.get("/summary", SalesController.getSummary);

router.get("/next-code", SalesController.getNextCode);

router.get("/export", SalesController.exportExcel);

router.post("/import", SalesController.importExcel);

/* -------------------------------------------------------------------------- */
/*                                    List                                    */
/* -------------------------------------------------------------------------- */

router.get("/", SalesController.getAll);

/* -------------------------------------------------------------------------- */
/*                              Dynamic Routes                                */
/* -------------------------------------------------------------------------- */

router.get("/:id", SalesController.getById);

router.put("/:id", SalesController.update);

router.delete("/:id", SalesController.delete);

export default router;
