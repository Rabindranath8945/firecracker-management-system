import { Router } from "express";
import ReportController from "../controllers/report.controller.js";
import { asyncHandler } from "../../../common/utils/async-handler.js";
import { authenticate } from "../../auth/middleware/auth.middleware.js";
import { requireBusinessWorkspace } from "../../business/middleware/business-workspace.middleware.js";

const router = Router();
// Every existing and new report endpoint shares the same permission boundary.
router.use(authenticate, requireBusinessWorkspace("REPORTS"));

router.get("/overview", asyncHandler(ReportController.overview));
router.get("/sales", asyncHandler(ReportController.sales));
router.get("/purchase", asyncHandler(ReportController.purchase));
router.get("/customer", asyncHandler(ReportController.customer));
router.get("/supplier", asyncHandler(ReportController.supplier));
router.get("/expense", asyncHandler(ReportController.expense));
router.get("/expenses", asyncHandler(ReportController.expense));
router.get("/stock", asyncHandler(ReportController.stock));
router.get("/low-stock", asyncHandler(ReportController.lowStock));
router.get("/gst", asyncHandler(ReportController.gst));
router.get("/profit", asyncHandler(ReportController.profitLoss));
router.get("/profit-loss", asyncHandler(ReportController.profitLoss));

router.get("/sales/pdf", asyncHandler(ReportController.salesPdf));
router.get("/purchase/pdf", asyncHandler(ReportController.purchasePdf));
router.get("/customer/pdf", asyncHandler(ReportController.customerPdf));
router.get("/supplier/pdf", asyncHandler(ReportController.supplierPdf));
router.get("/expense/pdf", asyncHandler(ReportController.expensePdf));
router.get("/expenses/pdf", asyncHandler(ReportController.expensePdf));
router.get("/stock/pdf", asyncHandler(ReportController.stockPdf));
router.get("/low-stock/pdf", asyncHandler(ReportController.lowStockPdf));
router.get("/gst/pdf", asyncHandler(ReportController.gstPdf));
router.get("/profit-loss/pdf", asyncHandler(ReportController.profitLossPdf));
router.get("/profit/pdf", asyncHandler(ReportController.profitLossPdf));

export default router;
