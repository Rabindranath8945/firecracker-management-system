import { Router } from "express";

import ExpenseController from "../controllers/expense.controller.js";
import { authenticate } from "../../auth/middleware/auth.middleware.js";
import { requireBusinessWorkspace } from "../../business/middleware/business-workspace.middleware.js";
import { asyncHandler } from "../../../common/utils/async-handler.js";
import { excelUploadMiddleware } from "../../../common/excel/index.js";

const router = Router();
router.use(authenticate, requireBusinessWorkspace("EXPENSES"));

router.post("/", asyncHandler(ExpenseController.create));

router.get("/", asyncHandler(ExpenseController.getAll));

router.get("/export", asyncHandler(ExpenseController.exportExcel));

router.post(
  "/import",
  excelUploadMiddleware.single("file"),
  asyncHandler(ExpenseController.importExcel),
);

router.get("/:id", asyncHandler(ExpenseController.getById));

router.put("/:id", asyncHandler(ExpenseController.update));

router.delete("/:id", asyncHandler(ExpenseController.delete));

export default router;
